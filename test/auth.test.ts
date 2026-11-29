import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { initializeBody, rpcRequest, rpcResult } from "./helpers";

const ORIGIN = "https://mochi.example.workers.dev";
// The Worker under test (src/index.ts), as configured in wrangler.jsonc.
const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;

async function sha256url(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Registers a public client and walks it through /authorize; returns tokens. */
async function authorize(redirectUri: string, password: string) {
  const reg = await worker.fetch(
    new Request(`${ORIGIN}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "Grok <script>", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }),
    }),
  );
  expect(reg.status).toBe(201);
  const client = (await reg.json()) as { client_id: string; token_endpoint_auth_method: string };
  expect(client.token_endpoint_auth_method).toBe("none");

  const verifier = "v".repeat(50);
  const q = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirectUri,
    code_challenge: await sha256url(verifier),
    code_challenge_method: "S256",
    state: "s1",
  });
  const page = await worker.fetch(new Request(`${ORIGIN}/authorize?${q}`));
  expect(page.status).toBe(200);
  const html = await page.text();
  const cookie = page.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const handle = html.match(/name="handle" value="([^"]+)"/)![1];

  const submit = await worker.fetch(
    new Request(`${ORIGIN}/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ handle, password, decision: "approve" }),
    }),
  );
  return { html, submit, client, verifier };
}

describe("unauthenticated /mcp", () => {
  it("rejects initialize with 401 and a resource_metadata challenge", async () => {
    const res = await worker.fetch(rpcRequest(`${ORIGIN}/mcp`, initializeBody));
    expect(res.status).toBe(401);
    const challenge = res.headers.get("WWW-Authenticate")!;
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource`);
  });

  it("rejects GET and a bogus token too", async () => {
    expect((await worker.fetch(new Request(`${ORIGIN}/mcp`))).status).toBe(401);
    const bogus = await worker.fetch(rpcRequest(`${ORIGIN}/mcp`, initializeBody, { Authorization: "Bearer nope:nope:nope" }));
    expect(bogus.status).toBe(401);
  });
});

describe("metadata", () => {
  it("serves authorization server metadata with DCR, PKCE S256 and public clients", async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`));
    const meta = (await res.json()) as Record<string, any>;
    expect(meta.registration_endpoint).toBe(`${ORIGIN}/register`);
    expect(meta.authorization_endpoint).toBe(`${ORIGIN}/authorize`);
    expect(meta.code_challenge_methods_supported).toContain("S256");
    expect(meta.token_endpoint_auth_methods_supported).toContain("none");
    expect(meta.grant_types_supported).toContain("refresh_token");
  });

  it("serves protected resource metadata at the root and /mcp paths", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const res = await worker.fetch(new Request(ORIGIN + path));
      expect(res.status).toBe(200);
      const meta = (await res.json()) as Record<string, any>;
      expect(meta.resource).toBe(`${ORIGIN}/mcp`);
      expect(meta.authorization_servers).toEqual([ORIGIN]);
    }
  });
});

describe("authorization flow", () => {
  it("escapes the client name on the consent page", async () => {
    const { html } = await authorize("https://claude.ai/api/mcp/auth_callback", "wrong");
    expect(html).toContain("Grok &#60;script&#62;");
    expect(html).not.toContain("<script>");
  });

  it("refuses a wrong password", async () => {
    const { submit } = await authorize("https://grok.com/connectors/oauth/callback", "wrong");
    expect(submit.status).toBe(401);
    expect(await submit.text()).toContain("Wrong password");
  });

  for (const redirectUri of [
    "https://grok.com/connectors-oauth-exchange-code/",
    "https://grok.com/connectors/oauth/callback",
    "https://claude.ai/api/mcp/auth_callback",
  ]) {
    it(`issues tokens that work on /mcp for ${redirectUri}`, async () => {
      const { submit, client, verifier } = await authorize(redirectUri, "correct horse");
      expect(submit.status).toBe(302);
      const location = new URL(submit.headers.get("Location")!);
      expect(location.origin + location.pathname).toBe(redirectUri);
      expect(location.searchParams.get("state")).toBe("s1");

      const tokenRes = await worker.fetch(
        new Request(`${ORIGIN}/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: location.searchParams.get("code")!,
            redirect_uri: redirectUri,
            client_id: client.client_id,
            code_verifier: verifier,
          }),
        }),
      );
      const tokens = (await tokenRes.json()) as { access_token: string; refresh_token: string };
      expect(tokens.refresh_token).toBeTruthy();

      const auth = { Authorization: `Bearer ${tokens.access_token}` };
      const init = await worker.fetch(rpcRequest(`${ORIGIN}/mcp`, initializeBody, auth));
      expect(init.status).toBe(200);
      expect((await rpcResult(init)).result.serverInfo.name).toBe("mochi");

      const list = await worker.fetch(rpcRequest(`${ORIGIN}/mcp`, { jsonrpc: "2.0", id: 2, method: "tools/list" }, auth));
      expect((await rpcResult(list)).result.tools).toHaveLength(9);

      const refreshed = await worker.fetch(
        new Request(`${ORIGIN}/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id }),
        }),
      );
      expect(refreshed.status).toBe(200);
    });
  }
});

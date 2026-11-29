// The OAuth consent page at /authorize: shows which client is asking and
// asks for the owner's password (AUTH_PASSWORD) before issuing a grant.

import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";

const MAX_FAILURES = 10; // per IP, per window
const FAILURE_WINDOW_SECONDS = 15 * 60;

export const authHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/authorize" && request.method === "GET") return showConsent(request, env);
    if (url.pathname === "/authorize" && request.method === "POST") return submitConsent(request, env);
    if (url.pathname === "/") return new Response("Mochi MCP server. Connect your MCP client to /mcp.");
    return new Response("Not found", { status: 404 });
  },
};

async function showConsent(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  let authRequest;
  try {
    authRequest = await oauth.parseAuthRequest(request);
  } catch (err) {
    return page(`<p>Invalid authorization request: ${escape(String((err as Error).message ?? err))}</p>`, 400);
  }
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return page(consentForm(details, consent.handle), 200, consent.headers);
}

async function submitConsent(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "");

  if (form.get("decision") === "deny") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }

  const failKey = `auth-fail:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`;
  const failures = Number((await env.OAUTH_KV.get(failKey)) ?? 0);
  if (failures >= MAX_FAILURES) {
    return page("<p>Too many wrong passwords. Try again in 15 minutes.</p>", 429);
  }

  if (!(await passwordMatches(String(form.get("password") ?? ""), env.AUTH_PASSWORD))) {
    await env.OAUTH_KV.put(failKey, String(failures + 1), { expirationTtl: FAILURE_WINDOW_SECONDS });
    // The handle is not consumed yet, so the same form can be retried.
    return page(
      `<p class="error">Wrong password.</p>
       <form method="post"><input type="hidden" name="handle" value="${escape(handle)}">
       ${passwordFields()}</form>`,
      401,
    );
  }

  let approved;
  try {
    approved = await oauth.approveConsent(request, handle);
  } catch {
    return page("<p>This sign-in link expired or was already used. Start the connection again from your app.</p>", 400);
  }
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: "owner",
    metadata: {},
    scope: approved.request.scope,
    props: { user: "owner" },
  });
  approved.headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

/** Constant-time comparison (hashing first makes the lengths equal). */
export async function passwordMatches(given: string, expected: string | undefined): Promise<boolean> {
  if (!expected) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function consentForm(d: ConsentDescription, handle: string): string {
  const loopback = d.redirectIsLoopback
    ? `<p class="error">This client redirects to a local app on your device.</p>`
    : "";
  return `
    <p><strong>${escape(d.clientName)}</strong> wants access to your Mochi cards.</p>
    <p>Tokens will be sent to <strong>${escape(d.redirectHost)}</strong>.</p>
    ${loopback}
    <form method="post">
      <input type="hidden" name="handle" value="${escape(handle)}">
      ${passwordFields()}
    </form>`;
}

function passwordFields(): string {
  return `
    <label>Password <input type="password" name="password" autocomplete="current-password" autofocus></label>
    <div class="buttons">
      <button type="submit" name="decision" value="approve">Allow</button>
      <button type="submit" name="decision" value="deny" formnovalidate>Deny</button>
    </div>`;
}

function page(body: string, status: number, headers = new Headers()): Response {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to Mochi</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 26rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.5; }
  label { display: block; margin: 1rem 0; } input[type=password] { display: block; width: 100%; padding: .5rem; font-size: 1rem; box-sizing: border-box; }
  .buttons { display: flex; gap: .5rem; } button { padding: .5rem 1rem; font-size: 1rem; }
  .error { color: #b00020; }
</style></head>
<body><h1>Connect to Mochi</h1>${body}</body></html>`;
  return new Response(html, { status, headers });
}

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

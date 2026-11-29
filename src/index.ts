import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { authHandler } from "./auth";
import { Mochi } from "./mochi";
import { createServer } from "./server";

const YEAR = 365 * 24 * 60 * 60;

const mcpHandler = createMcpHandler(() => createServer(new Mochi(env.MOCHI_API_KEY)), {
  // Every request reaching this handler already carries a valid bearer token
  // (checked by OAuthProvider), so browser Origin checks add nothing here.
  allowedOriginHostnames: "*",
});

// OAuthProvider binds tokens to the resource URL, `<origin>/mcp`. It is derived
// from the request so no URL has to be configured; one provider per origin.
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: {
        fetch: (request, env, ctx) => mcpHandler(request, env, ctx),
      },
      defaultHandler: authHandler,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      accessTokenTTL: 60 * 60,
      // Refresh tokens last a year and the year restarts on every refresh.
      refreshTokenTTL: YEAR,
      refreshTokenIdleTTL: YEAR,
      // Registered clients (claude.ai, Grok) never expire.
      clientRegistrationTTL: undefined,
      resourceMetadata: { resource: `${origin}/mcp`, resource_name: "Mochi" },
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/oauth-protected-resource") return protectedResourceMetadata(url);
    return providerFor(url.origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

// OAuthProvider serves RFC 9728 metadata at /.well-known/oauth-protected-resource/mcp
// (and points its 401 challenge there). Some clients only try the root path.
function protectedResourceMetadata(url: URL): Response {
  return Response.json(
    {
      resource: `${url.origin}/mcp`,
      authorization_servers: [url.origin],
      bearer_methods_supported: ["header"],
      resource_name: "Mochi",
    },
    { headers: { "Access-Control-Allow-Origin": "*" } },
  );
}

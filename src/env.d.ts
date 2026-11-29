import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

// OAuthProvider injects its helpers into the default (auth) handler's env.
declare global {
  interface Env {
    OAUTH_PROVIDER: OAuthHelpers;
  }
  namespace Cloudflare {
    interface Env {
      OAUTH_PROVIDER: OAuthHelpers;
    }
  }
}

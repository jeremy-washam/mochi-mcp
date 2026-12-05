# Mochi MCP server

A small, single-user [MCP](https://modelcontextprotocol.io) server on Cloudflare Workers. It lets Claude and other AI apps that support remote MCP connectors (with OAuth) create, search, edit and delete cards and decks in your [Mochi](https://mochi.cards) account.

- Endpoint: `https://<worker>.workers.dev/mcp` (Streamable HTTP).
- OAuth 2.1 in front of `/mcp`: dynamic client registration, PKCE S256, public clients, refresh tokens that last a year (and the year restarts on every refresh). The consent page asks for your password (`AUTH_PASSWORD`).
- Your Mochi API key is a Worker secret. It is never shown or sent to the AI client.
- Tools: `list_decks`, `create_deck`, `update_deck`, `delete_deck`, `create_cards`, `search_cards`, `get_card`, `update_card`, `delete_card`.
- Deletes are permanent (Mochi's API can't move cards to Mochi's trash) and need `confirm: true`; `delete_deck` only deletes empty decks.
- Math written as `\(..\)` / `\[..\]` is rewritten to the `$` / `$$` KaTeX form Mochi displays.
- To change what the AI is told about each tool, edit `src/descriptions.ts`.

See `DESIGN.md` for the design notes.

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Worker entry: OAuth provider wrapped around the MCP handler |
| `src/auth.ts` | `/authorize` consent page (password check) |
| `src/server.ts` | The nine MCP tools |
| `src/mochi.ts` | Mochi API client (one request at a time, retries 429) |
| `src/math.ts` | Rewrites `\(..\)` / `\[..\]` math to `$` / `$$` |
| `src/descriptions.ts` | Tool descriptions and server instructions |

## Setup (you do these steps yourself)

Requires Node 20+, a free Cloudflare account, and Mochi Pro (for an API key: Mochi → Account Settings → API Keys).

```sh
git clone https://github.com/jeremy-washam/mochi-mcp.git
cd mochi-mcp
npm install

# 1. Log in to Cloudflare
npx wrangler login

# 2. Create the KV namespace for OAuth state, then paste the printed id
#    into wrangler.jsonc as the OAUTH_KV "id" (replacing the one there,
#    which belongs to another account)
npx wrangler kv namespace create OAUTH_KV

# 3. Set the secrets
npx wrangler secret put MOCHI_API_KEY    # your Mochi API key
npx wrangler secret put AUTH_PASSWORD    # a long password for the consent page

# 4. Deploy
npx wrangler deploy
```

If you run `secret put` before the first deploy, wrangler asks whether to create the Worker: say yes.

`wrangler deploy` prints the Worker URL, for example `https://mochi-mcp.<your-subdomain>.workers.dev`. Your MCP URL is that URL plus `/mcp`.

The OAuth resource URL is taken from the request's origin, so you don't have to configure it. If you later move the Worker to another domain, reconnect your clients.

## Connect to claude.ai

1. Settings → Connectors → **Add custom connector**.
2. Name: `Mochi`. URL: `https://<worker>.workers.dev/mcp`. Leave the OAuth client fields empty.
3. Click **Connect**. On the "Connect to Mochi" page, enter your `AUTH_PASSWORD` and click **Allow**.
4. The connector then works on the Claude mobile apps too.

## Connect to other apps

Any app that supports remote MCP servers with OAuth sign-in works the same way:

1. Add a custom connector (often under Settings → Connectors) with URL `https://<worker>.workers.dev/mcp`.
2. Sign in on the "Connect to Mochi" page with your `AUTH_PASSWORD`. If the page opens in a pop-up, allow pop-ups for that app's site.
3. Check that the connector lists the nine tools. If it shows none, remove it and add it again.

## Auto-deploy (optional)

To deploy on every push instead of running `wrangler deploy`: Cloudflare dashboard → Workers & Pages → your worker → Settings → Builds → Connect your GitHub fork. Leave the build command empty (or `npx tsc --noEmit`) and keep `npx wrangler deploy` as the deploy command. The GitHub Action in `.github/workflows/test.yml` runs the typecheck and tests on each push.

Apps cache the tool list: after adding a tool or changing a description, reconnect the connector to see it.

## Local development

```sh
cp .dev.vars.example .dev.vars   # then fill in real values
npm run dev                      # http://localhost:8787/mcp
npm test                         # vitest in the Workers runtime; Mochi is mocked
npm run typecheck
```

`wrangler dev` needs no Cloudflare login. Note that with a real `MOCHI_API_KEY` in `.dev.vars`, tool calls made locally change your real Mochi account.

## Notes

- Wrong passwords: after 10 failures from one IP address, the consent page refuses for 15 minutes.
- Mochi allows one request at a time per account. The server queues calls and retries rate-limited (429) responses a few times.
- `search_cards` pages through cards (100 per request) and stops after 4,000 cards. Pass `deck_id` to search a large account.
- Registered OAuth clients never expire, so connectors keep working. To disconnect all clients, delete the keys in the `OAUTH_KV` namespace.

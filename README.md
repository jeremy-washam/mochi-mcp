# Mochi MCP server

A small, single-user [MCP](https://modelcontextprotocol.io) server on Cloudflare Workers. It lets Claude (claude.ai web and mobile) and Grok (grok.com and mobile) create, search, edit and trash cards in your [Mochi](https://mochi.cards) account.

- Endpoint: `https://<worker>.workers.dev/mcp` (Streamable HTTP).
- OAuth 2.1 in front of `/mcp`: dynamic client registration, PKCE S256, public clients, refresh tokens that last a year (and the year restarts on every refresh). The consent page asks for your password (`AUTH_PASSWORD`).
- Your Mochi API key is a Worker secret. It is never shown or sent to the AI client.
- Tools: `list_decks`, `create_deck`, `create_cards`, `search_cards`, `get_card`, `update_card`, `delete_card` (moves the card to the trash).
- To change what the AI is told about each tool, edit `src/descriptions.ts`.

See `DESIGN.md` for the design notes.

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Worker entry: OAuth provider wrapped around the MCP handler |
| `src/auth.ts` | `/authorize` consent page (password check) |
| `src/server.ts` | The seven MCP tools |
| `src/mochi.ts` | Mochi API client (one request at a time, retries 429) |
| `src/math.ts` | Rewrites `\(..\)` / `\[..\]` math to `$` / `$$` |
| `src/descriptions.ts` | Tool descriptions and server instructions |

## Setup (you do these steps yourself)

Requires Node 20+ and a Cloudflare account. Get a Mochi API key from Mochi (Settings → Account, Pro plan).

```sh
npm install

# 1. Log in to Cloudflare
npx wrangler login

# 2. Create the KV namespace for OAuth state, then paste the printed id
#    into wrangler.jsonc (replace REPLACE_WITH_OAUTH_KV_NAMESPACE_ID)
npx wrangler kv namespace create OAUTH_KV

# 3. Set the secrets
npx wrangler secret put MOCHI_API_KEY    # your Mochi API key
npx wrangler secret put AUTH_PASSWORD    # a long password for the consent page

# 4. Deploy
npx wrangler deploy
```

`wrangler deploy` prints the Worker URL, for example `https://mochi-mcp.<your-subdomain>.workers.dev`. Your MCP URL is that URL plus `/mcp`.

The OAuth resource URL is taken from the request's origin, so you don't have to configure it. If you later move the Worker to another domain, reconnect your clients.

## Connect to claude.ai

1. Settings → Connectors → **Add custom connector**.
2. Name: `Mochi`. URL: `https://<worker>.workers.dev/mcp`. Leave the OAuth client fields empty.
3. Click **Connect**. On the "Connect to Mochi" page, enter your `AUTH_PASSWORD` and click **Allow**.
4. The connector then works on the Claude mobile apps too.

## Connect to grok.com

1. Allow pop-ups for grok.com in your browser, because the sign-in page opens in a pop-up.
2. Settings → Connectors → add a custom connector with URL `https://<worker>.workers.dev/mcp`.
3. Sign in on the "Connect to Mochi" page with your `AUTH_PASSWORD`.
4. Check that the connector lists the seven tools. If it shows none, remove it and add it again.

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

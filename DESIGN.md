# Mochi MCP server — design notes

Remote MCP server that lets Claude (claude.ai web + mobile) and Grok (grok.com + mobile) save and edit cards in a Mochi account. ChatGPT is out of scope for now (existing ChatGPT Sites version covers it).

## Core workflows

1. **Create a card:** list decks → pick an existing deck (or create one if nothing fits) → save card(s).
2. **Update / delete a card:** search for the card → edit or trash it.

## Tools

| Tool | Purpose |
|---|---|
| `list_decks` | All decks (id, name, parent) |
| `create_deck` | New deck: name, optional parent |
| `update_deck` | Rename a deck or move it (nest or un-nest) |
| `delete_deck` | Permanent delete of an empty deck (no cards, no sub-decks); requires `confirm: true` |
| `create_cards` | One or more cards: front, back, deck. Server joins sides with `---`. |
| `search_cards` | Text match, optionally within one deck (server pages through `GET /cards`, Mochi has no search endpoint) |
| `get_card` | One card in full |
| `update_card` | Change text or deck |
| `delete_card` | Permanent delete (`DELETE /cards/:id`; the API rejects `trashed?`); requires `confirm: true` |

Out of scope: duplicate checking, review/quiz, templates, attachments, deck settings, deck delete.

## Server behavior

- **Math auto-fix** (in `create_cards` and `update_card`): rewrite `\(...\)` → `$...$` and `\[...\]` → `$$...$$` (display form with `$$` on its own lines). Skip fenced code blocks and inline code.
- **Rate limit:** Mochi allows one concurrent request per account; serialize requests and retry on 429 with backoff.
- Always return text content; set tool annotations (readOnly / destructive).

## Hosting and auth

- Cloudflare Workers, Streamable HTTP at `/mcp`, `agents` McpAgent + `@cloudflare/workers-oauth-provider`.
- `/mcp` fully behind OAuth: unauthenticated requests (including `initialize`) get 401 with `WWW-Authenticate: Bearer resource_metadata=...`. Otherwise Grok stores the connector as no-auth and shows no tools.
- DCR, PKCE S256, public clients, long-lived refresh tokens. No strict redirect allowlist (or allow `https://grok.com/connectors-oauth-exchange-code/`, `https://grok.com/connectors/oauth/callback`, `https://claude.ai/api/mcp/auth_callback`).
- Single-user consent page gating a stored Mochi API key.

## Tool description guidance (create_cards, ~300 words)

- **Card format:** rich back sides — direct answer first, then equations (KaTeX), examples, etymology, mnemonics, related info. No rules that shrink cards (Matuschak-style guidance rejected). Final text lives in `src/descriptions.ts`.
- **Formatting:** see draft below.
- **Auto-save vs. confirm:** save immediately when the set of cards is clear from context and each is a simple term (e.g. vocab, even from a bare "Mochi"); draft first when the model would have to choose the number or scope of cards, or the cards are complex.
- **Vocab fronts:** "What does **X** mean?" with the word in bold.
- **Deck choice:** call `list_decks` first, prefer an existing deck, create a new one only when nothing fits and say so.
- **After saving:** name the deck; if saved without a draft, show each card's full front and back; if the draft was already shown, one line.
- **Batching:** send multiple cards in one `create_cards` call.
- **Tags:** none. Tools take no tags input.
- **Reverse review:** never set `review-reverse?`; vocab and all other cards are front-to-back only. Not exposed as a tool input.

Other tools: one or two sentences each. `update_card`/`delete_card`: search first, ask if several match, change only what was asked, always confirm deletes. `search_cards`: exact text match; retry with shorter or different terms.

### Draft formatting section

> **Formatting.** `front` and `back` are Mochi Markdown. Supported: `**bold**`, `_italic_`, `==highlight==`, `~~strike~~`, lists, `>` quotes, `` `code` ``, fenced code with a language, `[text](url)`, footnotes.
> **Math is KaTeX, not LaTeX.** Inline: `$E = mc^2$`. Display: `$$` on its own line, the formula, `$$` on its own line. Never use `\(...\)` or `\[...\]`. Use `aligned`, `cases` or `pmatrix` inside `$$`, never `align` or `equation`. Write money as "USD 5", not "$5".
> **Never** put a line containing only `---` inside a side, because it splits the card. Use `----` for a divider.
> **Cloze:** `{{1::Paris}} is the capital of {{2::France}}` makes one review per number.
> Avoid raw HTML, because Markdown inside HTML tags doesn't display.

## Open questions

- Verify with a test card: tables, `\$`, underscores inside math.

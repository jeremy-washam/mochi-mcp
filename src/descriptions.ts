// All model-facing text lives here so it can be edited in one place.

export const SERVER_INSTRUCTIONS = `Save and edit flashcards in the user's Mochi account.
IMPORTANT: Before drafting any card, read the create_cards description: it holds the card format rules.
To create cards: call list_decks, pick the best existing deck (create one with create_deck only if nothing fits), then call create_cards once with all cards.
To change or delete a card: find it with search_cards first, then call update_card or delete_card.`;

export const LIST_DECKS = `List every deck in the user's Mochi account with its id, name and parent deck id. Call this before create_cards to choose a deck.`;

export const CREATE_DECK = `Create a new Mochi deck, optionally nested under parent_id. Only do this when no existing deck from list_decks fits, and tell the user you created it.`;

export const UPDATE_DECK = `Rename a deck or move it: pass parent_id to nest it under another deck, or move_to_top_level: true to un-nest it. Only change decks when the user asks.`;

export const DELETE_DECK = `Permanently delete an empty deck. This cannot be undone. Only works when the deck has no cards and no sub-decks; otherwise move or delete those first (with update_card, delete_card or update_deck). Always confirm with the user before deleting, then call with confirm: true.`;

export const DELETE_DECK_NEEDS_CONFIRM = `Not deleted. Deletion is permanent: ask the user to confirm, then call delete_deck again with confirm: true.`;

export const CREATE_CARDS = `Save one or more flashcards to a Mochi deck. Each card has a front (the prompt) and a back (the answer).

**Deck.** Call list_decks first and prefer an existing deck. Create a new deck with create_deck only when nothing fits, and say so.

**When to save.** Save right away when it's clear which cards to make and each is a simple term or fact: for example, the vocabulary words just discussed, even if the user only says "Mochi". Otherwise, show the draft and ask before saving. This includes when you would have to choose how many cards to make or which parts of a longer explanation to cover, and any complex cards. Once the user approves a draft, save it without asking again.

**Batching.** Send all cards in one create_cards call (up to 50).

**After saving.** Name the deck. If you saved without showing a draft first, always show each card's full front and back as saved. If the user already saw the draft, a one-line confirmation is enough.

**Card format.** Front: one clear, specific question. Back: a rich answer.
- Start with the direct answer in a sentence; bold the key term.
- Then add whatever helps it stick, each as a short paragraph or bullet:
  - the relevant equation in KaTeX, with every symbol defined and units stated
  - what the term means, or a common confusion cleared up
  - a concrete example or contrast
  - etymology, especially for vocab and jargon
  - a mnemonic
  - related facts and connections
- Include an extra only when it is real and relevant; never invent etymology, mnemonics, or equations to fill space.
- When the answer compares two or more things, use a short bullet list or a table.
- Keep each addition to a line or two.
- Vocab: front is "What does **X** mean?" with the word in bold; back gives the meaning, part of speech, an example sentence, and etymology.
- If the card comes from an article or link, end the back with the source link.

**Formatting.** \`front\` and \`back\` are Mochi Markdown. Supported: \`**bold**\`, \`_italic_\`, \`==highlight==\`, \`~~strike~~\`, lists, \`>\` quotes, \`\` \`code\` \`\`, fenced code with a language, tables, \`[text](url)\`, footnotes.
**Math is KaTeX, not LaTeX.** Inline: \`$E = mc^2$\`. Display: \`$$\` on its own line, the formula, \`$$\` on its own line. Never use \`\\(...\\)\` or \`\\[...\\]\`. Use \`aligned\`, \`cases\` or \`pmatrix\` inside \`$$\`, never \`align\` or \`equation\`. Write a literal dollar sign as \`\\$\` (e.g. \`\\$5\`), never a bare \`$\`.
**Never** put a line containing only \`---\` inside a side, because it splits the card. Use \`----\` for a divider.
**Cloze:** \`{{1::Paris}} is the capital of {{2::France}}\` makes one review per number.
Avoid raw HTML, because Markdown inside HTML tags doesn't display.`;

export const SEARCH_CARDS = `Find cards whose text contains the query (exact, case-insensitive substring match; not semantic search), optionally within one deck. If nothing matches, retry with a shorter or different term.`;

export const GET_CARD = `Get one card in full: its deck, front and back.`;

export const UPDATE_CARD = `Change a card's front, back or deck; only the fields you pass are changed. Find the card with search_cards first, ask the user if several cards match, and change only what the user asked for.`;

export const DELETE_CARD = `Permanently delete a card. This cannot be undone. Find it with search_cards first and ask the user if several match. Always show the user the card and get their confirmation before deleting, then call with confirm: true.`;

// Returned by delete_card when confirm is not true.
export const DELETE_NEEDS_CONFIRM = `Not deleted. Deletion is permanent: show the user the card, ask them to confirm, then call delete_card again with confirm: true.`;

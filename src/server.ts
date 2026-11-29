import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import * as text from "./descriptions";
import { fixMath } from "./math";
import { joinSides, Mochi, splitSides, type MochiCard } from "./mochi";

// Workers allow a limited number of subrequests per invocation; cap search paging.
const MAX_SEARCH_PAGES = 40;
const SNIPPET_LENGTH = 300;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (t: string): ToolResult => ({ content: [{ type: "text", text: t }] });
const fail = (t: string): ToolResult => ({ content: [{ type: "text", text: t }], isError: true });

/** Runs a tool body and turns thrown errors into a text error result. */
function safe<A>(fn: (args: A) => Promise<string>) {
  return async (args: A): Promise<ToolResult> => {
    try {
      return ok(await fn(args));
    } catch (err) {
      return fail(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
}

const truncate = (s: string, n = SNIPPET_LENGTH) => (s.length > n ? s.slice(0, n) + "…" : s);

export function createServer(mochi: Mochi): McpServer {
  const server = new McpServer(
    { name: "mochi", version: "0.1.0" },
    { instructions: text.SERVER_INSTRUCTIONS },
  );

  const deckNames = async () =>
    new Map((await mochi.listDecks()).map((d) => [d.id, d.name] as const));

  server.registerTool(
    "list_decks",
    {
      description: text.LIST_DECKS,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safe(async () => {
      const decks = await mochi.listDecks();
      if (!decks.length) return "No decks.";
      return decks
        .map((d) => `- ${d.name} (id: ${d.id}${d["parent-id"] ? `, parent_id: ${d["parent-id"]}` : ""})`)
        .join("\n");
    }),
  );

  server.registerTool(
    "create_deck",
    {
      description: text.CREATE_DECK,
      inputSchema: z.object({
        name: z.string().min(1).describe("Deck name"),
        parent_id: z.string().optional().describe("Id of the parent deck, to nest this deck"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    safe(async ({ name, parent_id }) => {
      const deck = await mochi.createDeck(name, parent_id);
      return `Created deck "${deck.name ?? name}" (id: ${deck.id}).`;
    }),
  );

  server.registerTool(
    "delete_deck",
    {
      description: text.DELETE_DECK,
      inputSchema: z.object({
        deck_id: z.string().min(1).describe("Id of the deck to delete"),
        confirm: z.boolean().describe("Must be true, after the user has confirmed the deletion"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    safe(async ({ deck_id, confirm }) => {
      if (confirm !== true) return text.DELETE_DECK_NEEDS_CONFIRM;
      const decks = await mochi.listDecks();
      const deck = decks.find((d) => d.id === deck_id);
      if (!deck) return `No deck with id ${deck_id}.`;
      const subDecks = decks.filter((d) => d["parent-id"] === deck_id);
      let cardCount = 0;
      for await (const docs of mochi.cardPages(deck_id, 1)) cardCount += docs.filter((c) => !c["trashed?"]).length;
      if (subDecks.length || cardCount) {
        const parts = [
          cardCount && `${cardCount >= 100 ? "100+" : cardCount} card(s)`,
          subDecks.length && `${subDecks.length} sub-deck(s): ${subDecks.map((d) => d.name).join(", ")}`,
        ].filter(Boolean);
        return `Not deleted: "${deck.name}" still has ${parts.join(" and ")}. Move or delete them first, or delete the deck in the Mochi app.`;
      }
      await mochi.deleteDeck(deck_id);
      return `Permanently deleted deck "${deck.name}".`;
    }),
  );

  server.registerTool(
    "update_deck",
    {
      description: text.UPDATE_DECK,
      inputSchema: z.object({
        deck_id: z.string().min(1).describe("Id of the deck to change"),
        name: z.string().min(1).optional().describe("New name; omit to keep it"),
        parent_id: z.string().optional().describe("Nest the deck under this deck"),
        move_to_top_level: z.boolean().optional().describe("true to make it a top-level deck"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safe(async ({ deck_id, name, parent_id, move_to_top_level }) => {
      if (parent_id && move_to_top_level) return "Pass either parent_id or move_to_top_level, not both.";
      if (!name && !parent_id && !move_to_top_level) return "Nothing to change.";
      const parentId = move_to_top_level ? null : parent_id;
      const deck = await mochi.updateDeck(deck_id, { name, parentId });
      const where = move_to_top_level ? " to the top level" : parent_id ? ` under ${parent_id}` : "";
      return `Updated deck "${deck.name ?? name ?? deck_id}" (id: ${deck_id})${where}.`;
    }),
  );

  server.registerTool(
    "create_cards",
    {
      description: text.CREATE_CARDS,
      inputSchema: z.object({
        deck_id: z.string().min(1).describe("Id of the deck to add the cards to (from list_decks)"),
        cards: z
          .array(
            z.object({
              front: z.string().min(1).describe("Front of the card (prompt), Mochi Markdown"),
              back: z.string().describe("Back of the card (answer), Mochi Markdown"),
            }),
          )
          .min(1)
          .max(50)
          .describe("Cards to create, 1 to 50"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    safe(async ({ deck_id, cards }) => {
      const lines: string[] = [];
      let created = 0;
      for (const [i, card] of cards.entries()) {
        const front = fixMath(card.front);
        try {
          const saved = await mochi.createCard(deck_id, joinSides(front, fixMath(card.back)));
          created++;
          lines.push(`${i + 1}. created (id: ${saved.id}): ${truncate(front, 100)}`);
        } catch (err) {
          lines.push(`${i + 1}. FAILED: ${truncate(front, 100)}: ${err instanceof Error ? err.message : err}`);
        }
      }
      return `Created ${created} of ${cards.length} cards in deck ${deck_id}.\n${lines.join("\n")}`;
    }),
  );

  server.registerTool(
    "search_cards",
    {
      description: text.SEARCH_CARDS,
      inputSchema: z.object({
        query: z.string().min(1).describe("Text to look for (case-insensitive substring)"),
        deck_id: z.string().optional().describe("Only search this deck"),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum results (default 20)"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safe(async ({ query, deck_id, limit = 20 }) => {
      const needle = query.toLowerCase();
      const matches: MochiCard[] = [];
      let pages = 0;
      for await (const docs of mochi.cardPages(deck_id, MAX_SEARCH_PAGES)) {
        pages++;
        for (const card of docs) {
          if (card["trashed?"]) continue;
          if ((card.content ?? "").toLowerCase().includes(needle)) matches.push(card);
          if (matches.length >= limit) break;
        }
        if (matches.length >= limit) break;
      }
      const capped = pages >= MAX_SEARCH_PAGES && matches.length < limit
        ? `\n(Stopped after ${MAX_SEARCH_PAGES * 100} cards; narrow the search with deck_id.)`
        : "";
      if (!matches.length) return `No cards contain "${query}".${capped}`;
      const names = await deckNames();
      const body = matches
        .map((card) => {
          const { front, back } = splitSides(card.content ?? "");
          const deck = names.get(card["deck-id"]) ?? card["deck-id"];
          return `id: ${card.id}\ndeck: ${deck} (${card["deck-id"]})\nfront: ${truncate(front)}\nback: ${truncate(back)}`;
        })
        .join("\n\n");
      return `${matches.length} match(es):\n\n${body}${capped}`;
    }),
  );

  server.registerTool(
    "get_card",
    {
      description: text.GET_CARD,
      inputSchema: z.object({ card_id: z.string().min(1).describe("Card id") }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safe(async ({ card_id }) => {
      const card = await mochi.getCard(card_id);
      const { front, back } = splitSides(card.content ?? "");
      const deck = (await deckNames()).get(card["deck-id"]) ?? card["deck-id"];
      const trashed = card["trashed?"] ? "\n(in trash)" : "";
      return `id: ${card.id}\ndeck: ${deck} (${card["deck-id"]})${trashed}\n\nfront:\n${front}\n\nback:\n${back}`;
    }),
  );

  server.registerTool(
    "update_card",
    {
      description: text.UPDATE_CARD,
      inputSchema: z.object({
        card_id: z.string().min(1).describe("Card id"),
        front: z.string().optional().describe("New front; omit to keep the current one"),
        back: z.string().optional().describe("New back; omit to keep the current one"),
        deck_id: z.string().optional().describe("Move the card to this deck; omit to keep it where it is"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safe(async ({ card_id, front, back, deck_id }) => {
      if (front === undefined && back === undefined && deck_id === undefined) {
        return "Nothing to change: pass front, back or deck_id.";
      }
      let content: string | undefined;
      if (front !== undefined || back !== undefined) {
        const current = splitSides((await mochi.getCard(card_id)).content ?? "");
        content = joinSides(
          front !== undefined ? fixMath(front) : current.front,
          back !== undefined ? fixMath(back) : current.back,
        );
      }
      await mochi.updateCard(card_id, { content, deckId: deck_id });
      const changed = [front !== undefined && "front", back !== undefined && "back", deck_id !== undefined && "deck"]
        .filter(Boolean)
        .join(", ");
      return `Updated card ${card_id} (${changed}).`;
    }),
  );

  server.registerTool(
    "delete_card",
    {
      description: text.DELETE_CARD,
      inputSchema: z.object({
        card_id: z.string().min(1).describe("Card id"),
        confirm: z.boolean().describe("Must be true, after the user has confirmed the deletion"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    safe(async ({ card_id, confirm }) => {
      if (confirm !== true) return text.DELETE_NEEDS_CONFIRM;
      await mochi.deleteCard(card_id);
      return `Permanently deleted card ${card_id}.`;
    }),
  );

  return server;
}

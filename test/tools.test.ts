import { createMcpHandler } from "agents/mcp/server";
import { beforeEach, describe, expect, it } from "vitest";
import { DELETE_NEEDS_CONFIRM } from "../src/descriptions";
import { Mochi } from "../src/mochi";
import { createServer } from "../src/server";
import { rpcRequest, rpcResult } from "./helpers";

// In-memory stand-in for the Mochi API.
type Card = { id: string; content: string; "deck-id": string; "trashed?"?: string };
let decks: { id: string; name: string; "parent-id"?: string; "trashed?"?: string }[];
let cards: Card[];
let posts: { path: string; body: any }[];
let deletes: string[] = [];
let failContent: string | undefined;

async function fakeMochi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const path = url.pathname.replace("/api", "");
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  if (init?.method === "POST") posts.push({ path, body });
  if (init?.method === "DELETE") {
    deletes.push(path);
    return new Response(null, { status: 200 });
  }
  const page = <T>(all: T[]) => {
    const start = Number(url.searchParams.get("bookmark") ?? 0);
    // Honour ?limit= like Mochi does; without it, use tiny pages to exercise paging.
    const size = Number(url.searchParams.get("limit") ?? 2);
    const docs = all.slice(start, start + size);
    return Response.json({ bookmark: String(start + docs.length), docs });
  };
  if (path === "/decks/" && init?.method !== "POST") return page(decks);
  if (path === "/decks/") {
    const deck = { id: `deck${decks.length + 1}`, ...body };
    decks.push(deck);
    return Response.json(deck);
  }
  if (path === "/cards/" && init?.method !== "POST") {
    const deckId = url.searchParams.get("deck-id");
    return page(cards.filter((c) => !deckId || c["deck-id"] === deckId));
  }
  if (path === "/cards/") {
    if (body.content === failContent) return new Response("bad", { status: 400 });
    const card = { id: `card${cards.length + 1}`, ...body };
    cards.push(card);
    return Response.json(card);
  }
  const deck = decks.find((d) => path === `/decks/${d.id}`);
  if (deck && init?.method === "POST") {
    Object.assign(deck, body);
    return Response.json(deck);
  }
  const card = cards.find((c) => path === `/cards/${c.id}`);
  if (!card) return new Response("not found", { status: 404 });
  if (init?.method === "POST") Object.assign(card, body);
  return Response.json(card);
}

const handler = createMcpHandler(() => createServer(new Mochi("k", { fetch: fakeMochi })), {
  allowedOriginHostnames: "*",
});

let nextId = 1;
async function call(name: string, args: Record<string, unknown> = {}) {
  const res = await handler.fetch(
    rpcRequest("http://localhost/mcp", { jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }),
  );
  const msg = await rpcResult(res);
  if (msg.error) throw new Error(JSON.stringify(msg.error));
  return { text: msg.result.content.map((c: any) => c.text).join("\n") as string, isError: !!msg.result.isError };
}

beforeEach(() => {
  decks = [
    { id: "d1", name: "Spanish" },
    { id: "d2", name: "Physics" },
    { id: "d3", name: "Verbs", "parent-id": "d1" },
    { id: "d4", name: "Old", "trashed?": "2024-01-01" },
  ];
  cards = [
    { id: "c1", content: "el perro\n---\nthe dog", "deck-id": "d1" },
    { id: "c2", content: "el gato\n---\nthe cat", "deck-id": "d1" },
    { id: "c3", content: "Speed of light?\n---\n$c$", "deck-id": "d2" },
    { id: "c4", content: "la perra\n---\nthe female dog", "deck-id": "d1", "trashed?": "2025-01-01" },
    { id: "c5", content: "Perro caliente\n---\nhot dog", "deck-id": "d3" },
  ];
  posts = [];
  deletes = [];
  failContent = undefined;
});

describe("tools", () => {
  it("lists exactly the seven tools with annotations", async () => {
    const res = await handler.fetch(rpcRequest("http://localhost/mcp", { jsonrpc: "2.0", id: 99, method: "tools/list" }));
    const tools = (await rpcResult(res)).result.tools;
    expect(tools.map((t: any) => t.name).sort()).toEqual(
      ["create_cards", "create_deck", "delete_card", "delete_deck", "get_card", "list_decks", "search_cards", "update_card", "update_deck"],
    );
    const byName = Object.fromEntries(tools.map((t: any) => [t.name, t]));
    expect(byName.list_decks.annotations.readOnlyHint).toBe(true);
    expect(byName.search_cards.annotations.readOnlyHint).toBe(true);
    expect(byName.delete_card.annotations.destructiveHint).toBe(true);
    expect(byName.create_cards.annotations.readOnlyHint).toBe(false);
    expect(JSON.stringify(tools)).not.toMatch(/oneOf|anyOf/);
  });

  it("list_decks pages through all decks and hides trashed ones", async () => {
    const { text } = await call("list_decks");
    expect(text).toContain("Spanish (id: d1)");
    expect(text).toContain("Verbs (id: d3, parent_id: d1)");
    expect(text).not.toContain("Old");
  });

  it("delete_deck needs confirm and refuses non-empty decks", async () => {
    expect((await call("delete_deck", { deck_id: "d2", confirm: false })).text).toMatch(/Not deleted/);
    const withCards = await call("delete_deck", { deck_id: "d2", confirm: true });
    expect(withCards.text).toMatch(/still has 1 card/);
    const withSub = await call("delete_deck", { deck_id: "d1", confirm: true });
    expect(withSub.text).toMatch(/sub-deck\(s\): Verbs/);
    expect(deletes).toHaveLength(0);
  });

  it("delete_deck deletes an empty deck", async () => {
    decks.push({ id: "d9", name: "Empty" });
    const { text } = await call("delete_deck", { deck_id: "d9", confirm: true });
    expect(text).toContain('Permanently deleted deck "Empty"');
    expect(deletes).toEqual(["/decks/d9"]);
  });

  it("update_deck renames, nests, and moves to top level", async () => {
    const id = decks[0].id;
    await call("update_deck", { deck_id: id, name: "Renamed", parent_id: "p1" });
    expect(posts.at(-1)).toEqual({ path: `/decks/${id}`, body: { name: "Renamed", "parent-id": "p1" } });
    await call("update_deck", { deck_id: id, move_to_top_level: true });
    expect(posts.at(-1)).toEqual({ path: `/decks/${id}`, body: { "parent-id": null } });
    expect((await call("update_deck", { deck_id: id })).text).toMatch(/Nothing to change/);
  });

  it("create_deck passes the parent id", async () => {
    const { text } = await call("create_deck", { name: "Nouns", parent_id: "d1" });
    expect(text).toContain("Nouns");
    expect(posts[0]).toEqual({ path: "/decks/", body: { name: "Nouns", "parent-id": "d1" } });
  });

  it("create_cards joins sides, fixes math and reports each card", async () => {
    failContent = "bad\n---\nx";
    const { text } = await call("create_cards", {
      deck_id: "d2",
      cards: [
        { front: String.raw`What is \(F\)?`, back: String.raw`\[F = ma\]` },
        { front: "bad", back: "x" },
        { front: "Unit of force?", back: "newton" },
      ],
    });
    expect(text).toMatch(/Created 2 of 3 cards/);
    expect(text).toMatch(/1\. created \(id: card6\)/);
    expect(text).toMatch(/2\. FAILED: bad/);
    expect(text).toMatch(/3\. created \(id: card7\)/);
    expect(posts[0].body).toEqual({ content: "What is $F$?\n---\n$$\nF = ma\n$$", "deck-id": "d2" });
    expect(JSON.stringify(posts)).not.toMatch(/review-reverse|tags|template|attachments/);
  });

  it("create_cards rejects an empty batch", async () => {
    const res = await call("create_cards", { deck_id: "d1", cards: [] });
    expect(res.isError).toBe(true);
  });

  it("search_cards matches case-insensitively across decks and skips trashed cards", async () => {
    const { text } = await call("search_cards", { query: "PERR" });
    expect(text).toContain("id: c1");
    expect(text).toContain("id: c5");
    expect(text).toContain("deck: Verbs (d3)");
    expect(text).toContain("front: el perro\nback: the dog");
    expect(text).not.toContain("c4");
  });

  it("search_cards can be limited to one deck and a result count", async () => {
    const inDeck = await call("search_cards", { query: "perr", deck_id: "d3" });
    expect(inDeck.text).toContain("c5");
    expect(inDeck.text).not.toContain("c1");
    const limited = await call("search_cards", { query: "the", limit: 1 });
    expect(limited.text).toMatch(/^1 match/);
  });

  it("search_cards truncates long text and says when nothing matches", async () => {
    cards.push({ id: "long", content: `${"x".repeat(1000)}\n---\nb`, "deck-id": "d1" });
    expect((await call("search_cards", { query: "xxx" })).text).toContain("x".repeat(300) + "…");
    expect((await call("search_cards", { query: "zebra" })).text).toMatch(/No cards contain/);
  });

  it("get_card returns front and back", async () => {
    const { text } = await call("get_card", { card_id: "c3" });
    expect(text).toContain("deck: Physics (d2)");
    expect(text).toContain("front:\nSpeed of light?\n\nback:\n$c$");
  });

  it("get_card reports a missing card as an error", async () => {
    const res = await call("get_card", { card_id: "nope" });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/404/);
  });

  it("update_card changes only the given side", async () => {
    await call("update_card", { card_id: "c1", back: String.raw`the dog \(d\)` });
    expect(posts[0]).toEqual({ path: "/cards/c1", body: { content: "el perro\n---\nthe dog $d$" } });
  });

  it("update_card can move a card without touching its content", async () => {
    await call("update_card", { card_id: "c1", deck_id: "d2" });
    expect(posts[0]).toEqual({ path: "/cards/c1", body: { "deck-id": "d2" } });
  });

  it("delete_card does nothing without confirm: true", async () => {
    const { text } = await call("delete_card", { card_id: "c1", confirm: false });
    expect(text).toBe(DELETE_NEEDS_CONFIRM);
    expect(posts).toHaveLength(0);
    expect(deletes).toHaveLength(0);
  });

  it("delete_card permanently deletes with DELETE when confirmed", async () => {
    const { text, isError } = await call("delete_card", { card_id: "c1", confirm: true });
    expect(isError).toBe(false);
    expect(text).toContain("Permanently deleted");
    expect(deletes).toEqual(["/cards/c1"]);
    expect(posts).toHaveLength(0);
  });
});

import { describe, expect, it } from "vitest";
import { joinSides, Mochi, splitSides } from "../src/mochi";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const noSleep = async () => {};

describe("card sides", () => {
  it("joins with ---", () => {
    expect(joinSides("Q", "A")).toBe("Q\n---\nA");
  });

  it("splits on the first line that is exactly ---", () => {
    expect(splitSides("Q\n---\nA")).toEqual({ front: "Q", back: "A" });
    expect(splitSides("Q ---\n----\nstill front\n---\nA\n---\nmore")).toEqual({
      front: "Q ---\n----\nstill front",
      back: "A\n---\nmore",
    });
    expect(splitSides("only front")).toEqual({ front: "only front", back: "" });
  });
});

describe("Mochi client", () => {
  it("sends basic auth with the key as username and an empty password", async () => {
    let auth = "";
    const mochi = new Mochi("k3y", {
      fetch: async (_url, init) => {
        auth = new Headers(init?.headers).get("Authorization") ?? "";
        return json({ docs: [] });
      },
    });
    await mochi.listDecks();
    expect(auth).toBe("Basic " + btoa("k3y:"));
  });

  it("pages decks with bookmarks and drops trashed/archived ones", async () => {
    const urls: string[] = [];
    const pages: Record<string, unknown> = {
      "": { bookmark: "b1", docs: [{ id: "1", name: "A" }, { id: "2", name: "Old", "trashed?": "2024-01-01" }] },
      b1: { bookmark: "b2", docs: [{ id: "3", name: "B", "parent-id": "1" }, { id: "4", name: "Arch", "archived?": true }] },
      b2: { bookmark: "b3", docs: [] },
    };
    const mochi = new Mochi("k", {
      fetch: async (url) => {
        urls.push(String(url));
        return json(pages[new URL(String(url)).searchParams.get("bookmark") ?? ""]);
      },
    });
    const decks = await mochi.listDecks();
    expect(decks.map((d) => d.id)).toEqual(["1", "3"]);
    expect(urls).toEqual([
      "https://app.mochi.cards/api/decks/",
      "https://app.mochi.cards/api/decks/?bookmark=b1",
      "https://app.mochi.cards/api/decks/?bookmark=b2",
    ]);
  });

  it("stops paging when the bookmark does not change", async () => {
    let calls = 0;
    const mochi = new Mochi("k", {
      fetch: async () => {
        calls++;
        const docs = Array.from({ length: 100 }, (_, i) => ({ id: `${calls}-${i}`, content: "x", "deck-id": "d" }));
        return json({ bookmark: "same", docs });
      },
    });
    const seen = [];
    for await (const docs of mochi.cardPages("d")) seen.push(...docs);
    expect(calls).toBe(2);
    expect(seen).toHaveLength(200);
  });

  it("does not follow the bookmark after a short card page (Mochi 500s on it)", async () => {
    let calls = 0;
    const mochi = new Mochi("k", {
      fetch: async () => {
        calls++;
        if (calls > 1) return json({ errors: ["Something went wrong."] }, 500);
        return json({ bookmark: "b1", docs: [{ id: "c1", content: "x", "deck-id": "d" }] });
      },
    });
    const seen = [];
    for await (const docs of mochi.cardPages("d")) seen.push(...docs);
    expect(calls).toBe(1);
    expect(seen).toHaveLength(1);
  });

  it("retries 429 with backoff", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const mochi = new Mochi("k", {
      sleep: async (ms) => void sleeps.push(ms),
      fetch: async () => (++calls < 3 ? json({}, 429) : json({ id: "c1", content: "x", "deck-id": "d" })),
    });
    const card = await mochi.getCard("c1");
    expect(card.id).toBe("c1");
    expect(calls).toBe(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it("gives up after a few 429s", async () => {
    let calls = 0;
    const mochi = new Mochi("k", { sleep: noSleep, fetch: async () => (calls++, json({}, 429)) });
    await expect(mochi.getCard("c1")).rejects.toThrow(/429/);
    expect(calls).toBe(4);
  });

  it("runs one request at a time", async () => {
    let active = 0;
    let maxActive = 0;
    const mochi = new Mochi("k", {
      fetch: async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return json({ id: "c", content: "", "deck-id": "d" });
      },
    });
    await Promise.all([mochi.getCard("1"), mochi.getCard("2"), mochi.getCard("3")]);
    expect(maxActive).toBe(1);
  });

  it("keeps the queue going after a failed request", async () => {
    let calls = 0;
    const mochi = new Mochi("k", {
      fetch: async () => (++calls === 1 ? json({ error: "boom" }, 500) : json({ id: "ok", content: "", "deck-id": "d" })),
    });
    const [a, b] = await Promise.allSettled([mochi.getCard("1"), mochi.getCard("2")]);
    expect(a.status).toBe("rejected");
    expect(b.status).toBe("fulfilled");
  });

  it("sends hyphenated keys and never review-reverse", async () => {
    const bodies: unknown[] = [];
    const mochi = new Mochi("k", {
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json({ id: "x" });
      },
    });
    await mochi.createDeck("Spanish", "p1");
    await mochi.createCard("d1", "Q\n---\nA");
    await mochi.updateCard("c1", { deckId: "d2", trashed: "2026-01-01T00:00:00.000Z" });
    expect(bodies).toEqual([
      { name: "Spanish", "parent-id": "p1" },
      { content: "Q\n---\nA", "deck-id": "d1" },
      { "deck-id": "d2", "trashed?": "2026-01-01T00:00:00.000Z" },
    ]);
  });
});

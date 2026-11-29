// Minimal Mochi API client. https://mochi.cards/docs/api/
// Mochi allows one concurrent request per account, so every call goes through
// a module-level queue (one at a time per Worker isolate) and 429s are retried.

const BASE_URL = "https://app.mochi.cards/api";
const MAX_ATTEMPTS = 4;
const CARD_PAGE_SIZE = 100;

export interface MochiDeck {
  id: string;
  name: string;
  "parent-id"?: string;
  "trashed?"?: unknown;
  "archived?"?: unknown;
}

export interface MochiCard {
  id: string;
  content: string;
  "deck-id": string;
  "trashed?"?: unknown;
  "archived?"?: unknown;
}

interface Page<T> {
  bookmark?: string;
  docs: T[];
}

export class MochiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => {});
  return result;
}

export interface MochiOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class Mochi {
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly auth: string;

  constructor(apiKey: string, options: MochiOptions = {}) {
    // Basic auth: API key as username, empty password.
    this.auth = "Basic " + btoa(`${apiKey}:`);
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
    return enqueue(async () => {
      for (let attempt = 1; ; attempt++) {
        const res = await this.fetchFn(BASE_URL + path, {
          method,
          headers: {
            Authorization: this.auth,
            Accept: "application/json",
            ...(body !== undefined && { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res.status === 429 && attempt < MAX_ATTEMPTS) {
          const retryAfter = Number(res.headers.get("Retry-After"));
          await this.sleep(retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** (attempt - 1));
          continue;
        }
        if (!res.ok) {
          const text = (await res.text()).slice(0, 300);
          throw new MochiError(res.status, `Mochi API ${method} ${path} failed (${res.status}): ${text}`);
        }
        const raw = await res.text(); // DELETE may return an empty body
        return (raw ? JSON.parse(raw) : undefined) as T;
      }
    });
  }

  /**
   * Pages through a bookmark-paginated list. Stops on an empty page, an unchanged bookmark,
   * or (when pageSize is known) a short page: Mochi returns a bookmark even on the last page,
   * and following it for a deck-filtered card list can fail with a 500.
   */
  private async *pages<T>(path: string, maxPages = Infinity, pageSize?: number): AsyncGenerator<T[]> {
    let bookmark: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      const sep = path.includes("?") ? "&" : "?";
      const url = bookmark ? `${path}${sep}bookmark=${encodeURIComponent(bookmark)}` : path;
      const page = await this.request<Page<T>>("GET", url);
      if (!page.docs?.length) return;
      yield page.docs;
      if (pageSize && page.docs.length < pageSize) return;
      if (!page.bookmark || page.bookmark === bookmark) return;
      bookmark = page.bookmark;
    }
  }

  async listDecks(): Promise<MochiDeck[]> {
    const decks: MochiDeck[] = [];
    for await (const docs of this.pages<MochiDeck>("/decks/")) decks.push(...docs);
    return decks.filter((d) => !d["trashed?"] && !d["archived?"]);
  }

  createDeck(name: string, parentId?: string): Promise<MochiDeck> {
    return this.request("POST", "/decks/", { name, ...(parentId && { "parent-id": parentId }) });
  }

  /** Renames or moves a deck. parentId null moves it to the top level. */
  updateDeck(id: string, fields: { name?: string; parentId?: string | null }): Promise<MochiDeck> {
    return this.request("POST", `/decks/${encodeURIComponent(id)}`, {
      ...(fields.name !== undefined && { name: fields.name }),
      ...(fields.parentId !== undefined && { "parent-id": fields.parentId }),
    });
  }

  /** Permanently deletes a deck. Mochi does not delete its cards or sub-decks, so callers check it is empty first. */
  async deleteDeck(id: string): Promise<void> {
    await this.request("DELETE", `/decks/${encodeURIComponent(id)}`);
  }

  /** Yields pages of cards, from one deck or the whole account. */
  cardPages(deckId?: string, maxPages?: number): AsyncGenerator<MochiCard[]> {
    const query = deckId ? `?deck-id=${encodeURIComponent(deckId)}&limit=${CARD_PAGE_SIZE}` : `?limit=${CARD_PAGE_SIZE}`;
    return this.pages<MochiCard>(`/cards/${query}`, maxPages, CARD_PAGE_SIZE);
  }

  getCard(id: string): Promise<MochiCard> {
    return this.request("GET", `/cards/${encodeURIComponent(id)}`);
  }

  createCard(deckId: string, content: string): Promise<MochiCard> {
    return this.request("POST", "/cards/", { content, "deck-id": deckId });
  }

  /** Permanently deletes a card and its attachments. The API cannot move cards to Mochi's trash. */
  async deleteCard(id: string): Promise<void> {
    await this.request("DELETE", `/cards/${encodeURIComponent(id)}`);
  }

  updateCard(
    id: string,
    fields: { content?: string; deckId?: string },
  ): Promise<MochiCard> {
    return this.request("POST", `/cards/${encodeURIComponent(id)}`, {
      ...(fields.content !== undefined && { content: fields.content }),
      ...(fields.deckId !== undefined && { "deck-id": fields.deckId }),
    });
  }
}

// Card content is "front\n---\nback".
export function joinSides(front: string, back: string): string {
  return `${front}\n---\n${back}`;
}

/** Splits on the first line that is exactly `---`. */
export function splitSides(content: string): { front: string; back: string } {
  const lines = content.split("\n");
  const i = lines.findIndex((l) => l.replace(/\r$/, "") === "---");
  if (i === -1) return { front: content, back: "" };
  return { front: lines.slice(0, i).join("\n"), back: lines.slice(i + 1).join("\n") };
}

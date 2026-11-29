import { expect, it } from "vitest";
import { CREATE_CARDS } from "../src/descriptions";

it("create_cards description keeps single backslashes and has no placeholder", () => {
  expect(CREATE_CARDS).toContain("Never use `\\(...\\)` or `\\[...\\]`");
  expect(CREATE_CARDS).not.toContain("TODO");
});

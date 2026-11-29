import { describe, expect, it } from "vitest";
import { fixMath } from "../src/math";

describe("fixMath", () => {
  it("rewrites inline math", () => {
    expect(fixMath(String.raw`Energy is \(E = mc^2\).`)).toBe("Energy is $E = mc^2$.");
  });

  it("trims spaces inside inline math", () => {
    expect(fixMath(String.raw`\( x \)`)).toBe("$x$");
  });

  it("rewrites display math with $$ on their own lines", () => {
    expect(fixMath(String.raw`Area: \[\pi r^2\] for a circle`)).toBe("Area: \n$$\n\\pi r^2\n$$\n for a circle");
  });

  it("does not add extra newlines when display math already sits on its own lines", () => {
    expect(fixMath("a\n\\[x+y\\]\nb")).toBe("a\n$$\nx+y\n$$\nb");
    expect(fixMath("\\[x\\]")).toBe("$$\nx\n$$");
  });

  it("handles multiline display math", () => {
    const input = "\\[\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n\\]";
    expect(fixMath(input)).toBe("$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$");
  });

  it("handles several expressions in one string", () => {
    expect(fixMath(String.raw`\(a\) and \(b\), then \[c\]`)).toBe("$a$ and $b$, then \n$$\nc\n$$");
  });

  it("leaves inline code spans alone", () => {
    const s = "Use `\\(x\\)` for \\(x\\)";
    expect(fixMath(s)).toBe("Use `\\(x\\)` for $x$");
    expect(fixMath("``code with ` and \\[y\\]`` ok")).toBe("``code with ` and \\[y\\]`` ok");
  });

  it("leaves fenced code blocks alone", () => {
    const s = "Before \\(a\\)\n```latex\n\\(a\\) \\[b\\]\n```\nAfter \\(c\\)";
    expect(fixMath(s)).toBe("Before $a$\n```latex\n\\(a\\) \\[b\\]\n```\nAfter $c$");
    const tilde = "~~~\n\\(a\\)\n~~~";
    expect(fixMath(tilde)).toBe(tilde);
  });

  it("treats an unclosed fence as code to the end", () => {
    const s = "```\n\\(a\\)";
    expect(fixMath(s)).toBe(s);
  });

  it("leaves already-correct $ math untouched", () => {
    const s = "Inline $E=mc^2$ and\n$$\n\\int_0^1 x\\,dx\n$$";
    expect(fixMath(s)).toBe(s);
  });

  it("leaves text without math untouched", () => {
    expect(fixMath("plain (text) [brackets]")).toBe("plain (text) [brackets]");
  });
});

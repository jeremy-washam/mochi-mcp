// Rewrites LaTeX-style math delimiters into the KaTeX `$` form Mochi renders:
//   \( x \)  ->  $x$
//   \[ x \]  ->  $$ on its own line, x, $$ on its own line
// Fenced code blocks and inline code spans are left untouched.

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

export function fixMath(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let prose: string[] = [];
  let fence: string | null = null;

  const flushProse = () => {
    if (prose.length) out.push(fixProse(prose.join("\n")));
    prose = [];
  };

  for (const line of lines) {
    if (fence) {
      out.push(line);
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = line.match(FENCE_OPEN);
    if (open) {
      flushProse();
      fence = open[1];
      out.push(line);
      continue;
    }
    prose.push(line);
  }
  flushProse();
  return out.join("\n");
}

// Matches, in order of priority: an inline code span, display math, inline math.
const TOKEN = /(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)/g;

function fixProse(text: string): string {
  return text.replace(TOKEN, (match, ticks, display, inline, offset: number, whole: string) => {
    if (ticks) return match; // code span: keep as-is
    if (display !== undefined) {
      const before = offset > 0 && whole[offset - 1] !== "\n" ? "\n" : "";
      const end = offset + match.length;
      const after = end < whole.length && whole[end] !== "\n" ? "\n" : "";
      return `${before}$$\n${display.trim()}\n$$${after}`;
    }
    return `$${inline.trim()}$`;
  });
}

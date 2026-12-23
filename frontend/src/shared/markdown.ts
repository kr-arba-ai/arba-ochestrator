// 에이전트의 답을 읽기 좋게 나누는 작은 마크다운 해석기. HTML 을 만들지 않고 자료 구조만 돌려주므로 답 안의 태그가 실행될 수 없다.
export type Inline = { type: "text" | "bold" | "code"; text: string } | { type: "link"; text: string; href: string };
export type Block =
  | { type: "heading"; level: number; text: Inline[] }
  | { type: "paragraph"; lines: Inline[][] }
  | { type: "list"; ordered: boolean; items: { depth: number; text: Inline[]; checked?: boolean; number?: string }[] }
  | { type: "quote"; lines: Inline[][] }
  | { type: "code"; language: string; text: string }
  | { type: "table"; head: Inline[][]; rows: Inline[][][] }
  | { type: "rule" };

const INLINE = /(`+)(.+?)\1|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+)/g;
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ type: "text", text: text.slice(last, m.index) });
    if (m[2] !== undefined) out.push({ type: "code", text: m[2] });
    else if (m[3] !== undefined) out.push({ type: "bold", text: m[3] });
    else out.push({ type: "link", text: m[4] ?? m[6], href: m[5] ?? m[6] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/, HEADING = /^(#{1,6})\s+(.*)$/, FENCE = /^\s*(```+|~~~+)\s*(\S*)/, RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_LINE = /^\s*\|?[\s:|-]*-[\s:|-]*$/;
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => parseInline(c.trim()));

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n"), blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      i++;
      blocks.push({ type: "code", language: fence[2], text: body.join("\n") });
      continue;
    }
    if (RULE.test(line)) { blocks.push({ type: "rule" }); i++; continue; }
    const heading = line.match(HEADING);
    if (heading) { blocks.push({ type: "heading", level: heading[1].length, text: parseInline(heading[2].replace(/\s#+$/, "")) }); i++; continue; }
    if (line.includes("|") && lines[i + 1]?.includes("|") && TABLE_LINE.test(lines[i + 1])) {
      const head = cells(line), rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) rows.push(cells(lines[i]));
      blocks.push({ type: "table", head, rows });
      continue;
    }
    if (LIST.test(line)) {
      const items: Extract<Block, { type: "list" }>["items"] = [], ordered = /\d/.test(line.match(LIST)![2]);
      while (i < lines.length) {
        const m = lines[i].match(LIST);
        if (m) {
          const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
          items.push({ depth: Math.floor(m[1].replace(/\t/g, "  ").length / 2), text: parseInline(box ? box[2] : m[3]), checked: box ? box[1] !== " " : undefined, number: /\d/.test(m[2]) ? m[2] : undefined });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i])) {
          items[items.length - 1].text.push({ type: "text", text: "\n" }, ...parseInline(lines[i].trim()));
        } else break;
        i++;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }
    if (line.startsWith(">")) {
      const quote: Inline[][] = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) quote.push(parseInline(lines[i].replace(/^>\s?/, "")));
      blocks.push({ type: "quote", lines: quote });
      continue;
    }
    const paragraph: Inline[][] = [];
    do { paragraph.push(parseInline(lines[i])); i++; }
    while (i < lines.length && lines[i].trim() && ![LIST, HEADING, FENCE, RULE].some((r) => r.test(lines[i])) && !lines[i].startsWith(">"));
    blocks.push({ type: "paragraph", lines: paragraph });
  }
  return blocks;
}

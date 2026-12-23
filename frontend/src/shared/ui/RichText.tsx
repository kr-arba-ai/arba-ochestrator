import { Fragment, memo } from "react";
import { Inline, parseMarkdown } from "../markdown";

const Text = ({ parts }: { parts: Inline[] }) => <>{parts.map((p, i) => {
  if (p.type === "bold") return <strong key={i}>{p.text}</strong>;
  if (p.type === "code") return <code key={i}>{p.text}</code>;
  if (p.type === "link") return <a key={i} href={p.href} target="_blank" rel="noreferrer noopener">{p.text}</a>;
  return <Fragment key={i}>{p.text}</Fragment>;
})}</>;

/** 에이전트의 답. 줄바꿈과 서식을 살려 보여 준다. */
export const RichText = memo(function RichText({ text }: { text: string }) {
  return <div className="rich">{parseMarkdown(text).map((b, i) => {
    switch (b.type) {
      case "heading": return <p key={i} className={`rich-h rich-h${Math.min(b.level, 4)}`}><Text parts={b.text} /></p>;
      case "code": return <pre key={i} tabIndex={0}><code>{b.text}</code></pre>;
      case "rule": return <hr key={i} />;
      case "quote": return <blockquote key={i}>{b.lines.map((l, j) => <div key={j}><Text parts={l} /></div>)}</blockquote>;
      case "list": return <ul key={i} className="rich-list">{b.items.map((item, j) => (
        <li key={j} style={{ marginInlineStart: `${item.depth * 1.25}em` }}>
          <span className="rich-mark">{item.checked !== undefined ? (item.checked ? "☑" : "☐") : item.number ?? "•"}</span><span><Text parts={item.text} /></span>
        </li>))}</ul>;
      case "table": return <div key={i} className="scroll-x" tabIndex={0}><table><thead><tr>{b.head.map((c, j) => <th key={j}><Text parts={c} /></th>)}</tr></thead>
        <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}><Text parts={c} /></td>)}</tr>)}</tbody></table></div>;
      default: return <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}<Text parts={l} /></Fragment>)}</p>;
    }
  })}</div>;
});

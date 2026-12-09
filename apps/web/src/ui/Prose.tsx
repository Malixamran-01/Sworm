import { Fragment, type ReactNode } from "react";

/**
 * Model output as formatted text. Models answer in Markdown, so headings,
 * lists, emphasis, code and links are drawn as such. It builds React elements
 * and never sets HTML, so nothing a model writes can run or inject markup.
 */

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "ul" | "ol"; items: string[]; start: number }
  | { t: "code"; text: string }
  | { t: "quote"; text: string }
  | { t: "hr" };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBER = /^\s*(\d+)[.)]\s+(.*)$/;

function blocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").trim().split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]!); i++) body.push(lines[i]!);
      out.push({ t: "code", text: body.join("\n") });
      continue;
    }
    const h = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      out.push({ t: "h", level: h[1]!.length, text: h[2]! });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push({ t: "hr" });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i++) body.push(lines[i]!.replace(/^\s*>\s?/, ""));
      i--;
      out.push({ t: "quote", text: body.join("\n") });
      continue;
    }
    const bullet = BULLET.exec(line);
    const num = NUMBER.exec(line);
    if (bullet || num) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const re = bullet ? BULLET : NUMBER;
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const l = lines[i]!;
        const m = re.exec(l);
        if (m) items.push(bullet ? m[1]! : m[2]!);
        // An indented line carries on the item above it.
        else if (/^\s{2,}\S/.test(l) && items.length) items[items.length - 1] += `\n${l.trim()}`;
        else break;
      }
      i--;
      out.push({ t: kind, items, start: num ? Number(num[1]) : 1 });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

/** Bold, italics, inline code and links within a line. */
function inline(text: string, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*|__)(.+?)\2|(\*|_)([^*_\s][^*_]*?)\4|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>);
    else if (m[3] !== undefined) out.push(<strong key={k}>{inline(m[3], k)}</strong>);
    else if (m[5] !== undefined) out.push(<em key={k}>{inline(m[5], k)}</em>);
    else if (m[6] !== undefined)
      out.push(
        <a key={k} href={m[7]} target="_blank" rel="noreferrer noopener">
          {m[6]}
        </a>,
      );
    else if (m[8])
      out.push(
        <a key={k} href={m[8]} target="_blank" rel="noreferrer noopener">
          {m[8]}
        </a>,
      );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Lines inside one block keep their breaks. */
const lines = (text: string, key: string) =>
  text.split("\n").map((l, i, all) => (
    <Fragment key={`${key}-${i}`}>
      {inline(l, `${key}-${i}`)}
      {i < all.length - 1 ? <br /> : null}
    </Fragment>
  ));

export function Prose({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`prose-text${className ? ` ${className}` : ""}`}>
      {blocks(text).map((b, i) => {
        const k = String(i);
        switch (b.t) {
          case "h": {
            const H = b.level <= 2 ? "h3" : "h4";
            return <H key={k}>{inline(b.text, k)}</H>;
          }
          case "p":
            return <p key={k}>{lines(b.text, k)}</p>;
          case "ul":
            return (
              <ul key={k}>
                {b.items.map((it, j) => (
                  <li key={j}>{lines(it, `${k}-${j}`)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={k} start={b.start}>
                {b.items.map((it, j) => (
                  <li key={j}>{lines(it, `${k}-${j}`)}</li>
                ))}
              </ol>
            );
          case "code":
            return (
              <pre key={k}>
                <code>{b.text}</code>
              </pre>
            );
          case "quote":
            return <blockquote key={k}>{lines(b.text, k)}</blockquote>;
          case "hr":
            return <hr key={k} />;
        }
      })}
    </div>
  );
}

/** Markdown reduced to plain words, for one-line previews. */
export function plainText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

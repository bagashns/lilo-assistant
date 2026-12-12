import React from "react";
import ReactMarkdown, { type Components } from "react-markdown";

// The card must never navigate away or load anything from a reply.
const COMPONENTS: Components = {
  a: ({ children }) => <span>{children}</span>,
  img: () => null,
};

const DIVIDER = /^\s*\|?(\s*:?-{2,}:?\s*\|)+(\s*:?-{2,}:?)?\s*$/;

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.replace(/\*\*|`/g, "").trim());

// react-markdown has no tables of its own, so those blocks are drawn here.
const Answer: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let prose: string[] = [];
  let fenced = false;

  const flush = () => {
    if (prose.join("").trim()) {
      blocks.push(
        <ReactMarkdown key={blocks.length} components={COMPONENTS}>
          {prose.join("\n")}
        </ReactMarkdown>,
      );
    }
    prose = [];
  };

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().startsWith("```")) fenced = !fenced;
    const isTable =
      !fenced && lines[i].includes("|") && DIVIDER.test(lines[i + 1] ?? "");
    if (!isTable) {
      prose.push(lines[i]);
      continue;
    }
    flush();
    const head = cells(lines[i]);
    const rows: string[][] = [];
    for (i += 2; i < lines.length && lines[i].includes("|"); i++) {
      rows.push(cells(lines[i]));
    }
    i--;
    blocks.push(
      <div className="itable" key={blocks.length}>
        <table>
          <thead>
            <tr>
              {head.map((cell, c) => (
                <th key={c}>{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
  }
  flush();

  return <div className="imd">{blocks}</div>;
};

export default Answer;

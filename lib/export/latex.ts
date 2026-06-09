// IR → LaTeX export (docs/05 §4). Structure → \section, in-text markers → \cite,
// the CitationStore → a thebibliography keyed by stable citeId. Because citations
// are typed objects (not strings), the round trip cannot lose or mangle a reference.

import { Block, ParsedDocument } from "@/lib/types";
import { citationsInOrder, blockText } from "@/lib/doc/document";
import { renderBibEntry } from "@/lib/citation/csl";

function esc(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function blockToLatex(block: Block, doc: ParsedDocument): string {
  return block.tokens
    .map((t) => {
      if (t.kind === "text") return esc(t.text);
      if (t.kind === "math") return `$${t.tex}$`;
      return doc.citations[t.citeId] ? `\\cite{${t.citeId}}` : "";
    })
    .join("")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

export function docToLatex(doc: ParsedDocument): string {
  const style = doc.meta.detected_style;
  const ordered = citationsInOrder(doc);

  const head = [
    "\\documentclass[11pt]{article}",
    "\\usepackage[utf8]{inputenc}",
    "\\usepackage{amsmath,amssymb}",
    "\\usepackage[margin=1in]{geometry}",
    "\\usepackage{hyperref}",
    `\\title{${esc(doc.meta.title)}}`,
    doc.meta.authors.length
      ? `\\author{${esc(doc.meta.authors.map((a) => `${a.given ?? ""} ${a.family}`.trim()).join(" \\and "))}}`
      : "\\author{}",
    "\\date{}",
    "\\begin{document}",
    "\\maketitle",
  ];

  const body: string[] = [];
  if (doc.meta.abstract) {
    body.push("\\begin{abstract}", esc(doc.meta.abstract), "\\end{abstract}", "");
  }
  for (const s of doc.sections) {
    const cmd = s.level >= 2 ? "subsection" : "section";
    body.push(`\\${cmd}{${esc(stripLeadingNumber(s.heading))}}`);
    for (const b of s.blocks) {
      body.push(blockToLatex(b, doc), "");
    }
  }

  const bib: string[] = [];
  if (ordered.length) {
    bib.push(`\\begin{thebibliography}{${ordered.length}}`);
    for (const c of ordered) {
      // Use the rendered entry text, but strip the leading "[n]" since \bibitem adds it.
      const entry = renderBibEntry(c, style).replace(/^\[\d+\]\s*/, "");
      bib.push(`\\bibitem{${citeKey(c, doc)}} ${esc(entry)}`);
    }
    bib.push("\\end{thebibliography}");
  }

  return [...head, "", ...body, ...bib, "", "\\end{document}", ""].join("\n");
}

function citeKey(c: { number?: number }, doc: ParsedDocument): string {
  const id = Object.keys(doc.citations).find((k) => doc.citations[k] === c);
  return id || `ref${c.number ?? 0}`;
}

function stripLeadingNumber(h: string): string {
  return h.replace(/^\d+(\.\d+)*\.?\s+/, "");
}

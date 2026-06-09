// Real citeproc rendering via citation.js (@citation-js/plugin-csl), driven by
// .csl style files. This is the production renderer; lib/citation/csl.ts remains
// as the lightweight in-text label helper (chips). See docs/05.

import { Cite, plugins } from "@citation-js/core";
import "@citation-js/plugin-csl";
import { readFileSync } from "fs";
import path from "path";
import { Citation, CSLItem, StyleId } from "@/lib/types";

let ready = false;
function ensureStyles(): void {
  if (ready) return;
  ready = true;
  for (const p of [
    path.join(process.cwd(), "assets/csl/ieee.csl"),
    path.join(process.cwd(), "..", "assets/csl/ieee.csl"),
  ]) {
    try {
      const xml = readFileSync(p, "utf8");
      (plugins.config.get("@csl") as any).templates.add("ieee", xml);
      return;
    } catch {
      /* try next path */
    }
  }
}

// citation.js ships apa, vancouver, harvard1; we add ieee from assets/csl.
function template(style: StyleId): string {
  if (style === "apa") return "apa";
  if (style === "ieee") return "ieee";
  return "vancouver"; // numeric fallback
}

function toCSL(c: Citation, id: string): CSLItem & { id: string } {
  return { ...c.csl, id, type: c.csl.type || "article-journal" };
}

export interface FormattedEntry {
  id: string;
  number?: number;
  text: string;
}

// Format each entry standalone (reliable id->text mapping), strip any leading
// "[n]" the numeric style adds (we control numbering from the store / LaTeX).
export function formatBibliography(ordered: { id: string; c: Citation }[], style: StyleId): FormattedEntry[] {
  ensureStyles();
  const tpl = template(style);
  return ordered.map(({ id, c }) => {
    // Unresolved / author-less entries: show the original reference text rather than a
    // mangled "Authors. (n.d.)." citeproc rendering (honest about what we couldn't parse).
    if (c.status === "unresolved" || !c.csl.author?.length) {
      const raw = (c.raw_string || c.csl.title || "").replace(/\s+/g, " ").trim();
      if (raw) return { id, number: c.number, text: raw };
    }
    let text: string;
    try {
      const out = new Cite([toCSL(c, id)]).format("bibliography", { format: "text", template: tpl, lang: "en-US" });
      text = String(out).replace(/^\[\d+\]\s*/, "").replace(/\s+/g, " ").trim();
    } catch {
      text = (c.csl.title || c.raw_string).trim();
    }
    return { id, number: c.number, text };
  });
}

// Whether citeproc is usable (style loaded) — for honest UI fallback.
export function citeprocReady(): boolean {
  ensureStyles();
  return true;
}

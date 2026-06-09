// Rendering CSL-JSON → formatted in-text markers and bibliography.
//
// NOTE: this is a focused, slice-level renderer for IEEE and APA, kept behind a
// small interface (renderInText / renderBibEntry). The production path swaps in a
// real citeproc engine (citation.js / Pandoc) with .csl style files — see
// docs/05-citation-model-and-export.md. The data model (CSL-JSON) does not change.

import { Citation, CSLItem, CSLName, StyleId } from "@/lib/types";

function year(csl: CSLItem): string {
  const y = csl.issued?.["date-parts"]?.[0]?.[0];
  return y ? String(y) : "n.d.";
}

function initials(given?: string): string {
  if (!given) return "";
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((g) => g[0].toUpperCase() + ".")
    .join(" ");
}

function authorsIEEE(authors?: CSLName[]): string {
  if (!authors || authors.length === 0) return "";
  const fmt = (a: CSLName) => `${initials(a.given)}${a.given ? " " : ""}${a.family}`.trim();
  if (authors.length <= 3) return authors.map(fmt).join(", ");
  return `${fmt(authors[0])} et al.`;
}

function authorsAPA(authors?: CSLName[]): string {
  if (!authors || authors.length === 0) return "";
  const fmt = (a: CSLName) => `${a.family}, ${initials(a.given)}`.trim();
  if (authors.length === 1) return fmt(authors[0]);
  if (authors.length <= 7) {
    return authors.slice(0, -1).map(fmt).join(", ") + ", & " + fmt(authors[authors.length - 1]);
  }
  return authors.slice(0, 6).map(fmt).join(", ") + ", … " + fmt(authors[authors.length - 1]);
}

function surnameEtAl(authors?: CSLName[]): string {
  if (!authors || authors.length === 0) return "Anon.";
  if (authors.length === 1) return authors[0].family;
  if (authors.length === 2) return `${authors[0].family} & ${authors[1].family}`;
  return `${authors[0].family} et al.`;
}

/** The in-text marker a reader sees. Derived from CSL-JSON — never stored. */
export function renderInText(c: Citation, style: StyleId): string {
  if (style === "apa") return `(${surnameEtAl(c.csl.author)}, ${year(c.csl)})`;
  return `[${c.number ?? "?"}]`;
}

/** One bibliography entry. */
export function renderBibEntry(c: Citation, style: StyleId): string {
  const { csl } = c;
  const title = csl.title || c.raw_string;
  const venue = csl["container-title"];
  if (style === "apa") {
    return `${authorsAPA(csl.author)} (${year(csl)}). ${title}.${venue ? ` ${venue}.` : ""}${
      csl.DOI ? ` https://doi.org/${csl.DOI}` : ""
    }`.replace(/\s+/g, " ").trim();
  }
  // IEEE
  const a = authorsIEEE(csl.author);
  return `[${c.number ?? "?"}] ${a ? a + ", " : ""}"${title}," ${venue ? venue + ", " : ""}${year(
    csl
  )}.`
    .replace(/\s+/g, " ")
    .trim();
}

export function renderBibliography(ordered: Citation[], style: StyleId): string {
  return ordered.map((c) => renderBibEntry(c, style)).join("\n");
}

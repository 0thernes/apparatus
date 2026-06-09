// The layered resolver — the moment of truth (docs/03 §6).
// Identifier-first -> title-targeted search across two sources -> field-validated
// scoring (Jaccard + coverage + year + author) -> cross-source agreement -> accept,
// else low_confidence / unresolved. It abstains rather than match the wrong paper.

import { Citation } from "@/lib/types";
import {
  crossrefByDOI,
  crossrefSearch,
  crossrefTitleSearch,
  openAlexByDOI,
  openAlexSearch,
  openAlexTitleSearch,
  s2TitleMatch,
  WorkRecord,
} from "@/lib/literature/client";
import { extractDOI, extractYear, firstAuthorSurname, jaccard, tokenOverlap, tokenSet } from "@/lib/util/text";

const ACCEPT_JACCARD = 0.6; // title token Jaccard for a confident match
const LOW_JACCARD = 0.4;

function yearOf(r: WorkRecord): number | undefined {
  return r.csl.issued?.["date-parts"]?.[0]?.[0];
}

// Extract the paper title from a reference string of the common form
// "Authors. Title. Venue, Year." — robust to initials like "A. N." and "P. J.".
export function extractTitle(raw: string): string {
  // Collapse initial-dot-space when the next token is itself an initial ("A. N," -> "A.N,"),
  // so only real sentence boundaries remain when we split on ". ".
  const collapsed = raw.replace(/\b([A-Z])\.\s+(?=[A-Z][.,])/g, "$1.");
  const sentences = collapsed
    .replace(/^\s*\[\d+\]\s*/, "")
    .split(/\.\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return raw.slice(0, 120);
  // Author-year style "Authors. Year. Title. Venue." — a segment that is just a year,
  // with the title immediately after it (common in ACL/arXiv author-year references).
  for (let i = 0; i < sentences.length - 1; i++) {
    if (/^\(?(19|20)\d{2}[a-z]?\)?\.?$/.test(sentences[i])) {
      const next = sentences[i + 1];
      if (next && next.split(/\s+/).length >= 2 && /[a-z]/.test(next)) {
        return next.replace(/\s+/g, " ").slice(0, 220);
      }
    }
  }
  // Otherwise: the venue sentence is the last one bearing a year; the title precedes it.
  let venueIdx = -1;
  for (let i = sentences.length - 1; i >= 0; i--) {
    if (/\b(19|20)\d{2}\b/.test(sentences[i])) {
      venueIdx = i;
      break;
    }
  }
  let title: string;
  if (venueIdx >= 1) title = sentences[venueIdx - 1];
  else if (sentences.length >= 2) title = sentences[sentences.length - 2];
  else title = sentences[0];
  return title.replace(/\s+/g, " ").slice(0, 220);
}

interface Scored {
  rec: WorkRecord;
  jac: number;
  cov: number;
  yearOk: boolean;
  score: number;
}

function pickBest(title: string, refYear: number | undefined, author: string | undefined, hits: WorkRecord[]): Scored | null {
  const a = tokenSet(title);
  let best: Scored | null = null;
  for (const rec of hits) {
    const ct = rec.csl.title;
    if (!ct) continue;
    const jac = jaccard(a, tokenSet(ct));
    const cov = tokenOverlap(title, ct); // fraction of ref-title tokens present in candidate
    const cy = yearOf(rec);
    const yearOk = !refYear || !cy || Math.abs(cy - refYear) <= 1;
    const aOk = Boolean(author && rec.csl.author?.[0]?.family?.toLowerCase().includes(author));
    const hasDoi = Boolean(rec.external_ids.DOI);
    // DOI presence favors the canonical record; a large year mismatch is heavily
    // penalized — it almost always means a predatory re-post / wrong record
    // (e.g. a 2025 "posted-content" copy of a paper the reference dates to 2017).
    const score = 0.5 * jac + 0.4 * cov + (aOk ? 0.06 : 0) + (yearOk ? 0.05 : -0.5) + (hasDoi ? 0.08 : 0);
    if (!best || score > best.score) best = { rec, jac, cov, yearOk, score };
  }
  return best;
}

function toCitation(
  raw: string,
  r: WorkRecord,
  resolved_via: Citation["provenance"]["resolved_via"],
  confidence: number,
  status: Citation["status"],
  sources: string[]
): Citation {
  return {
    csl: { ...r.csl, abstract: undefined },
    raw_string: raw,
    external_ids: r.external_ids,
    abstract: r.abstract,
    oa_pdf_url: r.oa_pdf_url,
    provenance: { parser: "fallback", resolved_via, confidence, sources },
    status,
  };
}

function unresolved(raw: string): Citation {
  return {
    csl: { type: "article-journal", title: extractTitle(raw) },
    raw_string: raw,
    external_ids: {},
    provenance: { parser: "fallback", resolved_via: "none", confidence: 0, sources: [] },
    status: "unresolved",
  };
}

function eqDoi(a?: string, b?: string): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export async function resolveReference(raw: string): Promise<Citation> {
  const doi = extractDOI(raw);
  const refYear = extractYear(raw);
  const author = firstAuthorSurname(raw);
  const title = extractTitle(raw);

  // 1) Identifier-first (deterministic, highest precision).
  if (doi) {
    const [cr, oa] = await Promise.all([crossrefByDOI(doi), openAlexByDOI(doi)]);
    const rec = cr || oa;
    if (rec) {
      const sources = [cr && "crossref", oa && "openalex"].filter(Boolean) as string[];
      return toCitation(raw, rec, "doi", 0.98, "resolved", sources);
    }
  }

  // 2) Title search on Crossref + OpenAlex first (cheaper, far less rate-limited than S2).
  let [crHits, oaHits] = await Promise.all([
    crossrefTitleSearch(title, author, 8),
    openAlexTitleSearch(title, 8),
  ]);
  if (!crHits.length) crHits = await crossrefSearch(raw, 5);
  if (!oaHits.length) oaHits = await openAlexSearch(title, 5);

  const crBest = pickBest(title, refYear, author, crHits);
  const oaBest = pickBest(title, refYear, author, oaHits);

  // Cross-source agreement on a DOI -> strongest signal.
  if (crBest && oaBest && crBest.jac >= LOW_JACCARD && eqDoi(crBest.rec.external_ids.DOI, oaBest.rec.external_ids.DOI)) {
    return toCitation(raw, crBest.rec, "cross_source", 0.96, "resolved", ["crossref", "openalex"]);
  }

  let best = [crBest, oaBest].filter(Boolean).sort((a, b) => b!.score - a!.score)[0];

  // 3) Only when the best candidate looks wrong (year mismatch / weak match) — the
  //    signature of a predatory re-post polluting Crossref/OpenAlex — consult Semantic
  //    Scholar's clean title match. Firing only on hard cases keeps S2 unthrottled.
  const suspicious = !best || !best.yearOk || best.jac < ACCEPT_JACCARD || best.cov < 0.7;
  if (suspicious) {
    const s2Best = pickBest(title, refYear, author, await s2TitleMatch(title));
    if (s2Best && (!best || s2Best.score > best.score)) best = s2Best;
  }

  // 4) Accept / low-confidence / abstain on the best candidate.
  if (best) {
    // Require a real token Jaccard (not just coverage): a much longer candidate that
    // merely *embeds* the title (e.g. a blog reposting it) has high coverage but low
    // Jaccard, and should be flagged, not confidently accepted.
    const strong = best.jac >= 0.5 && best.cov >= 0.7;
    if (strong) {
      const confidence = Math.min(0.96, 0.6 + 0.2 * best.jac + 0.15 * best.cov + (best.yearOk ? 0.05 : 0));
      const status = best.yearOk ? "resolved" : "low_confidence";
      return toCitation(raw, best.rec, "title_match", confidence, status, [best.rec.source]);
    }
    if (best.jac >= LOW_JACCARD || best.cov >= 0.6) {
      return toCitation(raw, best.rec, "title_match", 0.5, "low_confidence", [best.rec.source]);
    }
  }

  // 5) Abstain — surfaced, never dropped, never guessed.
  return unresolved(raw);
}

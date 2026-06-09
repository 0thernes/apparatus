// The layered resolver — the moment of truth (docs/03 §6).
// Turn a parsed reference string into a real canonical record, or abstain.
// Identifier-first → title-match + field validation → cross-source agreement →
// thresholded accept, else low_confidence / unresolved. Never the wrong paper.

import { Citation } from "@/lib/types";
import {
  crossrefByDOI,
  crossrefSearch,
  openAlexByDOI,
  openAlexSearch,
  WorkRecord,
} from "@/lib/literature/client";
import { extractDOI, extractYear, firstAuthorSurname, tokenOverlap } from "@/lib/util/text";

const ACCEPT_COVERAGE = 0.85; // candidate title tokens present in the reference string
const LOW_COVERAGE = 0.6;

function yearOf(r: WorkRecord): number | undefined {
  return r.csl.issued?.["date-parts"]?.[0]?.[0];
}

function authorMatch(raw: string, r: WorkRecord): boolean {
  const ref = firstAuthorSurname(raw);
  const cand = r.csl.author?.[0]?.family?.toLowerCase();
  if (!ref || !cand) return false;
  return cand.includes(ref) || ref.includes(cand);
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
    csl: { ...r.csl, abstract: undefined }, // keep the store lean; abstracts fetched on demand
    raw_string: raw,
    external_ids: r.external_ids,
    provenance: { parser: "fallback", resolved_via, confidence, sources },
    status,
  };
}

function unresolved(raw: string): Citation {
  return {
    csl: { type: "article-journal", title: guessTitle(raw) },
    raw_string: raw,
    external_ids: {},
    provenance: { parser: "fallback", resolved_via: "none", confidence: 0, sources: [] },
    status: "unresolved",
  };
}

// Best-effort title guess for display only (never used as a real citation field).
export function guessTitle(raw: string): string {
  const cleaned = raw.replace(/^\s*\[\d+\]\s*/, "");
  // Heuristic: the longest dotted segment that isn't the author list or venue.
  const segs = cleaned.split(/\.\s+/).map((s) => s.trim());
  let best = "";
  for (const s of segs) {
    if (/^\d/.test(s)) continue;
    if (s.length > best.length && /[a-z]/.test(s) && s.split(" ").length >= 3) best = s;
  }
  return (best || cleaned).slice(0, 200);
}

export async function resolveReference(raw: string): Promise<Citation> {
  const doi = extractDOI(raw);
  const refYear = extractYear(raw);

  // 1) Identifier-first (deterministic, highest precision).
  if (doi) {
    const [cr, oa] = await Promise.all([crossrefByDOI(doi), openAlexByDOI(doi)]);
    const rec = cr || oa;
    if (rec) {
      const sources = [cr && "crossref", oa && "openalex"].filter(Boolean) as string[];
      return toCitation(raw, rec, "doi", 0.98, "resolved", sources);
    }
  }

  // 2) Title-match across two independent sources.
  const [crHits, oaHits] = await Promise.all([
    crossrefSearch(raw, 5),
    openAlexSearch(stripForSearch(raw), 5),
  ]);

  const crBest = pickBest(raw, refYear, crHits);
  const oaBest = pickBest(raw, refYear, oaHits);

  // 3) Cross-source agreement on a DOI → strongest signal.
  if (
    crBest &&
    oaBest &&
    crBest.rec.external_ids.DOI &&
    crBest.rec.external_ids.DOI.toLowerCase() === oaBest.rec.external_ids.DOI?.toLowerCase()
  ) {
    const conf = Math.min(0.97, 0.8 + (crBest.coverage + oaBest.coverage) / 2 / 5);
    return toCitation(raw, crBest.rec, "cross_source", conf, "resolved", ["crossref", "openalex"]);
  }

  // 4) Single-source accept with field validation.
  const best = [crBest, oaBest].filter(Boolean).sort((a, b) => b!.coverage - a!.coverage)[0];
  if (best && best.coverage >= ACCEPT_COVERAGE && best.yearOk) {
    return toCitation(raw, best.rec, "title_match", 0.8, "resolved", [best.rec.source]);
  }
  if (best && best.coverage >= LOW_COVERAGE) {
    return toCitation(raw, best.rec, "title_match", 0.5, "low_confidence", [best.rec.source]);
  }

  // 5) Abstain — surfaced, never dropped, never guessed.
  return unresolved(raw);
}

interface Scored {
  rec: WorkRecord;
  coverage: number;
  yearOk: boolean;
  authorOk: boolean;
}

function pickBest(raw: string, refYear: number | undefined, hits: WorkRecord[]): Scored | null {
  let best: Scored | null = null;
  for (const rec of hits) {
    const title = rec.csl.title;
    if (!title) continue;
    const coverage = tokenOverlap(title, raw); // fraction of candidate title tokens present in ref
    const cy = yearOf(rec);
    const yearOk = !refYear || !cy || Math.abs(cy - refYear) <= 1;
    const authorOk = authorMatch(raw, rec);
    const adj = coverage + (authorOk ? 0.05 : 0) + (yearOk ? 0.02 : -0.2);
    if (!best || adj > best.coverage) best = { rec, coverage, yearOk, authorOk };
  }
  return best;
}

// Trim "[1]" and trailing venue noise to give OpenAlex search a cleaner query.
function stripForSearch(raw: string): string {
  return raw
    .replace(/^\s*\[\d+\]\s*/, "")
    .replace(/\barxiv[^.]*\b/gi, "")
    .replace(/\bdoi:[^\s]+/gi, "")
    .slice(0, 350);
}

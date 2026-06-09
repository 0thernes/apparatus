// Text normalization + similarity helpers used by the resolver and parser.

export function stripDiacritics(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function normalizeTitle(s: string): string {
  return stripDiacritics(s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set([
  "the", "a", "an", "of", "for", "and", "to", "in", "on", "with", "via", "using",
  "is", "are", "we", "our", "by", "from", "at", "as",
]);

export function tokenSet(s: string, dropStop = true): Set<string> {
  const out = new Set<string>();
  for (const t of normalizeTitle(s).split(" ")) {
    if (!t) continue;
    if (dropStop && STOP.has(t)) continue;
    out.add(t);
  }
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

// Coverage of the reference's tokens by the candidate (how much of the parsed
// title is accounted for by the candidate title). Robust to extra words.
export function tokenOverlap(refTitle: string, candTitle: string): number {
  const a = tokenSet(refTitle);
  const b = tokenSet(candTitle);
  if (a.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / a.size;
}

export function extractYear(s: string): number | undefined {
  const m = s.match(/\b(19|20)\d{2}\b/g);
  if (!m) return undefined;
  // Prefer the last plausible year in a reference string.
  return parseInt(m[m.length - 1], 10);
}

export function extractDOI(s: string): string | undefined {
  const m = s.match(/10\.\d{4,9}\/[^\s"'<>]+/i);
  if (!m) return undefined;
  return m[0].replace(/[.,;]+$/, "");
}

export function extractArxiv(s: string): string | undefined {
  const m = s.match(/arxiv:\s*(\d{4}\.\d{4,5})/i) || s.match(/\b(\d{4}\.\d{4,5})\b/);
  return m ? m[1] : undefined;
}

export function firstAuthorSurname(s: string): string | undefined {
  // Reference strings usually begin "Surname, F." or "[1] Surname, F."
  const cleaned = s.replace(/^\s*\[\d+\]\s*/, "");
  const m = cleaned.match(/^([A-Z][A-Za-z'\-]+)\s*,/);
  if (m) return stripDiacritics(m[1]).toLowerCase();
  const m2 = cleaned.match(/^([A-Z][A-Za-z'\-]+)\s+[A-Z]/);
  return m2 ? stripDiacritics(m2[1]).toLowerCase() : undefined;
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

export function uid(prefix = "id"): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${rnd}`;
}

// Literature client — real calls to OpenAlex, Crossref, and Semantic Scholar.
// Modes are implicitly "live" here; failures degrade to empty results (honest
// "found nothing" instead of a fabricated answer). The LLM never mints these.

import { CSLItem, CSLName, ExternalIds } from "@/lib/types";

export interface WorkRecord {
  csl: CSLItem;
  external_ids: ExternalIds;
  abstract?: string;
  oa_pdf_url?: string; // open-access full-text PDF, when available
  score?: number;
  source: "openalex" | "crossref" | "s2";
}

const MAILTO = process.env.OPENALEX_MAILTO || "apparatus@example.com";
const S2_KEY = process.env.SEMANTIC_SCHOLAR_API_KEY || "";

async function getJSON(url: string, opts: RequestInit = {}, ms = 8000): Promise<any | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: { "User-Agent": `Apparatus (mailto:${MAILTO})`, ...(opts.headers || {}) },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

// ---------- OpenAlex ----------

function reconstructAbstract(inv?: Record<string, number[]>): string | undefined {
  if (!inv) return undefined;
  const slots: string[] = [];
  for (const [word, positions] of Object.entries(inv)) {
    for (const p of positions) slots[p] = word;
  }
  const text = slots.filter(Boolean).join(" ").trim();
  return text || undefined;
}

function openAlexToRecord(w: any): WorkRecord {
  const authors: CSLName[] = (w.authorships || []).slice(0, 12).map((a: any) => {
    const name: string = a.author?.display_name || "";
    const parts = name.split(" ");
    const family = parts.length ? parts[parts.length - 1] : name;
    const given = parts.slice(0, -1).join(" ");
    return { family, given };
  });
  const doi = w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//, "") : undefined;
  return {
    csl: {
      type: "article-journal",
      title: w.display_name || w.title,
      author: authors,
      issued: w.publication_year ? { "date-parts": [[w.publication_year]] } : undefined,
      "container-title":
        w.primary_location?.source?.display_name || w.host_venue?.display_name,
      DOI: doi,
      // Prefer stable identifiers (DOI, then the OpenAlex record page) over a
      // landing-page URL that can rot (dead CiteSeerX links, flaky repos).
      URL: doi ? `https://doi.org/${doi}` : w.id || w.primary_location?.landing_page_url,
    },
    external_ids: {
      openalex: w.id ? String(w.id).replace("https://openalex.org/", "") : undefined,
      DOI: doi,
      pmid: w.ids?.pmid ? String(w.ids.pmid).replace(/.*\//, "") : undefined,
    },
    abstract: reconstructAbstract(w.abstract_inverted_index),
    oa_pdf_url: w.best_oa_location?.pdf_url || w.primary_location?.pdf_url || w.open_access?.oa_url || undefined,
    source: "openalex",
  };
}

export async function openAlexSearch(query: string, perPage = 6): Promise<WorkRecord[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(
    query
  )}&per_page=${perPage}&mailto=${encodeURIComponent(MAILTO)}`;
  const data = await getJSON(url);
  return (data?.results || []).map(openAlexToRecord);
}

export async function openAlexTitleSearch(title: string, perPage = 5): Promise<WorkRecord[]> {
  const url = `https://api.openalex.org/works?filter=${encodeURIComponent(
    "title.search:" + title
  )}&per_page=${perPage}&mailto=${encodeURIComponent(MAILTO)}`;
  const data = await getJSON(url);
  return (data?.results || []).map(openAlexToRecord);
}

export async function openAlexByDOI(doi: string): Promise<WorkRecord | null> {
  const url = `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?mailto=${encodeURIComponent(MAILTO)}`;
  const data = await getJSON(url);
  return data && !data.error ? openAlexToRecord(data) : null;
}

// ---------- Crossref ----------

function crossrefToRecord(it: any): WorkRecord {
  const authors: CSLName[] = (it.author || []).slice(0, 12).map((a: any) => ({
    family: a.family || a.name || "",
    given: a.given,
  }));
  const year =
    it.issued?.["date-parts"]?.[0]?.[0] ||
    it["published-print"]?.["date-parts"]?.[0]?.[0] ||
    it["published-online"]?.["date-parts"]?.[0]?.[0];
  const abstract = it.abstract
    ? String(it.abstract).replace(/<[^>]+>/g, "").trim()
    : undefined;
  return {
    csl: {
      type: it.type === "proceedings-article" ? "paper-conference" : "article-journal",
      title: Array.isArray(it.title) ? it.title[0] : it.title,
      author: authors,
      issued: year ? { "date-parts": [[year]] } : undefined,
      "container-title": Array.isArray(it["container-title"])
        ? it["container-title"][0]
        : it["container-title"],
      DOI: it.DOI,
      URL: it.URL || (it.DOI ? `https://doi.org/${it.DOI}` : undefined),
    },
    external_ids: { DOI: it.DOI, URL: it.URL },
    abstract,
    score: it.score,
    source: "crossref",
  };
}

export async function crossrefSearch(refOrQuery: string, rows = 5): Promise<WorkRecord[]> {
  const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(
    refOrQuery
  )}&rows=${rows}&select=DOI,title,author,issued,container-title,type,URL,score,abstract&mailto=${encodeURIComponent(
    MAILTO
  )}`;
  const data = await getJSON(url);
  return (data?.message?.items || []).map(crossrefToRecord);
}

export async function crossrefTitleSearch(title: string, author?: string, rows = 5): Promise<WorkRecord[]> {
  const params = new URLSearchParams({
    rows: String(rows),
    select: "DOI,title,author,issued,container-title,type,URL,score",
    mailto: MAILTO,
  });
  params.set("query.title", title);
  if (author) params.set("query.author", author);
  const data = await getJSON(`https://api.crossref.org/works?${params.toString()}`);
  return (data?.message?.items || []).map(crossrefToRecord);
}

export async function crossrefByDOI(doi: string): Promise<WorkRecord | null> {
  const url = `https://api.crossref.org/works/${encodeURIComponent(doi)}?mailto=${encodeURIComponent(MAILTO)}`;
  const data = await getJSON(url);
  return data?.message ? crossrefToRecord(data.message) : null;
}

// ---------- Semantic Scholar ----------

function s2Headers(): Record<string, string> {
  return S2_KEY ? { "x-api-key": S2_KEY } : {};
}

function s2ToRecord(p: any): WorkRecord {
  const authors: CSLName[] = (p.authors || []).slice(0, 12).map((a: any) => {
    const parts = (a.name || "").split(" ");
    return { family: parts[parts.length - 1] || a.name, given: parts.slice(0, -1).join(" ") };
  });
  return {
    csl: {
      type: "article-journal",
      title: p.title,
      author: authors,
      issued: p.year ? { "date-parts": [[p.year]] } : undefined,
      "container-title": p.venue,
      DOI: p.externalIds?.DOI,
      URL: p.url || (p.externalIds?.DOI ? `https://doi.org/${p.externalIds.DOI}` : undefined),
    },
    external_ids: {
      s2_corpusId: p.paperId,
      DOI: p.externalIds?.DOI,
      arxiv: p.externalIds?.ArXiv,
      pmid: p.externalIds?.PubMed,
    },
    abstract: p.abstract || undefined,
    oa_pdf_url: p.openAccessPdf?.url || undefined,
    source: "s2",
  };
}

const S2_FIELDS = "title,abstract,year,authors,venue,url,externalIds,openAccessPdf";

export async function s2Search(query: string, limit = 6): Promise<WorkRecord[]> {
  const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(
    query
  )}&limit=${limit}&fields=${S2_FIELDS}`;
  const data = await getJSON(url, { headers: s2Headers() });
  return (data?.data || []).map(s2ToRecord);
}

// Best single title match — clean canonical records for well-known papers
// (e.g. avoids predatory 2025 re-posts that pollute Crossref/OpenAlex title search).
export async function s2TitleMatch(title: string): Promise<WorkRecord[]> {
  const url = `https://api.semanticscholar.org/graph/v1/paper/search/match?query=${encodeURIComponent(
    title
  )}&fields=${S2_FIELDS}`;
  const data = await getJSON(url, { headers: s2Headers() });
  return (data?.data || []).map(s2ToRecord);
}

// Recommendations seeded by a paper the author already cites (real semantic similarity).
export async function s2RecommendForPaper(
  doiOrId: string,
  limit = 10
): Promise<WorkRecord[]> {
  const id = doiOrId.startsWith("10.") ? `DOI:${doiOrId}` : doiOrId;
  const url = `https://api.semanticscholar.org/recommendations/v1/papers/forpaper/${encodeURIComponent(
    id
  )}?limit=${limit}&fields=${S2_FIELDS}`;
  const data = await getJSON(url, { headers: s2Headers() });
  return (data?.recommendedPapers || []).map(s2ToRecord);
}

// Fetch a cited work's abstract for the claim-support audit.
export async function fetchAbstractFor(ids: ExternalIds): Promise<WorkRecord | null> {
  if (ids.DOI) {
    const id = `DOI:${ids.DOI}`;
    const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(
      id
    )}?fields=${S2_FIELDS}`;
    const data = await getJSON(url, { headers: s2Headers() });
    if (data?.title) return s2ToRecord(data);
    const oa = await openAlexByDOI(ids.DOI);
    if (oa?.abstract) return oa;
  }
  if (ids.s2_corpusId) {
    const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(ids.s2_corpusId)}?fields=${S2_FIELDS}`;
    const data = await getJSON(url, { headers: s2Headers() });
    if (data?.title) return s2ToRecord(data);
  }
  if (ids.arxiv) {
    const url = `https://api.semanticscholar.org/graph/v1/paper/ARXIV:${encodeURIComponent(ids.arxiv)}?fields=${S2_FIELDS}`;
    const data = await getJSON(url, { headers: s2Headers() });
    if (data?.title) return s2ToRecord(data);
  }
  if (ids.openalex) {
    const url = `https://api.openalex.org/works/${ids.openalex}?mailto=${encodeURIComponent(MAILTO)}`;
    const data = await getJSON(url);
    if (data) return openAlexToRecord(data);
  }
  return null;
}

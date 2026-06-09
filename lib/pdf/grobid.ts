// GROBID integration (ADR-0001). Sends the PDF to a GROBID service and converts
// its TEI-XML into our typed IR. Used when GROBID_URL is set and reachable;
// otherwise lib/pdf/parse.ts falls back to the in-process parser.
//
// TEI structure consumed:
//   teiHeader/fileDesc/titleStmt/title                      -> title
//   teiHeader/profileDesc/abstract//p                       -> abstract
//   sourceDesc/biblStruct/analytic/author/persName          -> authors
//   text/body/div (head + p, with <ref type="bibr" target>) -> sections + in-text uses
//   text/back//listBibl/biblStruct[xml:id]                  -> citations (DOI from consolidation)

import { XMLParser } from "fast-xml-parser";
import {
  Block,
  Citation,
  CitationStore,
  CSLName,
  InlineToken,
  InTextUse,
  ParsedDocument,
  Section,
} from "@/lib/types";
import { uid } from "@/lib/util/text";
import { resolveReference } from "@/lib/resolve/resolver";

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#t", trimValues: true });

function base(url: string): string {
  return url.replace(/\/+$/, "");
}

export async function grobidAlive(url: string, ms = 5000): Promise<boolean> {
  try {
    const res = await fetch(`${base(url)}/api/isalive`, { signal: AbortSignal.timeout(ms) });
    return res.ok && /true/i.test(await res.text());
  } catch {
    return false;
  }
}

export async function grobidProcess(buf: ArrayBuffer, url: string, ms = 120000): Promise<string> {
  const fd = new FormData();
  fd.append("input", new Blob([buf], { type: "application/pdf" }), "paper.pdf");
  fd.append("consolidateCitations", "1"); // resolve refs to clean metadata + DOIs
  fd.append("includeRawCitations", "1");
  const res = await fetch(`${base(url)}/api/processFulltextDocument`, {
    method: "POST",
    body: fd,
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new Error(`GROBID ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.text();
}

// ---------- TEI helpers ----------

function arr<T>(x: T | T[] | undefined): T[] {
  return x == null ? [] : Array.isArray(x) ? x : [x];
}

function textOf(node: any): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  let out = node["#t"] ? String(node["#t"]) : "";
  for (const k of Object.keys(node)) {
    if (k.startsWith("@_") || k === "#t") continue;
    out += " " + textOf(node[k]);
  }
  return out.replace(/\s+/g, " ").trim();
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)));
}

function personNames(authorNode: any): CSLName[] {
  return arr(authorNode)
    .map((a) => a?.persName)
    .filter(Boolean)
    .map((pn: any) => {
      const forenames = arr(pn.forename).map((f: any) => (typeof f === "string" ? f : f["#t"])).filter(Boolean).join(" ");
      const surname = typeof pn.surname === "string" ? pn.surname : pn.surname?.["#t"] || "";
      return { family: String(surname).trim(), given: forenames.trim() || undefined };
    })
    .filter((n) => n.family);
}

function pickTitle(titleNode: any, level?: string): string | undefined {
  for (const t of arr(titleNode)) {
    if (!level || t?.["@_level"] === level) {
      const s = textOf(t);
      if (s) return s;
    }
  }
  const first = arr(titleNode)[0];
  return first ? textOf(first) || undefined : undefined;
}

function citationFromBiblStruct(bs: any): { xmlId: string; citation: Citation } {
  const xmlId = bs["@_xml:id"] || bs["@_xmlId"] || "";
  const analytic = bs.analytic;
  const monogr = bs.monogr;
  const title = pickTitle(analytic?.title, "a") || pickTitle(analytic?.title) || pickTitle(monogr?.title, "m") || pickTitle(monogr?.title);
  const authors = personNames(analytic?.author).concat(personNames(monogr?.author));
  const dateNode = arr(monogr?.imprint?.date)[0] || arr(monogr?.imprint)[0]?.date;
  const when = dateNode?.["@_when"] || textOf(dateNode);
  const year = when ? parseInt(String(when).slice(0, 4), 10) : undefined;
  const container = pickTitle(monogr?.title, "j") || pickTitle(monogr?.title, "m");
  const doi = arr(bs.idno).find((i: any) => /doi/i.test(i?.["@_type"] || ""))?.["#t"] || arr(bs.idno).find((i: any) => /doi/i.test(i?.["@_type"] || ""));
  const doiStr = typeof doi === "string" ? doi : doi?.["#t"];
  const raw = arr(bs.note).find((n: any) => /raw_reference/.test(n?.["@_type"] || ""));
  const rawStr = raw ? textOf(raw) : title || "";

  const external_ids = doiStr ? { DOI: String(doiStr).replace(/^https?:\/\/doi\.org\//, "") } : {};
  return {
    xmlId,
    citation: {
      csl: {
        type: container && analytic ? "article-journal" : "article-journal",
        title: title || rawStr,
        author: authors.length ? authors : undefined,
        issued: year ? { "date-parts": [[year]] } : undefined,
        "container-title": container,
        DOI: external_ids.DOI,
        URL: external_ids.DOI ? `https://doi.org/${external_ids.DOI}` : undefined,
      },
      raw_string: rawStr,
      external_ids,
      provenance: { parser: "grobid", resolved_via: external_ids.DOI ? "doi" : "none", confidence: external_ids.DOI ? 0.95 : 0.4, sources: external_ids.DOI ? ["grobid"] : [] },
      status: external_ids.DOI ? "resolved" : "low_confidence",
    },
  };
}

// Body is parsed from raw XML to preserve text/<ref> ordering within paragraphs.
function parseBody(teiXml: string, refMap: Record<string, string>, citations: CitationStore, uses: InTextUse[]): Section[] {
  const bodyMatch = teiXml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/);
  if (!bodyMatch) return [];
  const sections: Section[] = [];
  const divRe = /<div\b[^>]*>([\s\S]*?)<\/div>/g;
  let dm: RegExpExecArray | null;
  while ((dm = divRe.exec(bodyMatch[1]))) {
    const inner = dm[1];
    const headMatch = inner.match(/<head\b[^>]*>([\s\S]*?)<\/head>/);
    const heading = headMatch ? stripTags(headMatch[1]) : "";
    const sectionId = uid("s");
    const blocks: Block[] = [];
    const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(inner))) {
      const blockId = uid("b");
      blocks.push({ id: blockId, tokens: tokenizeParagraph(pm[1], refMap, citations, sectionId, blockId, uses) });
    }
    if (heading || blocks.length) sections.push({ id: sectionId, heading: heading || "Section", level: 1, blocks });
  }
  return sections;
}

function tokenizeParagraph(inner: string, refMap: Record<string, string>, citations: CitationStore, sectionId: string, blockId: string, uses: InTextUse[]): InlineToken[] {
  // GROBID isolates math in <formula> elements — collapse to a clean placeholder.
  inner = inner.replace(/<formula\b[^>]*>[\s\S]*?<\/formula>/gi, " [equation] ");
  const tokens: InlineToken[] = [];
  const refRe = /<ref\b[^>]*\btype="bibr"[^>]*>([\s\S]*?)<\/ref>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = refRe.exec(inner))) {
    const before = stripTags(inner.slice(last, m.index));
    if (before) tokens.push({ kind: "text", text: before + " " });
    const target = (m[0].match(/target="#?([^"]+)"/) || [])[1];
    const surface = stripTags(m[1]) || "[?]";
    const citeId = target ? refMap[target] : undefined;
    if (citeId && citations[citeId]) {
      tokens.push({ kind: "cite", citeId, surface_form: surface });
      uses.push({ citeId, sectionId, blockId, surface_form: surface });
    } else if (before || surface) {
      tokens.push({ kind: "text", text: surface });
    }
    last = refRe.lastIndex;
  }
  const tail = stripTags(inner.slice(last));
  if (tail) tokens.push({ kind: "text", text: " " + tail });
  return tokens;
}

export async function parseTEI(teiXml: string, filename = "paper.pdf", opts: { resolve?: boolean } = {}): Promise<ParsedDocument> {
  const doc = xml.parse(teiXml);
  const tei = doc.TEI || doc;
  const header = tei.teiHeader || {};
  const fileDesc = header.fileDesc || {};

  const title = textOf(arr(fileDesc.titleStmt?.title)[0]) || filename.replace(/\.pdf$/i, "");
  const abstractNode = header.profileDesc?.abstract;
  const abstract = abstractNode ? textOf(abstractNode) : undefined;
  const headerAuthors = personNames(fileDesc.sourceDesc?.biblStruct?.analytic?.author);

  // Citations from the bibliography.
  const back = tei.text?.back;
  const listBibl = arr(back?.div).map((d: any) => d.listBibl).find(Boolean) || back?.div?.listBibl || back?.listBibl;
  const biblStructs = arr(listBibl?.biblStruct);
  const citations: CitationStore = {};
  const refMap: Record<string, string> = {}; // TEI xml:id -> citeId
  const needResolve: { citeId: string; raw: string }[] = [];
  let n = 1;
  for (const bs of biblStructs) {
    const { xmlId, citation } = citationFromBiblStruct(bs);
    const citeId = uid("c");
    citation.number = n++;
    citations[citeId] = citation;
    if (xmlId) refMap[xmlId] = citeId;
    if (!citation.external_ids.DOI && citation.raw_string) needResolve.push({ citeId, raw: citation.raw_string });
  }

  // Optionally upgrade no-DOI references through the layered resolver.
  if (opts.resolve !== false && needResolve.length) {
    await Promise.all(
      needResolve.slice(0, 40).map(async ({ citeId, raw }) => {
        const r = await resolveReference(raw);
        if (r.status !== "unresolved") citations[citeId] = { ...r, number: citations[citeId].number };
      })
    );
  }

  const uses: InTextUse[] = [];
  const sections = parseBody(teiXml, refMap, citations, uses);

  return {
    id: uid("doc"),
    version: 0,
    meta: {
      title,
      abstract,
      authors: headerAuthors,
      detected_style: "ieee", // GROBID body uses numbered refs; in-text style is cosmetic
      style_confidence: 0.7,
    },
    sections,
    citations,
    in_text_uses: uses,
    provenance: { engine: "grobid", ocr: false, pages: 0, notes: ["Parsed with GROBID."] },
  };
}

export async function parseWithGrobid(buf: ArrayBuffer, url: string, filename: string): Promise<ParsedDocument> {
  const tei = await grobidProcess(buf, url);
  return parseTEI(tei, filename);
}

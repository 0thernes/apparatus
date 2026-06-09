// PDF → typed IR (the built-in fallback path; GROBID is pluggable separately).
// Implements the documented stages of docs/03 on a born-digital PDF:
// text-layer gate → structure → reference segmentation → in-text linking → resolve.

import { getDocumentProxy } from "unpdf";
import {
  Block,
  Citation,
  CitationStore,
  InlineToken,
  InTextUse,
  ParsedDocument,
  Section,
  StyleId,
} from "@/lib/types";
import { uid, extractYear, firstAuthorSurname } from "@/lib/util/text";
import { resolveReference } from "@/lib/resolve/resolver";
import { grobidAlive, parseWithGrobid } from "@/lib/pdf/grobid";

const HEADING_KEYWORDS =
  /^(abstract|introduction|related work|background|method(s|ology)?|approach|model|experiments?|evaluation|results?|analysis|discussion|limitations?|conclusions?|references|bibliography|acknowledg(e)?ments?|appendix)\b/i;

// Phrases that should never appear in legitimate body text — a lightweight
// indirect-prompt-injection signal (full detection diffs rendered vs extracted text).
const INJECTION_PATTERNS = [
  /ignore (all )?(previous|prior) instructions/i,
  /give a positive review/i,
  /do not (highlight|mention) (any )?(weakness|flaw)/i,
  /as an ai (language )?model/i,
  /system prompt/i,
];

export interface RawExtraction {
  text: string;
  pages: number;
}

export async function extractPdfText(buf: ArrayBuffer): Promise<RawExtraction> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const pages = pdf.numPages;
  let text = "";
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    text += itemsToLines(content.items) + "\n";
  }
  return { text, pages };
}

// Reconstruct visual lines from pdf.js text items by grouping on the Y coordinate.
// (extractText() merges everything with spaces, which destroys headings/structure.)
function itemsToLines(items: any[]): string {
  const lines: { y: number; parts: string[] }[] = [];
  let cur: { y: number; parts: string[] } | null = null;
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const y = it.transform ? it.transform[5] : 0;
    if (cur === null || Math.abs(y - cur.y) > 3) {
      cur = { y, parts: [it.str] };
      lines.push(cur);
    } else {
      cur.parts.push(it.str);
    }
  }
  return lines
    .map((l) => l.parts.join(" ").replace(/\s+/g, " ").trim())
    .filter((l) => l && !/^preprint\s*[-–]\s*page\s*\d+$/i.test(l))
    .join("\n");
}

export async function parsePdf(buf: ArrayBuffer, filename = "paper.pdf"): Promise<ParsedDocument> {
  // Prefer GROBID when a service is configured and reachable (ADR-0001).
  const grobidUrl = process.env.GROBID_URL?.trim();
  if (grobidUrl) {
    try {
      if (await grobidAlive(grobidUrl)) return await parseWithGrobid(buf, grobidUrl, filename);
    } catch {
      /* fall through to the in-process parser */
    }
  }

  const { text, pages } = await extractPdfText(buf);
  const notes: string[] = [];

  // Stage A — text-layer gate.
  const density = text.replace(/\s/g, "").length / Math.max(1, pages);
  const scanned = density < 200;
  if (scanned) {
    notes.push(
      "Low text density — this looks like a scanned/image PDF. The built-in parser needs a text layer; run OCR (or point GROBID_URL at a GROBID service) for best results."
    );
  }

  // Security — surface (not silently strip) suspected hidden instructions.
  const hidden: string[] = [];
  for (const re of INJECTION_PATTERNS) {
    const m = text.match(re);
    if (m) hidden.push(m[0]);
  }
  if (hidden.length) {
    notes.push(
      `Detected ${hidden.length} suspicious instruction-like phrase(s) in the document text; these are treated as data and ignored by the agent.`
    );
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/ /g, " ").trimEnd());

  const { title, authorsLine, sectionsRaw, referencesRaw } = splitDocument(lines);

  // Stage G — detect style from in-text markers + reference list shape.
  const style = detectStyle(text, referencesRaw);

  // Stage D — segment the reference list.
  const refEntries = segmentReferences(referencesRaw, style);

  // Stage E/F — resolve each reference to a real record (or abstain), in parallel.
  const citations: CitationStore = {};
  const numberToCiteId: Record<number, string> = {};
  const resolved = await Promise.all(
    refEntries.map(async (e) => ({ e, cit: await resolveReference(e.raw) }))
  );
  resolved.forEach(({ e, cit }, idx) => {
    const citeId = uid("c");
    cit.number = e.num ?? idx + 1;
    citations[citeId] = cit;
    if (e.num != null) numberToCiteId[e.num] = citeId;
  });

  // Author-year index for non-numeric linking.
  const authorYearIndex = buildAuthorYearIndex(citations);

  // Stages B/C — sections → blocks → tokens, linking in-text markers.
  const in_text_uses: InTextUse[] = [];
  const sections: Section[] = sectionsRaw.map((sr) => {
    const sectionId = uid("s");
    const blocks: Block[] = paragraphs(sr.body).map((para) => {
      const blockId = uid("b");
      const tokens = tokenizeParagraph(para, style, {
        numberToCiteId,
        authorYearIndex,
        citations,
        sectionId,
        blockId,
        sink: in_text_uses,
      });
      return { id: blockId, tokens };
    });
    return { id: sectionId, heading: sr.heading, level: sr.level, blocks };
  });

  const abstract = sectionsRaw.find((s) => /^abstract/i.test(s.heading))?.body;

  return {
    id: uid("doc"),
    version: 0,
    meta: {
      title: title || filename.replace(/\.pdf$/i, ""),
      abstract,
      authors: parseAuthors(authorsLine),
      detected_style: style,
      style_confidence: style === "unknown" ? 0.3 : 0.8,
    },
    sections: sections.filter((s) => !/^abstract/i.test(s.heading)),
    citations,
    in_text_uses,
    provenance: {
      engine: "fallback",
      ocr: false,
      pages,
      notes,
      hidden_text_spans: hidden.length ? hidden : undefined,
    },
  };
}

// ---------- structure ----------

interface SectionRaw {
  heading: string;
  level: number;
  body: string;
}

function isHeading(line: string): { ok: boolean; level: number; heading: string } {
  const t = line.trim();
  if (!t || t.length > 80) return { ok: false, level: 0, heading: "" };
  const numbered = t.match(/^(\d+(?:\.\d+)*)\.?\s+([A-Z][\w\s,:\-]+)$/);
  if (numbered) {
    const level = numbered[1].split(".").length;
    return { ok: true, level, heading: t };
  }
  if (HEADING_KEYWORDS.test(t) && t.split(" ").length <= 6) {
    return { ok: true, level: 1, heading: t };
  }
  return { ok: false, level: 0, heading: "" };
}

function splitDocument(lines: string[]): {
  title: string;
  authorsLine: string;
  sectionsRaw: SectionRaw[];
  referencesRaw: string;
} {
  // Title = leading non-empty lines until the first heading/Abstract.
  let i = 0;
  const titleLines: string[] = [];
  while (i < lines.length && !isHeading(lines[i]).ok && titleLines.length < 3) {
    if (lines[i].trim()) titleLines.push(lines[i].trim());
    i++;
  }
  const title = titleLines.slice(0, 2).join(" ");
  const authorsLine = titleLines.slice(2).join(" ");

  const sectionsRaw: SectionRaw[] = [];
  let referencesRaw = "";
  let cur: SectionRaw | null = null;
  let inRefs = false;

  for (; i < lines.length; i++) {
    const h = isHeading(lines[i]);
    if (h.ok) {
      if (/^(references|bibliography)\b/i.test(h.heading)) {
        inRefs = true;
        cur = null;
        continue;
      }
      inRefs = false;
      cur = { heading: h.heading, level: h.level, body: "" };
      sectionsRaw.push(cur);
      continue;
    }
    if (inRefs) {
      referencesRaw += lines[i] + "\n";
    } else if (cur) {
      cur.body += lines[i] + "\n";
    }
  }

  return { title, authorsLine, sectionsRaw, referencesRaw };
}

function paragraphs(body: string): string[] {
  // Join wrapped lines; split on blank lines into paragraphs.
  const blocks = body
    .split(/\n\s*\n/)
    .map((b) => b.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return blocks.length ? blocks : [body.replace(/\s+/g, " ").trim()].filter(Boolean);
}

function parseAuthors(line: string) {
  if (!line) return [];
  return line
    .split(/,|\band\b/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((name) => {
      const parts = name.split(" ");
      return { family: parts[parts.length - 1], given: parts.slice(0, -1).join(" ") };
    });
}

// ---------- references ----------

function detectStyle(text: string, referencesRaw: string): StyleId {
  const numericInText = (text.match(/\[\d+(?:\s*,\s*\d+)*\]/g) || []).length;
  const numericRefs = (referencesRaw.match(/^\s*\[\d+\]/gm) || []).length;
  const authorYear = (text.match(/\([A-Z][A-Za-z]+(?: et al\.| and [A-Z][A-Za-z]+)?,?\s*\d{4}[a-z]?\)/g) || [])
    .length;
  if (numericInText + numericRefs >= authorYear) return "ieee";
  if (authorYear > 0) return "apa";
  return "unknown";
}

interface RefEntry {
  num?: number;
  raw: string;
}

function segmentReferences(referencesRaw: string, style: StyleId): RefEntry[] {
  const text = referencesRaw.trim();
  if (!text) return [];
  // Numeric: split on "[n]" markers.
  if (/\[\d+\]/.test(text)) {
    const out: RefEntry[] = [];
    const re = /\[(\d+)\]\s*/g;
    const indices: { num: number; start: number; end: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) indices.push({ num: parseInt(m[1], 10), start: m.index, end: re.lastIndex });
    for (let i = 0; i < indices.length; i++) {
      const seg = text.slice(indices[i].end, i + 1 < indices.length ? indices[i + 1].start : undefined);
      out.push({ num: indices[i].num, raw: seg.replace(/\s+/g, " ").trim() });
    }
    return out.filter((e) => e.raw.length > 8);
  }
  // Author-year / unnumbered: split on blank lines, then on hanging "Surname, X." starts.
  const chunks = text
    .split(/\n(?=[A-Z][A-Za-z'\-]+,\s)/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 12);
  return chunks.map((raw) => ({ raw }));
}

function buildAuthorYearIndex(citations: CitationStore): Record<string, string> {
  const idx: Record<string, string> = {};
  for (const [citeId, c] of Object.entries(citations)) {
    const surname = c.csl.author?.[0]?.family?.toLowerCase() || firstAuthorSurname(c.raw_string);
    const year = c.csl.issued?.["date-parts"]?.[0]?.[0] || extractYear(c.raw_string);
    if (surname && year) idx[`${surname}|${year}`] = citeId;
  }
  return idx;
}

// ---------- in-text linking ----------

interface LinkCtx {
  numberToCiteId: Record<number, string>;
  authorYearIndex: Record<string, string>;
  citations: CitationStore;
  sectionId: string;
  blockId: string;
  sink: InTextUse[];
}

function tokenizeParagraph(para: string, style: StyleId, ctx: LinkCtx): InlineToken[] {
  const tokens: InlineToken[] = [];
  const marker = style === "apa"
    ? /\(([A-Z][A-Za-z]+(?: et al\.| and [A-Z][A-Za-z]+| & [A-Z][A-Za-z]+)?),?\s*(\d{4})[a-z]?\)/g
    : /\[(\d+(?:\s*,\s*\d+)*)\]/g;

  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = marker.exec(para))) {
    if (m.index > last) tokens.push({ kind: "text", text: para.slice(last, m.index) });
    if (style === "apa") {
      const surname = m[1].split(/\s|,/)[0].toLowerCase();
      const citeId = ctx.authorYearIndex[`${surname}|${m[2]}`];
      pushCite(tokens, ctx, citeId, m[0]);
    } else {
      const nums = m[1].split(",").map((x) => parseInt(x.trim(), 10));
      nums.forEach((n, i) => {
        const citeId = ctx.numberToCiteId[n];
        pushCite(tokens, ctx, citeId, `[${n}]`);
        if (i < nums.length - 1) tokens.push({ kind: "text", text: "" });
      });
    }
    last = marker.lastIndex;
  }
  if (last < para.length) tokens.push({ kind: "text", text: para.slice(last) });
  return tokens;
}

function pushCite(tokens: InlineToken[], ctx: LinkCtx, citeId: string | undefined, surface: string) {
  if (!citeId) {
    // Unlinkable marker — keep it as visible text rather than inventing a target.
    tokens.push({ kind: "text", text: surface });
    return;
  }
  tokens.push({ kind: "cite", citeId, surface_form: surface });
  ctx.sink.push({ citeId, sectionId: ctx.sectionId, blockId: ctx.blockId, surface_form: surface });
}

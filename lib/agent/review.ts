// Peer review: missing-work discovery + existing-citation audit (docs/04 §3).
// Grounded by construction — findings only ever cite real retrieved records.

import { Citation, Evidence, Finding, LLMConfig, ParsedDocument } from "@/lib/types";
import {
  openAlexSearch,
  s2Search,
  s2RecommendForPaper,
  fetchAbstractFor,
  WorkRecord,
} from "@/lib/literature/client";
import { llmJSON } from "@/lib/llm/client";
import { blockText, citationsInOrder } from "@/lib/doc/document";
import { renderInText } from "@/lib/citation/csl";
import { extractPlainText } from "@/lib/pdf/extract";
import { normalizeTitle, tokenSet, truncate, uid } from "@/lib/util/text";

// Fetch an open-access PDF (https-only, size/time-capped) and extract its text.
async function fetchPdfTextSafe(url: string): Promise<string | null> {
  try {
    if (!/^https:\/\//i.test(url)) return null; // https only (SSRF guard; full gauntlet per docs/06)
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Apparatus (research assistant)" } });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") || "";
    if (!/pdf/i.test(ct) && !/\.pdf($|\?)/i.test(url)) return null;
    const len = parseInt(res.headers.get("content-length") || "0", 10);
    if (len && len > 15 * 1024 * 1024) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 20 * 1024 * 1024) return null;
    return await extractPlainText(buf, 50000);
  } catch {
    return null;
  }
}

// Select the passages of a full text most relevant to a claim (token overlap).
async function fullTextPassages(url: string, claim: string, k = 2): Promise<string> {
  const text = await fetchPdfTextSafe(url);
  if (!text || text.length < 400) return "";
  const claimTokens = tokenSet(claim);
  const W = 900, S = 600;
  const windows: string[] = [];
  for (let i = 0; i < text.length && windows.length < 120; i += S) windows.push(text.slice(i, i + W));
  const scored = windows
    .map((w) => { const wt = tokenSet(w); let s = 0; for (const t of claimTokens) if (wt.has(t)) s++; return { w, s }; })
    .sort((a, b) => b.s - a.s);
  const top = scored.slice(0, k).filter((x) => x.s >= 2).map((x) => x.w);
  return top.length ? top.join(" […] ") : "";
}

export interface ReviewResult {
  findings: Finding[];
  log: string[];
}

function paperSummary(doc: ParsedDocument): string {
  const heads = doc.sections.map((s) => s.heading).join("; ");
  return `Title: ${doc.meta.title}\nAbstract: ${doc.meta.abstract || "(none)"}\nSections: ${heads}`;
}

function citedKeys(doc: ParsedDocument): { dois: Set<string>; titles: Set<string> } {
  const dois = new Set<string>();
  const titles = new Set<string>();
  for (const c of Object.values(doc.citations)) {
    if (c.external_ids.DOI) dois.add(c.external_ids.DOI.toLowerCase());
    if (c.csl.title) titles.add(normalizeTitle(c.csl.title));
  }
  return { dois, titles };
}

function isAlreadyCited(r: WorkRecord, cited: { dois: Set<string>; titles: Set<string> }): boolean {
  if (r.external_ids.DOI && cited.dois.has(r.external_ids.DOI.toLowerCase())) return true;
  if (r.csl.title && cited.titles.has(normalizeTitle(r.csl.title))) return true;
  return false;
}

function dedupeRecords(records: WorkRecord[]): WorkRecord[] {
  const seen = new Set<string>();
  const out: WorkRecord[] = [];
  for (const r of records) {
    const key = r.external_ids.DOI?.toLowerCase() || (r.csl.title ? normalizeTitle(r.csl.title) : "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function recordToEvidence(r: WorkRecord, method: Evidence["method"]): Evidence {
  return {
    source_id: r.external_ids.DOI || r.external_ids.openalex || r.external_ids.s2_corpusId || r.csl.title || "",
    title: r.csl.title || "(untitled)",
    url: r.csl.URL || (r.external_ids.DOI ? `https://doi.org/${r.external_ids.DOI}` : "#"),
    year: r.csl.issued?.["date-parts"]?.[0]?.[0],
    authors: (r.csl.author || []).map((a) => a.family).slice(0, 3).join(", "),
    abstract_snippet: r.abstract ? truncate(r.abstract, 280) : undefined,
    method,
  };
}

// Find the sentence a citation is attached to (for the claim audit).
function claimForCite(doc: ParsedDocument, citeId: string): { text: string; sectionId: string; blockId: string } | null {
  const style = doc.meta.detected_style;
  for (const s of doc.sections) {
    for (const b of s.blocks) {
      if (!b.tokens.some((t) => t.kind === "cite" && t.citeId === citeId)) continue;
      const full = blockText(b, doc.citations, style);
      const label = renderInText(doc.citations[citeId], style);
      const idx = full.indexOf(label);
      let sentence = full;
      if (idx >= 0) {
        const start = full.lastIndexOf(".", idx) + 1;
        let end = full.indexOf(".", idx);
        if (end < 0) end = full.length;
        sentence = full.slice(start, end + 1).trim();
      }
      return { text: sentence || full, sectionId: s.id, blockId: b.id };
    }
  }
  return null;
}

export async function peerReview(doc: ParsedDocument, cfg: LLMConfig): Promise<ReviewResult> {
  const log: string[] = [];
  const findings: Finding[] = [];
  const cited = citedKeys(doc);

  // ---------------- Missing work ----------------
  let topics: string[] = [];
  try {
    const t = await llmJSON<{ topics: string[] }>(
      cfg,
      "You extract 3-5 concise literature-search topics (3-6 words each) from a paper so we can find related work. Return JSON {\"topics\": string[]}. No commentary.",
      paperSummary(doc)
    );
    topics = (t.topics || []).slice(0, 4);
  } catch (e: any) {
    log.push(`Topic extraction failed (${e.message}); falling back to the title.`);
    topics = [doc.meta.title];
  }
  log.push(`Searching for missing work on: ${topics.join(" · ")}`);

  const pool: WorkRecord[] = [];
  // Real semantic seed (recommendations from a cited paper) + topic searches, all in parallel.
  const seedDoi = citationsInOrder(doc).find((c) => c.external_ids.DOI)?.external_ids.DOI;
  const tasks: Promise<WorkRecord[]>[] = [];
  if (seedDoi) {
    tasks.push(
      s2RecommendForPaper(seedDoi, 10).then((rs) => {
        rs.forEach((r) => ((r as any)._method = "recommendation"));
        return rs;
      })
    );
  }
  for (const topic of topics.slice(0, 3)) {
    tasks.push(openAlexSearch(topic, 5), s2Search(topic, 4));
  }
  const batches = await Promise.all(tasks);
  batches.forEach((rs) => {
    rs.forEach((r) => ((r as any)._method = (r as any)._method || "keyword"));
    pool.push(...rs);
  });
  if (seedDoi && batches[0]?.length) log.push(`Semantic Scholar recommended ${batches[0].length} related papers from your bibliography.`);

  const candidates = dedupeRecords(pool).filter((r) => !isAlreadyCited(r, cited)).slice(0, 12);
  log.push(`${candidates.length} candidate papers not already cited.`);

  if (candidates.length) {
    try {
      const numbered = candidates
        .map((r, i) => `[${i}] ${r.csl.title} (${r.csl.issued?.["date-parts"]?.[0]?.[0] || "?"}). ${truncate(r.abstract || "", 200)}`)
        .join("\n");
      const pick = await llmJSON<{ picks: { index: number; section: string; rationale: string; confidence: number }[] }>(
        cfg,
        "You are a peer reviewer. From the CANDIDATE related papers (all real, retrieved from academic search), choose the 3-4 most worth citing that strengthen the paper. Tie each to the most relevant section heading. Only reference candidates by their index; never invent a paper. Return JSON {\"picks\":[{\"index\":number,\"section\":string,\"rationale\":string,\"confidence\":number}]}.",
        `PAPER:\n${paperSummary(doc)}\n\nCANDIDATES:\n${numbered}`
      );
      for (const p of (pick.picks || []).slice(0, 4)) {
        const r = candidates[p.index];
        if (!r) continue;
        const method = ((r as any)._method as Evidence["method"]) || "keyword";
        const section = doc.sections.find((s) => s.heading.toLowerCase().includes((p.section || "").toLowerCase().replace(/^\d+\s*/, "")));
        findings.push({
          id: uid("f"),
          type: "missing_citation",
          severity: "suggestion",
          sectionId: section?.id || doc.sections[0]?.id || "",
          anchor: section ? { blockId: section.blocks[0]?.id } : undefined,
          claim_text: p.section || "Related work",
          evidence: recordToEvidence(r, method),
          suggestion: p.rationale,
          confidence: Math.min(0.9, p.confidence || 0.6),
        });
      }
    } catch (e: any) {
      log.push(`Missing-work selection failed (${e.message}).`);
    }
  } else {
    log.push("No uncited related work surfaced — reported honestly rather than padded.");
  }

  // ---------------- Existing-citation audit ----------------
  const uniqueCited = citationsInOrder(doc).filter((c) => c.status !== "unresolved");
  const auditTargets = uniqueCited.slice(0, 8);
  if (uniqueCited.length > auditTargets.length) {
    log.push(`Auditing the first ${auditTargets.length} of ${uniqueCited.length} citations (slice limit).`);
  }

  type AuditItem = { i: number; claim: string; title: string; sourceText: string; verified: Evidence["verified"]; sectionId: string; blockId: string; ev: Evidence };
  // Fetch abstracts + full text for all audited citations in parallel.
  const prepared = await Promise.all(
    auditTargets.map(async (c) => {
      const citeId = Object.keys(doc.citations).find((k) => doc.citations[k] === c)!;
      const claim = claimForCite(doc, citeId);
      if (!claim) return null;
      // Prefer text kept from resolution (reliable, no rate-limited re-fetch);
      // only call the API if the citation carries neither abstract nor OA URL.
      let abstractText = c.abstract || "";
      let oaUrl = c.oa_pdf_url;
      if (!abstractText && !oaUrl) {
        const fetched = await fetchAbstractFor(c.external_ids);
        abstractText = fetched?.abstract || "";
        oaUrl = fetched?.oa_pdf_url;
      }
      let sourceText = abstractText;
      let verified: Evidence["verified"] = sourceText ? "abstract_only" : "metadata_only";
      if (oaUrl) {
        const passages = await fullTextPassages(oaUrl, claim.text);
        if (passages) {
          sourceText = passages;
          verified = "full_text";
        }
      }
      const ev: Evidence = {
        source_id: c.external_ids.DOI || c.external_ids.openalex || c.external_ids.s2_corpusId || c.csl.title || "",
        title: c.csl.title || c.raw_string,
        url: c.csl.URL || (c.external_ids.DOI ? `https://doi.org/${c.external_ids.DOI}` : "#"),
        year: c.csl.issued?.["date-parts"]?.[0]?.[0],
        authors: (c.csl.author || []).map((a) => a.family).slice(0, 3).join(", "),
        abstract_snippet: sourceText ? truncate(sourceText, 280) : undefined,
        method: "cited_lookup",
        verified,
      };
      return { claim, sourceText, verified, ev, title: c.csl.title || c.raw_string };
    })
  );

  const items: AuditItem[] = [];
  for (const a of prepared) {
    if (!a) continue;
    if (!a.sourceText) {
      findings.push({
        id: uid("f"),
        type: "weak_support",
        severity: "info",
        sectionId: a.claim.sectionId,
        anchor: { blockId: a.claim.blockId },
        claim_text: a.claim.text,
        evidence: a.ev,
        suggestion: `Couldn't retrieve the source text for "${truncate(a.title, 80)}", so support is unverified — check this citation manually.`,
        confidence: 0.3,
      });
      continue;
    }
    items.push({ i: items.length, claim: a.claim.text, title: a.title, sourceText: a.sourceText, verified: a.verified, sectionId: a.claim.sectionId, blockId: a.claim.blockId, ev: a.ev });
  }

  if (items.length) {
    try {
      const payload = items
        .map((it) => `[${it.i}] CLAIM: ${it.claim}\nCITED SOURCE: ${it.title}\nSOURCE TEXT (${it.verified}): ${truncate(it.sourceText, 800)}`)
        .join("\n\n");
      const res = await llmJSON<{ verdicts: { i: number; label: string; confidence: number; rationale_span: string }[] }>(
        cfg,
        "You verify whether a cited source supports the claim it is attached to, using ONLY the provided source text (full-text passages or an abstract). Labels: SUPPORTED, PARTIALLY_SUPPORTED, UNSUPPORTED, UNCERTAIN. If the text lacks the detail to judge, use UNCERTAIN — do not guess. Give a short rationale_span quoting the source. Return JSON {\"verdicts\":[{\"i\":number,\"label\":string,\"confidence\":number,\"rationale_span\":string}]}.",
        payload
      );
      for (const v of res.verdicts || []) {
        const it = items.find((x) => x.i === v.i);
        if (!it) continue;
        if (v.label === "SUPPORTED") continue; // no finding needed
        const type = v.label === "UNSUPPORTED" ? "unsupported_claim" : "weak_support";
        const basis = it.verified === "full_text" ? "Based on full text." : "Based on abstract only.";
        findings.push({
          id: uid("f"),
          type,
          severity: v.label === "UNSUPPORTED" ? "warning" : "suggestion",
          sectionId: it.sectionId,
          anchor: { blockId: it.blockId },
          claim_text: it.claim,
          evidence: { ...it.ev, rationale_span: v.rationale_span },
          suggestion:
            v.label === "UNSUPPORTED"
              ? `The cited source does not appear to support this claim. Reconsider the citation or soften the claim. (${basis})`
              : `The cited source only partially supports this claim. Consider adding support or qualifying it. (${basis})`,
          confidence: Math.min(it.verified === "full_text" ? 0.85 : 0.7, v.confidence || 0.5),
        });
      }
      const ftCount = items.filter((x) => x.verified === "full_text").length;
      log.push(`Audited ${items.length} citations against their sources (${ftCount} via full text, ${items.length - ftCount} via abstract).`);
    } catch (e: any) {
      log.push(`Claim audit failed (${e.message}).`);
    }
  }

  return { findings, log };
}

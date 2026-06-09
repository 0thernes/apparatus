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
import { normalizeTitle, truncate, uid } from "@/lib/util/text";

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
  // Real semantic seed: recommendations from a paper the author already cites.
  const seedDoi = citationsInOrder(doc).find((c) => c.external_ids.DOI)?.external_ids.DOI;
  if (seedDoi) {
    const recs = await s2RecommendForPaper(seedDoi, 10);
    recs.forEach((r) => ((r as any)._method = "recommendation"));
    pool.push(...recs);
    if (recs.length) log.push(`Semantic Scholar recommended ${recs.length} related papers from your bibliography.`);
  }
  for (const topic of topics.slice(0, 3)) {
    const [oa, s2] = await Promise.all([openAlexSearch(topic, 5), s2Search(topic, 4)]);
    [...oa, ...s2].forEach((r) => ((r as any)._method = (r as any)._method || "keyword"));
    pool.push(...oa, ...s2);
  }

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

  const items: { i: number; citeId: string; claim: string; title: string; abstract: string; sectionId: string; blockId: string; cit: Citation; ev: Evidence }[] = [];
  for (let i = 0; i < auditTargets.length; i++) {
    const c = auditTargets[i];
    const citeId = Object.keys(doc.citations).find((k) => doc.citations[k] === c)!;
    const claim = claimForCite(doc, citeId);
    if (!claim) continue;
    const fetched = await fetchAbstractFor(c.external_ids);
    const abstract = fetched?.abstract || "";
    const ev: Evidence = {
      source_id: c.external_ids.DOI || c.external_ids.openalex || c.external_ids.s2_corpusId || c.csl.title || "",
      title: c.csl.title || c.raw_string,
      url: c.csl.URL || (c.external_ids.DOI ? `https://doi.org/${c.external_ids.DOI}` : "#"),
      year: c.csl.issued?.["date-parts"]?.[0]?.[0],
      authors: (c.csl.author || []).map((a) => a.family).slice(0, 3).join(", "),
      abstract_snippet: abstract ? truncate(abstract, 280) : undefined,
      method: "cited_lookup",
      verified: abstract ? "abstract_only" : "metadata_only",
    };
    if (!abstract) {
      findings.push({
        id: uid("f"),
        type: "weak_support",
        severity: "info",
        sectionId: claim.sectionId,
        anchor: { blockId: claim.blockId },
        claim_text: claim.text,
        evidence: ev,
        suggestion: `Could not retrieve an abstract for "${truncate(c.csl.title || c.raw_string, 80)}", so support is unverified. Check this citation manually.`,
        confidence: 0.3,
      });
      continue;
    }
    items.push({ i: items.length, citeId, claim: claim.text, title: c.csl.title || c.raw_string, abstract, sectionId: claim.sectionId, blockId: claim.blockId, cit: c, ev });
  }

  if (items.length) {
    try {
      const payload = items
        .map((it) => `[${it.i}] CLAIM: ${it.claim}\nCITED SOURCE: ${it.title}\nSOURCE ABSTRACT: ${truncate(it.abstract, 600)}`)
        .join("\n\n");
      const res = await llmJSON<{ verdicts: { i: number; label: string; confidence: number; rationale_span: string }[] }>(
        cfg,
        "You verify whether a cited source supports the claim it is attached to, using ONLY the provided abstract. Labels: SUPPORTED, PARTIALLY_SUPPORTED, UNSUPPORTED, UNCERTAIN. If the abstract lacks the detail to judge, use UNCERTAIN — do not guess. Give a short rationale_span quoting the abstract. Return JSON {\"verdicts\":[{\"i\":number,\"label\":string,\"confidence\":number,\"rationale_span\":string}]}.",
        payload
      );
      for (const v of res.verdicts || []) {
        const it = items.find((x) => x.i === v.i);
        if (!it) continue;
        if (v.label === "SUPPORTED") continue; // no finding needed
        const type = v.label === "UNSUPPORTED" ? "unsupported_claim" : "weak_support";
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
              ? `The cited source's abstract does not appear to support this claim. Reconsider the citation or soften the claim. (Based on abstract only.)`
              : `The cited source only partially supports this claim. Consider adding support or qualifying it. (Based on abstract only.)`,
          confidence: Math.min(0.7, v.confidence || 0.5), // capped: abstract-only
        });
      }
      log.push(`Audited ${items.length} citations against their sources' abstracts.`);
    } catch (e: any) {
      log.push(`Claim audit failed (${e.message}).`);
    }
  }

  return { findings, log };
}

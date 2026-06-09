// Agentic editing (docs/04 §4-5). NL command -> typed, staged ops -> integrity gate.
// New citations are grounded (built only from real retrieved records); rewrites use
// the [[cite:id]] placeholder protocol so the model cannot malform a citation.

import {
  BlockDiff,
  ChangeSet,
  Citation,
  EditOp,
  Evidence,
  Finding,
  LLMConfig,
  ParsedDocument,
  Section,
} from "@/lib/types";
import {
  fetchAbstractFor,
  openAlexSearch,
  openAlexTitleSearch,
  s2Search,
  s2TitleMatch,
  WorkRecord,
} from "@/lib/literature/client";
import { llmJSON } from "@/lib/llm/client";
import { validateIntegrity } from "@/lib/citation/validate";
import {
  applyOps,
  blockText,
  blockToPlaceholders,
  citeIdsInText,
} from "@/lib/doc/document";
import { normalizeTitle, truncate, uid } from "@/lib/util/text";

type Intent = "add_support" | "shorten" | "generic" | "address_review";

interface Interpreted {
  intent: Intent;
  section: string;
  plan: string[];
}

function heuristicIntent(command: string, hasFindings: boolean): Intent {
  const c = command.toLowerCase();
  if (hasFindings && /\b(review|reviewer|finding|feedback|weak|address the|act on|strengthen|incorporate)\b/.test(c)) return "address_review";
  if (/\b(short|shorten|concise|tighten|trim|reduce|cut)\b/.test(c)) return "shorten";
  if (/\b(cit|citation|reference|support|evidence|sources?)\b/.test(c)) return "add_support";
  return "generic";
}

function resolveSection(doc: ParsedDocument, q: string): Section | null {
  if (!q) return null;
  const needle = q.toLowerCase().replace(/^\d+(\.\d+)*\s*/, "").trim();
  return (
    doc.sections.find((s) => s.heading.toLowerCase().includes(needle)) ||
    doc.sections.find((s) => needle.includes(s.heading.toLowerCase().replace(/^\d+(\.\d+)*\s*/, ""))) ||
    null
  );
}

function citationFromRecord(r: WorkRecord): Citation | null {
  if (!r || !r.external_ids || !r.csl) return null;
  const grounded = r.external_ids.DOI || r.external_ids.openalex || r.external_ids.s2_corpusId || r.external_ids.arxiv;
  if (!grounded || !r.csl.title) return null; // cannot ground -> cannot add
  return {
    csl: { ...r.csl, abstract: undefined },
    raw_string: r.csl.title,
    external_ids: r.external_ids,
    provenance: {
      parser: "agent",
      resolved_via: r.external_ids.DOI ? "doi" : "title_match",
      confidence: r.external_ids.DOI ? 0.9 : 0.7,
      sources: [r.source],
    },
    status: "resolved",
  };
}

function recordEvidence(r: WorkRecord): Evidence {
  return {
    source_id: r.external_ids.DOI || r.external_ids.openalex || r.external_ids.s2_corpusId || "",
    title: r.csl.title || "(untitled)",
    url: r.csl.URL || (r.external_ids.DOI ? `https://doi.org/${r.external_ids.DOI}` : "#"),
    year: r.csl.issued?.["date-parts"]?.[0]?.[0],
    authors: (r.csl.author || []).map((a) => a.family).slice(0, 3).join(", "),
    abstract_snippet: r.abstract ? truncate(r.abstract, 240) : undefined,
    method: "keyword",
  };
}

function sectionText(doc: ParsedDocument, s: Section): string {
  return s.blocks.map((b) => blockText(b, doc.citations, doc.meta.detected_style)).join(" ");
}

function blockTextById(doc: ParsedDocument, blockId: string): string {
  for (const s of doc.sections) {
    const b = s.blocks.find((x) => x.id === blockId);
    if (b) return blockText(b, doc.citations, doc.meta.detected_style);
  }
  return "";
}

function blockForFinding(doc: ParsedDocument, f: Finding) {
  if (f.anchor?.blockId) {
    for (const s of doc.sections) {
      const b = s.blocks.find((x) => x.id === f.anchor!.blockId);
      if (b) return b;
    }
  }
  const sec = doc.sections.find((s) => s.id === f.sectionId);
  return sec?.blocks[0] || doc.sections[0]?.blocks[0] || null;
}

function evidenceFromCitation(c: Citation): Evidence {
  return {
    source_id: c.external_ids.DOI || c.external_ids.openalex || c.external_ids.s2_corpusId || c.csl.title || "",
    title: c.csl.title || "",
    url: c.csl.URL || (c.external_ids.DOI ? `https://doi.org/${c.external_ids.DOI}` : "#"),
    year: c.csl.issued?.["date-parts"]?.[0]?.[0],
    authors: (c.csl.author || []).map((a) => a.family).slice(0, 3).join(", "),
    method: "cited_lookup",
  };
}

// Re-ground a finding's evidence source into a full Citation (id lookup, else title search).
async function citationFromEvidence(ev: Evidence): Promise<Citation | null> {
  const sid = ev.source_id || "";
  const ids = /^10\./.test(sid) ? { DOI: sid } : /^W\d/.test(sid) ? { openalex: sid } : sid && !/\s/.test(sid) ? { s2_corpusId: sid } : {};
  let rec = Object.keys(ids).length ? await fetchAbstractFor(ids as any) : null;
  if (!rec && ev.title) {
    const hits = await openAlexTitleSearch(ev.title, 3);
    rec = hits[0] || (await s2TitleMatch(ev.title))[0] || null;
  }
  return rec ? citationFromRecord(rec) : null;
}

// Find a real, uncited supporting source for a flagged claim.
async function searchForClaim(claim: string, cited: Set<string>): Promise<WorkRecord[]> {
  const [oa, s2] = await Promise.all([openAlexSearch(claim, 5), s2Search(claim, 4)]);
  return dedupe([...oa, ...s2]).filter((r) => r.csl.title && !cited.has(normalizeTitle(r.csl.title)));
}

// J4: turn peer-review findings into grounded, integrity-safe edit ops.
async function addressReview(doc: ParsedDocument, findings: Finding[], _cfg: LLMConfig) {
  const ops: EditOp[] = [];
  const added: Citation[] = [];
  const sources: Evidence[] = [];
  const notes: string[] = [];
  const cited = new Set(Object.values(doc.citations).map((c) => (c.csl.title ? normalizeTitle(c.csl.title) : "")));
  // Address the most severe first: unsupported claims, then weak support, then gaps.
  const priority: Record<string, number> = { unsupported_claim: 0, weak_support: 1, missing_citation: 2 };
  const actionable = findings
    .filter((f) => f.type in priority)
    .sort((a, b) => priority[a.type] - priority[b.type])
    .slice(0, 5);
  if (!actionable.length) {
    notes.push("No citation-actionable findings — the review's other notes need a human decision.");
    return { ops, added, sources, notes };
  }
  for (const f of actionable) {
    const block = blockForFinding(doc, f);
    if (!block) continue;
    const cit =
      f.type === "missing_citation"
        ? await citationFromEvidence(f.evidence)
        : citationFromRecord((await searchForClaim(f.claim_text, cited))[0] || ({} as WorkRecord));
    if (!cit || !cit.csl.title) {
      notes.push(`Couldn't ground a citation for: "${truncate(f.claim_text || f.evidence.title, 64)}"`);
      continue;
    }
    const key = normalizeTitle(cit.csl.title);
    if (cited.has(key)) {
      notes.push(`Already cited, skipped: ${truncate(cit.csl.title, 56)}`);
      continue;
    }
    cited.add(key);
    const citeId = uid("c");
    ops.push({ op: "add_citation_to_store", citeId, citation: cit });
    ops.push({ op: "insert_citation", blockId: block.id, citeId });
    added.push(cit);
    sources.push(evidenceFromCitation(cit));
    notes.push(`${f.type === "missing_citation" ? "Added missing work" : "Strengthened a flagged claim"}: "${truncate(cit.csl.title, 60)}"`);
  }
  return { ops, added, sources, notes };
}

export async function runEditCommand(
  doc: ParsedDocument,
  command: string,
  cfg: LLMConfig,
  findings: Finding[] = []
): Promise<ChangeSet> {
  const notes: string[] = [];
  const hasFindings = findings.length > 0;
  let interp: Interpreted;
  try {
    interp = await llmJSON<Interpreted>(
      cfg,
      `You convert an editing instruction for a research paper into an action. intent is one of "add_support" (add citations/find supporting references), "shorten" (make text more concise), "address_review" (act on the existing peer-review findings — ${hasFindings ? "findings ARE available" : "no findings available, do not use"}), or "generic" (other rewrites). section is the target section name if mentioned, else "". Also give a short human-readable plan (2-4 steps). Return JSON {"intent":string,"section":string,"plan":string[]}.`,
      `Sections: ${doc.sections.map((s) => s.heading).join("; ")}\nInstruction: ${command}`
    );
    if (!["add_support", "shorten", "generic", "address_review"].includes(interp.intent)) interp.intent = heuristicIntent(command, hasFindings);
    if (interp.intent === "address_review" && !hasFindings) interp.intent = heuristicIntent(command, false);
  } catch {
    interp = { intent: heuristicIntent(command, hasFindings), section: "", plan: [] };
  }

  const target = resolveSection(doc, interp.section);
  const plan = interp.plan?.length ? interp.plan : defaultPlan(interp.intent, target?.heading);

  let ops: EditOp[] = [];
  const added: Citation[] = [];
  const sources: Evidence[] = [];

  if (interp.intent === "address_review" && hasFindings) {
    const r = await addressReview(doc, findings, cfg);
    ops = r.ops;
    added.push(...r.added);
    sources.push(...r.sources);
    notes.push(...r.notes);
    if (!ops.length) notes.push("Couldn't auto-action the findings — apply them individually from the review panel.");
  } else if (interp.intent === "add_support") {
    const sec = target || doc.sections[0];
    if (sec) {
      const query = `${sec.heading.replace(/^\d+\s*/, "")} ${truncate(sectionText(doc, sec), 200)} ${doc.meta.title}`;
      const [oa, s2] = await Promise.all([openAlexSearch(query, 6), s2Search(query, 4)]);
      const cited = new Set(Object.values(doc.citations).map((c) => (c.csl.title ? normalizeTitle(c.csl.title) : "")));
      const cands = dedupe([...oa, ...s2]).filter((r) => r.csl.title && !cited.has(normalizeTitle(r.csl.title))).slice(0, 10);
      if (cands.length) {
        const blocks = sec.blocks.map((b) => `${b.id} :: ${truncate(blockText(b, doc.citations, doc.meta.detected_style), 220)}`).join("\n");
        const numbered = cands.map((r, i) => `[${i}] ${r.csl.title} (${r.csl.issued?.["date-parts"]?.[0]?.[0] || "?"}). ${truncate(r.abstract || "", 160)}`).join("\n");
        try {
          const pick = await llmJSON<{ attach: { index: number; blockId: string; rationale: string; confidence: number }[] }>(
            cfg,
            'Attach up to 2 of the CANDIDATE papers (all real, retrieved) to the most relevant block, to support a claim that currently lacks a citation. Only use candidates by index; never invent one. Pick the blockId from those provided. Return JSON {"attach":[{"index":number,"blockId":string,"rationale":string,"confidence":number}]}.',
            `BLOCKS:\n${blocks}\n\nCANDIDATES:\n${numbered}`
          );
          for (const a of (pick.attach || []).slice(0, 2)) {
            const r = cands[a.index];
            const cit = r && citationFromRecord(r);
            const block = sec.blocks.find((b) => b.id === a.blockId) || sec.blocks[0];
            if (!cit || !block) continue;
            const citeId = uid("c");
            ops.push({ op: "add_citation_to_store", citeId, citation: cit });
            ops.push({ op: "insert_citation", blockId: block.id, citeId });
            added.push(cit);
            sources.push(recordEvidence(r));
            notes.push(`Added "${truncate(cit.csl.title || "", 70)}" — ${a.rationale}`);
          }
        } catch (e: any) {
          notes.push(`Citation selection failed (${e.message}).`);
        }
      } else {
        notes.push("No uncited supporting papers found for this section — nothing invented.");
      }
    }
  } else {
    // shorten / generic: rewrite blocks with the placeholder protocol.
    const sec = target || doc.sections[0];
    const blocks = (sec ? sec.blocks : doc.sections.flatMap((s) => s.blocks)).slice(0, 8);
    const payload = blocks.map((b) => `${b.id} :: ${blockToPlaceholders(b)}`).join("\n\n");
    const instruction =
      interp.intent === "shorten"
        ? "Rewrite each block to be about 30-40% shorter while preserving meaning."
        : `Apply this instruction to each block: "${command}".`;
    try {
      const res = await llmJSON<{ blocks: { blockId: string; text: string }[] }>(
        cfg,
        `${instruction} CRITICAL: keep every [[cite:ID]] placeholder exactly as-is; never delete, alter, or invent one. Return JSON {"blocks":[{"blockId":string,"text":string}]}.`,
        payload
      );
      for (const r of res.blocks || []) {
        const orig = blocks.find((b) => b.id === r.blockId);
        if (!orig) continue;
        let text = r.text;
        // Repair loop: re-append any dropped placeholders (no silent loss).
        const want = citeIdsInText(blockToPlaceholders(orig));
        const got = new Set(citeIdsInText(text));
        const dropped = want.filter((id) => !got.has(id));
        if (dropped.length) {
          text = text.replace(/\s*$/, "") + " " + dropped.map((id) => `[[cite:${id}]]`).join(" ");
          notes.push(`Re-anchored ${dropped.length} citation(s) the rewrite had dropped (no citation is lost).`);
        }
        ops.push({ op: "rewrite_block", blockId: r.blockId, text_with_placeholders: text });
      }
    } catch (e: any) {
      notes.push(`Rewrite failed (${e.message}).`);
    }
  }

  // Apply (staged) -> integrity gate -> diffs.
  const newDoc = applyOps(doc, ops);
  const integrity = validateIntegrity(doc, newDoc, ops);

  const changedBlockIds = new Set<string>();
  for (const op of ops) {
    if (op.op === "insert_citation" || op.op === "rewrite_block") changedBlockIds.add(op.blockId);
  }
  const diffs: BlockDiff[] = [];
  for (const s of doc.sections) {
    for (const b of s.blocks) {
      if (!changedBlockIds.has(b.id)) continue;
      diffs.push({
        blockId: b.id,
        sectionId: s.id,
        before: blockTextById(doc, b.id),
        after: blockTextById(newDoc, b.id),
      });
    }
  }

  return {
    id: uid("cs"),
    command,
    plan,
    ops,
    diffs,
    added_citations: added,
    sources,
    integrity,
    notes,
  };
}

function dedupe(records: WorkRecord[]): WorkRecord[] {
  const seen = new Set<string>();
  const out: WorkRecord[] = [];
  for (const r of records) {
    const k = r.external_ids.DOI?.toLowerCase() || (r.csl.title ? normalizeTitle(r.csl.title) : "");
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

function defaultPlan(intent: Intent, section?: string): string[] {
  const where = section ? ` in "${section}"` : "";
  if (intent === "address_review")
    return ["Read the peer-review findings", "Re-ground each flagged claim / missing work in a real source", "Attach the citation and run the integrity check"];
  if (intent === "add_support")
    return [`Read the claims${where}`, "Search OpenAlex + Semantic Scholar", "Keep only real, uncited papers", "Attach the best support and run the integrity check"];
  if (intent === "shorten")
    return [`Rewrite each block${where} more concisely`, "Preserve every citation placeholder", "Run the integrity check"];
  return [`Apply the instruction${where}`, "Preserve citations", "Run the integrity check"];
}

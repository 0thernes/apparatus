// Agentic editing (docs/04). The model runs a TOOL-CALLING LOOP and decides, each
// turn, which tool to call — answer the user, search the literature, attach a grounded
// citation, rewrite a block, or apply the peer-review findings. There is no regex /
// heuristic routing: the LLM chooses. Two invariants are enforced by the TOOLS, not by
// trusting the model:
//   • Grounding  — a citation can only be created from a record returned by
//     search_literature; the model cites it by id and never supplies bibliographic data.
//   • Integrity  — every edit becomes a typed op and must pass the integrity validator
//     before any diff is shown; rewrites must keep every [[cite:id]] placeholder.

import {
  Block,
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
import { ChatMsg, extractJSON, llmChat } from "@/lib/llm/client";
import { validateIntegrity } from "@/lib/citation/validate";
import {
  applyOps,
  blockText,
  blockToPlaceholders,
  citeIdsInText,
} from "@/lib/doc/document";
import { normalizeTitle, truncate, uid } from "@/lib/util/text";

// ---------------------------------------------------------------------------
// Grounding helpers — the only way a Citation ever comes into existence is from
// a real retrieved record (DOI / OpenAlex / S2 / arXiv id). The model cannot mint one.
// ---------------------------------------------------------------------------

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

function blockTextById(doc: ParsedDocument, blockId: string): string {
  for (const s of doc.sections) {
    const b = s.blocks.find((x) => x.id === blockId);
    if (b) return blockText(b, doc.citations, doc.meta.detected_style);
  }
  return "";
}

function findBlock(doc: ParsedDocument, blockId: string): { block: Block; section: Section } | null {
  if (!blockId) return null;
  for (const s of doc.sections) {
    const b = s.blocks.find((x) => x.id === blockId);
    if (b) return { block: b, section: s };
  }
  return null;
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

// During a rewrite the model may place a freshly-searched candidate exactly where the
// citation belongs, as [[cite:S1]] / [S1] / (S1). We ground each such marker into a real
// citation (minting the store op) and rewrite it to a proper [[cite:<citeId>]] placeholder.
// Reuses an existing citation if it's the same paper; STRIPS any Sx that was never
// searched — an ungrounded marker is never allowed to reach the manuscript.
function groundCandidateMarkers(
  text: string,
  ctx: {
    searchCache: Map<string, WorkRecord>;
    cited: Set<string>;
    titleToCiteId: Map<string, string>;
    sxToCite: Map<string, string>;
    ops: EditOp[];
    added: Citation[];
    sources: Evidence[];
    notes: string[];
  }
): string {
  return text.replace(/\[\[cite:(S\d+)\]\]|\[(S\d+)\]|\((S\d+)\)/g, (_m, a, b, c) => {
    const sx = a || b || c;
    const rec = ctx.searchCache.get(sx);
    const cit = rec ? citationFromRecord(rec) : null;
    if (!cit || !cit.csl.title) {
      ctx.notes.push(`Removed an ungrounded citation marker (${sx}) — only real searched sources are cited.`);
      return "";
    }
    const key = normalizeTitle(cit.csl.title);
    const prior = ctx.sxToCite.get(sx) || ctx.titleToCiteId.get(key);
    if (prior) {
      ctx.sxToCite.set(sx, prior);
      return `[[cite:${prior}]]`;
    }
    const citeId = uid("c");
    ctx.cited.add(key);
    ctx.titleToCiteId.set(key, citeId);
    ctx.sxToCite.set(sx, citeId);
    ctx.ops.push({ op: "add_citation_to_store", citeId, citation: cit });
    ctx.added.push(cit);
    ctx.sources.push(recordEvidence(rec!));
    ctx.notes.push(`Grounded inline citation "${truncate(cit.csl.title, 60)}".`);
    return `[[cite:${citeId}]]`;
  });
}

// The apply_findings tool delegates here: ground each flagged claim / missing work in a
// real source and stage integrity-safe ops. (Used to be its own "address_review" intent;
// it is now one tool the agent may choose.)
async function addressReview(doc: ParsedDocument, findings: Finding[], cited: Set<string>) {
  const ops: EditOp[] = [];
  const added: Citation[] = [];
  const sources: Evidence[] = [];
  const notes: string[] = [];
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

// ---------------------------------------------------------------------------
// Agent context — the paper, its block ids (so the model can target edits), the
// existing citations, and the peer-review findings, all rendered for the prompt.
// ---------------------------------------------------------------------------

function paperContextForAgent(doc: ParsedDocument, findings: Finding[]): string {
  const authors = doc.meta.authors.map((a) => `${a.given || ""} ${a.family}`.trim()).filter(Boolean).join(", ");
  const head = `Title: ${doc.meta.title}\nAuthors: ${authors || "(unknown)"}\nAbstract: ${truncate(doc.meta.abstract || "(none)", 500)}`;
  const secs = doc.sections
    .map((s) => {
      const blocks = s.blocks
        .map((b) => `  [${b.id}] ${truncate(blockText(b, doc.citations, doc.meta.detected_style), 220)}`)
        .join("\n");
      return `## ${s.heading}\n${blocks || "  (empty)"}`;
    })
    .join("\n");
  const cites = Object.values(doc.citations)
    .slice(0, 40)
    .map((c) => `- ${truncate(c.csl.title || c.raw_string, 90)} (${c.status})`)
    .join("\n");
  let findingsBlock = "";
  if (findings.length) {
    findingsBlock =
      `\n\nPEER-REVIEW FINDINGS (${findings.length}) — actionable in one shot via apply_findings():\n` +
      findings
        .slice(0, 12)
        .map((x, i) => `F${i + 1} [${x.type}] ${truncate(x.suggestion, 120)} (source: ${truncate(x.evidence.title, 60)})`)
        .join("\n");
  }
  return `${head}\n\nSECTIONS & BLOCKS (target edits by [blockId]):\n${secs}\n\nEXISTING CITATIONS (${Object.keys(doc.citations).length} total, first 40):\n${cites || "(none)"}${findingsBlock}`;
}

const ROLE_AND_RULES = `You are Apparatus, an agent that helps a researcher improve THEIR OWN manuscript. You operate as a tool-calling loop: each turn you emit exactly ONE tool call as JSON {"thought": string, "tool": string, "args": object}. After each call you receive an "Observation" and continue, until you call "answer" or "finish".

RULES (non-negotiable):
- DECIDE INTENT YOURSELF. If the user is ASKING something — a question, or "explain / summarize / what / why / how / who / is X supported?" — call "answer" with a complete reply grounded ONLY in the paper context above. Do NOT edit the manuscript for a question. Never invent facts, numbers, or results.
- If the user INSTRUCTS a change (add citations, shorten, rewrite, strengthen, address the review…), use the editing tools, then "finish".
- You may NEVER write citation metadata yourself. To add a citation you MUST first call search_literature; then EITHER place its returned id as a [[cite:S1]] placeholder inside a rewrite_block (precise inline placement, grounded automatically), OR call cite_block with that Sx id (appends to the block). Only ids returned by search_literature are valid; never fabricate a source.
- When rewriting a block, preserve every existing [[cite:ID]] placeholder exactly — never delete or alter one. Do NOT write bare numeric markers like [4] or stray ids in the prose; the only legal citation token is [[cite:…]].
- Prefer the smallest set of changes that satisfies the request. If you cannot ground something in a real source, say so honestly in the finish summary instead of fabricating.`;

const TOOLS_DOC = `- answer(text): Reply to the user's question or request for explanation/summary. TERMINAL. Use for anything that is not an explicit change to the manuscript.
- search_literature(query): Search OpenAlex + Semantic Scholar for REAL papers. Returns candidate ids S1, S2, … that you may cite. Use a focused query: the claim text + topic keywords.
- cite_block(blockId, candidate, rationale): Append a candidate (by its Sx id from a prior search) as a citation at the END of the given block. Use when you just need to attach support without changing wording; for precise placement, prefer a [[cite:Sx]] placeholder inside rewrite_block.
- rewrite_block(blockId, text): Replace one block's text. Keep every existing [[cite:ID]] placeholder. To add a NEW citation inline, put a searched candidate's id as [[cite:S1]] exactly where it belongs — it is grounded into a real citation automatically. Never write bare markers like [4]. Use for shorten / clarify / rephrase / polish / inline citing.
- apply_findings(): Auto-ground and attach citations for the peer-review findings listed above. Use when the user asks to address / act on / strengthen the review.
- finish(summary): TERMINAL. Call once the requested edits are staged; give a one-line summary of what changed.`;

const TOOL_NAMES = ["answer", "search_literature", "cite_block", "rewrite_block", "apply_findings", "finish"];
const MAX_STEPS = 8;

// ---------------------------------------------------------------------------
// The loop.
// ---------------------------------------------------------------------------

export async function runEditCommand(
  doc: ParsedDocument,
  command: string,
  cfg: LLMConfig,
  findings: Finding[] = []
): Promise<ChangeSet> {
  const ops: EditOp[] = [];
  const added: Citation[] = [];
  const sources: Evidence[] = [];
  const notes: string[] = [];
  const plan: string[] = []; // the model's per-step reasoning, surfaced in the UI
  const cited = new Set(Object.values(doc.citations).map((c) => (c.csl.title ? normalizeTitle(c.csl.title) : "")));
  const titleToCiteId = new Map<string, string>(); // dedup: normalized title -> existing citeId
  for (const [id, c] of Object.entries(doc.citations)) if (c.csl.title) titleToCiteId.set(normalizeTitle(c.csl.title), id);
  const sxToCite = new Map<string, string>(); // search candidate Sx -> citeId minted this run
  const searchCache = new Map<string, WorkRecord>(); // Sx id -> real record (grounding)
  let searchSeq = 0;
  let answer: string | undefined;

  const messages: ChatMsg[] = [
    { role: "system", content: `${ROLE_AND_RULES}\n\nTOOLS:\n${TOOLS_DOC}\n\nPAPER:\n${paperContextForAgent(doc, findings)}` },
    {
      role: "user",
      content: `User request: "${command}"\n\nReturn ONLY one JSON object for your next tool call: {"thought": string, "tool": one of ${TOOL_NAMES.join("|")}, "args": object}.`,
    },
  ];

  for (let step = 0; step < MAX_STEPS; step++) {
    let decision: { thought?: string; tool?: string; args?: any };
    try {
      const raw = await llmChat(cfg, messages, { json: true });
      decision = extractJSON(raw);
      messages.push({ role: "assistant", content: raw });
    } catch (e: any) {
      notes.push(`Agent step failed (${e.message}).`);
      break;
    }

    const tool = String(decision.tool || "").trim().toLowerCase();
    const args = decision.args || {};
    if (decision.thought) plan.push(truncate(String(decision.thought), 180));

    // ---- terminal tools ----
    if (tool === "answer") {
      answer = String(args.text ?? decision.thought ?? "").trim() || "I couldn't find enough in the paper to answer that.";
      break;
    }
    if (tool === "finish") {
      if (args.summary) notes.push(String(args.summary));
      break;
    }

    // ---- acting tools ----
    let obs = "";
    if (tool === "search_literature") {
      const q = String(args.query || args.q || command).trim();
      const hits = (await Promise.all([openAlexSearch(q, 6), s2Search(q, 4)])).flat();
      const fresh = dedupe(hits).filter((r) => r.csl.title && !cited.has(normalizeTitle(r.csl.title))).slice(0, 8);
      if (!fresh.length) {
        obs = "No new, uncited papers matched that query. Refine the query or do NOT invent a source.";
      } else {
        const lines = fresh.map((r) => {
          const id = `S${++searchSeq}`;
          searchCache.set(id, r);
          const yr = r.csl.issued?.["date-parts"]?.[0]?.[0] || "?";
          return `${id} | ${r.csl.title} (${yr}) | ${truncate(r.abstract || "", 150)}`;
        });
        obs = `Found ${fresh.length} real candidate(s) — cite by Sx id:\n${lines.join("\n")}`;
      }
    } else if (tool === "cite_block") {
      const rec = searchCache.get(String(args.candidate ?? args.candidate_id ?? args.id ?? ""));
      const found = findBlock(doc, String(args.blockId ?? args.block_id ?? ""));
      if (!rec) {
        obs = "Unknown candidate id. Call search_literature first, then cite a returned Sx id.";
      } else if (!found) {
        obs = `No block with id "${args.blockId ?? args.block_id ?? ""}". Use a [blockId] shown in the PAPER.`;
      } else {
        const cit = citationFromRecord(rec);
        if (!cit || !cit.csl.title) {
          obs = "That candidate can't be grounded (no DOI/id). Pick a different Sx.";
        } else if (cited.has(normalizeTitle(cit.csl.title))) {
          obs = `Already cited: "${truncate(cit.csl.title, 60)}". Choose another or finish.`;
        } else {
          const key = normalizeTitle(cit.csl.title);
          cited.add(key);
          const citeId = uid("c");
          titleToCiteId.set(key, citeId);
          ops.push({ op: "add_citation_to_store", citeId, citation: cit });
          ops.push({ op: "insert_citation", blockId: found.block.id, citeId });
          added.push(cit);
          sources.push(recordEvidence(rec));
          notes.push(`Cited "${truncate(cit.csl.title, 60)}" — ${truncate(String(args.rationale || "supports the claim"), 100)}`);
          obs = `Citation attached to ${found.block.id}.`;
        }
      }
    } else if (tool === "rewrite_block") {
      const found = findBlock(doc, String(args.blockId ?? args.block_id ?? ""));
      if (!found) {
        obs = `No block with id "${args.blockId ?? args.block_id ?? ""}". Use a [blockId] shown in the PAPER.`;
      } else {
        let text = String(args.text ?? args.new_text ?? "");
        // Ground any [[cite:Sx]] / [Sx] the model placed inline (precise citing during a
        // rewrite); unknown Sx are stripped so no ungrounded marker reaches the paper.
        text = groundCandidateMarkers(text, { searchCache, cited, titleToCiteId, sxToCite, ops, added, sources, notes });
        // No silent citation loss: re-append any [[cite:id]] the rewrite dropped.
        const want = citeIdsInText(blockToPlaceholders(found.block));
        const got = new Set(citeIdsInText(text));
        const dropped = want.filter((id) => !got.has(id));
        if (dropped.length) {
          text = text.replace(/\s*$/, "") + " " + dropped.map((id) => `[[cite:${id}]]`).join(" ");
          notes.push(`Re-anchored ${dropped.length} citation(s) the rewrite had dropped (no citation is lost).`);
        }
        ops.push({ op: "rewrite_block", blockId: found.block.id, text_with_placeholders: text });
        obs = `Rewrote ${found.block.id}.`;
      }
    } else if (tool === "apply_findings") {
      if (!findings.length) {
        obs = "No peer-review findings are available. Ask the user to run a review first, or use search_literature.";
      } else {
        const r = await addressReview(doc, findings, cited);
        ops.push(...r.ops);
        added.push(...r.added);
        sources.push(...r.sources);
        notes.push(...r.notes);
        obs = r.added.length ? `Grounded and attached ${r.added.length} citation(s) from the findings.` : "Couldn't auto-ground the findings into real sources.";
      }
    } else {
      obs = `Unknown tool "${tool}". Valid tools: ${TOOL_NAMES.join(", ")}.`;
    }

    messages.push({
      role: "user",
      content: `Observation: ${obs}\n\nNext tool call as JSON, or {"tool":"finish","args":{"summary":"…"}} when the edits are done.`,
    });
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

  if (!answer && !ops.length && !notes.length) notes.push("No changes proposed.");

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
    answer,
  };
}

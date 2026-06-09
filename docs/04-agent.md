# 04 · The Agent — *Required Writeup #2*

> *How peer review and natural‑language editing work under the hood: how a command turns into actions, how we plan and run operations, how we call Semantic Scholar and OpenAlex, and how we keep citations intact across edits.*

The design in one sentence: **a lean, single‑loop agent that operates on the typed document IR through a small set of typed tools, in a plan → act → observe → verify cycle, with a deterministic validator and a human‑approval gate — and where grounding and integrity are enforced at the tool boundary, not by the prompt.**

---

## 1. Why lean, and why "no giant prompt"

The assessment penalizes "a single giant prompt doing everything." We avoid it not by adding *more agents* but by adding *more typed tools*. The work is decomposed into small, independently testable operations; the orchestrator is a thin loop that chooses among them. This is also the most robust choice for the scope: one capable agent with an honest tool API and a hard verifier has far fewer failure modes than an agent swarm.

```mermaid
flowchart LR
    CMD["NL command or review request"] --> INT["Interpret<br/>goal + scope"]
    INT --> PLAN["Plan<br/>ordered tool calls"]
    PLAN --> ACT["Act / Observe<br/>run tools, adapt"]
    ACT --> VERIFY["Verify<br/>integrity gate + self-check"]
    VERIFY -->|violations| ACT
    VERIFY -->|GREEN| PRESENT["Present<br/>tracked changes + sources"]
    PRESENT --> APPROVE{"Human<br/>approves?"}
    APPROVE -->|yes| COMMIT["Commit → new IR version"]
    APPROVE -->|no| CMD
```

---

## 2. The tool surface (the agent's action space)

Each tool has a typed schema, is unit‑testable in isolation, and falls into one of three classes: **read**, **stage‑mutation** (never applies directly — accumulates a `ChangeSet`), or **check**.

| Tool | Class | Contract | Invariant enforced |
|---|---|---|---|
| `read_outline()` / `read_block(id)` | read | inspect the current IR | — |
| `search_literature(query, source, filters)` | read | real S2/OpenAlex/Crossref call → candidate CSL records | — |
| `fetch_work(id, want=fulltext\|abstract)` | read | retrieve a cited work's text for verification | — |
| `verify_claim(claim, evidence)` | check | NLI: 4‑class + rationale span + confidence | — |
| `add_citation_to_store(csl)` | mutate | **rejects any CSL lacking a real `external_id`** | **Grounding** |
| `insert_citation(blockId, span, citeId)` | mutate | attach an existing citation to a span | Integrity |
| `rewrite_block(blockId, text_with_placeholders, citeMap)` | mutate | text carries `[[cite:c_x]]` tokens; system re‑materializes chips | Integrity |
| `shorten_section(sectionId, target)` | mutate | decomposes into `rewrite_block` ops | Integrity |
| `validate_integrity()` | check | referential‑integrity + grounding + citeproc render | Both |
| `render_preview(style)` | check | citeproc render for the diff | — |

**The single most important line in the whole system:** `add_citation_to_store` is the *only* path to a new citation, and it refuses input without a real external ID. Because the agent has no other way to introduce a citation, **fabrication is structurally impossible** — not discouraged, unreachable. This is Grounding (Invariant 1) made mechanical.

---

## 3. Peer review

Review is a *read‑only* analysis pass that produces typed `Finding` objects. It has two halves, both grounded in real search.

### 3a · Missing work — real semantic search, honestly labeled

The assessment warns: *a keyword search dressed up as semantic search is worse than an honest limitation.* So we use genuinely semantic retrieval and **label the method on every result**.

```mermaid
flowchart TD
    DOC["Paper (IR)"] --> CLAIMS["Extract key claims per section<br/>(small focused LLM call)"]
    CLAIMS --> SEED["Seed Semantic Scholar Recommendations API<br/>(forpaper/{id}) from the paper's own refs + title/abstract"]
    DOC --> SEED
    SEED --> BROAD["Broaden via OpenAlex concepts + filters<br/>(year, cited_by_count)"]
    BROAD --> RERANK["Embedding re-rank: claim ↔ candidate abstract<br/>(SPECTER2 / provider embeddings)"]
    RERANK --> DEDUP["Dedupe against CitationStore (by DOI/ID)<br/>→ keep only UNcited work"]
    DEDUP --> RANK["Rank by relevance × authority × recency"]
    RANK --> FIND["Findings: 'you may be missing X' + reason + real link"]
```

- **Semantic, not keyword:** the Semantic Scholar **Recommendations API** (`forpaper/{id}`, which accepts positive *and* negative seed IDs) returns work similar to the paper via SPECTER2 embeddings — real semantic similarity. OpenAlex concepts broaden coverage and supply authority signals (`cited_by_count`).
- **Only uncited work:** candidates are deduped against the CitationStore by DOI/ID, so we suggest what the author *doesn't* already cite.
- **Honest method label:** each finding records whether it came from `recommendation`, `embedding`, or `keyword`, and that label is shown in the UI.

### 3b · Existing‑citation audit — does the source actually support the claim?

For each `in_text_use`, take the sentence it supports and the cited work's text, and run an **NLI / textual‑entailment** check. This is the capability almost no competitor has.

- **Full‑text first.** Abstract‑only verification is structurally blind — abstracts omit methods, limitations, and qualifications. We retrieve full text where available (open‑access PDF / S2), chunk it, rank passages (dense + BM25 + cross‑encoder rerank, the SemanticCite pattern), and run entailment on the best passages. Where only an abstract exists (~45% of OpenAlex works lack an English abstract; some publishers withhold them from S2), we fall back and **tag the verdict `abstract-only`, capping its confidence.**
- **Four classes, with abstention:** `SUPPORTED / PARTIALLY_SUPPORTED / UNSUPPORTED / UNCERTAIN`, each with a **rationale span** quoted from the source. SOTA scientific NLI is only ~0.72 F1 (MultiVerS on SciFact) — so we **surface confidence and never assert certainty**; `UNCERTAIN` and low‑confidence verdicts route to the human.
- **Multi‑reference claims** are aggregated: a claim backed by several citations may be only *collectively* supported, so we synthesize across all cited sources before labeling.
- **Missing‑citation flags:** a `CiteWorth`‑style pass flags claims that *need* a citation but lack one, which then feed the missing‑work search.

### The Finding model — the bridge from review to editing

```jsonc
Finding {
  type: "missing_citation" | "weak_support" | "unsupported_claim" | "style",
  severity, sectionId, claim_text,
  evidence: {                       // ALWAYS a real, retrievable source
    source_id, title, url, abstract_snippet,
    method: "recommendation" | "embedding" | "keyword",
    verified: "full_text" | "abstract_only"
  },
  suggestion,                       // LLM-written, actionable
  proposed_action?: EditOp,         // one click → an approvable edit
  confidence
}
```

A finding **cannot exist without a resolvable source** — that is the type. Findings render as margin annotations anchored to the exact claim; each can spawn an edit, which flows into the editing loop below.

---

## 4. Agentic editing — how a command becomes actions

Worked example: **"add more citations to the introduction."**

```mermaid
sequenceDiagram
    participant A as Agent
    participant Q as Quarantined reader (IR claims)
    participant L as Literature APIs
    participant V as Integrity Gate
    A->>A: Interpret → {scope: Introduction, intent: add_supporting}
    A->>Q: read claims in Introduction
    loop per claim
        A->>L: search_literature(claim) [semantic]
        L-->>A: candidate CSL records
        A->>A: dedupe vs CitationStore · rank
        A->>L: fetch_work(top candidate) + verify_claim
    end
    A->>A: add_citation_to_store(csl)  %% refused if ungrounded
    A->>A: insert_citation(block, span, citeId)  %% staged ChangeSet
    A->>V: validate_integrity(ChangeSet)
    V-->>A: GREEN  (or violations → repair)
    A-->>A: assemble tracked-changes diff + source list
```

The five‑step anatomy of every command:

1. **Interpret** — the LLM parses the NL command into a goal + scope (`section`, `intent`).
2. **Plan** — produce a short, ordered list of tool calls. The plan is shown to the user (borrowed from Claude Code's plan mode).
3. **Act / observe** — run tools, adapt to results. **If search returns nothing, the agent says so and stops — it does not invent.** (Abstain over guess.)
4. **Verify** — the Integrity Validator runs on the staged `ChangeSet`; a self‑check confirms every new claim has a real citation, no existing citation was dropped, and style is consistent.
5. **Present → approve → commit** — a tracked‑changes diff with sources; on approval, a new immutable IR version.

---

## 5. Keeping citations intact across edits

This is Invariant 2 (Integrity) made mechanical. Four mechanisms, layered:

### 5.1 Structured ops, not blind rewrites
Edits operate on the IR with citation markers as **typed tokens**. The agent never emits a finished reference string.

### 5.2 The placeholder protocol
When rewriting or shortening, the model must return text containing `[[cite:c_x]]` placeholder tokens; the system re‑materializes the chips from the CitationStore. Because the model never touches the rendered citation, **it cannot malform one.**

```mermaid
flowchart LR
    OLD["Block (with chips c_a, c_b)"] --> STRIP["System → model:<br/>text with [[cite:c_a]] [[cite:c_b]]"]
    STRIP --> MODEL["Model returns shortened text<br/>with placeholders preserved"]
    MODEL --> CHECK{"All expected placeholders present?"}
    CHECK -->|no| REPAIR["Repair loop:<br/>re-prompt / re-anchor / flag"]
    CHECK -->|yes| REMAT["System re-materializes chips → new Block"]
```

### 5.3 The orphan policy (no silent drops)
If an edit removes the only in‑text use of a citation — e.g. "shorten" deletes its sentence — the system does **not** decide silently. It surfaces an explicit choice: *keep it in the bibliography*, *move it to a related sentence*, or *remove it entirely*. The author decides. This is the precise failure the assessment forbids ("existing citations survive; nothing is dropped silently").

### 5.4 The Integrity Validator (the release gate)
A deterministic check that must return GREEN **before any diff is shown**:

| Check | Rule |
|---|---|
| Referential integrity | Every `citeId` used in the body exists in the CitationStore |
| No silent loss | No `citeId` present before the edit vanished without explicit user intent |
| Grounding | Every newly added citation carries a real `external_id` |
| Renderability | citeproc renders all in‑text markers and the bibliography cleanly in the target style |
| Semantic re‑anchoring | A surviving citation still sits with text whose meaning matches its original context |

Violations either trigger the **repair loop** (re‑prompt the model to fix placeholders/anchors) or are surfaced to the user — never silently applied.

---

## 6. The security boundary inside the loop

The agent runs in the **privileged zone** and holds the tools. The untrusted PDF is read by a **quarantined reader** that can only emit structured data — so adversarial text in the paper (including hidden white‑font instructions, which are real and in the wild) can shape *content* but can never choose *which tools fire*. The tool **plan is fixed before** untrusted content is read (Plan‑Then‑Execute). Full threat model in [`06-security.md`](06-security.md). This is the principled refinement of "lean single loop": still one orchestrator + one quarantined reader — lean, and injection‑safe.

---

## 7. Models, planning, and memory

- **Provider‑agnostic.** A thin `LLMClient` (`chat`, `tool_call`, `embed`) with adapters for OpenAI and Gemini, abstracting their function‑calling differences. BYOK, session‑only keys. The model list is fetched from each provider's *list‑models* endpoint, so "all latest models" stays current with no code change. See [ADR‑0005](adr/0005-byok-provider-abstraction.md).
- **Per‑manuscript memory.** Borrowing CLAUDE.md/AGENTS.md: a per‑paper config carrying the target journal/style, the author's voice/glossary, and *do‑not‑touch* sections — so edits respect the author's intent.
- **Streaming + interrupt‑to‑steer.** The plan and tool calls stream to the UI; the researcher can redirect mid‑run ("don't touch §4," "be stricter on statistical claims") without restarting.

---

## 8. What the agent is *not* allowed to do

A compact statement of the guardrails, because they are the product:

- It **cannot** add a citation that isn't a real, retrieved record. *(tool boundary)*
- It **cannot** apply an edit the Integrity Validator hasn't passed. *(release gate)*
- It **cannot** drop or move a citation silently. *(orphan policy + validator)*
- It **cannot** act on instructions embedded in the paper's text. *(quarantine + Plan‑Then‑Execute)*
- It **cannot** present a finding without a linkable source, or assert a verdict it isn't confident in. *(Finding type + abstain)*

Everything the agent *can* do is a typed tool; everything it *can't* do is enforced by a type, a validator, or a zone boundary — not by hope.

---

*Next: [`05 · Citation Model & Export`](05-citation-model-and-export.md) — the CSL/citeproc layer and the LaTeX round trip.*

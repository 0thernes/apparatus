# 02 · Architecture

> *The system as a whole: the two trust zones, the components and their boundaries, the data flow of a full session, and how it deploys.*

---

## 1. The shape of the system

Apparatus is organized around a single idea: **the language model proposes; deterministic, verifiable systems dispose.** Retrieval is real APIs. Formatting is citeproc. Integrity is a validator. The model's job is judgment *between* those gates — never to be the source of truth.

That principle creates two zones:

- an **untrusted zone**, where a possibly‑hostile PDF is read by a *quarantined* model that can only emit structured data; and
- a **privileged zone**, where a lean tool‑using agent operates on a typed document model behind a hard integrity gate.

```mermaid
flowchart TB
    U["Researcher"] -->|"upload · NL commands · approvals"| UI["Manuscript Workbench — Next.js"]

    subgraph UZ["🔒 UNTRUSTED ZONE — input is treated as adversarial"]
        direction TB
        GATE["Text-layer gate<br/>(detect scanned → OCR/vision route)"]
        PARSE["Parse engine<br/>GROBID + anystyle/refextract"]
        HIDE["Hidden-text detector<br/>(rendered vs extracted diff)"]
        READER["Quarantined Reader LLM<br/>→ emits ONLY structured fields"]
        GATE --> PARSE
        PARSE --> HIDE
        PARSE --> READER
    end

    subgraph PZ["PRIVILEGED ZONE — tools and truth live here"]
        direction TB
        ORCH["Agent Orchestrator<br/>plan → act → observe → VERIFY"]
        RES["Layered Resolver<br/>DOI → match → validate → agree → ABSTAIN"]
        LIT["Literature Client<br/>Semantic Scholar · OpenAlex · Crossref"]
        NLI["Claim Verifier (NLI)<br/>Supported / Partial / Unsupported / Uncertain"]
        VAL["Integrity Validator + citeproc"]
        STORE[("Document Store<br/>typed IR · CSL-JSON · versioned")]
        ORCH --> RES --> LIT
        ORCH --> NLI
        ORCH --> VAL --> STORE
    end

    UI <--> ORCH
    READER -->|"claims · sections · reference strings"| RES
    LIT --> NLI
    STORE -->|"tracked changes + provenance"| UI
    STORE -->|"export"| EXP["Export — Pandoc + CSL → LaTeX / PDF"]
```

---

## 2. Component inventory

Each component is a module with a single responsibility and a typed contract, so it can be tested in isolation. (This directly serves the assessment's "clear module boundaries and data models, no single giant prompt doing everything.")

| Component | Responsibility | Key contract |
|---|---|---|
| **Workbench (web)** | Upload, three‑pane workspace, render parse/findings/diffs, approvals, export | Consumes the typed IR; never formats citations itself |
| **Text‑layer gate** | Decide if a PDF has a real text layer; route scanned PDFs to OCR / vision parser | `PDF → {has_text, route}` |
| **Parse engine** | GROBID‑centered PDF → TEI; `anystyle`/`refextract` for reference strings | `PDF → RawStructure (sections, markers, reference strings, coords)` |
| **Hidden‑text detector** | Diff visually‑rendered text vs extracted text layer; strip/flag invisible content | `PDF → {clean_text, hidden_spans}` |
| **Quarantined Reader LLM** | Read untrusted prose; emit *only* structured claims/sections (no tool access) | `text → ClaimSet` (structured) |
| **Layered Resolver** | Turn a reference string into a canonical record or an honest abstain | `ReferenceString → CSL‑JSON \| Unresolved` |
| **Literature Client** | Semantic Scholar (search, batch, recommendations), OpenAlex, Crossref | `query/id → records[]`; modes: `live \| cached \| recorded` |
| **Claim Verifier (NLI)** | Does this source support this claim? 4‑class + rationale span + confidence | `(claim, evidence) → Verdict` |
| **Agent Orchestrator** | Plan a command into tool calls; run the loop; assemble a changeset | NL command → `ChangeSet` (staged, not applied) |
| **Integrity Validator** | Foreign‑key + grounding checks; citeproc render | `ChangeSet → GREEN \| Violation[]` |
| **Document Store** | The typed IR + CSL‑JSON CitationStore; immutable versions | CRUD over versions; emits diffs |
| **Export** | IR + CitationStore → LaTeX/PDF via Pandoc + CSL style | `(IR, style) → .tex + refs + pdf` |
| **LLM Client** | Provider‑agnostic chat/tool/embed for OpenAI + Gemini; BYOK | uniform interface; dynamic model list |

---

## 3. Data flow of a full session

```mermaid
sequenceDiagram
    actor R as Researcher
    participant W as Workbench
    participant P as Parse + Resolve
    participant A as Agent
    participant L as Literature APIs
    participant V as Integrity Gate
    participant S as Doc Store

    R->>W: upload paper.pdf
    W->>P: parse
    P->>P: text-layer gate · GROBID · hidden-text scan
    P->>L: resolve each reference (DOI-first → validate → agree)
    L-->>P: canonical records / abstain
    P->>S: write IR v0 + CitationStore (with status flags)
    S-->>W: outline + citations (✓ / ⚠ / ✕)

    R->>W: "Peer review"
    W->>A: review request
    A->>L: missing-work search (recommendations + semantic)
    A->>L: fetch cited works' full text/abstracts
    A->>A: claim-support NLI per existing citation
    A-->>W: findings (each linked to a real source)

    R->>W: "add citations to the introduction"
    W->>A: edit command
    A->>A: plan → search → stage edit ops (placeholders)
    A->>V: validate proposed ChangeSet
    V-->>A: GREEN (or violations → repair loop)
    A-->>W: tracked-changes diff + sources
    R->>W: accept / reject per change
    W->>S: commit → IR v1 (immutable)

    R->>W: Export (IR v1, style=IEEE)
    W->>S: serialize → Pandoc + CSL → LaTeX/PDF
    S-->>R: paper.tex + refs + paper.pdf
```

The crucial structural fact: **the agent never mutates the store directly.** It produces a *staged* `ChangeSet`; the Integrity Validator must return GREEN; the user must approve; only then does the store create a new immutable version. This is what makes "never silently break a citation" a property of the system rather than a hope about the prompt.

---

## 4. The typed IR is the spine

Every component reads and writes one shared representation. The body holds *references to* citations; the citations live in one keyed store. See [`08-data-models.md`](08-data-models.md) for the full schemas; the essential shape:

```
ParsedDocument
 ├─ meta            { title, abstract, authors, detected_style }
 ├─ sections[]      Section { id, heading, level, blocks[] }
 │                   Block = paragraph with inline tokens (incl. CitationMarker → citeId)
 ├─ citations       CitationStore  (keyed by stable citeId)
 │                   Citation { csl, raw_string, external_ids, provenance, status }
 └─ in_text_uses[]  { citeId, sectionId, blockId, charSpan, surface_form }
```

CSL‑JSON is the canonical data inside each citation; the rendered marker (`[12]`, `(Smith, 2020)`) is *derived* by citeproc, never stored. Because citations are objects with stable IDs referenced by foreign key, integrity is a checkable invariant.

---

## 5. The three rules (system‑wide invariants)

1. **The LLM never mints facts.** Parsing, resolution, and citation metadata are produced by deterministic tools and APIs; the model only selects and explains over grounded records.
2. **Untrusted by default.** PDF text (visible *and* hidden) and tool outputs are data, isolated from the tool‑holding loop (Dual‑LLM / Plan‑Then‑Execute), with a human gate on edits. See [`06-security.md`](06-security.md).
3. **Abstain over guess.** Every resolution, verdict, and review claim carries a confidence and a *full‑text vs abstract‑only* provenance; below threshold routes to the human.

---

## 6. Tech stack & rationale

| Layer | Choice | Rationale | ADR |
|---|---|---|---|
| Web app | Next.js (App Router), React, Tailwind, shadcn/ui, KaTeX | Excellent scientific UI; easy deploy; API routes host the agent loop | — |
| Parsing | **GROBID** + `anystyle`/`refextract` + OCR routing | Best‑in‑class scholarly parsing; multiple engines ensemble per field | [0001](adr/0001-grobid-for-parsing.md) |
| Citation model | **CSL‑JSON** + `citeproc` (citation.js in‑app, Pandoc on export) | One canonical model; deterministic, style‑driven rendering | [0002](adr/0002-csl-json-canonical-model.md) |
| Literature | Semantic Scholar Graph + Recommendations, OpenAlex, Crossref | Real grounding; semantic (not keyword) discovery; cross‑source agreement | — |
| Agent | Lean single loop + typed tools + validator + HITL | Fewest failure modes; "no giant prompt"; HITL by design | [0003](adr/0003-lean-single-loop-agent.md) |
| Security | Dual‑LLM / Plan‑Then‑Execute | Untrusted PDF can shape content, never choose actions | [0004](adr/0004-dual-llm-security-boundary.md) |
| Models | BYOK OpenAI + Gemini, provider‑agnostic, dynamic model list | "Latest models" with no code change; keys session‑only | [0005](adr/0005-byok-provider-abstraction.md) |
| Export | Pandoc `--citeproc` → LaTeX/PDF | Standards‑based; no hand‑rolled formatting | [0002](adr/0002-csl-json-canonical-model.md) |

---

## 7. Deployment

The one tension in the stack: the *easiest* deploy (Next.js on Vercel) versus the scholarly tooling (GROBID is a heavy Java service; Pandoc is a CLI). We isolate the heavy dependency behind an HTTP boundary.

```mermaid
flowchart LR
    subgraph V["Vercel (or any Node host)"]
        APP["Next.js app<br/>UI + agent loop + LLM calls (BYOK)"]
    end
    subgraph C["Container host — Railway / Render / Fly"]
        G["GROBID (Docker)"]
        PS["Parse/Export service (FastAPI)<br/>OCR · anystyle · Pandoc · citeproc"]
        PS --> G
    end
    APP -->|"HTTP: /parse /resolve /export"| PS
    APP -->|"HTTPS"| EXT["Semantic Scholar · OpenAlex · Crossref"]
    APP -->|"HTTPS (user keys)"| LLM["OpenAI · Gemini"]
```

Two supported topologies:

1. **Hybrid (recommended):** Next.js app on Vercel; a single container (GROBID + a thin FastAPI wrapper that also runs OCR, `anystyle`, Pandoc, citeproc) on Railway/Render. Clean boundaries; each piece scales independently.
2. **Single Docker Compose:** app + GROBID + worker in one compose file on one host. Simplest mental model; one deploy.

Either way, the GROBID/parse service runs **sandboxed with no outbound network egress except the whitelisted scholarly APIs** (see security doc) — the parser handles untrusted files and must not be a pivot point.

---

## 8. State, versioning, and durability

- **Immutable versions.** Every approved `ChangeSet` produces a new `ParsedDocument` version. Undo/redo is selecting a prior version; export targets a chosen version.
- **Idempotent ops.** Edit operations are pure functions `IR → IR`; replaying a `ChangeSet` yields the same result, which makes the repair loop and crash recovery straightforward.
- **Honest caching.** The Literature Client supports `live | cached | recorded` modes; recordings (cassettes) are committed for deterministic tests and demos, live caches are not (see [`.gitignore`](../.gitignore)).
- **Session‑scoped secrets.** BYOK keys live in the browser session and are sent per‑request; they are never persisted server‑side.

---

## 9. Where the heavy weighting falls

The assessment weighs **system design first, then code quality, then UX**. This architecture is shaped accordingly: the two pieces it asks us to write up — the **citation parsing pipeline** ([`03`](03-citation-parsing.md)) and the **agent** ([`04`](04-agent.md)) — are the two most carefully bounded subsystems, and both non‑negotiables (grounding, integrity) are enforced by *dedicated components* (Layered Resolver, Integrity Validator) rather than by prompt text.

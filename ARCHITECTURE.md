# Apparatus — Architecture (developer guide)

A map of the **implemented** system, from a top‑down repo view down to the critical subsystems. Pairs with the design docs in [`docs/`](docs/) (the *why*); this is the *what and where*. Diagrams are Mermaid (render on GitHub).

---

## 1. One‑paragraph overview

Apparatus is a single **Next.js (App Router)** app. The browser workbench ([`app/page.tsx`](app/page.tsx)) talks to thin **API routes** ([`app/api/*`](app/api)), which orchestrate a set of **typed, single‑responsibility `lib/` modules**. The governing principle: **the LLM proposes; deterministic systems dispose** — retrieval is real scholarly APIs, citation formatting is citeproc, citation integrity is a validator, and the agent only acts through typed tools behind those gates. Two invariants are enforced *in code*, not by prompt: **grounding** (a citation can only be added from a real retrieved record) and **integrity** (every edit passes a referential‑integrity gate before the user sees it).

---

## 2. Top‑down: repo map

```
apparatus/
├── app/                         Next.js App Router
│   ├── page.tsx                 ★ the whole workbench UI + client state machine
│   ├── layout.tsx, globals.css  shell + design tokens (Tailwind)
│   └── api/                     server endpoints (all runtime = "nodejs")
│       ├── parse/route.ts       PDF  → ParsedDocument
│       ├── review/route.ts      doc  → Finding[]   (peer review)
│       ├── edit/route.ts        doc + command (+findings) → ChangeSet
│       ├── bibliography/route.ts doc → citeproc-rendered references
│       ├── export/route.ts      doc  → LaTeX
│       └── models/route.ts      provider → live/fallback model list
├── lib/                         core logic (framework-free, unit-testable)
│   ├── types.ts                 ★ the typed IR + all shared contracts
│   ├── pdf/
│   │   ├── extract.ts           PDF → text (column-aware line reconstruction)
│   │   ├── parse.ts             ★ fallback parser: text → IR (structure, refs, links)
│   │   └── grobid.ts            GROBID client + TEI-XML → IR (preferred engine)
│   ├── resolve/resolver.ts      ★ reference string → real record, or abstain
│   ├── literature/client.ts     OpenAlex · Crossref · Semantic Scholar calls
│   ├── agent/
│   │   ├── review.ts            missing-work search + claim↔citation NLI audit
│   │   └── edit.ts              ★ NL command → typed ops (add/shorten/address_review)
│   ├── citation/
│   │   ├── csl.ts               in-text label helper (numeric / author-year)
│   │   ├── citeproc.ts          real CSL rendering (citation.js + .csl styles)
│   │   └── validate.ts          ★ integrity gate (referential + grounding + render)
│   ├── doc/document.ts          IR ops: applyOps, placeholder protocol, numbering
│   ├── export/latex.ts          IR → LaTeX (\cite keys + thebibliography)
│   ├── llm/client.ts            provider-agnostic Gemini/OpenAI + model discovery
│   ├── client/api.ts            browser → API fetch helpers
│   └── util/text.ts             normalize, jaccard, token overlap, id/year helpers
├── assets/
│   ├── csl/ieee.csl             IEEE style for citeproc (APA/Vancouver are built-in)
│   └── fixtures/sample.tei.xml  GROBID TEI fixture (parser unit test)
├── components/                  UploadZone · CitationsPanel · PaperView · AgentPanel · bits
├── tools/make_sample_paper.py   generates the test PDF (cites real papers)
├── docs/                        design writeups (00–10) + ADRs
├── Dockerfile, docker-compose.yml, DEPLOY.md   self-host (app + GROBID)
└── next.config.mjs, tailwind/postcss/tsconfig  config
```

★ = the files most worth reading first.

---

## 3. System architecture

```mermaid
flowchart TB
    subgraph Client["Browser — app/page.tsx"]
        UZ["UploadZone"]
        CP["CitationsPanel"]
        PV["PaperView"]
        AP["AgentPanel"]
        API["lib/client/api.ts"]
        UZ --> API
        AP --> API
        CP --> PV
    end

    subgraph Routes["Next.js API routes — app/api/*"]
        RP["/parse"]
        RR["/review"]
        RE["/edit"]
        RB["/bibliography"]
        RX["/export"]
        RM["/models"]
    end

    subgraph Core["lib/ — typed core"]
        PARSE["pdf: extract · parse · grobid"]
        RESOLVE["resolve/resolver"]
        REVIEW["agent/review"]
        EDIT["agent/edit"]
        VALIDATE["citation/validate (gate)"]
        CITEPROC["citation/citeproc"]
        DOCM["doc/document (IR ops)"]
        LATEX["export/latex"]
        LLMC["llm/client"]
        LITC["literature/client"]
    end

    subgraph Ext["External services"]
        OPENALEX["OpenAlex"]
        CROSSREF["Crossref"]
        S2["Semantic Scholar"]
        GROBID["GROBID (optional, GROBID_URL)"]
        MODELS["Gemini · OpenAI (BYOK)"]
    end

    API --> Routes
    RP --> PARSE --> RESOLVE --> LITC
    PARSE -. "if GROBID_URL set" .-> GROBID
    RR --> REVIEW --> LITC
    REVIEW --> LLMC
    RE --> EDIT --> DOCM
    EDIT --> VALIDATE
    EDIT --> LITC
    EDIT --> LLMC
    RB --> CITEPROC
    RX --> LATEX --> CITEPROC
    RM --> LLMC
    LITC --> OPENALEX & CROSSREF & S2
    LLMC --> MODELS
```

**Trust zones (security model, [docs/06](docs/06-security.md)):** the uploaded PDF is *untrusted*. Parsing emits only structured data; the tool‑holding agent never executes instructions found in the document (a hidden‑prompt scan runs in `parse.ts`). Tools take typed args; the only citation‑adding path rejects ungrounded input.

---

## 4. Module dependency graph (lib/)

```mermaid
flowchart LR
    types["types.ts"]
    util["util/text"]
    extract["pdf/extract"]
    parse["pdf/parse"]
    grobid["pdf/grobid"]
    resolver["resolve/resolver"]
    lit["literature/client"]
    review["agent/review"]
    edit["agent/edit"]
    doc["doc/document"]
    csl["citation/csl"]
    citeproc["citation/citeproc"]
    validate["citation/validate"]
    latex["export/latex"]
    llm["llm/client"]

    parse --> extract & resolver & grobid & util & types
    grobid --> resolver & util & types
    resolver --> lit & util & types
    review --> lit & llm & doc & csl & extract & util & types
    edit --> lit & llm & validate & doc & util & types
    doc --> csl & util & types
    latex --> citeproc & doc & types
    citeproc --> types
    validate --> types
    lit --> types
    llm --> types
```

`types.ts` is the hub everything shares; `util/text.ts` is the leaf utility. No cycles (PDF extraction lives in its own `extract.ts` precisely so `literature`/`review` can reuse it without importing the parser).

---

## 5. Request flows

### 5.1 Upload → parse (`/api/parse`)

```mermaid
sequenceDiagram
    participant UI as page.tsx
    participant R as /api/parse
    participant P as pdf/parse
    participant G as pdf/grobid
    participant X as pdf/extract
    participant RS as resolve/resolver
    participant L as literature/client
    UI->>R: POST file
    R->>P: parsePdf(buf)
    alt GROBID_URL set & alive
        P->>G: parseWithGrobid()  (TEI → IR, DOIs from consolidation)
    else fallback
        P->>X: extractPdfText()  (column-aware lines)
        P->>P: structure · headings · references · in-text linking · equation scrub
        P->>RS: resolveReference(raw) ×N  (parallel)
        RS->>L: DOI-first → title-match → S2 match (if suspicious) → abstain
    end
    R-->>UI: ParsedDocument (sections, citations w/ status, in_text_uses)
```

### 5.2 Peer review (`/api/review` → `agent/review.ts`)

```mermaid
sequenceDiagram
    participant R as /api/review
    participant V as agent/review
    participant L as literature/client
    participant M as llm/client
    R->>V: peerReview(doc, cfg)
    V->>M: extract search topics
    par missing work
        V->>L: S2 recommendations(seed DOI) + OpenAlex/S2 topic search
        V->>V: dedupe vs cited · rank
        V->>M: pick + write rationale (only real candidates)
    and existing-citation audit
        V->>L: fetch full text (OA PDF) or abstract per cited work
        V->>M: NLI verdict (SUPPORTED/PARTIAL/UNSUPPORTED/UNCERTAIN) + span
    end
    R-->>R: Finding[] — each linked to a real, resolvable source
```

### 5.3 Agentic edit (`/api/edit` → `agent/edit.ts`)

```mermaid
flowchart TD
    CMD["NL command (+ review findings)"] --> INT["interpret → intent + scope (LLM)"]
    INT --> BR{intent}
    BR -->|address_review| AR["re-ground each finding → add citation"]
    BR -->|add_support| AS["search → attach grounded citation"]
    BR -->|shorten / generic| RW["rewrite blocks with [[cite:id]] placeholders"]
    AR & AS & RW --> OPS["staged EditOp[]"]
    OPS --> APPLY["doc/document.applyOps → candidate IR"]
    APPLY --> GATE["citation/validate.validateIntegrity"]
    GATE -->|GREEN| DIFF["tracked-changes diff → user approves → new version"]
    GATE -->|violations| FLAG["surfaced, not applied"]
```

---

## 6. The data model (the IR)

Full schema in [`lib/types.ts`](lib/types.ts) / [docs/08](docs/08-data-models.md). The spine: the body references citations by stable id; citations live in one keyed store — a foreign‑key relation that makes integrity checkable.

```mermaid
classDiagram
    class ParsedDocument { id; version; meta; sections[]; citations; in_text_uses[]; provenance }
    class Section { id; heading; level; blocks[] }
    class Block { id; tokens[] }
    class InlineToken { kind: text|cite|math }
    class Citation { csl; raw_string; external_ids; abstract?; oa_pdf_url?; provenance; status; number }
    class InTextUse { citeId; sectionId; blockId; surface_form }
    class Finding { type; severity; claim_text; evidence; suggestion; confidence }
    class ChangeSet { command; plan[]; ops[]; diffs[]; added_citations[]; sources[]; integrity }
    ParsedDocument --> Section
    Section --> Block
    Block --> InlineToken
    ParsedDocument --> Citation : citations[citeId]
    ParsedDocument --> InTextUse
    InlineToken ..> Citation : cite → citeId
    Finding ..> Citation : evidence (real source)
    ChangeSet ..> Citation : added (grounded)
```

---

## 7. Critical subsystems

### 7.1 Reference resolution — the moment of truth ([`lib/resolve/resolver.ts`](lib/resolve/resolver.ts))

```mermaid
flowchart TD
    REF["parsed reference string"] --> TITLE["extractTitle (handles 'Authors. Year. Title.' too)"]
    REF --> DOI{DOI / arXiv / PMID?}
    DOI -->|yes| BYID["resolve by id (Crossref + OpenAlex)"]
    DOI -->|no| SEARCH["Crossref + OpenAlex title search"]
    SEARCH --> SCORE["score = Jaccard + coverage + author + year + DOI"]
    SCORE --> SUS{"best looks wrong? (year mismatch / weak)"}
    SUS -->|yes| S2["Semantic Scholar /paper/search/match (clean canonical)"]
    SUS -->|no| PICK
    S2 --> PICK["best candidate"]
    BYID --> ACCEPT
    PICK --> ACCEPT{"jaccard≥.5 & coverage≥.7 ?"}
    ACCEPT -->|yes, year ok| RESOLVED["status: resolved"]
    ACCEPT -->|year mismatch| LOW["status: low_confidence"]
    ACCEPT -->|no| ABSTAIN["status: unresolved (surfaced, never guessed)"]
```

Notes for maintainers: S2 is only queried for *suspicious* references so its keyless rate limit isn't blown by N parallel calls; a large year mismatch is heavily penalized (defeats predatory re‑posts that pollute Crossref/OpenAlex); the resolving record's `abstract`/`oa_pdf_url` are kept on the `Citation` so the audit doesn't re‑fetch.

### 7.2 Parsing fallback details ([`lib/pdf/parse.ts`](lib/pdf/parse.ts), [`extract.ts`](lib/pdf/extract.ts))
- **Column‑aware extraction:** detect 2 columns by X, emit each top‑to‑bottom (global Y‑grouping merges columns into garbage).
- **Heading detection:** numbered (reject year‑leading lines like "2016. …") + a full‑line keyword whitelist.
- **Title/author boundary:** stop the title at the author/affiliation line; handles comma/`and` lists *and* space‑separated lists ("Kaiming He  Xiangyu Zhang …").
- **Equations:** PDFs carry no math structure, so equation‑like runs are replaced with an `[equation]` placeholder (keeps prose, audit, and export clean). GROBID's `<formula>` maps to the same placeholder.

### 7.3 The two invariants, in code
| Invariant | Enforced where |
|---|---|
| **Grounding** (no fabricated source) | `agent/edit.ts` `add_citation_to_store` only accepts a `Citation` with a real `external_ids`; `validate.ts` re‑checks; findings carry a resolvable `evidence` |
| **Integrity** (no silent citation loss/break) | `citation/validate.ts` `validateIntegrity` must be GREEN before a `ChangeSet` is shown; the `[[cite:id]]` placeholder protocol in `doc/document.ts` prevents malformed citations |

### 7.4 Model layer ([`lib/llm/client.ts`](lib/llm/client.ts))
Provider‑agnostic `llmChat`/`llmJSON` for Gemini + OpenAI (BYOK, key from request overrides env). `listModels` fetches the live list when a key is reachable, else returns a **curated latest‑models fallback** so the picker is never empty. No artificial output caps.

---

## 8. Configuration

| Env var | Purpose |
|---|---|
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | BYOK (server default; UI can override per session) |
| `GROBID_URL` | enable GROBID‑grade parsing (e.g. `http://localhost:8070`); unset → in‑process fallback |
| `OPENALEX_MAILTO` | OpenAlex polite pool |
| `SEMANTIC_SCHOLAR_API_KEY` | raises S2 rate limits |
| `NODE_EXTRA_CA_CERTS` | set by the npm scripts to the system CA bundle (corporate TLS proxies) |

---

## 9. Build · run · deploy

```bash
npm install
cp .env.example .env.local      # add a Gemini/OpenAI key (optional; or paste in the UI)
npm run dev                     # http://localhost:3000
npm run build && npm start      # production (standalone)
```
- **Parsing + citation resolution need no key** (OpenAlex/Crossref/S2). Review + editing use a BYOK key.
- **With GROBID** (best parse quality): `docker compose up --build`, or run GROBID and set `GROBID_URL`. See [`DEPLOY.md`](DEPLOY.md).

---

## 10. Where to change things (contributor cheatsheet)

| I want to… | Touch |
|---|---|
| Add/adjust a citation **style** | `assets/csl/*.csl` + `lib/citation/citeproc.ts` (`template()`) |
| Add an **LLM provider** | `lib/llm/client.ts` (one adapter in `llmChat`/`listModels`) |
| Improve **parsing** | `lib/pdf/parse.ts` (fallback) or `lib/pdf/grobid.ts` (TEI) |
| Tune **resolution** accuracy | `lib/resolve/resolver.ts` (`pickBest` scoring, thresholds) |
| Add a **review** check | `lib/agent/review.ts` (emit a `Finding`) |
| Add an **edit** capability | `lib/agent/edit.ts` (new `intent` + `EditOp`), keep it behind `validate.ts` |
| Change the **UI** | `app/page.tsx` (state) + `components/*` |
| Change a **data contract** | `lib/types.ts` (then follow the type errors) |

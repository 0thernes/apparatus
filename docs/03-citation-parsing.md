# 03 · Citation Parsing — *Required Writeup #1*

> *How a PDF becomes parsable, normalized, resolvable citations. The pipeline, the intermediate representation, where CSL‑JSON fits, how we handle styles, and how we surface failures instead of hiding them.*

This is a **documented algorithm**, not ad‑hoc pattern matching that happens to work on one file. The design principle: **don't hand‑roll PDF parsing or citation regexes — compose proven scholarly‑NLP tools into a typed pipeline, and make resolution to a real record the moment of truth.**

---

## 1. The pipeline at a glance

```mermaid
flowchart LR
    A["PDF"] --> B["A · Text-layer gate<br/>scanned? → OCR/vision"]
    B --> C["B · Document parse<br/>GROBID → TEI XML"]
    C --> D["C · Locate refs +<br/>in-text markers"]
    D --> E["D · Segment + parse<br/>each reference"]
    E --> F["E · Resolve →<br/>canonical IDs"]
    F --> G["F · Normalize →<br/>CSL-JSON store"]
    G --> H["G · Detect style +<br/>flag failures"]
    H --> IR[("Typed Document IR")]
```

Six transforms plus a normalization step. Each stage has a typed input and output, an engine (or ensemble), and an explicit failure path. The **canonical model is CSL‑JSON**, produced at stage F and carried everywhere after.

---

## 2. Stage A — PDF → text, with an honest gate

**The trap most pipelines fall into:** GROBID performs **zero OCR**. It consumes only a PDF's existing text/layout layer (via `pdfalto`). Feed it a scanned, image‑only PDF and it silently returns empty or garbage — the worst failure, because it *looks* like success.

So the very first step is a **text‑layer gate**:

```mermaid
flowchart TD
    P["PDF"] --> Q{"Has a real text layer?<br/>(pdffonts / char-density heuristic)"}
    Q -->|"yes (born-digital)"| G["→ GROBID"]
    Q -->|"no / sparse (scanned)"| O{"Math-heavy?"}
    O -->|"no"| OCR["OCR: ocrmypdf / Tesseract → text layer → GROBID"]
    O -->|"yes"| VIS["Vision parser: Marker (LaTeX-preserving)<br/>fallback Nougat — flag: model may hallucinate"]
```

We also extract a raw text+coordinate map with **PyMuPDF** in parallel — used for exact character offsets (for UI highlighting) and as a cross‑check on GROBID's text.

> **Honesty note.** Math‑heavy and scanned PDFs are where fidelity drops. Marker preserves LaTeX equations and tables; Nougat handles math but is known to hallucinate/repeat and is effectively unmaintained; Docling drops display equations to placeholders. Whichever path is taken is **recorded in provenance and surfaced to the user** ("parsed via OCR — verify equations"), never hidden.

---

## 3. Stage B — Document parse (GROBID → TEI)

**GROBID** is the gold standard: a Dockerized service of CRF/deep models trained on scholarly PDFs. It emits **TEI‑XML** with:

- document metadata — title, abstract, authors;
- the **section structure** — heads and body paragraphs;
- **in‑text citation markers** with positions (`<ref type="bibr">`);
- a **pre‑segmented, pre‑parsed bibliography** (`<biblStruct>`), each entry already split into author / title / date / venue / DOI; and
- crucially, **links between in‑text markers and bibliography entries.**

One tool covers most of stages B–D for born‑digital papers, at roughly **0.87–0.90 F1 on references**. Two GROBID options we turn on:

- **`teiCoordinates`** — emit `@coords="page,x,y,w,h"` bounding boxes on `<ref>`, heads, sentences, and formulas, so the Workbench can highlight the exact in‑text citation on the rendered PDF. (GROBID gives *boxes*, not character offsets; we map `pdfalto` tokens → character ranges ourselves when we need offsets into extracted text.)
- **`consolidation`** — GROBID queries biblio‑glutton/Crossref to clean and complete parsed references and return DOIs. This is our *first* resolution signal (stage E refines it).

---

## 4. Stage C — Locate the reference list and in‑text markers

GROBID does this; the *theory we rely on* — and the fallback path — recognizes that in‑text markers come in two families:

| Family | Examples | Typical styles |
|---|---|---|
| **Numeric** | `[12]`, `[3,4]`, `(5)`, superscript `¹²` | IEEE, Vancouver, Nature |
| **Author‑year** | `(Smith et al., 2020)`, `Smith & Jones 2019` | APA, Chicago, Harvard |

The reference list is located by section heading (*References*, *Bibliography*, *Works Cited*) plus formatting cues. Knowing the family is also what lets us **detect the citation style** later (stage G) and pick the right CSL file on export.

---

## 5. Stage D — Segment and parse each reference

Two sub‑steps, both of which naive parsers botch:

- **Segment** the reference block into individual entries. This is hard because entries wrap across lines, may or may not be numbered, and use hanging indents. We use a *trained* segmenter (GROBID), never blank‑line regex.
- **Parse** each entry string into structured fields: `{authors, title, year, venue, volume, issue, pages, DOI, URL}`.

We treat parsing as **an ensemble per field**, because different tools win on different subtasks:

| Engine | Strength | Role |
|---|---|---|
| **GROBID** | Structure + linked markers, broad coverage | Primary |
| **AnyStyle** | ML/CRF citation‑string parser; **exports CSL‑JSON directly** | Primary for reference strings → our canonical model |
| **refextract** (CERN) | Strong at extracting **DOIs**, numeric/physics styles | DOI recovery / cross‑check |
| science‑parse, CERMINE | Alternate full‑doc parsers | Secondary fallback |

These are sequence‑labeling models trained on large citation corpora; they generalize across styles far better than regex. AnyStyle emitting CSL‑JSON natively is a happy alignment — the parser's output *is* our canonical model.

---

## 6. Stage E — Resolve to a canonical record (the moment of truth)

A parsed reference is a *guess*. Resolving it to a real record in Crossref / OpenAlex / Semantic Scholar does three things at once: it **validates** the parse, **upgrades** the metadata to clean canonical fields, and gives a **stable, linkable ID** — which is what makes even the author's *existing* citations "real, linkable sources."

**The risk that defines this stage:** matching to the *wrong* paper. Accepting the top relevance hit is dangerous — Crossref's own data shows score‑threshold‑only matching at ~84% F1 versus **96.3% F1 for search‑based matching *with validation*.** Short or incomplete reference strings are the most dangerous, because they lack distinctive signal. So resolution is **layered, and it abstains rather than guesses**:

```mermaid
flowchart TD
    R["Parsed reference"] --> HASID{"Carries DOI / arXiv / PMID?"}
    HASID -->|yes| BYID["Resolve by identifier (deterministic)"]
    HASID -->|no| MATCH["Title-match endpoints:<br/>S2 /paper/search/match · Crossref query.bibliographic"]
    MATCH --> SCORE{"Field validation:<br/>title token-overlap ≥ 0.85 · Jaccard ≥ 0.30<br/>first-author surname + year agree"}
    SCORE -->|fails| ABSTAIN["status: unresolved / low_confidence<br/>→ surfaced to user, NEVER dropped"]
    SCORE -->|passes| AGREE{"≥ 2 of {Crossref, OpenAlex, S2}<br/>agree on DOI/title?"}
    AGREE -->|no| ABSTAIN
    AGREE -->|yes| OK["status: resolved + external_ids + confidence"]
    BYID --> OK
    MININFO["Minimum-information rule:<br/>too few identifying fields → refuse to auto-resolve"] -.-> ABSTAIN
```

Resolution rules:

1. **Identifier‑first.** If the reference carries a DOI/arXiv/PMID, resolve deterministically — highest precision, eliminates fabrication.
2. **Title‑match, then validate.** Use dedicated match endpoints, but never accept the top hit blindly. Gate on field validation (title token‑overlap ≥ 0.85, normalized‑title Jaccard ≥ 0.30, first‑author surname + year agreement).
3. **Cross‑source agreement.** Require ≥ 2 of {Crossref, OpenAlex, Semantic Scholar} to agree before marking *resolved*.
4. **Minimum‑information rule.** Refuse to auto‑resolve references missing enough identifying fields.
5. **Abstain.** Anything below threshold is flagged `low_confidence` or `unresolved` and **surfaced**, never silently dropped or — worse — silently "fixed" to a wrong paper.

> **The LLM never mints citation metadata.** Resolution is deterministic API work. (LLMs hallucinate citation fields at 14–95%; even with web search, field accuracy drops to ~65% on post‑cutoff papers. A deterministic resolver is not just safer, it is measurably more accurate.)

---

## 7. Stage F — Normalize to CSL‑JSON (the one canonical model)

Every resolved reference becomes a **CSL‑JSON** object — the single data model the whole system speaks. Whether a citation was parsed from the PDF or fetched fresh from OpenAlex during editing, it is stored *identically*. This uniformity is what lets the agent treat all citations the same and lets the validator check integrity generically.

```jsonc
// One entry in the CitationStore, keyed by a stable citeId
"c_a1b2": {
  "csl": {                                   // ← CSL-JSON: the canonical model
    "type": "article-journal",
    "title": "Attention Is All You Need",
    "author": [{ "family": "Vaswani", "given": "Ashish" }, /* … */],
    "issued": { "date-parts": [[2017]] },
    "container-title": "NeurIPS",
    "DOI": "10.48550/arXiv.1706.03762"
  },
  "raw_string": "Vaswani, A. et al. Attention is all you need. NeurIPS 2017.",
  "external_ids": { "DOI": "10.48550/arXiv.1706.03762", "openalex": "W2963403868",
                    "s2_corpusId": "13756489", "arxiv": "1706.03762" },
  "provenance": { "parser": "grobid+anystyle", "resolved_via": "doi",
                  "confidence": 0.98 },
  "status": "resolved"                        // resolved | low_confidence | unresolved
}
```

The rendered marker a reader sees — `[7]` or `(Vaswani et al., 2017)` — is **never stored**. It is *derived* on demand by citeproc from the CSL‑JSON plus the chosen style. See [`05-citation-model-and-export.md`](05-citation-model-and-export.md).

---

## 8. Stage G — Detect style, and surface every failure

**Style detection.** Infer the paper's citation style from the in‑text marker family (numeric vs author‑year) plus reference formatting, and map it to a CSL style file (`ieee.csl`, `apa.csl`, …). Store it in `meta.detected_style`; it drives citeproc on export. If detection is ambiguous, **the user picks** — a first‑class, expected path, not an error.

**Failure surfacing.** This is a graded non‑negotiable: *surface the citations you can't parse instead of dropping them silently.* Every citation carries a `status`, and the Workbench renders it:

| Status | Meaning | UI |
|---|---|---|
| `resolved` | Parsed and confirmed against ≥ 2 sources | ✓ green, links to source |
| `low_confidence` | Parsed but weak/ambiguous resolution | ⚠ amber, "verify this" |
| `unresolved` | Couldn't confidently match a real record | ✕ grey, shown in a "needs review" panel |

A citation is **never** discarded for being hard to parse. The user always sees the full count and exactly which entries need a human eye.

---

## 9. The intermediate representation (IR)

The artifact the pipeline produces and every later subsystem consumes. Full schema in [`08-data-models.md`](08-data-models.md); the essence:

```mermaid
classDiagram
    class ParsedDocument {
        +Meta meta
        +Section[] sections
        +CitationStore citations
        +InTextUse[] in_text_uses
        +version
    }
    class Meta { +title +abstract +authors +detected_style }
    class Section { +id +heading +level +Block[] blocks }
    class Block { +id +InlineToken[] tokens }
    class CitationMarker { +citeId +surface_form }
    class Citation { +csl +raw_string +external_ids +provenance +status }
    class InTextUse { +citeId +sectionId +blockId +charSpan +surface_form }
    ParsedDocument --> Meta
    ParsedDocument --> Section
    Section --> Block
    Block --> CitationMarker : contains
    ParsedDocument --> Citation : CitationStore[citeId]
    ParsedDocument --> InTextUse
    CitationMarker ..> Citation : references citeId
    InTextUse ..> Citation : references citeId
```

**Why this shape is the whole game:** the body holds *references to* citations (`citeId`), while the citations live in one store. That is a relational model with **foreign keys** — which is exactly what turns "never break a citation" from an aspiration into a checkable invariant. The Integrity Validator ([`04 · §6`](04-agent.md)) simply verifies referential integrity over this graph after every proposed edit.

---

## 10. Failure handling, summarized

| Where | Failure | What we do |
|---|---|---|
| Stage A | Scanned / image‑only PDF | Detect via text‑layer gate → OCR or vision parser; flag provenance |
| Stage A | Math‑heavy PDF | Route to Marker/Nougat; flag "verify equations" |
| Stage C/D | Footnote or exotic citation style | Cross‑check with AnyStyle; flag low confidence |
| Stage E | No confident match | **Abstain** → `unresolved`, surfaced in "needs review" |
| Stage E | Ambiguous match | Cross‑source agreement; if < 2 agree → `low_confidence` |
| Stage G | Style undetectable | Ask the user to pick the CSL style |
| Any | Non‑English paper | Language‑detect; flag reduced confidence |

Every one of these ends in a **visible, honest state** — never a silent drop and never a confident wrong answer. That discipline is the difference between a tool a researcher can trust with their submission and a demo that happens to work on one file.

---

*Next: [`04 · The Agent`](04-agent.md) — how peer review and natural‑language editing operate over this IR.*

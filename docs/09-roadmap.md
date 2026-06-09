# 09 · Roadmap

> *A phased plan that builds one coherent vertical slice first, then deepens — exactly the "coherent working slice over a broad, shallow demo" the brief asks for.*

---

## Principle

Build a **thin but complete** path through all three capabilities on **one real arXiv paper** before widening anything. Both invariants (grounding, integrity) and the Dual‑LLM security boundary are wired in from the first line — they are core, not polish.

```mermaid
flowchart LR
    P0["P0 · Design<br/>(complete)"] --> P1["P1 · Parse slice"]
    P1 --> P2["P2 · Review slice"]
    P2 --> P3["P3 · Edit slice"]
    P3 --> P4["P4 · Export"]
    P4 --> P5["P5 · Harden + write up"]
```

---

## Phases

### P0 · Design — ✅ complete
Invariants, typed IR, tool API, the two required writeups, security and evaluation models. *(This documentation set.)*

### P1 · Parse slice
`upload → text-layer gate → GROBID parse → layered resolve → CSL-JSON CitationStore`, plus the Workbench upload screen and the parse view with **✓ / ⚠ / ✕** citation status. Capability 1, end‑to‑end on one paper.
- **Done when:** a real arXiv PDF yields a correct outline + reference list, unresolved entries are visibly flagged, and a golden‑file test asserts nothing is dropped.

### P2 · Review slice
Literature client (recorded mode) + claim extraction + missing‑work search (recommendations + semantic) + existing‑citation NLI audit. Findings render inline, each linked to a real source. Capability 2.
- **Done when:** review produces grounded findings on the test paper, the starvation test passes (empty retriever → abstain), and every finding carries a resolvable source.

### P3 · Edit slice
The agent loop + typed edit tools + Integrity Validator + tracked‑changes diff/approval + versioning. Nail **one** command end‑to‑end (*"add citations to the introduction"*), then generalize to *"make the intro shorter"* (exercises the placeholder protocol + orphan policy). Capability 3.
- **Done when:** an edit lands only after a GREEN integrity report and explicit approval; the integrity property test passes; "shorten" preserves every citation.

### P4 · Export
IR → LaTeX (+ bibliography) via Pandoc + CSL in the detected style; optional PDF compile.
- **Done when:** the revised paper round‑trips to `.tex` with structure and references intact, formatted entirely by citeproc.

### P5 · Harden + write up
Security hardening pass (hidden‑text detection, SSRF gauntlet, sandboxed parser), the evaluation harness, the screen recording, the AI‑usage note, and known limitations.

---

## Sequencing rationale

The vertical slice is ordered so each phase makes the next *demonstrable*: you can't review without a parse, can't edit safely without review's grounded sources, can't export without edits. At every phase boundary there is a runnable demo on a real paper — which is also how the work is graded.

---

## Known limitations (tracked honestly)

- **Abstract‑only verification** is structurally weaker than full‑text; flagged as such, never hidden.
- **GROBID deploy weight** (Java) is the main infra cost; mitigated by the single‑container topology.
- **Scanned / heavy‑math PDFs** route to OCR/vision parsers with lower fidelity; surfaced in provenance.
- **Resolution misses** on sparse reference strings are flagged `unresolved`, never silently "fixed."
- **Scope:** the first slice targets common styles (IEEE numeric, APA author‑year); exotic/legal/humanities styles are a later widening, with low‑confidence flags in the interim.

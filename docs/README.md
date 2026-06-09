# Apparatus — Documentation

This repository is **design‑first**: the system design is written down, diagrammed, and cross‑linked *before* the code, because the architecture of the citation pipeline and the agent is the part that matters most.

## Read in this order

1. **[01 · Vision, Moats & Landscape](01-vision-moats-landscape.md)** — what we're building, who it's for, why nothing else fills this niche, and the four structural moats. Full competitive matrix and sources.
2. **[02 · Architecture](02-architecture.md)** — the system as a whole: the untrusted/privileged zones, the components, the data flow, the tech stack and deployment.
3. **[03 · Citation Parsing](03-citation-parsing.md)** — *Required writeup #1.* The documented algorithm that turns a PDF into normalized, resolvable CSL‑JSON citations, stage by stage, with the intermediate representation and failure handling.
4. **[04 · The Agent](04-agent.md)** — *Required writeup #2.* How peer review and natural‑language editing actually work: the loop, the typed tools, planning, grounding, and how citations stay intact across edits.
5. **[05 · Citation Model & Export](05-citation-model-and-export.md)** — CSL‑JSON as the one canonical model, citeproc rendering, style detection, and the LaTeX round trip.
6. **[06 · Security](06-security.md)** — the adversarial‑PDF threat model and the Dual‑LLM defense.
7. **[07 · Evaluation](07-evaluation.md)** — how we measure and prove the two promises.
8. **[08 · Data Models](08-data-models.md)** — the typed schemas that every component shares.
9. **[09 · Roadmap](09-roadmap.md)** — the phased build plan.

## Architecture Decision Records

Short records of the load‑bearing choices and *why* they were made, in [`adr/`](adr/):

- [ADR‑0001 · GROBID for parsing](adr/0001-grobid-for-parsing.md)
- [ADR‑0002 · CSL‑JSON as the canonical model](adr/0002-csl-json-canonical-model.md)
- [ADR‑0003 · A lean single‑loop agent](adr/0003-lean-single-loop-agent.md)
- [ADR‑0004 · The Dual‑LLM security boundary](adr/0004-dual-llm-security-boundary.md)
- [ADR‑0005 · BYOK provider abstraction](adr/0005-byok-provider-abstraction.md)

## Conventions used in these docs

- **Mermaid** diagrams render natively on GitHub.
- Empirical claims (parser F1 scores, citation‑fabrication rates, API limits) carry a bracketed source and are collected in [01 · Sources](01-vision-moats-landscape.md#sources). They reflect a research pass and are to be re‑verified against primary sources at build time.
- The three system rules — **LLM never mints facts · untrusted by default · abstain over guess** — are referenced throughout by name.

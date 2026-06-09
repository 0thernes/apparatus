# ADR‑0001 · GROBID as the primary parsing engine

**Status:** Accepted · **Date:** 2026‑06

## Context
Capability 1 requires turning arbitrary research PDFs into structured, citation‑parsable representations across multiple citation styles, with a *documented, non‑ad‑hoc* algorithm. The brief explicitly rejects "pattern matching that happens to work on one file."

## Decision
Use **GROBID** (Dockerized) as the primary engine: PDF → TEI‑XML with title/abstract/sections, in‑text citation markers (with `teiCoordinates`), and a pre‑segmented, pre‑parsed bibliography linked to those markers. Augment with **AnyStyle** (reference strings → CSL‑JSON directly) and **refextract** (DOI recovery) as an ensemble‑per‑field, and **PyMuPDF** for raw text/offsets. Gate scanned PDFs to OCR/vision parsers (ocrmypdf, Marker, Nougat) since **GROBID does no OCR**.

## Consequences
- **+** Best‑in‑class scholarly parsing (~0.87–0.90 F1 on references); multi‑style by training, not regex.
- **+** AnyStyle emits CSL‑JSON natively, aligning the parser output with our canonical model.
- **−** GROBID is a heavy Java service → a deployment dependency (mitigated by the single‑container topology, [ADR boundary in `02`](../02-architecture.md#7-deployment)).
- **−** Requires an explicit text‑layer gate and fallback routing for scanned/math‑heavy PDFs.

## Alternatives considered
- **Pure PyMuPDF/pdfplumber + regex:** lighter, but brittle and indefensible against the "rigorous algorithm" bar.
- **LLM‑only PDF reading:** fails the grounding rule (the LLM would mint structure/citations) and is non‑deterministic.
- **science‑parse / CERMINE:** kept as secondary fallbacks; GROBID has better maintenance and marker↔reference linking.

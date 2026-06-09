# ADR‑0002 · CSL‑JSON as the one canonical citation model

**Status:** Accepted · **Date:** 2026‑06

## Context
Every citation — parsed from the PDF or fetched from an API — needs a single representation, and formatting must be standards‑based, not hand‑rolled. The brief mandates CSL‑JSON + a citeproc library and forbids regex/string‑template formatting.

## Decision
Represent **every** citation as **CSL‑JSON**, stored inside the `Citation` object in the CitationStore. Render with **citeproc**: `citation.js`/`citeproc-js` in‑app, **Pandoc `--citeproc`** on export, using official `.csl` style files. The rendered marker is always *derived*, never stored.

## Consequences
- **+** One model, no special‑casing of "old vs new" citations — the agent and validator are generic.
- **+** Formatting is derived → moving/shrinking text cannot corrupt a citation; restyling is a one‑line change. This makes Integrity (Invariant 2) cheap.
- **+** The same CSL‑JSON renders chips in the browser and the bibliography in the exported PDF — what the author approved is what they get.
- **−** Some parsed metadata must be normalized into CSL‑JSON fields (handled at parse stage F).

## Alternatives considered
- **BibTeX as canonical:** weaker typing, lossy author/date modeling, and not what citeproc consumes natively; we convert *to* BibTeX only on demand.
- **Bespoke citation struct:** would reinvent CSL poorly and break interop with citeproc and 10,000+ existing styles.

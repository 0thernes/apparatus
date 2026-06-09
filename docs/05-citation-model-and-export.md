# 05 · Citation Model & Export

> *Why CSL‑JSON is the one canonical model, how citeproc renders it, how we detect the style, and how the revised paper round‑trips to LaTeX with structure and references intact.*

---

## 1. Data, style, engine — the separation that prevents hand‑rolled formatting

The assessment is prescriptive here, and it is right to be: **use the CSL standard, and render with a citeproc library — not hand‑written regex or string templates.** The reason is a clean separation of concerns:

```mermaid
flowchart LR
    DATA["CSL-JSON<br/>(the data: one canonical model)"] --> ENGINE
    STYLE[".csl style file<br/>(the rules: IEEE, APA, Nature…)"] --> ENGINE
    ENGINE["citeproc engine<br/>(applies rules to data)"] --> OUT["Rendered output<br/>in-text markers + bibliography"]
```

- **CSL‑JSON** is the *data* — author, title, container‑title, DOI, issued‑date, etc.
- **A `.csl` file** is the *rules* — how that data becomes `[7]` or `(Vaswani et al., 2017)` and a formatted bibliography entry.
- **citeproc** is the *engine* — it applies the rules to the data, deterministically.

Three consequences fall out, and each one is load‑bearing for our two promises:

1. **One model, no special cases.** A citation parsed from the PDF and one freshly fetched from OpenAlex are stored *identically* as CSL‑JSON. The agent never branches on "old vs new." ([ADR‑0002](adr/0002-csl-json-canonical-model.md).)
2. **Formatting is derived, never stored.** The rendered `[7]` does not live in the document; it is recomputed from CSL‑JSON + style. So when text moves or shrinks, **a citation cannot be corrupted — we simply re‑render.** This is what makes Integrity (Invariant 2) cheap.
3. **Restyle for free.** Switching the whole paper from IEEE to APA is a one‑line style change, not a rewrite.

---

## 2. The engines we use

| Context | Library | Why |
|---|---|---|
| In‑app rendering (chips, live bibliography) | **citation.js** (wraps `citeproc-js`) | Renders CSL‑JSON in the browser/Node; also converts between CSL‑JSON, BibTeX, RIS |
| Export to LaTeX/PDF | **Pandoc `--citeproc`** | Standards‑based; renders in‑text + bibliography from CSL‑JSON in any `.csl` style |
| Style files | the official **CSL styles** repository (10,000+ styles) | IEEE, APA, Nature, Vancouver, Chicago, and journal‑specific styles |

---

## 3. Style detection

The paper's style is inferred during parsing (see [`03 · §4, §8`](03-citation-parsing.md)) from two signals:

- the **in‑text marker family** — numeric (`[12]`) → IEEE/Vancouver/Nature; author‑year (`(Smith, 2020)`) → APA/Chicago/Harvard; and
- the **reference‑list formatting** — ordering, punctuation, where the year sits.

The result is stored as `meta.detected_style` and mapped to a `.csl` file. **If detection is ambiguous, the user picks** from a styled dropdown — an expected path, not a failure. The chosen style drives every render and the export.

---

## 4. The LaTeX round trip

The assessment recommends rebuilding the paper as LaTeX so structure, sections, and references survive. Because the IR is *typed objects* (not strings we hope to preserve), serialization is mechanical:

```mermaid
flowchart LR
    IR[("ParsedDocument IR<br/>+ CitationStore (CSL-JSON)")] --> MD["Pandoc AST / Markdown<br/>sections + [@citeId] keys"]
    IR --> REFS["refs.json (CSL-JSON)<br/>or refs.bib (BibTeX)"]
    STYLE["detected .csl style"] --> PANDOC
    MD --> PANDOC["pandoc --citeproc"]
    REFS --> PANDOC
    PANDOC --> TEX["paper.tex"]
    PANDOC --> PDF["paper.pdf (tectonic/latexmk)"]
```

- **Sections** → `\section{}`, `\subsection{}` from the IR's heading levels.
- **Body blocks** → paragraphs; each `CitationMarker` → a citation key (`[@c_a1b2]` in Pandoc, or `\cite{c_a1b2}` for biblatex).
- **The CitationStore** → a `refs.json` (CSL‑JSON) or a converted `.bib`; Pandoc + citeproc renders the in‑text markers and the bibliography in the detected style.
- Output is `paper.tex` + the bibliography, optionally compiled to `paper.pdf` with tectonic.

Because **all citation formatting is done by citeproc**, there is no hand‑rolled LaTeX citation logic anywhere — exactly as the brief requires. The same CSL‑JSON that rendered the chips in the browser renders the bibliography in the PDF, so what the author approved is what they export.

---

## 5. Round‑trip integrity guarantee

Before an export is offered, the Integrity Validator ([`04 · §5.4`](04-agent.md)) confirms the chosen version is GREEN: every in‑text key resolves, every entry renders, nothing was dropped. The export of a GREEN version is therefore guaranteed to carry **every citation the author kept, correctly formatted, with structure intact** — the round trip cannot lose or mangle a reference, because there were never any reference *strings* to mangle, only CSL‑JSON objects and a deterministic renderer.

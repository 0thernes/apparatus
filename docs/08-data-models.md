# 08 · Data Models

> *The typed schemas every component shares. These are the contracts; the prose docs describe behavior, this doc describes shape. Types are shown in TypeScript‑flavored pseudocode; the canonical citation model is CSL‑JSON.*

The guiding idea: **the body references citations by stable ID; the citations live in one store.** That foreign‑key relationship is what makes integrity checkable. See [`03 · §9`](03-citation-parsing.md) and [`04 · §5`](04-agent.md).

---

## 1. The document

```typescript
interface ParsedDocument {
  id: string
  version: number                     // immutable; each approved ChangeSet bumps it
  meta: Meta
  sections: Section[]
  citations: CitationStore            // keyed by citeId
  in_text_uses: InTextUse[]           // the foreign-key edges, materialized
  provenance: ParseProvenance         // how this doc was parsed (engine, OCR route…)
}

interface Meta {
  title: string
  abstract?: string
  authors: { family: string; given?: string }[]
  detected_style?: string             // e.g. "ieee", "apa"; null → user must pick
  style_confidence?: number
}

interface Section {
  id: string
  heading: string
  level: number                       // 1 = section, 2 = subsection…
  blocks: Block[]
}

interface Block {
  id: string
  tokens: InlineToken[]               // text + citation markers, in order
}

type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "cite"; citeId: string; surface_form: string }   // → CitationStore[citeId]
  | { kind: "math"; tex: string }
```

---

## 2. Citations — the canonical model

```typescript
type CitationStore = Record<string, Citation>   // citeId → Citation

interface Citation {
  csl: CSLItem                        // ← CSL-JSON: THE canonical model (see §3)
  raw_string: string                  // original reference text from the PDF
  external_ids: {                     // at least one required to be "resolved"
    DOI?: string
    openalex?: string
    s2_corpusId?: string
    arxiv?: string
    pmid?: string
    URL?: string
  }
  provenance: {
    parser: string                    // "grobid" | "anystyle" | "grobid+anystyle"…
    resolved_via: "doi" | "title_match" | "cross_source" | "none"
    confidence: number                // 0–1
  }
  status: "resolved" | "low_confidence" | "unresolved"
}
```

### CSL‑JSON shape (the parts we rely on)

```typescript
interface CSLItem {
  id?: string
  type: "article-journal" | "paper-conference" | "book" | "chapter" | "report" | string
  title?: string
  author?: { family: string; given?: string }[]
  issued?: { "date-parts": number[][] }     // [[2017]] or [[2017, 6, 12]]
  "container-title"?: string                // journal / proceedings
  volume?: string; issue?: string; page?: string
  DOI?: string; URL?: string
  abstract?: string
}
```

### In‑text uses (the edges)

```typescript
interface InTextUse {
  citeId: string                      // FK → CitationStore
  sectionId: string
  blockId: string
  charSpan?: [number, number]         // offset into extracted text (UI highlight)
  coords?: PdfBox[]                   // GROBID teiCoordinates (PDF highlight)
  surface_form: string                // "[7]" | "(Vaswani et al., 2017)"
}
```

---

## 3. Review findings

```typescript
interface Finding {
  id: string
  type: "missing_citation" | "weak_support" | "unsupported_claim" | "style"
  severity: "info" | "suggestion" | "warning"
  sectionId: string
  claim_text: string
  evidence: Evidence                  // ALWAYS present — a finding cannot exist without a real source
  suggestion: string                  // LLM-written, actionable
  proposed_action?: EditOp            // one click → an approvable edit
  confidence: number
}

interface Evidence {
  source_id: string                   // DOI / openalex / s2_corpusId
  title: string
  url: string                         // resolvable, linkable
  abstract_snippet?: string
  rationale_span?: string             // the exact sentence in the source (for claim audits)
  method: "recommendation" | "embedding" | "keyword"
  verified: "full_text" | "abstract_only"
}

interface Verdict {                   // output of verify_claim (NLI)
  label: "SUPPORTED" | "PARTIALLY_SUPPORTED" | "UNSUPPORTED" | "UNCERTAIN"
  rationale_span?: string
  confidence: number
  verified: "full_text" | "abstract_only"
}
```

---

## 4. Edits — staged, never applied directly

```typescript
type EditOp =
  | { op: "add_citation_to_store"; csl: CSLItem; external_ids: Citation["external_ids"] }
  | { op: "insert_citation"; blockId: string; span: [number, number]; citeId: string }
  | { op: "rewrite_block"; blockId: string; text_with_placeholders: string; citeMap: Record<string,string> }
  | { op: "shorten_section"; sectionId: string; target_ratio: number }
  | { op: "remove_citation"; citeId: string; reason: string }       // requires explicit user intent

interface ChangeSet {
  id: string
  command: string                     // the NL instruction that produced it
  plan: string[]                      // the ordered tool calls shown to the user
  ops: EditOp[]                       // staged
  resulting_preview: BlockDiff[]      // tracked-changes view
  sources: Evidence[]                 // every source touched
  integrity: IntegrityReport          // must be GREEN before presentation
}

interface IntegrityReport {
  green: boolean
  checks: {
    referential_integrity: boolean    // every body citeId exists in store
    no_silent_loss: boolean           // nothing dropped without intent
    grounding: boolean                // every new citation has an external_id
    renderable: boolean               // citeproc renders cleanly
    semantic_reanchoring: boolean     // surviving cites still match their context
  }
  violations: string[]
}
```

**The contract that makes the product safe:** the agent emits a `ChangeSet`; it is *not* applied until `integrity.green === true` **and** the user approves. On approval, the Document Store produces `ParsedDocument` version *n+1*. There is no code path that mutates the document without passing through `IntegrityReport`.

---

## 5. Literature client

```typescript
interface LiteratureClient {
  mode: "live" | "cached" | "recorded"
  search(query: string, opts: SearchOpts): Promise<CSLItem[]>
  recommend(seedIds: string[], negativeIds?: string[]): Promise<CSLItem[]>   // S2 recommendations
  fetchWork(id: string, want: "fulltext" | "abstract"): Promise<WorkText>
  resolve(ref: string | Partial<CSLItem>): Promise<Citation | { status: "unresolved" }>
}
```

The `resolve` method is the [layered resolver](03-citation-parsing.md#6-stage-e--resolve-to-a-canonical-record-the-moment-of-truth); it returns a `Citation` with `status` or an honest `unresolved`. It is the only function permitted to mark something `resolved`.

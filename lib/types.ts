// The typed intermediate representation (IR) shared by every module.
// Mirrors docs/08-data-models.md. The body references citations by stable id;
// the citations live in one store. That foreign-key relationship is what makes
// citation integrity a checkable invariant.

export type CitationStatus = "resolved" | "low_confidence" | "unresolved";

export interface CSLName {
  family: string;
  given?: string;
}

export interface CSLItem {
  id?: string;
  type: string; // "article-journal" | "paper-conference" | "book" | ...
  title?: string;
  author?: CSLName[];
  issued?: { "date-parts": number[][] };
  "container-title"?: string;
  volume?: string;
  issue?: string;
  page?: string;
  DOI?: string;
  URL?: string;
  abstract?: string;
}

export interface ExternalIds {
  DOI?: string;
  openalex?: string;
  s2_corpusId?: string;
  arxiv?: string;
  pmid?: string;
  URL?: string;
}

export interface Citation {
  csl: CSLItem;
  raw_string: string;
  external_ids: ExternalIds;
  abstract?: string; // kept from the resolving record to avoid a rate-limited re-fetch
  oa_pdf_url?: string; // open-access full-text PDF, when known at resolve time
  provenance: {
    parser: string;
    resolved_via: "doi" | "title_match" | "cross_source" | "none";
    confidence: number; // 0..1
    sources?: string[]; // which APIs agreed
  };
  status: CitationStatus;
  number?: number; // assigned render order for numeric styles
}

export type CitationStore = Record<string, Citation>;

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "cite"; citeId: string; surface_form: string }
  | { kind: "math"; tex: string };

export interface Block {
  id: string;
  tokens: InlineToken[];
}

export interface Section {
  id: string;
  heading: string;
  level: number;
  blocks: Block[];
}

export interface Meta {
  title: string;
  abstract?: string;
  authors: CSLName[];
  detected_style: StyleId;
  style_confidence: number;
}

export interface InTextUse {
  citeId: string;
  sectionId: string;
  blockId: string;
  surface_form: string;
}

export interface ParseProvenance {
  engine: string; // "fallback" | "grobid"
  ocr: boolean;
  pages: number;
  notes: string[];
  hidden_text_spans?: string[]; // surfaced security signal
}

export interface ParsedDocument {
  id: string;
  version: number;
  meta: Meta;
  sections: Section[];
  citations: CitationStore;
  in_text_uses: InTextUse[];
  provenance: ParseProvenance;
}

export type StyleId = "ieee" | "apa" | "unknown";

// ---- Review ----

export interface Evidence {
  source_id: string;
  title: string;
  url: string;
  year?: number;
  authors?: string;
  abstract_snippet?: string;
  rationale_span?: string;
  method: "recommendation" | "embedding" | "keyword" | "cited_lookup";
  verified?: "full_text" | "abstract_only" | "metadata_only";
}

export type FindingType =
  | "missing_citation"
  | "weak_support"
  | "unsupported_claim"
  | "style";

export interface Finding {
  id: string;
  type: FindingType;
  severity: "info" | "suggestion" | "warning";
  sectionId: string;
  anchor?: { blockId: string }; // where to pin the margin note
  claim_text: string;
  evidence: Evidence;
  suggestion: string;
  confidence: number;
  proposed_action?: EditOp;
}

export interface Verdict {
  label: "SUPPORTED" | "PARTIALLY_SUPPORTED" | "UNSUPPORTED" | "UNCERTAIN";
  rationale_span?: string;
  confidence: number;
  verified: "full_text" | "abstract_only" | "metadata_only";
}

// ---- Editing ----

export type EditOp =
  | { op: "add_citation_to_store"; citeId: string; citation: Citation }
  | { op: "insert_citation"; blockId: string; citeId: string; after_text?: string }
  | { op: "rewrite_block"; blockId: string; text_with_placeholders: string }
  | { op: "remove_citation"; citeId: string; reason: string };

export interface BlockDiff {
  blockId: string;
  sectionId: string;
  before: string;
  after: string;
}

export interface IntegrityReport {
  green: boolean;
  checks: {
    referential_integrity: boolean;
    no_silent_loss: boolean;
    grounding: boolean;
    renderable: boolean;
  };
  violations: string[];
}

export interface ChangeSet {
  id: string;
  command: string;
  plan: string[];
  ops: EditOp[];
  diffs: BlockDiff[];
  added_citations: Citation[];
  sources: Evidence[];
  integrity: IntegrityReport;
  notes: string[];
  answer?: string; // set when the input was a question (read-only Q&A, no edits)
}

// ---- LLM ----

export type ProviderId = "gemini" | "openai";

export interface LLMConfig {
  provider: ProviderId;
  model: string;
  apiKey?: string; // optional; server falls back to env
}

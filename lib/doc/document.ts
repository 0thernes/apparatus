// Pure helpers over the document IR: render block text, the [[cite:id]]
// placeholder protocol, applying edit ops, and recomputing citation numbers and
// in-text uses. All functions are pure (clone in, clone out) so edits are
// idempotent and the integrity check can compare old vs new.

import {
  Block,
  Citation,
  EditOp,
  InlineToken,
  InTextUse,
  ParsedDocument,
  Section,
  StyleId,
} from "@/lib/types";
import { renderInText } from "@/lib/citation/csl";
import { uid } from "@/lib/util/text";

export function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}

/** Plain reading text of a block, with in-text markers rendered (for diffs/export). */
export function blockText(block: Block, citations: Record<string, Citation>, style: StyleId): string {
  return block.tokens
    .map((t) => {
      if (t.kind === "text") return t.text;
      if (t.kind === "math") return `$${t.tex}$`;
      const c = citations[t.citeId];
      return c ? " " + renderInText(c, style) : "";
    })
    .join("")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

/** Block text with citations as [[cite:id]] placeholders — what the model edits. */
export function blockToPlaceholders(block: Block): string {
  return block.tokens
    .map((t) => (t.kind === "text" ? t.text : t.kind === "cite" ? `[[cite:${t.citeId}]]` : `$${t.tex}$`))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse placeholder text back into tokens (the system re-materializes chips). */
export function placeholdersToTokens(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const re = /\[\[cite:([a-zA-Z0-9_]+)\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) tokens.push({ kind: "text", text: text.slice(last, m.index) });
    tokens.push({ kind: "cite", citeId: m[1], surface_form: "" });
    last = re.lastIndex;
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last) });
  return tokens;
}

export function citeIdsInText(text: string): string[] {
  return [...text.matchAll(/\[\[cite:([a-zA-Z0-9_]+)\]\]/g)].map((m) => m[1]);
}

function findBlock(doc: ParsedDocument, blockId: string): { section: Section; block: Block } | null {
  for (const section of doc.sections) {
    const block = section.blocks.find((b) => b.id === blockId);
    if (block) return { section, block };
  }
  return null;
}

// Insert a citation chip just before the final sentence punctuation of a block,
// e.g. "...improves recall." -> "...improves recall [12]."
function insertCiteBeforeFinalPunctuation(block: Block, citeId: string): void {
  for (let i = block.tokens.length - 1; i >= 0; i--) {
    const t = block.tokens[i];
    if (t.kind === "text") {
      const m = t.text.match(/^([\s\S]*?\S)(\s*[.;!?]+\s*)$/);
      if (m) {
        block.tokens.splice(
          i,
          1,
          { kind: "text", text: m[1] + " " },
          { kind: "cite", citeId, surface_form: "" },
          { kind: "text", text: m[2] }
        );
        return;
      }
    }
  }
  block.tokens.push({ kind: "cite", citeId, surface_form: "" });
}

/** Apply a list of edit ops to a clone of the document. */
export function applyOps(doc: ParsedDocument, ops: EditOp[]): ParsedDocument {
  const next = clone(doc);
  for (const op of ops) {
    if (op.op === "add_citation_to_store") {
      next.citations[op.citeId] = op.citation;
    } else if (op.op === "insert_citation") {
      const loc = findBlock(next, op.blockId);
      if (loc) insertCiteBeforeFinalPunctuation(loc.block, op.citeId);
    } else if (op.op === "rewrite_block") {
      const loc = findBlock(next, op.blockId);
      if (loc) loc.block.tokens = placeholdersToTokens(op.text_with_placeholders);
    } else if (op.op === "remove_citation") {
      // Remove the in-text tokens; keep the entry available for the bibliography
      // only if still referenced. (Explicit user intent.)
      for (const s of next.sections)
        for (const b of s.blocks) b.tokens = b.tokens.filter((t) => !(t.kind === "cite" && t.citeId === op.citeId));
    }
  }
  recomputeUses(next);
  assignNumbers(next);
  return next;
}

/** Recompute in_text_uses from the current tokens. */
export function recomputeUses(doc: ParsedDocument): void {
  const uses: InTextUse[] = [];
  for (const s of doc.sections)
    for (const b of s.blocks)
      for (const t of b.tokens)
        if (t.kind === "cite")
          uses.push({ citeId: t.citeId, sectionId: s.id, blockId: b.id, surface_form: t.surface_form });
  doc.in_text_uses = uses;
}

/** Assign numeric citation numbers by order of first in-text appearance (IEEE). */
export function assignNumbers(doc: ParsedDocument): void {
  let n = 1;
  const seen = new Set<string>();
  for (const u of doc.in_text_uses) {
    if (!seen.has(u.citeId) && doc.citations[u.citeId]) {
      doc.citations[u.citeId].number = n++;
      seen.add(u.citeId);
    }
  }
  // Cited-but-unreferenced entries keep their parsed number after the used ones.
  for (const [id, c] of Object.entries(doc.citations)) {
    if (!seen.has(id)) c.number = n++;
  }
}

/** Citations in render order (by number). */
export function citationsInOrder(doc: ParsedDocument): Citation[] {
  return Object.values(doc.citations).sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
}

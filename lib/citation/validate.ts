// The integrity validator — the release gate (docs/04 §5.4).
// Must return GREEN before any change is shown to the user. Deterministic.

import { Citation, EditOp, IntegrityReport, ParsedDocument } from "@/lib/types";

function usedCiteIds(doc: ParsedDocument): Set<string> {
  const s = new Set<string>();
  for (const sec of doc.sections)
    for (const b of sec.blocks)
      for (const t of b.tokens) if (t.kind === "cite") s.add(t.citeId);
  return s;
}

function isGrounded(c: Citation | undefined): boolean {
  if (!c) return false;
  const e = c.external_ids || {};
  return Boolean(e.DOI || e.openalex || e.s2_corpusId || e.arxiv || e.pmid);
}

export function validateIntegrity(
  oldDoc: ParsedDocument,
  newDoc: ParsedDocument,
  ops: EditOp[]
): IntegrityReport {
  const violations: string[] = [];
  const newUsed = usedCiteIds(newDoc);
  const oldUsed = usedCiteIds(oldDoc);

  // 1) Referential integrity: every body cite resolves to a store entry.
  let referential_integrity = true;
  for (const id of newUsed) {
    if (!newDoc.citations[id]) {
      referential_integrity = false;
      violations.push(`Citation marker references missing entry "${id}".`);
    }
  }

  // 2) No silent loss: every previously-used citation is still used, unless an
  //    explicit remove_citation op authorized its removal.
  const explicitRemovals = new Set(
    ops.filter((o) => o.op === "remove_citation").map((o: any) => o.citeId)
  );
  let no_silent_loss = true;
  for (const id of oldUsed) {
    if (!newUsed.has(id) && !explicitRemovals.has(id)) {
      no_silent_loss = false;
      const t = oldDoc.citations[id]?.csl.title || id;
      violations.push(`Citation "${t}" was dropped without explicit instruction.`);
    }
  }

  // 3) Grounding: every newly-introduced citation is backed by a real record.
  let grounding = true;
  for (const id of newUsed) {
    if (!oldUsed.has(id)) {
      if (!isGrounded(newDoc.citations[id])) {
        grounding = false;
        violations.push(`New citation "${id}" has no real external identifier (ungrounded).`);
      }
    }
  }
  for (const op of ops) {
    if (op.op === "add_citation_to_store" && !isGrounded(op.citation)) {
      grounding = false;
      violations.push("Attempted to add a citation with no external identifier.");
    }
  }

  // 4) Renderable: every used citation has the minimum fields to format.
  let renderable = true;
  for (const id of newUsed) {
    const c = newDoc.citations[id];
    if (c && !c.csl.title) {
      renderable = false;
      violations.push(`Citation "${id}" cannot be rendered (no title).`);
    }
  }

  const green = referential_integrity && no_silent_loss && grounding && renderable;
  return {
    green,
    checks: { referential_integrity, no_silent_loss, grounding, renderable },
    violations,
  };
}

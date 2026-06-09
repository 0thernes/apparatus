"use client";

import { Block, ChangeSet, Citation, Finding, ParsedDocument } from "@/lib/types";
import { renderInText } from "@/lib/citation/csl";
import { blockText } from "@/lib/doc/document";
import { truncate } from "@/lib/util/text";
import { Pill } from "./bits";

export function PaperView({
  doc,
  findings,
  changeset,
  selectedCiteId,
  onSelectCite,
  onUseFinding,
  formattedRefs,
}: {
  doc: ParsedDocument;
  findings: Finding[];
  changeset: ChangeSet | null;
  selectedCiteId: string | null;
  onSelectCite: (id: string) => void;
  onUseFinding: (f: Finding) => void;
  formattedRefs: { id: string; number?: number; text: string }[];
}) {
  const diffByBlock = new Map((changeset?.diffs || []).map((d) => [d.blockId, d]));
  const byBlock = new Map<string, Finding[]>();
  const bySection = new Map<string, Finding[]>();
  for (const f of findings) {
    if (f.anchor?.blockId) byBlock.set(f.anchor.blockId, [...(byBlock.get(f.anchor.blockId) || []), f]);
    else bySection.set(f.sectionId, [...(bySection.get(f.sectionId) || []), f]);
  }

  return (
    <div className="h-full overflow-y-auto scroll-thin">
      <article className="mx-auto max-w-[760px] px-10 py-10 manuscript">
        <h1 className="font-serif text-[26px] leading-tight text-ink mb-2">{doc.meta.title}</h1>
        {doc.meta.authors.length > 0 && (
          <p className="text-sm text-ink-soft mb-6 font-sans">
            {doc.meta.authors.map((a) => `${a.given ?? ""} ${a.family}`.trim()).join(", ")}
          </p>
        )}
        {doc.meta.abstract && (
          <div className="mb-8 rounded-lg bg-panel border border-line px-5 py-4">
            <div className="text-[11px] font-sans font-semibold uppercase tracking-wider text-ink-faint mb-1">Abstract</div>
            <p className="text-[14px] text-ink-soft leading-relaxed mb-0">{doc.meta.abstract}</p>
          </div>
        )}

        {doc.sections.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-4">
            <h2>{s.heading}</h2>
            {s.blocks.map((b) => {
              const diff = diffByBlock.get(b.id);
              return (
                <div key={b.id}>
                  {diff ? (
                    <DiffBlock before={diff.before} after={diff.after} />
                  ) : (
                    <p>
                      <BlockTokens
                        block={b}
                        doc={doc}
                        selectedCiteId={selectedCiteId}
                        onSelectCite={onSelectCite}
                      />
                    </p>
                  )}
                  {(byBlock.get(b.id) || []).map((f) => (
                    <FindingCard key={f.id} f={f} onUse={onUseFinding} />
                  ))}
                </div>
              );
            })}
            {(bySection.get(s.id) || []).map((f) => (
              <FindingCard key={f.id} f={f} onUse={onUseFinding} />
            ))}
          </section>
        ))}

        {formattedRefs.length > 0 && (
          <section id="references" className="scroll-mt-4">
            <h2>References</h2>
            <div className="text-[12.5px] leading-relaxed font-sans text-ink-soft space-y-1.5">
              {formattedRefs.map((e) => (
                <p key={e.id} className="mb-0 pl-7 -indent-7">
                  {doc.meta.detected_style === "apa" ? "" : <span className="text-ink-faint mr-1">[{e.number}]</span>}
                  {e.text}
                </p>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-ink-faint font-sans">
              Rendered by citeproc from CSL‑JSON in {doc.meta.detected_style.toUpperCase()} style — the same model that exports to LaTeX.
            </p>
          </section>
        )}
      </article>
    </div>
  );
}

function BlockTokens({
  block,
  doc,
  selectedCiteId,
  onSelectCite,
}: {
  block: Block;
  doc: ParsedDocument;
  selectedCiteId: string | null;
  onSelectCite: (id: string) => void;
}) {
  return (
    <>
      {block.tokens.map((t, i) => {
        if (t.kind === "text") return <span key={i}>{t.text}</span>;
        if (t.kind === "math") return <span key={i} className="font-mono text-[0.9em]">{` ${t.tex} `}</span>;
        const c = doc.citations[t.citeId];
        if (!c) return null;
        const cls = c.status === "resolved" ? "chip chip-ok" : c.status === "low_confidence" ? "chip chip-warn" : "chip chip-miss";
        return (
          <span key={i}>
            {" "}
            <span
              className={`${cls} ${selectedCiteId === t.citeId ? "ring-2 ring-accent ring-offset-1" : ""}`}
              title={truncate(c.csl.title || c.raw_string, 120)}
              onClick={() => onSelectCite(t.citeId)}
            >
              {renderInText(c, doc.meta.detected_style)}
            </span>
          </span>
        );
      })}
    </>
  );
}

function DiffBlock({ before, after }: { before: string; after: string }) {
  return (
    <div className="my-3 rounded-lg border border-warn/40 bg-warn-soft/40 overflow-hidden">
      <div className="px-3 py-1 text-[10px] font-sans font-semibold uppercase tracking-wider text-warn bg-warn-soft/60">
        Proposed change
      </div>
      <div className="px-4 py-3 space-y-1.5 text-[14px]">
        <p className="mb-0"><span className="del">{before}</span></p>
        <p className="mb-0"><span className="ins">{after}</span></p>
      </div>
    </div>
  );
}

const TYPE_META: Record<Finding["type"], { label: string; tone: "ok" | "warn" | "danger" | "accent" }> = {
  missing_citation: { label: "Missing work", tone: "accent" },
  weak_support: { label: "Weak support", tone: "warn" },
  unsupported_claim: { label: "Unsupported", tone: "danger" },
  style: { label: "Style", tone: "ok" },
};

function FindingCard({ f, onUse }: { f: Finding; onUse: (f: Finding) => void }) {
  const meta = TYPE_META[f.type];
  return (
    <div className="my-3 font-sans card px-4 py-3 animate-slide-up">
      <div className="flex items-center justify-between mb-1.5">
        <Pill tone={meta.tone}>{meta.label}</Pill>
        <span className="text-[10px] text-ink-faint">confidence {(f.confidence * 100) | 0}%</span>
      </div>
      {f.claim_text && f.type !== "missing_citation" && (
        <p className="text-[13px] text-ink-soft italic mb-1.5 leading-snug">“{truncate(f.claim_text, 160)}”</p>
      )}
      <p className="text-[13px] text-ink mb-2 leading-snug">{f.suggestion}</p>
      <div className="rounded-md bg-chrome px-3 py-2 text-[12px]">
        <a href={f.evidence.url} target="_blank" rel="noreferrer" className="text-accent-ink hover:text-accent font-medium leading-snug">
          {truncate(f.evidence.title, 110)} ↗
        </a>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-faint">
          {f.evidence.authors && <span>{f.evidence.authors}</span>}
          {f.evidence.year && <span>· {f.evidence.year}</span>}
          <span className="badge bg-panel text-ink-faint border border-line">via {f.evidence.method.replace("_", " ")}</span>
          {f.evidence.verified && (
            <span className="badge bg-panel text-ink-faint border border-line">{f.evidence.verified.replace("_", " ")}</span>
          )}
        </div>
        {f.evidence.rationale_span && (
          <p className="mt-1.5 text-[11px] text-ink-soft border-l-2 border-line pl-2 leading-snug">“{truncate(f.evidence.rationale_span, 200)}”</p>
        )}
      </div>
      {f.type === "missing_citation" && (
        <div className="mt-2 flex justify-end">
          <button onClick={() => onUse(f)} className="text-[12px] text-accent-ink hover:text-accent font-medium">
            Add support to draft →
          </button>
        </div>
      )}
    </div>
  );
}

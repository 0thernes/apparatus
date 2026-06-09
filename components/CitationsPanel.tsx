"use client";

import { Citation, ParsedDocument } from "@/lib/types";
import { citationsInOrder } from "@/lib/doc/document";
import { renderInText } from "@/lib/citation/csl";
import { StatusDot, statusMeta, Section } from "./bits";
import { truncate } from "@/lib/util/text";

export function CitationsPanel({
  doc,
  selectedCiteId,
  onSelectCite,
  onJump,
}: {
  doc: ParsedDocument;
  selectedCiteId: string | null;
  onSelectCite: (id: string) => void;
  onJump: (sectionId: string) => void;
}) {
  const ordered = citationsInOrder(doc);
  const counts = ordered.reduce(
    (a, c) => ((a[c.status] = (a[c.status] || 0) + 1), a),
    {} as Record<string, number>
  );
  const idOf = (c: Citation) => Object.keys(doc.citations).find((k) => doc.citations[k] === c)!;

  return (
    <div className="h-full overflow-y-auto scroll-thin p-4 space-y-6">
      <Section title="Structure">
        <ul className="space-y-0.5">
          {doc.sections.map((s) => (
            <li key={s.id}>
              <button
                onClick={() => onJump(s.id)}
                className="w-full text-left text-sm text-ink-soft hover:text-accent-ink rounded px-2 py-1 hover:bg-accent-soft transition-colors truncate"
                style={{ paddingLeft: `${(s.level - 1) * 12 + 8}px` }}
              >
                {s.heading}
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title={`Citations · ${ordered.length}`}
        right={
          <div className="flex items-center gap-2 text-[10px] text-ink-faint">
            <span className="flex items-center gap-1"><span className="dot bg-ok" />{counts.resolved || 0}</span>
            <span className="flex items-center gap-1"><span className="dot bg-warn" />{counts.low_confidence || 0}</span>
            <span className="flex items-center gap-1"><span className="dot bg-miss" />{counts.unresolved || 0}</span>
          </div>
        }
      >
        <ul className="space-y-1">
          {ordered.map((c) => {
            const id = idOf(c);
            const active = id === selectedCiteId;
            const year = c.csl.issued?.["date-parts"]?.[0]?.[0];
            const authors = (c.csl.author || []).map((a) => a.family).slice(0, 2).join(", ");
            return (
              <li key={id}>
                <button
                  onClick={() => onSelectCite(id)}
                  className={`w-full text-left rounded-lg px-2.5 py-2 border transition-colors ${
                    active ? "border-accent bg-accent-soft" : "border-transparent hover:bg-chrome"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-1"><StatusDot status={c.status} /></span>
                    <span className="flex-1 min-w-0">
                      <span className="text-[13px] text-ink leading-snug block">
                        <span className="font-mono text-ink-faint mr-1">{renderInText(c, doc.meta.detected_style)}</span>
                        {truncate(c.csl.title || c.raw_string, 90)}
                      </span>
                      <span className="text-[11px] text-ink-faint">
                        {[authors, year].filter(Boolean).join(" · ")}
                        {c.status !== "resolved" && (
                          <span className={`ml-2 ${statusMeta(c.status).text}`}>{statusMeta(c.status).label}</span>
                        )}
                      </span>
                    </span>
                    {c.csl.URL && (
                      <a
                        href={c.csl.URL}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-ink-faint hover:text-accent mt-0.5"
                        title="Open source"
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M7 17 17 7M9 7h8v8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </a>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
        {ordered.some((c) => c.status !== "resolved") && (
          <p className="mt-3 text-[11px] text-ink-faint leading-relaxed px-1">
            Amber/grey citations couldn&apos;t be confidently matched to a real record. They are kept and flagged — never dropped.
          </p>
        )}
      </Section>
    </div>
  );
}

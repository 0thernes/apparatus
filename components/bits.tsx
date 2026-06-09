"use client";

import { CitationStatus } from "@/lib/types";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="5" fill="#2f54eb" />
        <path d="M7 16.5 L12 6 L17 16.5" stroke="white" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9 13 H15" stroke="white" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
      <span className="font-semibold tracking-tight">Apparatus</span>
    </div>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} width="16" height="16" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const STATUS_META: Record<CitationStatus, { dot: string; label: string; text: string }> = {
  resolved: { dot: "bg-ok", label: "Resolved", text: "text-ok" },
  low_confidence: { dot: "bg-warn", label: "Low confidence", text: "text-warn" },
  unresolved: { dot: "bg-miss", label: "Unresolved", text: "text-miss" },
};

export function StatusDot({ status }: { status: CitationStatus }) {
  return <span className={`dot ${STATUS_META[status].dot}`} title={STATUS_META[status].label} />;
}

export function statusMeta(status: CitationStatus) {
  return STATUS_META[status];
}

export function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "ok" | "warn" | "danger" | "accent" }) {
  const tones: Record<string, string> = {
    neutral: "bg-chrome text-ink-soft",
    ok: "bg-ok-soft text-ok",
    warn: "bg-warn-soft text-warn",
    danger: "bg-danger-soft text-danger",
    accent: "bg-accent-soft text-accent-ink",
  };
  return <span className={`badge ${tones[tone]}`}>{children}</span>;
}

export function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between px-1 mb-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

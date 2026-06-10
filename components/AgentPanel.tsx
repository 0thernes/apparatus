"use client";

import { useState } from "react";
import { ChangeSet, ProviderId } from "@/lib/types";
import { Spinner, Pill } from "./bits";

export interface AgentPanelProps {
  provider: ProviderId;
  setProvider: (p: ProviderId) => void;
  models: string[];
  model: string;
  setModel: (m: string) => void;
  apiKey: string;
  setApiKey: (k: string) => void;
  hasEnvKey: boolean;
  onReview: () => void;
  reviewing: boolean;
  onCommand: (cmd: string) => void;
  editing: boolean;
  log: { kind: "user" | "plan" | "log" | "note" | "answer"; text: string }[];
  changeset: ChangeSet | null;
  onAccept: () => void;
  onReject: () => void;
}

const SUGGESTIONS = [
  "What is this paper about?",
  "Add more citations to the introduction",
  "Make the introduction shorter",
  "Address the peer-review findings",
];

export function AgentPanel(p: AgentPanelProps) {
  const [cmd, setCmd] = useState("");
  const [showKey, setShowKey] = useState(false);

  const submit = (text: string) => {
    if (!text.trim() || p.editing) return;
    p.onCommand(text.trim());
    setCmd("");
  };

  return (
    <div className="h-full flex flex-col bg-panel">
      {/* Model controls */}
      <div className="p-4 border-b border-line space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-line overflow-hidden text-xs">
            {(["gemini", "openai"] as ProviderId[]).map((pr) => (
              <button
                key={pr}
                onClick={() => p.setProvider(pr)}
                className={`px-3 py-1.5 font-medium transition-colors ${
                  p.provider === pr ? "bg-accent text-white" : "bg-panel text-ink-soft hover:bg-chrome"
                }`}
              >
                {pr === "gemini" ? "Gemini" : "OpenAI"}
              </button>
            ))}
          </div>
          {p.models.length > 0 ? (
            <select
              value={p.model}
              onChange={(e) => p.setModel(e.target.value)}
              className="flex-1 min-w-0 text-xs rounded-lg border border-line bg-panel px-2 py-1.5 text-ink-soft"
            >
              {p.models.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          ) : (
            <input
              value={p.model}
              onChange={(e) => p.setModel(e.target.value)}
              placeholder="model id"
              className="flex-1 min-w-0 text-xs rounded-lg border border-line bg-panel px-2 py-1.5"
            />
          )}
        </div>
        <div className="flex items-center gap-2">
          <input
            type={showKey ? "text" : "password"}
            value={p.apiKey}
            onChange={(e) => p.setApiKey(e.target.value)}
            placeholder={p.hasEnvKey ? "Using key from .env.local — paste to override" : "Paste your API key (session only)"}
            className="flex-1 min-w-0 text-xs rounded-lg border border-line bg-panel px-2 py-1.5"
          />
          <button onClick={() => setShowKey((s) => !s)} className="text-[11px] text-ink-faint hover:text-ink-soft">
            {showKey ? "hide" : "show"}
          </button>
        </div>
        {p.hasEnvKey && !p.apiKey && (
          <p className="text-[10px] text-ok flex items-center gap-1"><span className="dot bg-ok" /> Key detected — ready to use</p>
        )}
      </div>

      {/* Review action */}
      <div className="p-4 border-b border-line">
        <button onClick={p.onReview} disabled={p.reviewing} className="btn-primary w-full">
          {p.reviewing ? <><Spinner className="text-white" /> Reviewing…</> : <>✦ Peer review this paper</>}
        </button>
        <p className="mt-2 text-[11px] text-ink-faint leading-relaxed">
          Finds missing work and checks whether your existing citations actually support their claims — every finding linked to a real source.
        </p>
      </div>

      {/* Transcript */}
      <div className="flex-1 overflow-y-auto scroll-thin p-4 space-y-2">
        {p.log.length === 0 && (
          <div className="text-[12px] text-ink-faint leading-relaxed">
            <p className="mb-2 font-medium text-ink-soft">Try a command:</p>
            <div className="space-y-1.5">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => submit(s)} className="block w-full text-left rounded-lg border border-line px-3 py-2 hover:border-accent hover:bg-accent-soft transition-colors text-ink-soft">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {p.log.map((m, i) => (
          <LogLine key={i} kind={m.kind} text={m.text} />
        ))}

        {p.changeset && <ChangeSetCard cs={p.changeset} onAccept={p.onAccept} onReject={p.onReject} busy={p.editing} />}
        {p.editing && !p.changeset && (
          <div className="flex items-center gap-2 text-[12px] text-ink-faint"><Spinner className="text-accent" /> Working…</div>
        )}
      </div>

      {/* Command input */}
      <div className="p-3 border-t border-line">
        <div className="flex items-end gap-2">
          <textarea
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(cmd);
              }
            }}
            rows={1}
            placeholder="Ask about the paper, or tell the agent how to improve it…"
            className="flex-1 resize-none text-sm rounded-lg border border-line bg-panel px-3 py-2 focus:outline-none focus:border-accent max-h-28 scroll-thin"
          />
          <button onClick={() => submit(cmd)} disabled={p.editing || !cmd.trim()} className="btn-primary px-3 py-2">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}

function LogLine({ kind, text }: { kind: string; text: string }) {
  if (kind === "user")
    return <div className="text-[13px] text-ink bg-accent-soft rounded-lg px-3 py-2 ml-6">{text}</div>;
  if (kind === "answer")
    return (
      <div className="text-[13px] text-ink leading-relaxed bg-chrome border border-line rounded-lg px-3 py-2 mr-6 whitespace-pre-wrap">
        {text}
      </div>
    );
  if (kind === "plan")
    return <div className="text-[12px] text-ink-soft flex gap-2"><span className="text-accent">▸</span><span>{text}</span></div>;
  if (kind === "note")
    return <div className="text-[12px] text-ink-soft bg-ok-soft/50 rounded px-2 py-1">{text}</div>;
  return <div className="text-[11px] text-ink-faint pl-1 font-mono leading-relaxed">{text}</div>;
}

function ChangeSetCard({ cs, onAccept, onReject, busy }: { cs: ChangeSet; onAccept: () => void; onReject: () => void; busy: boolean }) {
  const green = cs.integrity.green;
  return (
    <div className="card p-3 animate-slide-up">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[12px] font-semibold text-ink">Proposed changes</span>
        {green ? <Pill tone="ok">Integrity ✓</Pill> : <Pill tone="danger">Blocked</Pill>}
      </div>

      {cs.diffs.length > 0 && (
        <p className="text-[11px] text-ink-faint mb-1.5">{cs.diffs.length} block(s) changed · see tracked changes in the manuscript.</p>
      )}
      {cs.added_citations.length > 0 && (
        <div className="text-[11px] text-ink-soft mb-1.5">
          {cs.added_citations.length} new citation(s), each grounded:
          <ul className="mt-1 space-y-0.5">
            {cs.sources.map((s, i) => (
              <li key={i}><a href={s.url} target="_blank" rel="noreferrer" className="text-accent-ink hover:text-accent">{s.title.slice(0, 70)} ↗</a></li>
            ))}
          </ul>
        </div>
      )}
      {cs.notes.map((n, i) => (
        <p key={i} className="text-[11px] text-ink-soft mb-1">• {n}</p>
      ))}
      {!green && (
        <ul className="text-[11px] text-danger mb-2 mt-1 space-y-0.5">
          {cs.integrity.violations.map((v, i) => <li key={i}>⚠ {v}</li>)}
        </ul>
      )}

      <div className="flex gap-2 mt-2">
        <button onClick={onAccept} disabled={!green || busy} className="btn-primary flex-1 py-1.5 text-xs">Accept</button>
        <button onClick={onReject} disabled={busy} className="btn-ghost flex-1 py-1.5 text-xs">Reject</button>
      </div>
    </div>
  );
}

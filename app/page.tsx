"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChangeSet, Finding, ParsedDocument, ProviderId } from "@/lib/types";
import { apiBibliography, apiEdit, apiExport, apiModels, apiParse, apiReview } from "@/lib/client/api";
import { applyOps } from "@/lib/doc/document";
import { UploadZone } from "@/components/UploadZone";
import { CitationsPanel } from "@/components/CitationsPanel";
import { PaperView } from "@/components/PaperView";
import { AgentPanel } from "@/components/AgentPanel";
import { Logo, Spinner } from "@/components/bits";

type LogEntry = { kind: "user" | "plan" | "log" | "note" | "answer"; text: string };

export default function Home() {
  const [doc, setDoc] = useState<ParsedDocument | null>(null);
  const [history, setHistory] = useState<ParsedDocument[]>([]);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [provider, setProvider] = useState<ProviderId>("gemini");
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasEnvKey, setHasEnvKey] = useState(false);

  const [findings, setFindings] = useState<Finding[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [changeset, setChangeset] = useState<ChangeSet | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [selectedCiteId, setSelectedCiteId] = useState<string | null>(null);
  const [refs, setRefs] = useState<{ id: string; number?: number; text: string }[]>([]);
  const [exporting, setExporting] = useState(false);
  const [showBanner, setShowBanner] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Restore saved provider/model/key.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("apparatus.cfg") || "{}");
      if (saved.provider) setProvider(saved.provider);
      if (saved.model) setModel(saved.model);
      if (saved.apiKey) setApiKey(saved.apiKey);
    } catch {}
  }, []);
  useEffect(() => {
    localStorage.setItem("apparatus.cfg", JSON.stringify({ provider, model, apiKey }));
  }, [provider, model, apiKey]);

  // Re-render the citeproc bibliography whenever the document changes.
  useEffect(() => {
    if (!doc) { setRefs([]); return; }
    apiBibliography(doc).then((r) => setRefs(r.entries)).catch(() => setRefs([]));
  }, [doc]);

  // Load models on provider change (and debounced on key change).
  const loadModels = useCallback(
    async (pr: ProviderId, key: string) => {
      try {
        const r = await apiModels(pr, key || undefined);
        setModels(r.models);
        setHasEnvKey(r.hasEnvKey);
        setModel((m) => (m && r.models.includes(m) ? m : r.default));
      } catch {
        setModels([]);
      }
    },
    []
  );
  useEffect(() => {
    loadModels(provider, apiKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);
  const keyTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(() => loadModels(provider, apiKey), 700);
    return () => clearTimeout(keyTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey]);

  const pushLog = (e: LogEntry) => setLog((l) => [...l, e]);

  const onUpload = useCallback(async (file: File) => {
    setParsing(true);
    setParseError(null);
    try {
      const d = await apiParse(file);
      setDoc(d);
      setHistory([]);
      setFindings([]);
      setLog([]);
      setChangeset(null);
      setShowBanner(true);
    } catch (e: any) {
      setParseError(e.message);
    } finally {
      setParsing(false);
    }
  }, []);

  const onReview = useCallback(async () => {
    if (!doc) return;
    setReviewing(true);
    setError(null);
    pushLog({ kind: "user", text: "Peer review this paper" });
    try {
      const r = await apiReview(doc, { provider, model, apiKey });
      r.log.forEach((t) => pushLog({ kind: "log", text: t }));
      setFindings(r.findings);
      pushLog({ kind: "note", text: `${r.findings.length} finding(s) — each linked to a real source.` });
    } catch (e: any) {
      setError(e.message);
      pushLog({ kind: "note", text: `Review failed: ${e.message}` });
    } finally {
      setReviewing(false);
    }
  }, [doc, provider, model, apiKey]);

  const onCommand = useCallback(
    async (command: string) => {
      if (!doc) return;
      setEditing(true);
      setChangeset(null);
      setError(null);
      pushLog({ kind: "user", text: command });
      try {
        const cs = await apiEdit(doc, command, { provider, model, apiKey }, findings);
        if (cs.answer) {
          // The agent chose to answer (a question) — show it in chat, never touch the manuscript.
          pushLog({ kind: "answer", text: cs.answer });
        } else {
          // The agent chose to edit — surface its reasoning + notes, and the staged diff
          // (only when it actually produced ops; an honest "found nothing" stays a note).
          cs.plan.forEach((t) => pushLog({ kind: "plan", text: t }));
          cs.notes.forEach((t) => pushLog({ kind: "note", text: t }));
          if (cs.ops.length) setChangeset(cs);
        }
      } catch (e: any) {
        setError(e.message);
        pushLog({ kind: "note", text: `Edit failed: ${e.message}` });
      } finally {
        setEditing(false);
      }
    },
    [doc, provider, model, apiKey, findings]
  );

  const onAccept = useCallback(() => {
    if (!doc || !changeset) return;
    const next = applyOps(doc, changeset.ops);
    setHistory((h) => [...h, doc]);
    setDoc(next);
    setChangeset(null);
    pushLog({ kind: "note", text: "Changes applied. Version saved — you can undo." });
  }, [doc, changeset]);

  const onUndo = useCallback(() => {
    setHistory((h) => {
      if (!h.length) return h;
      setDoc(h[h.length - 1]);
      return h.slice(0, -1);
    });
    setChangeset(null);
  }, []);

  const onUseFinding = useCallback(
    (f: Finding) => {
      const heading = doc?.sections.find((s) => s.id === f.sectionId)?.heading || "introduction";
      onCommand(`Add a citation supporting the claims in the ${heading.replace(/^\d+\s*/, "")}`);
    },
    [doc, onCommand]
  );

  const onExport = useCallback(async () => {
    if (!doc) return;
    setExporting(true);
    try {
      const { tex, filename } = await apiExport(doc);
      const blob = new Blob([tex], { type: "text/x-tex" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  }, [doc]);

  const onJump = useCallback((sectionId: string) => {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  if (!doc) return <UploadZone onUpload={onUpload} parsing={parsing} error={parseError} />;

  const notes = doc.provenance.notes || [];
  const hidden = doc.provenance.hidden_text_spans || [];

  return (
    <div className="h-screen flex flex-col">
      {/* Top bar */}
      <header className="flex items-center justify-between px-5 h-14 border-b border-line bg-panel shrink-0">
        <div className="flex items-center gap-4">
          <Logo />
          <span className="text-sm text-ink-faint hidden sm:block truncate max-w-[40ch]">{doc.meta.title}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="badge bg-chrome text-ink-faint">{doc.provenance.engine} · {doc.provenance.pages}p · {doc.meta.detected_style.toUpperCase()}</span>
          <button onClick={onUndo} disabled={!history.length} className="btn-ghost py-1.5 text-xs">Undo</button>
          <button onClick={onExport} disabled={exporting} className="btn-primary py-1.5 text-xs">
            {exporting ? <Spinner className="text-white" /> : "Export LaTeX"}
          </button>
          <button onClick={() => setDoc(null)} className="btn-ghost py-1.5 text-xs">New</button>
        </div>
      </header>

      {/* Security / provenance banner */}
      {showBanner && (notes.length > 0 || hidden.length > 0) && (
        <div className={`px-5 py-2 text-[12px] flex items-start gap-2 border-b border-line ${hidden.length ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn"}`}>
          <span className="font-semibold shrink-0">{hidden.length ? "Security:" : "Note:"}</span>
          <span className="flex-1">
            {hidden.length > 0 && <span>Detected and ignored {hidden.length} suspicious instruction-like phrase(s) embedded in the document. </span>}
            {notes.join(" ")}
          </span>
          <button onClick={() => setShowBanner(false)} className="shrink-0 opacity-60 hover:opacity-100">✕</button>
        </div>
      )}

      {error && (
        <div className="px-5 py-2 text-[12px] bg-danger-soft text-danger border-b border-line">{error}</div>
      )}

      {/* Three panes */}
      <div className="flex-1 grid grid-cols-[280px_1fr_360px] min-h-0">
        <aside className="border-r border-line bg-panel min-h-0">
          <CitationsPanel doc={doc} selectedCiteId={selectedCiteId} onSelectCite={setSelectedCiteId} onJump={onJump} />
        </aside>
        <main className="min-h-0 bg-paper">
          <PaperView
            doc={doc}
            findings={findings}
            changeset={changeset}
            selectedCiteId={selectedCiteId}
            onSelectCite={setSelectedCiteId}
            onUseFinding={onUseFinding}
            formattedRefs={refs}
          />
        </main>
        <aside className="border-l border-line min-h-0">
          <AgentPanel
            provider={provider}
            setProvider={setProvider}
            models={models}
            model={model}
            setModel={setModel}
            apiKey={apiKey}
            setApiKey={setApiKey}
            hasEnvKey={hasEnvKey}
            onReview={onReview}
            reviewing={reviewing}
            onCommand={onCommand}
            editing={editing}
            log={log}
            changeset={changeset}
            onAccept={onAccept}
            onReject={() => setChangeset(null)}
          />
        </aside>
      </div>
    </div>
  );
}

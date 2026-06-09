"use client";

import { useCallback, useRef, useState } from "react";
import { Logo, Spinner } from "./bits";

export function UploadZone({
  onUpload,
  parsing,
  error,
}: {
  onUpload: (file: File) => void;
  parsing: boolean;
  error?: string | null;
}) {
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      const f = files?.[0];
      // Accept by MIME or extension — some browsers/OSes omit the PDF MIME type.
      if (f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name))) onUpload(f);
    },
    [onUpload]
  );

  const loadSample = useCallback(async () => {
    const res = await fetch("/sample-paper.pdf");
    const blob = await res.blob();
    onUpload(new File([blob], "sample-paper.pdf", { type: "application/pdf" }));
  }, [onUpload]);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="px-8 py-5">
        <Logo />
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-6 -mt-10">
        <div className="w-full max-w-xl text-center animate-fade-in">
          <h1 className="font-serif text-3xl sm:text-4xl text-ink leading-tight">
            Peer-review and improve your paper,
            <br />
            <span className="text-accent-ink">grounded in real sources.</span>
          </h1>
          <p className="mt-4 text-ink-soft text-[15px] leading-relaxed">
            Upload your manuscript. Apparatus parses its citations, reviews it against academic
            search, and edits it on your command — without ever inventing a source or silently
            breaking one.
          </p>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => input.current?.click()}
            className={`mt-8 cursor-pointer rounded-2xl border-2 border-dashed px-6 py-12 transition-colors ${
              drag ? "border-accent bg-accent-soft" : "border-line bg-panel hover:border-accent/50"
            }`}
            role="button"
            aria-label="Upload a PDF"
          >
            <input
              ref={input}
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            {parsing ? (
              <div className="flex flex-col items-center gap-3 text-ink-soft">
                <Spinner className="text-accent h-6 w-6" />
                <span className="text-sm">Parsing &amp; resolving citations…</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <svg width="34" height="34" viewBox="0 0 24 24" fill="none" className="text-accent">
                  <path d="M12 16V4m0 0L8 8m4-4 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
                <div className="text-ink font-medium">Drop a PDF here, or click to choose</div>
                <div className="text-xs text-ink-faint">arXiv papers work well — citations resolve cleanly</div>
              </div>
            )}
          </div>

          {error && (
            <div className="mt-4 text-sm text-danger bg-danger-soft rounded-lg px-3 py-2">{error}</div>
          )}

          <div className="mt-5 text-sm text-ink-faint">
            No paper handy?{" "}
            <button onClick={loadSample} disabled={parsing} className="text-accent-ink underline underline-offset-2 hover:text-accent disabled:opacity-50">
              Load the sample paper
            </button>
          </div>

          <div className="mt-10 flex items-center justify-center gap-6 text-xs text-ink-faint">
            <span className="flex items-center gap-1.5"><span className="dot bg-ok" /> Never a hallucinated source</span>
            <span className="flex items-center gap-1.5"><span className="dot bg-accent" /> Never a broken citation</span>
          </div>
        </div>
      </main>
    </div>
  );
}

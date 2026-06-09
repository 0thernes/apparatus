// Thin client-side wrappers around the API routes.

import { ChangeSet, Finding, LLMConfig, ParsedDocument, ProviderId } from "@/lib/types";

async function jsonOrThrow(res: Response): Promise<any> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export async function apiParse(file: File): Promise<ParsedDocument> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/parse", { method: "POST", body: fd });
  return (await jsonOrThrow(res)).doc;
}

export async function apiModels(
  provider: ProviderId,
  apiKey?: string
): Promise<{ models: string[]; default: string; hasEnvKey: boolean }> {
  const q = new URLSearchParams({ provider });
  if (apiKey) q.set("apiKey", apiKey);
  const res = await fetch(`/api/models?${q.toString()}`);
  return jsonOrThrow(res);
}

export async function apiReview(
  doc: ParsedDocument,
  cfg: LLMConfig
): Promise<{ findings: Finding[]; log: string[] }> {
  const res = await fetch("/api/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc, ...cfg }),
  });
  return jsonOrThrow(res);
}

export async function apiEdit(
  doc: ParsedDocument,
  command: string,
  cfg: LLMConfig,
  findings: Finding[] = []
): Promise<ChangeSet> {
  const res = await fetch("/api/edit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc, command, findings, ...cfg }),
  });
  return (await jsonOrThrow(res)).changeset;
}

export interface FormattedEntry {
  id: string;
  number?: number;
  text: string;
}

export async function apiBibliography(
  doc: ParsedDocument
): Promise<{ style: string; entries: FormattedEntry[] }> {
  const res = await fetch("/api/bibliography", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc }),
  });
  return jsonOrThrow(res);
}

export async function apiExport(doc: ParsedDocument): Promise<{ tex: string; filename: string }> {
  const res = await fetch("/api/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc }),
  });
  return jsonOrThrow(res);
}

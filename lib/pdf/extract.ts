// PDF text extraction with column-aware line reconstruction. Shared by the parser
// and the full-text claim verifier. Depends only on unpdf (no import cycles).
//
// Real papers are usually two-column; grouping text by Y globally merges the two
// columns into garbage. We detect columns by X and emit each column top-to-bottom.

import { getDocumentProxy, extractText } from "unpdf";

export interface RawExtraction {
  text: string;
  pages: number;
}

interface Pos {
  str: string;
  x: number;
  y: number;
}

export async function extractPdfText(buf: ArrayBuffer): Promise<RawExtraction> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const pages = pdf.numPages;
  let text = "";
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const width = page.getViewport({ scale: 1 }).width || 612;
    text += pageToText(content.items as any[], width) + "\n";
  }
  return { text, pages };
}

function pageToText(items: any[], width: number): string {
  const pos: Pos[] = items
    .filter((it) => typeof it.str === "string" && it.str.trim())
    .map((it) => ({ str: it.str, x: it.transform ? it.transform[4] : 0, y: it.transform ? it.transform[5] : 0 }));
  if (pos.length === 0) return "";

  // Two-column if a substantial share of items start in the right half of the page.
  const mid = width * 0.5;
  const rightStarts = pos.filter((i) => i.x > mid).length;
  const twoCol = rightStarts >= 8 && rightStarts > pos.length * 0.15;

  if (!twoCol) return columnToLines(pos);
  // Full-width lines (title/abstract) start at the left margin and naturally fall into
  // the left column near the top, preserving reading order: [title, left col] then [right col].
  const left = pos.filter((i) => i.x < mid);
  const right = pos.filter((i) => i.x >= mid);
  return [columnToLines(left), columnToLines(right)].filter(Boolean).join("\n");
}

// Group a column's items into visual lines (top-to-bottom, left-to-right) and join.
function columnToLines(items: Pos[]): string {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; parts: string[] }[] = [];
  let cur: { y: number; parts: string[] } | null = null;
  for (const it of sorted) {
    if (cur === null || Math.abs(it.y - cur.y) > 3) {
      cur = { y: it.y, parts: [it.str] };
      lines.push(cur);
    } else {
      cur.parts.push(it.str);
    }
  }
  return lines
    .map((l) => l.parts.join(" ").replace(/\s+/g, " ").trim())
    .filter((l) => l && !/^preprint\s*[-–]\s*page\s*\d+$/i.test(l))
    .join("\n");
}

// Flat extraction (no layout reconstruction) — used for full-text passage retrieval
// where coverage matters more than reading order.
export async function extractPlainText(buf: ArrayBuffer, maxChars = 60000): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

// PDF text extraction with line reconstruction. Shared by the parser and the
// full-text claim verifier. Depends only on unpdf (no import cycles).

import { getDocumentProxy, extractText } from "unpdf";

export interface RawExtraction {
  text: string;
  pages: number;
}

export async function extractPdfText(buf: ArrayBuffer): Promise<RawExtraction> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const pages = pdf.numPages;
  let text = "";
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    text += itemsToLines(content.items) + "\n";
  }
  return { text, pages };
}

// Reconstruct visual lines from pdf.js text items by grouping on the Y coordinate.
// (extractText() merges everything with spaces, which destroys headings/structure.)
function itemsToLines(items: any[]): string {
  const lines: { y: number; parts: string[] }[] = [];
  let cur: { y: number; parts: string[] } | null = null;
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const y = it.transform ? it.transform[5] : 0;
    if (cur === null || Math.abs(y - cur.y) > 3) {
      cur = { y, parts: [it.str] };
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

// Flat extraction (no line reconstruction) — used for full-text passage retrieval
// where paragraph structure matters less than coverage.
export async function extractPlainText(buf: ArrayBuffer, maxChars = 60000): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

import { NextRequest, NextResponse } from "next/server";
import { ParsedDocument } from "@/lib/types";
import { formatBibliography } from "@/lib/citation/citeproc";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const { doc } = (await req.json()) as { doc: ParsedDocument };
    if (!doc) return NextResponse.json({ error: "No document provided." }, { status: 400 });
    const ordered = Object.entries(doc.citations)
      .map(([id, c]) => ({ id, c }))
      .sort((a, b) => (a.c.number ?? 1e9) - (b.c.number ?? 1e9));
    const entries = formatBibliography(ordered, doc.meta.detected_style);
    return NextResponse.json({ style: doc.meta.detected_style, entries });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Failed to format bibliography." }, { status: 500 });
  }
}

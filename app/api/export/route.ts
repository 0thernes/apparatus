import { NextRequest, NextResponse } from "next/server";
import { docToLatex } from "@/lib/export/latex";
import { ParsedDocument } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const { doc } = (await req.json()) as { doc: ParsedDocument };
    if (!doc) return NextResponse.json({ error: "No document provided." }, { status: 400 });
    const tex = docToLatex(doc);
    return NextResponse.json({ tex, filename: `${slug(doc.meta.title)}.tex` });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Export failed." }, { status: 500 });
  }
}

function slug(s: string): string {
  return (s || "paper").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "paper";
}

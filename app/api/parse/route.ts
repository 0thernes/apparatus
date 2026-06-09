import { NextRequest, NextResponse } from "next/server";
import { parsePdf } from "@/lib/pdf/parse";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No PDF uploaded." }, { status: 400 });
    }
    if (file.size > 25 * 1024 * 1024) {
      return NextResponse.json({ error: "PDF too large (25 MB limit)." }, { status: 400 });
    }
    const buf = await file.arrayBuffer();
    const doc = await parsePdf(buf, file.name);
    return NextResponse.json({ doc });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Failed to parse the PDF." }, { status: 500 });
  }
}

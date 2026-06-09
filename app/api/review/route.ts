import { NextRequest, NextResponse } from "next/server";
import { peerReview } from "@/lib/agent/review";
import { LLMConfig, ParsedDocument } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const { doc, provider, model, apiKey } = (await req.json()) as {
      doc: ParsedDocument;
      provider: LLMConfig["provider"];
      model: string;
      apiKey?: string;
    };
    if (!doc) return NextResponse.json({ error: "No document provided." }, { status: 400 });
    const result = await peerReview(doc, { provider, model, apiKey });
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Review failed." }, { status: 500 });
  }
}

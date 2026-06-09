import { NextRequest, NextResponse } from "next/server";
import { runEditCommand } from "@/lib/agent/edit";
import { Finding, LLMConfig, ParsedDocument } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const { doc, command, findings, provider, model, apiKey } = (await req.json()) as {
      doc: ParsedDocument;
      command: string;
      findings?: Finding[];
      provider: LLMConfig["provider"];
      model: string;
      apiKey?: string;
    };
    if (!doc || !command) {
      return NextResponse.json({ error: "Missing document or command." }, { status: 400 });
    }
    const changeset = await runEditCommand(doc, command, { provider, model, apiKey }, findings || []);
    return NextResponse.json({ changeset });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Edit failed." }, { status: 500 });
  }
}

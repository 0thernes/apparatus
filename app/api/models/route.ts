import { NextRequest, NextResponse } from "next/server";
import { listModels, defaultModel } from "@/lib/llm/client";
import { ProviderId } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const provider = (req.nextUrl.searchParams.get("provider") || "gemini") as ProviderId;
  const apiKey = req.nextUrl.searchParams.get("apiKey") || undefined;
  const hasEnvKey = Boolean(
    provider === "gemini" ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY
  );
  const models = await listModels(provider, apiKey);
  return NextResponse.json({ provider, models, default: defaultModel(provider, models), hasEnvKey });
}

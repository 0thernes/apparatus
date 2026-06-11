// Provider-agnostic LLM client for Gemini + OpenAI.
// BYOK: a key from the request overrides the server-side env default (session-only).
// Model lists are fetched live so "latest models" needs no code change.
// No artificial output caps — we let each model use its native maximum.

import { LLMConfig, ProviderId } from "@/lib/types";

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export function resolveKey(cfg: LLMConfig): string {
  const fromEnv = cfg.provider === "gemini" ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  const key = (cfg.apiKey && cfg.apiKey.trim()) || fromEnv || "";
  if (!key) throw new Error(`No API key for ${cfg.provider}. Paste one in the UI or set it in .env.local.`);
  return key;
}

async function postJSONOnce(url: string, body: any, headers: Record<string, string>, ms: number): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err: any = new Error(`${res.status}: ${text.slice(0, 400)}`);
      err.status = res.status;
      throw err;
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(t);
  }
}

// Retry once on transient network errors / 429 / 5xx (the corporate proxy occasionally resets).
async function postJSON(url: string, body: any, headers: Record<string, string>, ms = 90000): Promise<any> {
  try {
    return await postJSONOnce(url, body, headers, ms);
  } catch (e: any) {
    const transient = e?.status === 429 || (e?.status >= 500 && e?.status < 600) || /fetch failed|network|ECONN|aborted|terminated/i.test(e?.message || "");
    if (!transient) throw e;
    await new Promise((r) => setTimeout(r, 800));
    return postJSONOnce(url, body, headers, ms);
  }
}

// ---------- chat ----------

export async function llmChat(
  cfg: LLMConfig,
  messages: ChatMsg[],
  opts: { json?: boolean; temperature?: number } = {}
): Promise<string> {
  const key = resolveKey(cfg);
  const temperature = opts.temperature ?? 0.2;

  if (cfg.provider === "gemini") {
    const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      cfg.model
    )}:generateContent?key=${key}`;
    const body: any = {
      contents,
      generationConfig: { temperature, ...(opts.json ? { responseMimeType: "application/json" } : {}) },
    };
    if (sys) body.systemInstruction = { parts: [{ text: sys }] };
    const data = await postJSON(url, body, {});
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts.map((p: any) => p.text || "").join("").trim();
  }

  // OpenAI
  // The gpt-5 family and o-series reasoning models reject any temperature other than
  // the default (1) — sending one returns a 400. Only pass temperature to models that
  // accept a custom value (gpt-4 and earlier); for the rest we omit it and use default.
  const acceptsTemperature = !/^(o\d|gpt-5)/i.test(cfg.model);
  const body: any = {
    model: cfg.model,
    messages,
    ...(acceptsTemperature ? { temperature } : {}),
    ...(opts.json ? { response_format: { type: "json_object" } } : {}),
  };
  const data = await postJSON("https://api.openai.com/v1/chat/completions", body, {
    Authorization: `Bearer ${key}`,
  });
  return (data?.choices?.[0]?.message?.content || "").trim();
}

// ---------- JSON helper ----------

export function extractJSON(text: string): any {
  const cleaned = text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.search(/[[{]/);
    const end = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        /* fallthrough */
      }
    }
    throw new Error("Model did not return valid JSON.");
  }
}

export async function llmJSON<T = any>(cfg: LLMConfig, system: string, user: string): Promise<T> {
  const out = await llmChat(cfg, [{ role: "system", content: system }, { role: "user", content: user }], {
    json: true,
  });
  return extractJSON(out) as T;
}

// ---------- model discovery ----------

// Curated latest models (verified June 2026), shown when the live list can't be
// fetched — no API key, or a transient network failure. The live list (when a key
// is present and reachable) is authoritative and overrides this.
const FALLBACK_MODELS: Record<ProviderId, string[]> = {
  gemini: ["gemini-3.5-flash", "gemini-3.1-pro", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-2.5-pro"],
  openai: ["gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "o3", "o4-mini", "o3-mini"],
};

export async function listModels(provider: ProviderId, apiKey?: string): Promise<string[]> {
  const key = (apiKey && apiKey.trim()) || (provider === "gemini" ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY);
  if (key) {
    try {
      const live = await fetchLiveModels(provider, key);
      if (live.length) return live;
    } catch {
      /* fall through to the curated list */
    }
  }
  return FALLBACK_MODELS[provider];
}

async function fetchLiveModels(provider: ProviderId, key: string): Promise<string[]> {
  if (provider === "gemini") {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.models || [])
      .filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m: any) => String(m.name).replace(/^models\//, ""))
      .filter((n: string) => !/embedding|aqa|imagen/i.test(n));
  }
  const res = await fetch("https://api.openai.com/v1/models", {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.data || [])
    .map((m: any) => m.id)
    .filter((id: string) => /^(gpt-|o\d|chatgpt)/i.test(id) && !/embedding|whisper|tts|dall|image|audio|realtime|moderation/i.test(id))
    .sort();
}

export function defaultModel(provider: ProviderId, available: string[]): string {
  if (provider === "gemini") {
    return (
      available.find((m) => /^gemini-3\.\d+-flash$/.test(m)) ||
      available.find((m) => /^gemini-3\.\d+-flash-lite$/.test(m)) ||
      available.find((m) => /^gemini-2\.5-flash$/.test(m)) ||
      available.find((m) => /flash/.test(m) && !/1\.5|2\.0|thinking|exp|image/.test(m)) ||
      available.find((m) => /flash/.test(m)) ||
      available[0] ||
      "gemini-2.5-flash"
    );
  }
  return (
    available.find((m) => /^gpt-5(\.\d+)?-mini$/.test(m)) ||
    available.find((m) => /^gpt-5(\.\d+)?$/.test(m)) ||
    available.find((m) => /^gpt-5/.test(m) && !/nano/.test(m)) ||
    available.find((m) => /^o\d-mini$/.test(m)) ||
    available.find((m) => /^gpt-4/.test(m)) ||
    available[0] ||
    "gpt-5.4-mini"
  );
}

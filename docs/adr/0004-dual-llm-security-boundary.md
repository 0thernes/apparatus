# ADR‑0004 · The Dual‑LLM / Plan‑Then‑Execute security boundary

**Status:** Accepted · **Date:** 2026‑06

## Context
The agent reads adversary‑authored PDFs and holds tools that search, fetch, and edit. Indirect prompt injection from manuscript text is **in the wild** (July 2025: 18+ arXiv papers embedding hidden "give a positive review" instructions to hijack LLM reviewers). A prompt that merely *asks* the model to ignore injected instructions is not a control.

## Decision
Split the agent across a trust boundary. A **quarantined reader LLM** (no tool access) ingests untrusted paper text and emits **only structured data**. The **privileged agent** holds the tools, never sees raw paper prose as instructions, and operates on a **plan fixed before** untrusted content is read (Plan‑Then‑Execute). Add hidden‑text detection (rendered‑vs‑extracted diff), a sandboxed no‑egress parser, and an SSRF gauntlet on all fetches. See [`06-security.md`](../06-security.md).

## Consequences
- **+** Untrusted input can shape *content* but never choose *which actions fire* — injection becomes structurally inert.
- **+** Detecting/neutralizing a hidden prompt becomes a user‑facing trust signal.
- **+** Defense‑in‑depth: even a compromised reader has no tools; even a tool call can't fabricate (grounding gate).
- **−** A second model hop on the read path (modest latency/cost; worth it).

## Alternatives considered
- **Single agent reads the PDF directly:** simplest, but unsafe — the documented, active attack class lands.
- **Injection classifier only:** useful as defense‑in‑depth, insufficient alone (bypassable).

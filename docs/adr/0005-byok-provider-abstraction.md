# ADR‑0005 · BYOK provider abstraction (OpenAI + Gemini)

**Status:** Accepted · **Date:** 2026‑06

## Context
The product must support OpenAI and Gemini "and all of their latest models." Hardcoding model names rots quickly, and researchers are privacy‑sensitive about API keys.

## Decision
A thin **provider‑agnostic `LLMClient`** (`chat`, `tool_call`, `embed`) with adapters for OpenAI and Gemini that abstract their function‑calling differences. **Bring‑your‑own‑key**, **session‑only** (sent per request, never persisted server‑side). Populate the model picker from each provider's **list‑models endpoint** at runtime, so "latest models" stays current with zero code change.

## Consequences
- **+** "All latest models" is automatic, not a maintenance treadmill.
- **+** Keys never touch the server's disk → a strong privacy story for researchers.
- **+** Swapping/adding a provider later is one adapter.
- **−** Must normalize tool‑calling + reasoning‑model quirks across providers in the adapter layer.
- **−** Embeddings for semantic re‑rank vary by provider; we abstract behind `embed` (with a SPECTER2 option for scholarly similarity).

## Alternatives considered
- **Single provider, hardcoded models:** violates the requirement and rots.
- **Server‑side shared keys:** simpler UX but a privacy and cost liability; rejected for a researcher‑trust product.

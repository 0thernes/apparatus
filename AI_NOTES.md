# AI Notes — where AI was used, and what was verified

In the spirit of the project's two promises (never fabricate, never silently mislead), this file records how AI tools were used and what must be verified by hand.

## How AI was used
- **Design & documentation (this phase):** the architecture, the two writeups, the security and evaluation models, and these docs were drafted with AI coding assistance, then reviewed and shaped by a human.
- **Competitive & hardening research:** AI research agents performed a web survey of the competitive landscape (AnswerThis, Jenni, SciSpace, Elicit, etc.), generic agents (Claude Code, Codex), and hardening literature (GROBID limits, resolution F1, claim‑verification research, prompt‑injection attacks). Findings informed the moats and the hardened pipeline.

## What must be verified by hand (do not ship on trust)
The empirical claims in the docs come from that research pass and are **to be re‑verified against primary sources** before they back any product behavior or submission claim:

| Claim class | Examples | Verify against |
|---|---|---|
| Parser quality | GROBID ~0.87–0.90 F1; "GROBID does no OCR" | GROBID docs + a local run on real PDFs |
| Resolution accuracy | ~84% → 96.3% F1 with validation; thresholds (title overlap ≥ 0.85, Jaccard ≥ 0.30) | Crossref reference‑matching writeups + our own eval |
| API behavior | OpenAlex key requirement (reported Feb 2026); S2 new‑key 1 RPS; ~45% OpenAlex works lack abstracts | Live API docs at build time |
| Fabrication rates | LLM citation fabrication 14–95% | The cited studies (GhostCite, JMIR) |
| Security | July 2025 hidden‑prompt arXiv attacks; CVE‑2024‑4367; CVE‑2025‑54988 | Primary advisories + the cited papers |
| NLI ceiling | MultiVerS ~0.72 F1 on SciFact | The SciFact/MultiVerS papers |

## Standing rule
Anything the system *states about the literature* is grounded in a real retrieved record at runtime (that is Invariant 1). Anything the *docs* state empirically carries a source and is re‑checked before it is relied upon. The full source list lives in [`docs/01-vision-moats-landscape.md#sources`](docs/01-vision-moats-landscape.md#sources).

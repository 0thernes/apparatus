# ADR‑0003 · A lean single‑loop agent, not a multi‑agent swarm

**Status:** Accepted · **Date:** 2026‑06

## Context
The editing/review capability needs an agent. Options range from one tool‑using loop to a full multi‑agent system (separate planner/retriever/editor/verifier agents). The brief penalizes "a single giant prompt doing everything" and weighs robustness and clear module boundaries.

## Decision
Build **one orchestrator** in a plan → act → observe → verify loop over a **typed tool API**, with a deterministic Integrity Validator and a human‑approval gate. Decompose work into **typed tools** (and small, focused prompts per task: extract‑claims, plan, verify‑claim, rewrite‑with‑placeholders), **not** into more agents. Specialists (retrieval, NLI) are tools/sub‑skills, not autonomous agents.

## Consequences
- **+** Avoids the "giant prompt" anti‑pattern via decomposition into testable tools.
- **+** Fewest failure modes and least latency for the scope; easy to reason about and verify.
- **+** Composes cleanly with the Dual‑LLM security boundary ([ADR‑0004](0004-dual-llm-security-boundary.md)) — one privileged loop + one quarantined reader.
- **−** Less parallelism than a swarm for very large jobs (acceptable; not our bottleneck).

## Alternatives considered
- **Multi‑agent swarm:** more moving parts, more coordination failure modes, higher cost — unjustified at this scope.
- **One mega‑prompt:** explicitly penalized; untestable; unsafe.

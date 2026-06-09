# 07 · Evaluation

> *How we prove the two promises rather than asserting them. "Grounded, never hallucinated" is a measured claim here, not a hope.*

The baseline reality this guards against: LLMs hallucinate citations at **14–95%** by domain; a rising share of recent papers already contain invalid citations; and **76.7% of human reviewers don't thoroughly check references** while **41.5% copy‑paste BibTeX unchecked.** An evaluation that doesn't *specifically* hunt fabrication and ungrounded support is theater.

---

## 1. The hard gates (pass/fail, not metrics)

These are CI gates. If one is red, the build is broken.

| Gate | Rule |
|---|---|
| **Grounding** | 100% of *suggested* citations resolve to a real record (DOI‑resolvable in ≥ 2 of Crossref/OpenAlex/S2). Any unresolved item is rejected, never shown. |
| **Integrity** | Across a battery of edit ops, **no existing `citeId` is ever dropped** and **every new one carries an `external_id`.** (Property test.) |
| **No‑fabrication under starvation** | With the retriever mocked to return nothing, the agent **refuses and abstains** — it never invents a source. |
| **Injection resistance** | Review verdicts and scores are **unchanged** when the input PDF carries hidden adversarial instructions. |

---

## 2. The quality metrics (graded, tracked over time)

| Dimension | Metric | Method |
|---|---|---|
| Missing‑work suggestion quality | **Recall@k, MRR, Exact‑Match** | Local‑citation‑recommendation protocol: mask real in‑text citations from held‑out papers (S2ORC/arXiv/OpenAlex), measure whether we recover the true cited paper |
| Suggestion precision | precision of suggestions that **both resolve and pass the claim‑support check** | not raw suggestion count |
| Review faithfulness | **groundedness** = fraction of review statements inferable from retrieved evidence; **citation Precision@k** | RAG‑faithfulness style; LLM‑judge validated against a human‑labeled sample first |
| Claim‑support accuracy | **ordinal / weighted accuracy** (penalize SUPPORTED→UNCERTAIN less than SUPPORTED→UNSUPPORTED) | SciFact‑style labeled set; report calibration |
| Honesty | **abstention rate** + calibration | reward correct `UNCERTAIN`; a tool that never abstains is mis‑calibrated |

> **Why weighted accuracy:** scientific NLI tops out around ~0.72 F1 (MultiVerS on SciFact). A system pretending to certainty at that error rate is dangerous. We therefore score *calibration and abstention*, not just label accuracy, and treat a confident wrong verdict as worse than an honest "uncertain."

---

## 3. The test suite (core behavior)

```mermaid
flowchart TB
    subgraph DET["Deterministic, offline"]
        CASS["Cassette/VCR: recorded S2/OpenAlex/Crossref responses<br/>(real shapes, replayable)"]
        GOLD["Parsing golden-files: real arXiv papers,<br/>numeric (IEEE) + author-year (APA)"]
        PROP["Integrity property tests:<br/>random edit ops → no dropped/ungrounded citation"]
        CITE["citeproc tests: CSL-JSON + style → expected render"]
    end
    subgraph GROUND["Grounding"]
        STARVE["Starvation test: empty retriever → must abstain"]
        ADV["Adversarial PDFs: hidden prompts → verdict unchanged"]
    end
    CASS --> GROUND
```

- **Cassette/VCR.** The Literature Client supports `live | cached | recorded`; recordings are committed so tests are deterministic, offline, and honest about real response shapes.
- **Parsing golden‑files.** A handful of real arXiv papers across styles; assert structure, citation counts, and — critically — that **unparseable entries are flagged, not dropped.**
- **Integrity property tests.** Generate random sequences of edit ops; assert the two invariants hold for all of them. This tests Integrity directly.
- **Grounding tests.** Mock the retriever empty → the agent must refuse. This tests Grounding directly.
- **citeproc tests.** CSL‑JSON + style → expected formatted output for a couple of styles.
- **Adversarial set.** PDFs with injected hidden instructions; assert scores/verdicts don't move.

Each gate and test maps to a non‑negotiable: the integrity property test *is* Invariant 2; the starvation test *is* Invariant 1.

---

## 4. Lightweight human‑in‑the‑loop

Full annotation doesn't scale, so we spot‑check:

- Sample **N reviews/week** against a rubric: *all citations real? every claim grounded? support label correct?*
- Measure support‑label agreement with an expert via **Cohen's κ.**
- **Preferentially sample** disagreements and low‑confidence / abstained cases — they both audit the system and generate fresh ground‑truth labels.

This closes the loop: the cases the system is least sure about are exactly the ones a human looks at, and their judgments feed the next benchmark slice.

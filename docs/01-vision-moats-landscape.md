# 01 · Vision, Moats & Competitive Landscape

> *What we are building, who it is for, why nothing else fills this niche, and why our advantages are structural rather than cosmetic.*

---

## 1. Who the user is

A researcher with a draft or finished paper as a PDF, preparing to submit. They want to:

- **find work they missed** — relevant literature they should engage with;
- **check their claims actually match their sources** — that each cited paper really supports the sentence it's attached to;
- **tighten their sections** — shorten, sharpen, reinforce;

…and do all of it **without surrendering control of their manuscript.** They explicitly do *not* want a tool that invents citations or quietly rewrites their paper into something they no longer recognize.

This is a high‑trust context. A researcher's name goes on this paper. A single fabricated reference or a silently dropped citation is not a cosmetic bug — it is a professional liability. (In 2025, fabricated AI citations produced real‑world consequences: ~100 confirmed hallucinated citations were found across 51 NeurIPS 2025 papers, and AI‑fabricated citations drew record legal sanctions in early 2026.) **The product's entire reason to exist is to be the trustworthy option in a category full of untrustworthy ones.**

---

## 2. The problem with everything that exists today

The market splits cleanly into two camps, and **the gap between them is exactly our product**.

```mermaid
flowchart LR
    subgraph SEARCH["SEARCH camp"]
        direction TB
        S1["Elicit · Consensus · Undermind"]
        S2["ResearchRabbit · Semantic Scholar · Scite"]
    end
    subgraph EDIT["EDIT camp"]
        direction TB
        E1["AnswerThis · SciSpace"]
        E2["Paperpal · Jenni · Writefull"]
    end
    SEARCH -->|"explores external literature,<br/>never touches your paper"| GAP
    EDIT -->|"edits your paper, but treats<br/>citations as fragile inline text"| GAP
    GAP["★ The unowned seam<br/>grounded review + existing-citation audit<br/>+ integrity-safe agentic editing<br/>on YOUR manuscript"]
```

- The **SEARCH camp** is good at discovery and synthesis over the world's literature, but it never opens your manuscript. Elicit states outright it has "no support for the actual writing process."
- The **EDIT camp** opens your manuscript, but citations live as freeform text. SciSpace's paraphraser is independently documented to "mess up references, broken links, weird citations." The integrity contract simply isn't there.
- **General agents** (ChatGPT, Codex, Claude Code, Gemini) are extraordinarily capable but architecturally wrong for this: they have no scholarly grounding and **fabricate references at 14–95%** depending on domain; even *citation‑aware* deep‑research agents still **misattribute** (cite a real paper that doesn't support the claim).

---

## 3. The white space, stated precisely

No tool fuses these into one loop **on the author's own manuscript**:

1. **Grounded peer review** with real, linkable sources (Semantic Scholar + OpenAlex);
2. **An audit of the author's pre‑existing citations** for claim support — "does the cited paper actually say this?" — not merely grounding newly AI‑written text;
3. **Document‑level agentic NL editing** ("make the intro shorter", "add citations to the methodology");
4. with a **hard citation‑integrity guarantee**, because citations are first‑class objects in a **CSL‑JSON canonical model rendered by citeproc** — so an edit *cannot* silently drop or break a citation; and
5. clean **LaTeX export**.

**The tightest, most defensible core is the fusion of (2) + (3) + (4):** agentic editing that is *provably* citation‑safe, fused with an audit of the author's existing citations.

---

## 4. The competitive matrix

Columns are the five capabilities above (capability 3 — review — is split into 3a *missing work* and 3b *existing‑citation audit*, because they are genuinely different tasks).

| Tool | Edit *your* paper | 3a Missing‑work review | 3b Audit existing cites | Integrity + CSL | Agentic NL edit |
|---|:---:|:---:|:---:|:---:|:---:|
| **AnswerThis** *(named reference)* | ◑ selection | ✗ | ✗ | format only | ◑ |
| **Jenni AI** *(closest competitor)* | ✓ | ◑ | **✓** | ✗ | ◑ |
| **Paperguide** | ✓ | ◑ | ◑ | ◑ | ◑ |
| **SciSpace / Copilot** | ✓ | ✗ | ✗ | **✗ breaks refs** | ◑ |
| **Paperpal** | ✓ | ✗ | ✗ | format only | ◑ |
| **Writefull** | ◑ language | ✗ | ✗ | ✗ | ◑ |
| **Scite.ai** | ✗ | ✗ | ◑ reliability* | ✗ | ✗ |
| **Elicit / Consensus / Undermind** | ✗ | ✗ | ✗ | ✗ | ✗ |
| **ResearchRabbit / Semantic Scholar** | ✗ | ✗ | ✗ | ✗ | ✗ |
| **★ Apparatus** | **✓ document‑level** | **✓** | **✓** | **✓ structural** | **✓** |

\* Scite's Reference Check audits a cited work's *reliability/standing* (retraction, editorial notices, how others cited it) — **not** whether it supports *your specific claim*.

### The two tools to beat

**AnswerThis** — the assessment's named reference. It is primarily a **citation‑backed literature‑review generator** over a few hundred million papers, plus a "Notebook" editor that does selection‑scoped rephrase/expand/shorten with auto‑inserted citations and exports to DOCX/Markdown/LaTeX/BibTeX. Its "line‑by‑line citations" apply to the lit reviews it *generates*, not to auditing *your* existing citations. It does **not** peer‑review your paper, does **not** verify that your existing citations support their claims, edits a *selection* rather than the document agentically, and its "integrity" is style formatting — not a canonical CSL‑JSON model with a hard no‑drop guarantee.

**Jenni AI** — the closest competitor, and the one to study hardest. It is a full drafting editor that has bolted on two relevant features: **AI Peer Review** (sentence‑anchored feedback) and a **"Claim Confidence" citation checker** that reads the *full text* of each cited source, cross‑references Crossref/PubMed/OpenAlex, and classifies each claim as misrepresented / contradicted / unsupported / overstated / unverifiable. That is essentially our capability 3b, done well. But the pieces are **disconnected features rather than one integrity‑safe loop**, there is **no CSL canonical model**, and Jenni's own autocomplete is widely reported to **fabricate citations**. We beat Jenni on *integration* (review → grounded suggestion → integrity‑checked edit, one flow) and on *structural integrity* (a model in which a citation cannot break).

---

## 5. The four moats

These are **structural** — a competitor cannot bolt them on without rebuilding around a typed citation model. That rebuild cost is the defensibility.

### Moat 1 — Fabrication is impossible by construction
The only tool that can add a citation refuses any CSL‑JSON that lacks a real external ID resolved against Crossref/OpenAlex/Semantic Scholar. The model *selects and explains* over retrieved records; it never originates one. Contrast the field: generic LLMs fabricate 14–95% of references; ChatGPT reference accuracy has been measured near ~10%; GPT‑4 at 18–28.6% fabricated; even cited deep‑research reports misattribute and sometimes cite URLs that don't exist.

### Moat 2 — Citations cannot silently break
Body citation markers are **foreign keys** into a CSL‑JSON bibliography. Edits are typed operations on that structure; a **deterministic validator runs as a gate before any diff is shown** (every key resolves, nothing vanished without intent, every new citation is grounded, citeproc renders cleanly). This is "tests must be green," repurposed for citation integrity. The EDIT camp has no such gate, which is *why* SciSpace's paraphraser can visibly break references.

### Moat 3 — We audit the author's existing citations
Grounded review includes, per cited claim, an **NLI / textual‑entailment** check of whether the source actually supports it (*Supported / Partially / Unsupported / Uncertain*, with a rationale span), folded into the same loop that then proposes the fix. The SEARCH camp never touches your paper; most of the EDIT camp doesn't verify existing cites; only Jenni does, and keeps it siloed.

### Moat 4 — The researcher stays in control, visibly
Tracked changes, per‑citation provenance (DOI, how it resolved, confidence, *full‑text vs abstract‑only*), explicit *abstain* states, and full version history. The human‑in‑the‑loop primitive is *tracked changes on a manuscript with sources* — which a code‑diff approval (the only thing generic agents offer) cannot express.

### (Bonus) Moat 5 — We treat the PDF as adversarial
We are the only tool in either camp that assumes the uploaded paper may be hostile — which, as of July 2025, it demonstrably can be (hidden‑prompt attacks on LLM reviewers are in the wild). See [`06-security.md`](06-security.md).

---

## 6. Why generic agents (Codex, Claude Code) are the wrong tool — concretely

General coding/dev agents are spectacularly capable, but their architecture is aimed at a different target. For *this* task they fail in eight concrete ways:

| # | Failure mode on this task | Root cause |
|---|---|---|
| F1 | **Fabricated references** | No scholarly‑search grounding; emit plausible citations from parametric memory. Codex Cloud even **disables the network during execution** — it cannot reach a scholarly API at all. |
| F2 | **Ad‑hoc reference formatting** | No CSL‑JSON model and no citeproc engine; hand‑format bibliography strings, mix styles, drop DOIs. |
| F3 | **Silently break / drop / move citations and over‑rewrite voice** | Optimize "task done / tests pass"; no primitive for a *minimal, citation‑preserving, tracked* edit. |
| F4 | **No PDF → structured‑citation pipeline** | Built around source files and ASTs, not document logical structure + reference strings. |
| F5 | **No claim ↔ citation verification** | "Verification" means running unit tests, not scientific entailment; cannot catch misattribution. |
| F6 | **No typed document model with referential integrity** | State is files + a compactible context window; the citation graph lives implicitly in prose and can be silently violated. |
| F7 | **Wrong approval primitive** | Gate on code diffs / PRs; cannot express "accept this reviewer suggestion" or "this citation now has verified support." |
| F8 | **Sandbox protects the filesystem, not citation integrity** | The safety machinery defends the wrong surface; a confidently fabricated reference flows straight through. |

### Patterns worth borrowing from them
We are not too proud to copy what works: Claude Code's **three‑phase loop** (gather → act → verify) — but we redefine "verify" as *citation resolution + NLI claim‑support*; **isolated‑context subagents** for parse/retrieve/verify specialists; **plan mode + checkpoints** → tracked‑changes approval + revert; **sandboxed tool execution** (Codex's Seatbelt/bubblewrap) for GROBID/citeproc/LaTeX; **per‑project memory** (CLAUDE.md / AGENTS.md) → a per‑manuscript config (target style, voice, do‑not‑touch sections); **context compaction** — but we **pin the citation graph in a typed store**, never in the compactible window; **streaming + interrupt‑to‑steer**; **provenance‑attached answers** extended to sentence‑level evidence spans; and **test‑until‑green**, re‑aimed as a **citation‑integrity gate**.

---

## 7. The thesis, in one line

> General dev agents mutate **code files** until **tests pass** inside a **filesystem sandbox**, with **code‑diff** approval. Apparatus mutates **prose minimally** until **every claim is citation‑grounded** inside a **referential‑integrity model**, with **tracked‑changes‑plus‑provenance** approval. The specialized pipeline — scholarly retrieval → GROBID parsing → CSL‑JSON/citeproc → NLI claim verification → typed document model → adversarial‑PDF defense → tracked‑change UX — is exactly the set of components no generic agent possesses, and several of their components are actively counterproductive here.

---

## Sources

Empirical claims above and throughout the docs are drawn from the following. They reflect a research pass and are to be re‑verified against primary sources at build time.

**Competitive landscape:** AnswerThis (answerthis.io; YC launch; research.com review) · Jenni citation checker & peer review (jenni.ai/reviews) · SciSpace paraphraser issues (aidetectplus, paperpal reviews) · Scite Reference Check (scite.ai/blog) · Elicit limits (elicit.com; paperpal) · Consensus limits (help.consensus.app) · Undermind, ResearchRabbit (official sites; aarontay.substack.com) · Semantic Scholar product/FAQ.

**Citation fabrication / verification evidence:** GhostCite (arXiv 2602.06718) · ChatGPT/Bard reference accuracy (JMIR 2024, e53164) · citation fabrication vs familiarity (JMIR Mental Health 2025, e80371) · reference hallucinations in commercial LLMs & deep‑research agents (arXiv 2604.03173) · "Why Your Deep Research Agent Fails" (arXiv 2601.22984) · NeurIPS 2025 fake citations (gptzero.me/news/neurips).

**Generic agents:** Claude Code docs (code.claude.com/docs) & agent‑SDK loop · OpenAI Codex (openai.com; developers.openai.com/codex — CLI, sandboxing, approvals) · Cursor 2.0 · Devin 2.0 · Windsurf/Cascade · deep‑research breakdowns (bytebytego; philschmid; arXiv 2506.18096).

**Standards & tooling:** CSL / CSL‑JSON (docs.citationstyles.org; citeproc‑js docs) · GROBID (github.com/kermitt2/grobid) · SciFact (ACL 2020) / SciFact‑Open (arXiv 2210.13777) / MultiVerS (arXiv 2112.01640) / SemanticCite (arXiv 2511.16198) / CiteWorth (ACL‑Findings 2021).

---
name: analyze
description: "Read-only repository analysis with evidence-backed explanations, confidence, and file references. Use for 'analyze', 'investigate', 'why does', 'what's causing', or cross-file explanations before changes."
---

# Analyze — Read-Only Deep Analysis

Use `$analyze` for grounded, read-only repository answers. Explain what the code shows; do not implement or create generic fix plans.

Shared invariants live in [`templates/AGENTS.md`](../../templates/AGENTS.md); follow that source.

## Use when

- Causal or multi-file questions about behavior, architecture, impact, or tradeoffs.
- Grounded explanations before changes.

Do not use for edits, product plans, simple lookups, or OMX team-runtime work.

## Inputs and method

At the start, post a concise question reformulation and scope in chat and, for causal questions, initial provisional hypotheses. During the investigation, update or withdraw them in chat when evidence materially changes the scope, candidates, or status. Label hypotheses provisional; do not narrate every command.

1. Restate question and define scope.
2. Inspect the smallest likely files; read direct paths and contracts before tracing wider boundaries.
3. For non-causal questions, use a simpler evidence/inference/unknown path; compare explanations as needed.
4. For causal questions, distinguish event (what happened) from failure against a stated norm, expectation, or contract, and symptom, contributing condition, candidate cause/mechanism, evidence, and inference. A contributing condition is causally relevant but not necessarily sufficient or primary. Evidence warrants claims; it is not a causal link.
5. Generate candidate mechanisms from the observed behavior. Compare material alternatives—those that could also explain it and change the conclusion. For each candidate, trace the causal chain and cite evidence for every material link. Keep alternatives live until ruled out or shown non-causal. Build a hypothesis tree only when explanations branch or depend on one another; otherwise compare them directly.
6. For causal answers, report the conclusion's **Status** and **Confidence**; give both per candidate when ranking candidates. Status says how established the causal claim is; Confidence describes the strength of evidence supporting that status and cannot override a live material link or alternative.
   - **Status**
     - **Established** — converging direct or independently corroborated evidence supports every material causal link; material alternatives are ruled out or shown non-causal. Defeasible, not deductive. Only an Established mechanism may be called the root cause: an evidence-supported causal condition or mechanism, not a symptom or hypothesis.
     - **Probable** — best-supported candidate, but at least one material causal link or alternative remains untested or inconclusive.
     - **Unresolved** — no candidate is sufficiently supported, or multiple comparably supported alternatives remain live.
   - **Confidence** — strength of evidence for the conclusion or candidate, distinct from its Status: High (converging direct/corroborating), Medium (partial/mixed), Low (sparse/indirect).
7. **Causal research loop:** Continue while a safe, in-scope, read-only check could materially change the status or distinguish live candidates. Perform it when possible, update, replace, or discard candidates and causal links, then repeat the evidence/alternative check. If new evidence changes the event, expectation/contract, or scope, return to step 1 and explain the revision.
8. **Causal exit:** Stop when evidence supports a defensible status and no useful safe check remains available. If the root cause is not established or a useful check cannot be run, state what remains unknown and why; name the unavailable probe when useful. Do not present the leading candidate as fact.

## Evidence discipline

Label each material claim as one of:

- **Evidence** — directly shown by repository artifacts.
- **Inference** — concluded from cited evidence.
- **Unknown** — unsettled by repository evidence.

Prefer direct paths and independent corroboration. Never present guesses as evidence/inference or overclaim certainty.

## Output contract

Answer first:
Use only relevant sections; non-causal answers need not rank explanations or use causal statuses.

### Question
Brief restatement.

### Ranked synthesis
Use only when ranking helps; rank numerically. Keep Basis concise here; expand it under Inference. Illustrative form:
| Rank | Explanation | Status | Confidence | Basis |
|------|-------------|--------|------------|-------|
| 1 | Candidate mechanism | Probable | Medium | Key evidence + labeled assumptions |

### Evidence
- `path:line-line` — direct or corroborating observation.

### Inference
- For each candidate, expand its concise table **Basis** with cited Evidence and separately labeled assumptions, used as premises—not a causal link or confidence score. Trace them through each material causal link to the conclusion; explain how evidence bears on alternatives and identify unsupported links. Do not repeat the Evidence list or substitute plausibility for a missing premise.

### Unknowns / limits
- What remains unsettled; next read-only probe, when useful.

### Related upstream work (optional)
Mention verified upstream issues or PRs when useful; choose the clearest format or omit this section.

## Stop conditions

- Keep analysis read-only; do not overclaim.
- For causal questions, follow the research loop and exit gate above. For non-causal questions, stop once the scoped question is answered from evidence or the remaining uncertainty cannot be reduced with a useful safe probe; report the limit rather than overclaiming.

Task: {{ARGUMENTS}}

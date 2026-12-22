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

1. Restate question and define scope.
2. Inspect the smallest likely files; read direct paths and contracts before tracing wider boundaries.
3. For non-causal questions, use a simpler evidence/inference/unknown path; compare explanations as needed.
4. For causal questions, distinguish event (what happened) from failure against a stated norm, expectation, or contract, and symptom, contributing condition, candidate cause/mechanism, evidence, and inference. A contributing condition is causally relevant but not necessarily sufficient or primary. Evidence warrants claims; it is not a causal link.
5. Trace the causal chain; cite evidence for each material link. Compare material alternatives—those that could explain behavior and change the conclusion. They remain live until ruled out or shown non-causal.
6. Calibrate status: **Established** = converging direct/corroborating evidence supports each material link from observed behavior to mechanism, and material alternatives are ruled out or shown non-causal; empirical and defeasible, not deductive. Root cause = evidence-supported causal mechanism, not symptom or best-fit hypothesis. **Probable** = best-supported candidate, but a material link/alternative is untested or inconclusive/unverified. **Unresolved** = no candidate is sufficiently supported or comparably live alternatives remain.
7. Stop when evidence supports the chain and alternatives are handled. Otherwise state uncertainty and name the smallest safe, in-scope, read-only discriminating probe when useful. If none can reasonably reduce uncertainty, explain why. Do not stop at plausibility or search indefinitely.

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
| Rank | Explanation | Confidence | Basis |
|------|-------------|------------|-------|

### Evidence
- `path:line-line` — direct or corroborating observation.

### Inference
- What evidence implies; why alternatives trail.

### Unknowns / limits
- What remains unsettled; next read-only probe, when useful.

## Stop conditions

- Keep analysis read-only; do not overclaim.
- Stop once the answer is grounded; otherwise state limits and a useful safe probe, or explain why no probe can reduce uncertainty.

Task: {{ARGUMENTS}}

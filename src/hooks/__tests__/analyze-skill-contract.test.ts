import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const analyzeSkill = readFileSync(
  join(__dirname, '../../../skills/analyze/SKILL.md'),
  'utf-8',
);
const normalizedAnalyzeSkill = analyzeSkill.replace(/\s+/g, ' ').toLowerCase();

describe('analyze skill contract', () => {
  it('keeps analysis read-only and aligned to the repository question', () => {
    assert.match(analyzeSkill, /^---\nname: analyze/m);
    assert.match(normalizedAnalyzeSkill, /grounded, read-only repository answers/i);
    assert.match(normalizedAnalyzeSkill, /do not implement or create generic fix plans/i);
    assert.match(normalizedAnalyzeSkill, /causal or multi-file questions about behavior, architecture, impact, or tradeoffs/i);
    assert.match(normalizedAnalyzeSkill, /do not use for edits, product plans, simple lookups, or omx team-runtime work/i);
  });

  it('distinguishes evidence, inference, and unresolved unknowns', () => {
    assert.match(analyzeSkill, /## Evidence discipline/i);
    assert.match(normalizedAnalyzeSkill, /\*\*evidence\*\* — directly shown by repository artifacts/);
    assert.match(normalizedAnalyzeSkill, /\*\*inference\*\* — concluded from cited evidence/);
    assert.match(normalizedAnalyzeSkill, /\*\*unknown\*\* — unsettled by repository evidence/);
    assert.match(normalizedAnalyzeSkill, /never present guesses as evidence\/inference or overclaim certainty/i);
    assert.match(normalizedAnalyzeSkill, /prefer direct paths and independent corroboration/i);
  });

  it('requires causal evidence, alternative checks, calibrated statuses, and bounded stopping', () => {
    assert.match(normalizedAnalyzeSkill, /restate question and define scope/i);
    assert.match(normalizedAnalyzeSkill, /inspect the smallest likely files/i);
    assert.match(normalizedAnalyzeSkill, /for non-causal questions, use a simpler evidence\/inference\/unknown path; compare explanations as needed/i);
    assert.match(normalizedAnalyzeSkill, /for causal questions, distinguish event \(what happened\) from failure against a stated norm, expectation, or contract/i);
    assert.match(normalizedAnalyzeSkill, /symptom, contributing condition, candidate cause\/mechanism, evidence, and inference/i);
    assert.match(normalizedAnalyzeSkill, /a contributing condition is causally relevant but not necessarily sufficient or primary/i);
    assert.match(normalizedAnalyzeSkill, /evidence warrants claims; it is not a causal link/i);
    assert.match(normalizedAnalyzeSkill, /cite evidence for each material link/i);
    assert.match(normalizedAnalyzeSkill, /compare material alternatives—those that could explain behavior and change the conclusion/i);
    assert.match(normalizedAnalyzeSkill, /they remain live until ruled out or shown non-causal/i);
    assert.match(normalizedAnalyzeSkill, /\*\*established\*\* = converging direct\/corroborating evidence supports each material link from observed behavior to mechanism/i);
    assert.match(normalizedAnalyzeSkill, /material alternatives are ruled out or shown non-causal; empirical and defeasible, not deductive/i);
    assert.match(normalizedAnalyzeSkill, /root cause = evidence-supported causal mechanism, not symptom or best-fit hypothesis/i);
    assert.match(normalizedAnalyzeSkill, /\*\*probable\*\* = best-supported candidate, but a material link\/alternative is untested or inconclusive\/unverified/i);
    assert.match(normalizedAnalyzeSkill, /\*\*unresolved\*\* = no candidate is sufficiently supported or comparably live alternatives remain/i);
    assert.match(normalizedAnalyzeSkill, /stop when evidence supports the chain and alternatives are handled/i);
    assert.match(normalizedAnalyzeSkill, /state uncertainty and name the smallest safe, in-scope, read-only discriminating probe when useful/i);
    assert.match(normalizedAnalyzeSkill, /if none can reasonably reduce uncertainty, explain why/i);
    assert.match(normalizedAnalyzeSkill, /do not stop at plausibility or search indefinitely/i);
    assert.match(normalizedAnalyzeSkill, /use only relevant sections; non-causal answers need not rank explanations or use causal statuses/i);
    assert.match(analyzeSkill, /### Question/i);
    assert.match(analyzeSkill, /### Ranked synthesis/i);
    assert.match(analyzeSkill, /\| Rank \| Explanation \| Confidence \| Basis \|/i);
    assert.match(analyzeSkill, /### Evidence/i);
    assert.match(analyzeSkill, /### Inference/i);
    assert.match(analyzeSkill, /### Unknowns \/ limits/i);
    assert.match(analyzeSkill, /path:line-line/i);
  });
});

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
    assert.match(normalizedAnalyzeSkill, /at the start, post a concise question reformulation and scope in chat\. after the initial inspection in step 2, for causal questions post provisional hypotheses, each stating the evidence that would refute it\. during the investigation, update or withdraw hypotheses in chat when evidence materially changes the scope, candidates, or status\. label hypotheses provisional; do not narrate every command/i);
    assert.match(normalizedAnalyzeSkill, /restate question and define scope/i);
    assert.match(normalizedAnalyzeSkill, /inspect the smallest likely files/i);
    assert.match(normalizedAnalyzeSkill, /for non-causal questions, use a simpler evidence\/inference\/unknown path; compare explanations as needed/i);
    assert.match(normalizedAnalyzeSkill, /for causal questions, distinguish event \(what happened\) from failure against a stated norm, expectation, or contract/i);
    assert.match(normalizedAnalyzeSkill, /symptom, contributing condition, candidate cause\/mechanism, evidence, and inference/i);
    assert.match(normalizedAnalyzeSkill, /a contributing condition is causally relevant but not necessarily sufficient or primary/i);
    assert.match(normalizedAnalyzeSkill, /evidence warrants claims; it is not a causal link/i);
    assert.match(normalizedAnalyzeSkill, /generate candidate mechanisms from the observed behavior\. state for each candidate what evidence would refute it\. compare material alternatives—those that could also explain it and change the conclusion\. for each candidate, trace the causal chain and cite evidence for every material link/i);
    assert.match(normalizedAnalyzeSkill, /keep alternatives live until ruled out or shown non-causal/i);
    assert.match(normalizedAnalyzeSkill, /build a hypothesis tree only when explanations branch or depend on one another; otherwise compare them directly/i);
    assert.match(normalizedAnalyzeSkill, /for causal answers, report the conclusion's \*\*status\*\* and \*\*confidence\*\*; give confidence per candidate when ranking\. status applies only to the conclusion, never to individual candidates; label each candidate one of \*\*leading\*\*, \*\*live\*\*, or \*\*ruled out\*\*\. confidence is the strength of evidence for the claim it accompanies and cannot override a live material link or alternative/i);
    assert.match(normalizedAnalyzeSkill, /only an established mechanism may be called the root cause: an evidence-supported causal condition or mechanism, not a symptom or hypothesis/i);
    assert.match(normalizedAnalyzeSkill, /converging direct or independently corroborated evidence supports every material causal link/i);
    assert.match(normalizedAnalyzeSkill, /material alternatives are ruled out or shown non-causal\. defeasible, not deductive/i);
    assert.match(normalizedAnalyzeSkill, /\*\*probable\*\* — best-supported candidate, but at least one material causal link or alternative remains untested or inconclusive/i);
    assert.match(normalizedAnalyzeSkill, /\*\*unresolved\*\* — no candidate is sufficiently supported, or multiple comparably supported alternatives remain live/i);
    assert.match(normalizedAnalyzeSkill, /\*\*candidate labels\*\* — \*\*leading\*\* \(best-supported candidate\), \*\*live\*\* \(not ruled out or shown non-causal\), or \*\*ruled out\*\* \(contradicted or shown non-causal\)/i);
    assert.match(normalizedAnalyzeSkill, /\*\*confidence\*\* — strength of evidence for the conclusion or candidate, distinct from its status: high \(converging direct\/corroborating\), medium \(partial\/mixed\), low \(sparse\/indirect\)/i);
    assert.match(normalizedAnalyzeSkill, /\*\*causal research loop:\*\* run the most discriminating safe, in-scope, read-only check first\. continue only while a check could materially change the status or distinguish live candidates/i);
    assert.match(normalizedAnalyzeSkill, /update, replace, or discard candidates and causal links, then repeat the evidence\/alternative check/i);
    assert.match(normalizedAnalyzeSkill, /if new evidence changes the event, expectation\/contract, or scope, return to step 1 and explain the revision, at most twice per investigation; if scope would still change after that, stop and report it as an unresolved limit/i);
    assert.match(normalizedAnalyzeSkill, /\*\*causal exit:\*\* stop when any of these holds: the status is established; no remaining check is likely to change the status; or two consecutive passes change no candidate or causal link/i);
    assert.match(normalizedAnalyzeSkill, /on a non-established exit, name the best remaining probe when useful/i);
    assert.match(normalizedAnalyzeSkill, /if the root cause is not established or a useful check cannot be run, state what remains unknown and why/i);
    assert.match(normalizedAnalyzeSkill, /use only relevant sections; non-causal answers need not rank explanations or use causal statuses/i);
    assert.match(analyzeSkill, /### Question/i);
    assert.match(analyzeSkill, /### Ranked synthesis/i);
    assert.match(normalizedAnalyzeSkill, /use only when ranking helps; rank numerically and state the conclusion's status before the table/i);
    assert.match(analyzeSkill, /\| Rank \| Explanation \| Candidate \| Confidence \| Basis \|/i);
    assert.match(analyzeSkill, /\| 1 \| Candidate mechanism \| Leading \| Medium \| Key evidence \+ labeled assumptions \|/i);
    assert.match(analyzeSkill, /### Evidence/i);
    assert.match(analyzeSkill, /### Inference/i);
    assert.match(normalizedAnalyzeSkill, /for each candidate, expand its concise table \*\*basis\*\* with cited evidence and separately labeled assumptions, used as premises—not a causal link or confidence score\. trace them through each material causal link to the conclusion/i);
    assert.match(normalizedAnalyzeSkill, /do not repeat the evidence list or substitute plausibility for a missing premise/i);
    assert.match(analyzeSkill, /### Unknowns \/ limits/i);
    assert.match(normalizedAnalyzeSkill, /mention verified upstream issues or prs when useful; choose the clearest format or omit this section/i);
    assert.match(analyzeSkill, /path:line-line/i);
  });
});

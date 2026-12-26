import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installSkills } from '../../cli/setup.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const codeReviewSkill = readFileSync(
  join(__dirname, '../../../skills/code-review/SKILL.md'),
  'utf-8',
);

describe('code-review skill contract', () => {
  it('requires independent review lanes with explicit scope and unavailable handling', () => {
    assert.match(codeReviewSkill, /Launch the `code-reviewer` and `architect` agents in parallel/i);
    assert.match(codeReviewSkill, /Both lanes run in parallel on a clean context with explicit scope and artifacts/i);
    assert.match(codeReviewSkill, /If either lane cannot be launched or does not return evidence, report `independent review unavailable`/i);
    assert.match(codeReviewSkill, /do \*\*not\*\* substitute the current\/authoring lane/i);
    assert.match(codeReviewSkill, /do \*\*not\*\* approve or mark the review merge-ready/i);
  });

  it('uses native task agent_type examples without overriding user model or effort', () => {
    assert.match(codeReviewSkill, /Respect the user's current model and reasoning\/effort selection/i);
    assert.match(codeReviewSkill, /Do not pass `model` or `reasoning_effort` overrides/i);
    assert.match(codeReviewSkill, /task\(\s*agent_type="code-reviewer",\s*prompt=/s);
    assert.match(codeReviewSkill, /task\(\s*agent_type="architect",\s*prompt=/s);
    assert.doesNotMatch(codeReviewSkill, /task\(\s*agent_type="code-reviewer",\s*(?:model=|reasoning_effort=)/s);
    assert.doesNotMatch(codeReviewSkill, /task\(\s*agent_type="architect",\s*(?:model=|reasoning_effort=)/s);
    assert.doesNotMatch(codeReviewSkill, /delegate\(\s*role=/s);
    assert.doesNotMatch(codeReviewSkill, /tier="/);
  });

  it('frames architect as the devil’s-advocate lane with explicit status values', () => {
    assert.match(codeReviewSkill, /devil['’]s-advocate/i);
    assert.match(codeReviewSkill, /Architectural Status Contract/i);
    assert.match(codeReviewSkill, /Architectural Status: CLEAR \| WATCH \| BLOCK/i);
    assert.match(codeReviewSkill, /If architect status is \*\*BLOCK\*\*, final recommendation is \*\*REQUEST CHANGES\*\*/i);
  });

  it('requires final synthesis across both lanes', () => {
    assert.match(codeReviewSkill, /Final Synthesis/i);
    assert.match(codeReviewSkill, /Combine the `code-reviewer` recommendation and architect status/i);
    assert.match(codeReviewSkill, /Approval requires explicit evidence from both independent lanes/i);
    assert.match(codeReviewSkill, /missing or failed delegation is a blocking unavailable-review state/i);
    assert.match(codeReviewSkill, /final report must make architect blockers impossible to miss/i);
  });

  it('forbids self-review fallback approval when delegation is unavailable', () => {
    assert.match(codeReviewSkill, /Do not self-review as a fallback/i);
    assert.match(codeReviewSkill, /missing, unavailable, skipped, or fails/i);
    assert.match(codeReviewSkill, /block approval until independent lane evidence exists/i);
  });

  it('keeps recommendation mapping deterministic', () => {
    assert.match(codeReviewSkill, /If architect status is \*\*BLOCK\*\*, final recommendation is \*\*REQUEST CHANGES\*\*/i);
    assert.match(codeReviewSkill, /Else if `code-reviewer` recommendation is \*\*REQUEST CHANGES\*\*, final recommendation is \*\*REQUEST CHANGES\*\*/i);
    assert.match(codeReviewSkill, /Else if architect status is \*\*WATCH\*\*, final recommendation is \*\*COMMENT\*\*/i);
    assert.match(codeReviewSkill, /Else final recommendation follows the `code-reviewer` lane/i);
    assert.match(codeReviewSkill, /\*\*APPROVE\*\* only when `code-reviewer` returns APPROVE, architect status is `CLEAR`, both independent lanes returned evidence/i);
    assert.match(codeReviewSkill, /\*\*REQUEST CHANGES\*\* for a blocker, unresolved high\/critical finding, unavailable lane, or non-passing\/unavailable blocking quality gate/i);
  });

  it('publishes a complete ordinary comment when GitHub blocks author self-review', () => {
    assert.match(codeReviewSkill, /Author-owned PR fallback/i);
    assert.match(codeReviewSkill, /If GitHub rejects a `REQUEST_CHANGES` review with\s+`Can not request changes on your own pull request`/i);
    assert.match(codeReviewSkill, /publish the complete review\s+result as an ordinary PR conversation comment instead/i);
    assert.match(codeReviewSkill, /Preserve the final\s+recommendation, findings and `file:line` anchors, reviewed head SHA, lane\/gate\s+status, and validation evidence/i);
    assert.match(codeReviewSkill, /comment is not a formal GitHub\s+review and does not change the PR review state/i);
  });

  it('installs batch instructions bound to the session slot and cleanup policy', async (t) => {
    const root = await mkdtemp(join(homedir(), '.omx-review-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const destination = join(root, 'skills');
    await installSkills(
      join(__dirname, '../../../skills'), destination,
      { backupRoot: join(root, 'backups'), baseRoot: root, anchorRoot: root },
      { force: false, dryRun: false, verbose: false },
    );
    const installed = await readFile(join(destination, 'code-review', 'SKILL.md'), 'utf8');
    assert.ok(installed.includes('If the exact delta cannot be reconstructed, use a Fresh Review for the full current scope.'));
    assert.ok(!installed.includes('provide the full current diff and keep the task repair-focused'));
    const [batch, policy] = installed.split('### Post-publication follow-through');
    assert.ok(batch.includes('(#post-publication-follow-through)'));
    assert.ok(!batch.includes('until merge or explicit user stop'));
    const instructions = policy.split('## Inputs')[0].split('\n').join(' ');
    for (const requirement of [
      'No durable state or background monitor survives the session',
      'report the last checked head SHA and PR state when stopping',
      'four PR review slots, including the running review and parked watches',
      'one coordinator/watch lane and one clean worktree',
      '`code-reviewer` and `architect` agents, plus configured gate agents, execute within that slot and are not separate slots',
      'finish them before starting the next PR',
      'report queued PRs and continue existing watches; start no new PR until a slot is free',
      'When a watch ends or a head is superseded, save the receipt',
      'close only its review lane and remove only its clean review worktree before reusing the slot',
      'if cleanup is unsafe, report the retained path and keep the slot occupied',
      'merge, closure without merge, explicit user stop, or session end',
    ]) {
      assert.ok(instructions.includes(requirement), requirement);
    }
  });

  it('bounds auto-fix wording to the supported omx ralph compatibility path only', () => {
    assert.match(codeReviewSkill, /On the supported `omx ralph` CLI compatibility path/i);
    assert.match(codeReviewSkill, /automatic fix follow-up without another permission prompt/i);
    assert.match(codeReviewSkill, /plain `code-review` itself remains read-only and does \*\*not\*\* promise auto-fix/i);
  });

  it('keeps the sample output consistent with a WATCH and COMMENT outcome', () => {
    const totalIssues = codeReviewSkill.match(/Total Issues: (\d+)/i);
    const criticalCount = codeReviewSkill.match(/CRITICAL \((\d+)\)/i);
    assert.match(codeReviewSkill, /HIGH \(0\)/i);
    const highCount = codeReviewSkill.match(/HIGH \((\d+)\)/i);
    const mediumCount = codeReviewSkill.match(/MEDIUM \((\d+)\)/i);
    const lowCount = codeReviewSkill.match(/LOW \((\d+)\)/i);
    assert.match(codeReviewSkill, /- code-reviewer recommendation: COMMENT/i);
    assert.match(codeReviewSkill, /RECOMMENDATION: COMMENT/i);
    assert.doesNotMatch(codeReviewSkill, /Risk: SQL injection vulnerability/i);
    assert.doesNotMatch(codeReviewSkill, /Risk: Credential exposure/i);
    assert.ok(totalIssues && criticalCount && highCount && mediumCount && lowCount);
    assert.equal(
      Number(totalIssues[1]),
      Number(criticalCount[1]) +
        Number(highCount[1]) +
        Number(mediumCount[1]) +
        Number(lowCount[1]),
    );
  });

  describe('continuation decision table', () => {
    it('defines continuation decision table with five cases', () => {
      assert.match(codeReviewSkill, /Continuation Decision Table/i);
      assert.match(codeReviewSkill, /Fresh Review/i);
      assert.match(codeReviewSkill, /Resuming Missing Lane/i);
      assert.match(codeReviewSkill, /Resuming Missing Validation/i);
      assert.match(codeReviewSkill, /Repair Re-review/i);
      assert.match(codeReviewSkill, /Complete Evidence/i);
    });

    it('distinguishes fresh review from continuation', () => {
      assert.match(codeReviewSkill, /Fresh Review \/ new work.*no prior receipt.*scope, requirements, or gates changed/i);
      assert.match(codeReviewSkill, /Launch both new code-reviewer and architect lanes in parallel on clean contexts for the full current scope/i);
    });

    it('covers missing lane resumption with evidence reuse', () => {
      assert.match(codeReviewSkill, /Resuming Missing Lane.*one lane has evidence, other missing/i);
      assert.match(codeReviewSkill, /Resume the missing lane only through its exact verified reviewer handle.*report `independent review unavailable`/i);
      assert.match(codeReviewSkill, /Carry prior evidence from the complete lane/i);
    });

    it('covers incomplete validation collection', () => {
      assert.match(codeReviewSkill, /Resuming Missing Validation.*both lanes returned, validation incomplete/i);
      assert.match(codeReviewSkill, /Collect missing validation inputs\/results/i);
      assert.match(codeReviewSkill, /Reuse lane evidence/i);
    });

    it('separates reviewer-requested repair re-review from fresh review for new work', () => {
      assert.match(codeReviewSkill, /A changed source needs a new review result, but it does not always need new reviewer agents/i);
      assert.match(codeReviewSkill, /Fresh Review \/ new work.*unrelated changes were added.*source changed outside a verified repair/i);
      assert.match(codeReviewSkill, /new head came from an unconfirmed external author/i);
      assert.match(codeReviewSkill, /Repair Re-review.*all source changes are authorized fixes requested by the prior review.*same scope.*dirty inputs/i);
      assert.match(codeReviewSkill, /Continue the exact first-round code-reviewer and architect lanes when available/i);
      assert.match(codeReviewSkill, /creates a new result bound to the current source; never reuse the old verdict/i);
      assert.match(codeReviewSkill, /Keep any requested finding that remains unresolved open/i);
      assert.match(codeReviewSkill, /do not reopen findings marked resolved after verifying their fixes/i);
      assert.match(codeReviewSkill, /report only newly introduced CRITICAL\/HIGH issues in the repair delta/i);
      assert.match(codeReviewSkill, /Do not add unrelated style\/low-severity nits/i);
      assert.match(codeReviewSkill, /A commit is not required when source binding is verifiable/i);
      assert.match(codeReviewSkill, /clean-start replacement with the prior findings\/dispositions and repair diff/i);
      assert.match(codeReviewSkill, /Any unrelated new changes mixed into the diff require a Fresh Review for the full scope/i);
      assert.match(codeReviewSkill, /Never fork the Leader\/author context/i);
      assert.match(codeReviewSkill, /A source change makes the prior result stale, but does not by itself require new reviewer lanes/i);
      assert.match(codeReviewSkill, /A missing result with unchanged inputs resumes only through the exact verified reviewer handle/i);
      assert.doesNotMatch(codeReviewSkill, /An uncommitted repair is not eligible|committed source-only repair|P0\/P1 issues in the delta/i);
    });

    it('requires explicit repair authorization and delta evidence in the receipt', () => {
      assert.match(codeReviewSkill, /Repair Re-review Evidence/i);
      assert.match(codeReviewSkill, /Review Path: Fresh Review \| Repair Re-review/i);
      assert.match(codeReviewSkill, /Confirmed Repair Owner/i);
      assert.match(codeReviewSkill, /Authorization Evidence/i);
      assert.match(codeReviewSkill, /Prior Requested Findings & Dispositions/i);
      assert.match(codeReviewSkill, /Verified Repair Delta/i);
      assert.match(codeReviewSkill, /If any repair-owner, authorization, finding\/disposition, or delta evidence is absent or unverifiable, use a Fresh Review for the full current scope/i);
    });

    it('covers complete evidence termination', () => {
      assert.match(codeReviewSkill, /Complete Evidence.*all lanes returned, all validation complete/i);
      assert.match(codeReviewSkill, /Return the existing scoped result and stop/i);
    });

    it('enforces binding rules for evidence reuse', () => {
      assert.match(codeReviewSkill, /Binding Rules/i);
      assert.match(codeReviewSkill, /The receipt tracks scope identity \(base commit and dirty-file hashes\)/i);
      assert.match(codeReviewSkill, /Other changed, stale, or unbound inputs require a Fresh Review/i);
      assert.match(codeReviewSkill, /Missing or unverifiable bindings never establish approval or merge readiness/i);
    });
  });

  describe('source-bound review receipt', () => {
    it('defines receipt structure with scope, source, gates, lanes, and validation', () => {
      assert.match(codeReviewSkill, /Source-Bound Review Receipt/i);
      assert.match(codeReviewSkill, /REVIEW SCOPE/i);
      assert.match(codeReviewSkill, /SOURCE IDENTITY/i);
      assert.match(codeReviewSkill, /REQUIREMENTS & GATES/i);
      assert.match(codeReviewSkill, /LANE RESULTS/i);
      assert.match(codeReviewSkill, /VALIDATION/i);
      assert.match(codeReviewSkill, /FINDINGS & GAPS/i);
      assert.match(codeReviewSkill, /FINAL RECOMMENDATION/i);
    });

    it('records scope identity including uncommitted changes', () => {
      assert.match(codeReviewSkill, /Files Reviewed/i);
      assert.match(codeReviewSkill, /Changed Lines/i);
      assert.match(codeReviewSkill, /Base Commit/i);
      assert.match(codeReviewSkill, /Reviewed Head SHA: <PR head commit hash reviewed; PR scope only>/);
      assert.match(codeReviewSkill, /bound to Reviewed Head SHA for a PR, else Base Commit/);
      assert.match(codeReviewSkill, /equals the receipt's\s+Reviewed Head SHA \(never the PR base commit\)/);
      assert.match(codeReviewSkill, /scoped to the active session.*session ends\. No durable state or background monitor survives the\s+session/s);
      assert.match(codeReviewSkill, /Uncommitted Changes.*file hashes if present/i);
    });

    it('tracks source binding status and invalidation triggers', () => {
      assert.match(codeReviewSkill, /Source Binding: <valid\|stale\|unbound>/i);
      assert.match(codeReviewSkill, /Invalidation Triggers/i);
      assert.match(codeReviewSkill, /Base commit, PR reviewed head SHA, or uncommitted changes differ/i);
      assert.match(codeReviewSkill, /Requirements or acceptance criteria are updated/i);
      assert.match(codeReviewSkill, /Configured quality gates change/i);
      assert.doesNotMatch(codeReviewSkill, /Validation inputs\/results are unavailable or stale/i);
      assert.doesNotMatch(codeReviewSkill, /Required lanes.*are missing or unavailable/i);
      assert.match(codeReviewSkill, /incomplete results.*do not invalidate an otherwise-valid binding/i);
      assert.match(codeReviewSkill, /Missing or unverifiable bindings never establish approval or merge readiness/i);
    });

    it('records each lane result with recommendation, findings, and artifact', () => {
      assert.match(codeReviewSkill, /code-reviewer:\s*Recommendation:/i);
      assert.match(codeReviewSkill, /Finding Severity.*CRITICAL.*HIGH.*MEDIUM.*LOW/i);
      assert.match(codeReviewSkill, /Artifact:.*reference or hash/i);
      assert.match(codeReviewSkill, /architect:\s*Status: CLEAR \| WATCH \| BLOCK/i);
    });

    it('records custom gate results with mode and verdict', () => {
      assert.match(codeReviewSkill, /\[custom gates\]:/i);
      assert.match(codeReviewSkill, /Gate Name.*skill name/i);
      assert.match(codeReviewSkill, /Mode: blocking \| advisory/i);
      assert.match(codeReviewSkill, /Verdict: pass \| fail \| unavailable/i);
    });

    it('distinguishes binding status and prevents unverifiable approval', () => {
      assert.match(codeReviewSkill, /Reuse Rules.*Never reuse an old verdict for a changed input/i);
      assert.match(codeReviewSkill, /Missing or unverifiable bindings never establish approval/i);
    });
  });

  describe('review reaction', () => {
    const section = codeReviewSkill.split('## 👀 reaction while reviewing')[1]?.split('\n## ')[0] ?? '';

    it('is on by default and limited to one item under review', () => {
      assert.match(section, /by default, without asking the user/);
      assert.match(section, /agent instructions opt out/);
      assert.match(section, /Never react during list inventory or broad\s+searches, or in a read-only review/);
      assert.match(section, /`batch-child` never adds or removes one/);
    });

    it('removes only a reaction this review created, including on failure', () => {
      assert.match(section, /-X POST repos\/<owner>\/<repo>\/issues\/<number>\/reactions -f content=eyes/);
      assert.match(section, /`200` means\s+the account had already reacted: leave that reaction in place/);
      assert.match(section, /remove only the recorded `id` from a `201` response/);
      assert.match(section, /fails, is cancelled, or stops early/);
      assert.match(section, /-X DELETE repos\/<owner>\/<repo>\/issues\/<number>\/reactions\/<reaction-id>/);
    });

    it('never changes the review outcome', () => {
      assert.match(section, /a failed reaction never stops the review/);
      assert.match(section, /never affects findings, gates, or the recommendation/);
    });
  });
});

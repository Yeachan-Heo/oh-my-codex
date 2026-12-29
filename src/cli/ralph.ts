import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CODEX_GLOBAL_OPTIONS_WITH_SPLIT_VALUE } from '../auth/hotswap.js';
import { startMode, updateModeState } from '../modes/base.js';
import { readApprovedExecutionLaunchHintOutcome, type ApprovedExecutionLaunchHint } from '../planning/artifacts.js';
import { ensureCanonicalRalphArtifacts } from '../ralph/persistence.js';
import { resolveCodexHomeForLaunch } from './codex-home.js';
import {
  buildFollowupStaffingPlan,
  resolveAvailableAgentTypes,
} from '../team/followup-planner.js';
import {
  LEADER_CONDUCTOR_BLOCK,
  LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE,
} from '../leader/contract.js';
import { readConductorConfig } from '../config/conductor.js';

export const RALPH_HELP = `omx ralph - Launch Codex with ralph persistence mode active

Usage:
  omx ralph [task text...]
  omx ralph --prd "<task text>"
  omx ralph [ralph-options] [codex-args...] [task text...]

Options:
  --help, -h           Show this help message
  --prd <task text>    PRD mode shortcut: mark the task text explicitly
  --prd=<task text>    Same as --prd "<task text>"
  --no-deslop         Skip the final ai-slop-cleaner pass

PRD mode:
  Ralph initializes persistence artifacts in .omx/ so PRD and progress
  state can survive across Codex sessions. Provide task text either as
  positional words or with --prd.
  Prompt-side \`$ralph\` activation is separate from this CLI entrypoint and
  does not imply \`--prd\` or the PRD.json startup gate.

Common patterns:
  omx ralph "Fix flaky notify-hook tests"
  omx ralph --prd "Ship release checklist automation"
  omx ralph --model gpt-5 "Refactor state hydration"
  omx ralph -- --task-with-leading-dash
`;

const RALPH_OMX_FLAGS = new Set(['--prd', '--no-deslop']);
const RALPH_APPEND_ENV = 'OMX_RALPH_APPEND_INSTRUCTIONS_FILE';
const REQUIRED_RALPH_PRD_JSON_PATH = '.omx/prd.json';
const COMPLETED_RALPH_STORY_STATUSES = new Set(['passed', 'complete', 'completed']);
const APPROVED_RALPH_ARCHITECT_VERDICTS = new Set(['approve', 'approved']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function isStoryMarkedPassedOrCompleted(story: Record<string, unknown>): boolean {
  if (story.passes === true) return true;
  if (typeof story.status !== 'string') return false;
  return COMPLETED_RALPH_STORY_STATUSES.has(story.status.trim().toLowerCase());
}

function hasApprovedArchitectValidation(story: Record<string, unknown>): boolean {
  const candidates = [story.architect_validation, story.architectValidation, story.architect_review, story.architectReview];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    if (candidate.approved === true) return true;
    if (typeof candidate.verdict === 'string' && APPROVED_RALPH_ARCHITECT_VERDICTS.has(candidate.verdict.trim().toLowerCase())) {
      return true;
    }
    if (typeof candidate.status === 'string' && APPROVED_RALPH_ARCHITECT_VERDICTS.has(candidate.status.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

function describeStory(story: Record<string, unknown>, index: number): string {
  const id = typeof story.id === 'string' && story.id.trim() !== '' ? story.id.trim() : null;
  const title = typeof story.title === 'string' && story.title.trim() !== '' ? story.title.trim() : null;
  if (id && title) return `${id} (${title})`;
  if (id) return id;
  if (title) return title;
  return `story #${index + 1}`;
}

function readAndValidateRequiredRalphPrdJson(cwd: string): void {
  const requiredPath = join(cwd, REQUIRED_RALPH_PRD_JSON_PATH);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(requiredPath, 'utf-8'));
  } catch (error) {
    throw new Error(`[ralph] Invalid PRD.json at ${REQUIRED_RALPH_PRD_JSON_PATH}: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!isRecord(parsed)) {
    throw new Error(`[ralph] Invalid PRD.json at ${REQUIRED_RALPH_PRD_JSON_PATH}: expected a JSON object.`);
  }

  if (parsed.userStories == null) return;
  if (!Array.isArray(parsed.userStories)) {
    throw new Error(`[ralph] Invalid PRD.json at ${REQUIRED_RALPH_PRD_JSON_PATH}: userStories must be an array when present.`);
  }

  for (const [index, story] of parsed.userStories.entries()) {
    if (!isRecord(story)) continue;
    if (!isStoryMarkedPassedOrCompleted(story)) continue;
    if (hasApprovedArchitectValidation(story)) continue;
    throw new Error(`[ralph] PRD.json ${describeStory(story, index)} is marked passed/completed without architect approval. Record architect_validation.verdict="approved" (or architect_review.verdict="approve") before running Ralph.`);
  }
}

function ralphOptionArgs(args: readonly string[]): readonly string[] {
  const end = args.indexOf('--');
  return end === -1 ? args : args.slice(0, end);
}

export function isRalphPrdMode(args: readonly string[]): boolean {
  return ralphOptionArgs(args).some((arg) => arg === '--prd' || arg.startsWith('--prd='));
}

export function assertRequiredRalphPrdJson(cwd: string, args: readonly string[]): void {
  if (!isRalphPrdMode(args)) return;

  const requiredPath = join(cwd, REQUIRED_RALPH_PRD_JSON_PATH);
  if (!existsSync(requiredPath)) {
    throw new Error(`[ralph] Missing required PRD.json at ${REQUIRED_RALPH_PRD_JSON_PATH}. Create the file before running \`omx ralph --prd ...\`.`);
  }

  readAndValidateRequiredRalphPrdJson(cwd);
}

function codexOptionEnd(args: readonly string[], index: number): number {
  const flag = args[index];
  const arity = CODEX_GLOBAL_OPTIONS_WITH_SPLIT_VALUE.get(flag);
  let end = index + 1;
  if (arity === 'variadic') {
    while (end < args.length && !args[end].startsWith('-')) end++;
  } else if (arity === 'single' || flag === '--provider' || flag === '--images-dir') {
    if (end < args.length && args[end] !== '--') end++;
  }
  return end;
}

export function extractRalphTaskDescription(args: readonly string[], fallbackTask?: string): string {
  const words: string[] = [];
  let i = 0;
  while (i < args.length) {
    const token = args[i];
    if (token === '--') {
      for (let j = i + 1; j < args.length; j++) words.push(args[j]);
      break;
    }
    if (token.startsWith('-')) { i = codexOptionEnd(args, i); continue; }
    words.push(token);
    i++;
  }
  return words.join(' ') || fallbackTask || 'ralph-cli-launch';
}

export function resolveApprovedRalphExecutionHint(
  candidate: ApprovedExecutionLaunchHint | null,
  explicitTask: string,
): ApprovedExecutionLaunchHint | null {
  if (!candidate) return null;
  if (explicitTask === 'ralph-cli-launch') {
    return candidate;
  }
  return candidate.task.trim() === explicitTask.trim() ? candidate : null;
}

export function readMatchedApprovedRalphExecutionHint(
  cwd: string,
  explicitTask: string,
): ApprovedExecutionLaunchHint | null {
  const outcome = readApprovedExecutionLaunchHintOutcome(
    cwd,
    'ralph',
    explicitTask === 'ralph-cli-launch' ? {} : { task: explicitTask },
  );
  return resolveApprovedRalphExecutionHint(
    outcome.status === 'resolved' ? outcome.hint : null,
    explicitTask,
  );
}

function buildRalphApprovedContextLines(approvedHint: ApprovedExecutionLaunchHint | null): string[] {
  if (!approvedHint) return [];
  const lines = [
    'Approved planning handoff context:',
    `- approved plan: ${approvedHint.sourcePath}`,
  ];
  if (approvedHint.testSpecPaths.length > 0) {
    lines.push(`- test specs: ${approvedHint.testSpecPaths.join(', ')}`);
  }
  if (approvedHint.deepInterviewSpecPaths.length > 0) {
    lines.push(`- deep-interview specs: ${approvedHint.deepInterviewSpecPaths.join(', ')}`);
    lines.push('- Carry forward the approved deep-interview requirements and constraints during Ralph execution and final verification.');
  }
  if (approvedHint.repositoryContextSummary) {
    lines.push(`- approved repository context summary: ${approvedHint.repositoryContextSummary.sourcePath}${approvedHint.repositoryContextSummary.truncated ? ' (bounded/truncated)' : ''}`);
    lines.push('Approved repository context summary (bounded, inspectable):');
    lines.push(approvedHint.repositoryContextSummary.content);
  }
  lines.push('- Approved execution baseline is ready: use the approved plan, matching test specs, and any deep-interview artifacts as execution inputs.');
  return lines;
}

export function normalizeRalphCliArgs(args: readonly string[]): string[] {
  const options = ralphOptionArgs(args);
  const normalized: string[] = [];
  const literals: string[] = [];
  let afterVariadic = false;
  for (let index = 0; index < options.length; index++) {
    const token = options[index];
    if (token === '--prd') continue;
    const inlinePrd = token.startsWith('--prd=');
    if (!inlinePrd && token.startsWith('-')) {
      const end = codexOptionEnd(options, index);
      normalized.push(...options.slice(index, end));
      if (!RALPH_OMX_FLAGS.has(token.toLowerCase())) {
        afterVariadic = CODEX_GLOBAL_OPTIONS_WITH_SPLIT_VALUE.get(token) === 'variadic';
      }
      index = end - 1;
      continue;
    }
    const value = inlinePrd ? token.slice('--prd='.length) : token;
    if (inlinePrd && !value) continue;
    // Keep task words out of option parsing, including a preceding --image list.
    if (afterVariadic || value.startsWith('-') || literals.length) literals.push(value);
    else normalized.push(value);
  }
  if (literals.length) return normalized.concat('--', literals, args.slice(options.length + 1));
  return normalized.concat(args.slice(options.length));
}

export function filterRalphCodexArgs(args: readonly string[]): string[] {
  const options = ralphOptionArgs(args);
  const filtered = options.filter((token) => !RALPH_OMX_FLAGS.has(token.toLowerCase()));
  return filtered.concat(args.slice(options.length));
}

interface RalphSessionFiles {
  instructionsPath: string;
  changedFilesPath: string;
}

export function buildRalphChangedFilesSeedContents(): string {
  return [
    '# Ralph changed files for the mandatory final ai-slop-cleaner pass',
    '# Add one repo-relative path per line as Ralph edits files during the session.',
    '# Step 7.5 must keep ai-slop-cleaner strictly scoped to the paths listed here.',
  ].join('\n');
}

export function buildRalphAppendInstructions(
  task: string,
  options: { changedFilesPath: string; noDeslop: boolean; approvedHint?: ApprovedExecutionLaunchHint | null; cwd?: string },
): string {
  const codexHomeOverride = resolveCodexHomeForLaunch(options.cwd ?? process.cwd(), process.env);
  const conductorGuidance = readConductorConfig(codexHomeOverride).enabled
    ? ['Conductor philosophy:', LEADER_CONDUCTOR_BLOCK, LEADER_CONDUCTOR_REUSE_AND_LEDGER_GUIDANCE]
    : [];
  return [
    '<ralph_native_subagents>',
    'You are in OMX Ralph persistence mode.',
    ...conductorGuidance,
    `Primary task: ${task}`,
    'Parallelism guidance:',
    '- Prefer Codex native subagents for independent parallel subtasks.',
    '- When the native surface exposes `agent_type` role routing, every Codex native subagent dispatch MUST set `agent_type` to an installed OMX role; choose the narrowest role (for example `executor`, `architect`, `code-reviewer`, `debugger`, or `test-engineer`) and never omit `agent_type` for generic OMX work.',
    '- When it reports `role_routing_unavailable` and adapted Ralplan authority is requested, do not fabricate `agent_type`; run `omx ralplan preflight --json` and stop on `unsupported_documented_leader_proof`. Ordinary work remains under its own workflow gates. Never fake the role via a prompt label or infer authority from session/thread/pointer/transcript/cwd state.',
    '- When preserving legacy Ralph tier intent on a native subagent dispatch, use `reasoning_effort` instead of `tier`: LOW -> `low`, STANDARD -> `medium`, THOROUGH -> `xhigh`.',
    '- Treat `.omx/state/subagent-tracking.json` as the native subagent activity ledger for this session.',
    '- Do not declare the task complete, and do not transition into final verification/completion, while active native subagent threads are still running.',
    '- Before closing a verification wave, confirm that active native subagent threads have drained.',
    ...buildRalphApprovedContextLines(options.approvedHint ?? null),
    'Goal mode guidance:',
    '- If Codex goal tools are available, call `get_goal` during Ralph intake or before final verification to discover the active thread goal.',
    '- Treat any active goal objective as the top-level completion contract for this Ralph run; Ralph mode state is not proof of goal completion by itself.',
    '- Call `create_goal` only when the user/system explicitly requested a new goal and `get_goal` reports no active goal; otherwise do not invent a goal.',
    '- Before completion, build a prompt-to-artifact checklist, inspect real evidence for every requirement, and continue working if any item is missing, incomplete, weakly verified, or uncovered.',
    '- Record Ralph completion evidence in state before final Stop/cleanup: `completion_audit.passed=true`, a non-empty `completion_audit.prompt_to_artifact_checklist`, and non-empty `completion_audit.verification_evidence` (or point `completion_audit_path`/`completion_audit_evidence_path` at a repo-relative JSON artifact with those fields).',
    '- Call `update_goal({status: "complete"})` only after that audit proves the active objective is fully achieved; then report final elapsed time and token-budget usage when provided.',
    'Final deslop guidance:',
    options.noDeslop
      ? '- `--no-deslop` is active for this Ralph run, so skip the mandatory ai-slop-cleaner final pass and use the latest successful pre-deslop verification evidence.'
      : `- Step 7.5 must run oh-my-codex:ai-slop-cleaner in standard mode on changed files only, using the repo-relative paths listed in \`${options.changedFilesPath}\`.`,
    options.noDeslop
      ? '- Do not run ai-slop-cleaner unless the user explicitly re-enables the deslop pass.'
      : '- Keep the cleaner scope bounded to that file list; do not widen the pass to the full codebase or unrelated files.',
    options.noDeslop
      ? '- Step 7.6 stays satisfied by the latest successful pre-deslop verification evidence because this run opted out of the deslop pass.'
      : '- Step 7.6 must rerun the current tests/build/lint verification after ai-slop-cleaner; if regression fails, roll back cleaner changes or fix and retry before completion.',
    '</ralph_native_subagents>',
  ].join('\n');
}

async function writeRalphSessionFiles(
  cwd: string,
  task: string,
  options: { noDeslop: boolean; approvedHint?: ApprovedExecutionLaunchHint | null },
): Promise<RalphSessionFiles> {
  const dir = join(cwd, '.omx', 'ralph');
  await mkdir(dir, { recursive: true });
  const instructionsPath = join(dir, 'session-instructions.md');
  const changedFilesPath = join(dir, 'changed-files.txt');
  await writeFile(changedFilesPath, `${buildRalphChangedFilesSeedContents()}\n`);
  await writeFile(
    instructionsPath,
    `${buildRalphAppendInstructions(task, { changedFilesPath: '.omx/ralph/changed-files.txt', noDeslop: options.noDeslop, approvedHint: options.approvedHint ?? null, cwd })}\n`,
  );
  return { instructionsPath, changedFilesPath: '.omx/ralph/changed-files.txt' };
}

export async function ralphCommand(args: string[]): Promise<void> {
  const normalizedArgs = normalizeRalphCliArgs(args);
  const cwd = process.cwd();
  if (normalizedArgs[0] === '--help' || normalizedArgs[0] === '-h') {
    console.log(RALPH_HELP);
    return;
  }
  assertRequiredRalphPrdJson(cwd, args);
  const artifacts = await ensureCanonicalRalphArtifacts(cwd);
  const explicitTask = extractRalphTaskDescription(normalizedArgs);
  const approvedHint = readMatchedApprovedRalphExecutionHint(cwd, explicitTask);
  const task = explicitTask === 'ralph-cli-launch' ? approvedHint?.task ?? explicitTask : explicitTask;
  const noDeslop = ralphOptionArgs(args).some((arg) => arg.toLowerCase() === '--no-deslop');
  const availableAgentTypes = await resolveAvailableAgentTypes(cwd);
  const codexHomeOverride = resolveCodexHomeForLaunch(cwd, process.env);
  const staffingPlan = buildFollowupStaffingPlan('ralph', task, availableAgentTypes, {
    codexHomeOverride,
  });
  await startMode('ralph', task, 50);
  const sessionFiles = await writeRalphSessionFiles(cwd, task, { noDeslop, approvedHint });
  await updateModeState('ralph', {
    current_phase: 'starting',
    canonical_progress_path: artifacts.canonicalProgressPath,
    available_agent_types: availableAgentTypes,
    staffing_summary: staffingPlan.staffingSummary,
    staffing_allocations: staffingPlan.allocations,
    native_subagents_enabled: true,
    native_subagent_tracking_path: '.omx/state/subagent-tracking.json',
    native_subagent_policy: 'When the native surface exposes agent_type role routing, each parallel Codex dispatch must set agent_type to an installed OMX role and never omit it for OMX work. When it reports role_routing_unavailable and adapted Ralplan authority is requested, do not fabricate agent_type; run omx ralplan preflight --json and stop on unsupported_documented_leader_proof. Ordinary work remains under its own workflow gates. Never fake the role via a prompt label or inferred identity. Phase completion must wait for active native subagent threads to finish.',
    goal_mode_integration: 'codex-goal-tools',
    goal_mode_policy: 'Use get_goal for active objective discovery and update_goal only after a prompt-to-artifact completion audit proves the objective is achieved.',
    deslop_enabled: !noDeslop,
    deslop_opt_out: noDeslop,
    deslop_changed_files_path: sessionFiles.changedFilesPath,
    deslop_scope: 'changed-files-only',
    approved_plan_path: approvedHint?.sourcePath,
    approved_test_spec_paths: approvedHint?.testSpecPaths ?? [],
    approved_deep_interview_spec_paths: approvedHint?.deepInterviewSpecPaths ?? [],
    ...(artifacts.canonicalPrdPath ? { canonical_prd_path: artifacts.canonicalPrdPath } : {}),
  });
  if (artifacts.migratedPrd) {
    console.log('[ralph] Migrated legacy PRD -> ' + artifacts.canonicalPrdPath);
  }
  if (artifacts.migratedProgress) {
    console.log('[ralph] Migrated legacy progress -> ' + artifacts.canonicalProgressPath);
  }
  console.log('[ralph] Ralph persistence mode active. Launching Codex...');
  console.log(`[ralph] available_agent_types: ${staffingPlan.rosterSummary}`);
  console.log(`[ralph] staffing_plan: ${staffingPlan.staffingSummary}`);
  const { launchWithHud } = await import('./index.js');
  const codexArgsBase = filterRalphCodexArgs(normalizedArgs);
  const codexArgs = explicitTask === 'ralph-cli-launch' && approvedHint?.task
    ? [...codexArgsBase, approvedHint.task]
    : codexArgsBase;
  const appendixPath = sessionFiles.instructionsPath;
  const previousAppendixEnv = process.env[RALPH_APPEND_ENV];
  process.env[RALPH_APPEND_ENV] = appendixPath;
  try {
    await launchWithHud(codexArgs);
  } finally {
    if (typeof previousAppendixEnv === 'string') process.env[RALPH_APPEND_ENV] = previousAppendixEnv;
    else delete process.env[RALPH_APPEND_ENV];
  }
}

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { stageFileWithPermissions } from '../config/config-file.js';
import { dirname, join } from 'node:path';
import { readPackageVersion } from './version.js';
import { guidanceAgentDefinitions, renderGuidance } from './guidance-renderer.js';
import { getPackageRoot } from './package.js';
import { renderAgentsModelTable, OMX_MODELS_START_MARKER, OMX_MODELS_END_MARKER } from './agents-model-table.js';
import {
  classifyAgentsFile, managedAgentsDelimiterError, extractUserOmxPolicyBlocks, extractPolicyProjection, withoutGuidancePolicies,
  OMX_POLICY_SOURCE_START_MARKER as sourceStart, OMX_POLICY_SOURCE_END_MARKER as sourceEnd,
  OMX_AGENTS_CONTRACT_HEADING, OMX_AGENTS_INIT_MARKER,
  addGeneratedAgentsMarker, OMX_GENERATED_AGENTS_MARKER, OMX_MANAGED_AGENTS_END_MARKER, OMX_MANAGED_AGENTS_START_MARKER,
} from './agents-md.js';

type Scope = 'project' | 'user';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

// Track only generated content. Operator text and policy bodies never enter the record.
function generatedRegion(content: string): string | undefined {
  const owner = classifyAgentsFile(content);
  if (owner.kind === 'omx-managed-block' || owner.kind === 'omx-model-block') return content.slice(owner.start, owner.end);
  if (owner.kind === 'omx-generated') return content;
  return undefined;
}

function digest(content: string): string | undefined {
  const region = generatedRegion(content);
  return region === undefined ? undefined : hash(stripUserPolicies(region).trimEnd());
}

function stripUserPolicies(region: string): string {
  let generated = '';
  let cursor = 0;
  for (const block of extractUserOmxPolicyBlocks(region)) {
    const start = region.indexOf(block, cursor);
    generated += region.slice(cursor, start);
    cursor = start + block.length;
    // A standalone policy owns its line ending; an inline policy does not.
    if (start === 0 || region[start - 1] === '\n') {
      if (region.startsWith('\r\n', cursor)) cursor += 2;
      else if (region[cursor] === '\n') cursor++;
    }
  }
  return generated + region.slice(cursor);
}

function snapshot(path: string) {
  const parent = lstatSync(dirname(path), { throwIfNoEntry: false });
  if (parent && !parent.isDirectory()) throw new Error('Unverified guidance directory');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unverified guidance file');
  const bytes = readFileSync(path);
  const content = bytes.toString('utf8');
  if (!Buffer.from(content).equals(bytes)) throw new Error('Invalid guidance encoding');
  return { content, stat };
}

type Snapshot = ReturnType<typeof snapshot>;
function checkSnapshot(path: string, expected: Snapshot) {
  const actual = snapshot(path);
  if (actual?.stat.ino !== expected?.stat.ino || actual?.stat.dev !== expected?.stat.dev ||
      actual?.stat.ctimeMs !== expected?.stat.ctimeMs || actual?.content !== expected?.content) {
    throw new Error('Guidance changed during planning. Review AGENTS.md and retry.');
  }
}

async function replace(path: string, data: string, original: Snapshot, beforeRename: () => void) {
  const directory = await mkdtemp(join(dirname(path), '.omx-guidance-'));
  const tmp = join(directory, 'replacement');
  try {
    await stageFileWithPermissions(path, tmp, data, original?.stat);
    beforeRename();
    await rename(tmp, path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function planGuidanceChange(path: string, scope: Scope, purpose: 'write' | 'inspect' = 'write') {
  const root = dirname(path);
  const recordPath = join(root, '.omx', 'agents-guidance.json');
  const sourcePath = scope === 'project' ? join(root, '.omx-policy.md') : join(root, 'omx', 'user-policy.md');
  const original = snapshot(path);
  const existing = original?.content ?? '';
  const owner = classifyAgentsFile(existing);
  const record = snapshot(recordPath);
  const current = digest(existing);
  let problem: string | undefined;
  let separator: string | undefined;
  if (owner.kind === 'ambiguous' || owner.kind === 'malformed') {
    const repair = managedAgentsDelimiterError(existing) ??
      'Repair the OMX:AGENTS, USER:OMX:POLICY and OMX:POLICY-SOURCE boundary markers before retrying.';
    problem = `${owner.kind} AGENTS.md ownership. ${repair}`;
  } else if (record) {
    try {
      const base = JSON.parse(record.content);
      if (base?.schemaVersion !== 1 || base.scope !== scope || !/^[a-f0-9]{64}$/.test(base.sha256)) {
        problem = 'Unknown AGENTS.md ownership record. Review the saved baseline before retrying.';
      } else if (typeof base.generatedBase !== 'string' || hash(base.generatedBase) !== base.baseDigest) {
        problem = 'Invalid AGENTS.md generated base. Restore the last matching backup.';
      } else if (original && base.sha256 !== current) {
        // A repository may wrap the previously generated file in local guidance.
        // Accept only an intact generated body, never a changed managed region.
        const body = owner.kind === 'omx-managed-block'
          ? existing.slice(owner.start + OMX_MANAGED_AGENTS_START_MARKER.length,
            owner.end - OMX_MANAGED_AGENTS_END_MARKER.length).replace(/^\r?\n/, '')
          : '';
        if (classifyAgentsFile(body).kind !== 'omx-generated' || digest(body) !== base.sha256) {
          problem = 'Local edits or an interrupted update in AGENTS.md. Compare the managed region with the setup backup before retrying.';
        }
      } else if (original && /^(?:\r?\n){1,2}$/.test(base.separator)) {
        separator = base.separator;
      }
    } catch {
      problem = 'Invalid AGENTS.md ownership record. Restore the last matching backup.';
    }
  }
  if (!record && !problem) {
    if (owner.kind === 'omx-model-block') {
      if (!knownModelSection(existing)) {
        problem = 'Unrecognized legacy OMX:MODELS block. Move local rules outside the table and restore the generated rows before retrying.';
      }
    } else if (owner.kind === 'omx-init' || owner.kind === 'omx-generated' || owner.kind === 'omx-managed-block') {
      let legacy = existing;
      if (owner.kind === 'omx-managed-block') {
        legacy = existing.slice(owner.start + OMX_MANAGED_AGENTS_START_MARKER.length, owner.end - OMX_MANAGED_AGENTS_END_MARKER.length).trim();
      } else if (owner.kind === 'omx-init') {
        legacy = addGeneratedAgentsMarker(existing.slice(OMX_AGENTS_INIT_MARKER.length, owner.end).trim());
      }
      if (!knownLegacyRender(legacy)) {
        problem = 'Unrecognized legacy AGENTS.md. Preserve local notes outside a managed block before adopting the current template.';
      }
    }
  }
  const projection = problem ? '' : extractPolicyProjection(existing);
  if (projection && (!record || !generatedRegion(existing)?.includes(projection))) {
    problem = 'Unverified AGENTS.md policy projection. Review the managed region before retrying.';
  }
  let source: Snapshot | undefined;
  function projectPolicy(rendered: string) {
    source = snapshot(sourcePath);
    const text = source?.content;
    if (text && /<!--\s*(?:OMX|USER:OMX):/i.test(text)) throw new Error('Only plain guidance is supported in external policy files');
    const next = text ? `${sourceStart}\n${text}\n${sourceEnd}` : '';
    if (projection && rendered.includes(projection)) return rendered.replace(projection, () => next);
    if (!next) return rendered;
    const block = classifyAgentsFile(rendered);
    if (block.kind === 'omx-managed-block') {
      const at = block.end - OMX_MANAGED_AGENTS_END_MARKER.length;
      return `${rendered.slice(0, at)}${next}\n${rendered.slice(at)}`;
    }
    return block.kind === 'omx-generated' ? `${rendered.trimEnd()}\n\n${next}\n` : rendered;
  }
  function recheck() {
    if (purpose === 'inspect') throw new Error('Read-only guidance inspection');
    if (problem) throw new Error(problem);
    checkSnapshot(path, original);
    checkSnapshot(recordPath, record);
    if (source !== undefined) checkSnapshot(sourcePath, source);
  }
  function validate(next: string) {
    const proposed = classifyAgentsFile(next);
    if (proposed.kind === 'ambiguous' || proposed.kind === 'malformed') throw new Error('Invalid proposed AGENTS.md structure');
    if (owner.kind === 'omx-managed-block' || owner.kind === 'omx-model-block' || owner.kind === 'omx-init') {
      const tableRefresh = owner.kind === 'omx-model-block' && proposed.kind === 'omx-model-block';
      if ((!tableRefresh && proposed.kind !== 'omx-managed-block') ||
        existing.slice(0, owner.start) !== next.slice(0, proposed.start) || existing.slice(owner.end) !== next.slice(proposed.end)) {
        throw new Error('Refusing to replace project guidance outside the managed block');
      }
    }
    return proposed;
  }
  async function apply(next: string | null, uninstall = false) {
    recheck();
    if (!uninstall && next !== null) {
      const proposed = validate(next);
      if (owner.kind === 'user-owned' && proposed.kind === 'omx-managed-block' && next.startsWith(existing)) {
        const inserted = next.slice(existing.length, proposed.start);
        if (/^(?:\r?\n){1,2}$/.test(inserted)) separator = inserted;
      }
    }
    if (next === null) await rm(path);
    else if (next !== original?.content) await replace(path, next, original, recheck);
    checkSnapshot(recordPath, record);
    if (uninstall) {
      if (record) await rm(recordPath);
      return;
    }
    const sha256 = next === null ? undefined : digest(next);
    if (!sha256) return;
    // Retain the generated base for recovery, excluding inline and projected operator policy.
    const generatedBase = withoutGuidancePolicies(generatedRegion(next!)!);
    const data = JSON.stringify({ schemaVersion: 1, generatorVersion: readPackageVersion(), scope, sha256,
      generatedBase, baseDigest: hash(generatedBase), separator }) + '\n';
    if (data === record?.content) return;
    await mkdir(dirname(recordPath), { recursive: true });
    checkSnapshot(recordPath, record);
    await replace(recordPath, data, record, () => {
      checkSnapshot(recordPath, record);
      if (snapshot(path)?.content !== next) throw new Error('AGENTS.md changed before baseline publication');
    });
  }
  return { existing, owner, problem, separator, tracked: Boolean(record && original), projectPolicy, validate, recheck, apply };
}

export type GuidancePlan = ReturnType<typeof planGuidanceChange>;

// Only the model and effort columns of a generated role row may vary at install time.
function knownModelSection(text: string) {
  const start = text.indexOf(OMX_MODELS_START_MARKER);
  if (start < 0) return true;
  const table = text.slice(start + OMX_MODELS_START_MARKER.length, text.indexOf(OMX_MODELS_END_MARKER)).replaceAll('\r\n', '\n').trim();
  if (table === '<!-- Auto-generated by omx setup -->') return true;
  const canonical = (value: string) => value.replace(
    /^(\| [^|\n]+ \| [^|\n]+ \| )(?:`[^`|\s]+`|provider default) \| (?:none|minimal|low|medium|high|xhigh|max|ultra) \| /gm,
    '$1',
  );
  const context = { frontierModel: 'base', frontierAgentModel: 'base', sparkModel: 'base', subagentDefaultModel: 'base' };
  const expected = canonical(table);
  const options = { codexHomeOverride: join(getPackageRoot(), 'package.json') };
  return [true, false].some(enabled => [undefined, {}].some(provider =>
    expected === canonical(renderAgentsModelTable(context, guidanceAgentDefinitions(enabled), options, provider)),
  ));
}

// Recognize historical standalone headers, but never infer ownership from a marker in project prose.
function knownLegacyRender(content: string): boolean {
  content = stripUserPolicies(content).replaceAll('\r\n', '\n');
  if (!knownModelSection(content)) return false;
  const [prefix, body] = content.split(OMX_GENERATED_AGENTS_MARKER);
  if (body === undefined || !body.trimStart().startsWith(OMX_AGENTS_CONTRACT_HEADING)) return false;
  if (prefix.trim() && !(prefix.startsWith('<!-- AUTONOMY DIRECTIVE') && prefix.trimEnd().endsWith('<!-- END AUTONOMY DIRECTIVE -->'))) return false;
  if (body.trim() === OMX_AGENTS_CONTRACT_HEADING || body.trim() ===
    `${OMX_AGENTS_CONTRACT_HEADING}\nAGENTS.md is the top-level operating contract for the workspace.`) {
    // Short legacy headers shipped without a directive, with empty markers, or with the original three lines.
    const directive = prefix.trim();
    return !directive || directive === '<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->\n<!-- END AUTONOMY DIRECTIVE -->' ||
      hash(directive) === '1d1cdcf86c47c3b325a2902a9c48833c3034e0822fd61fe0bd3896a49f357116';
  }
  const template = readFileSync(join(getPackageRoot(), 'templates', 'AGENTS.md'), 'utf8');
  // Pre-manifest installations can differ in scope paths and setup-generated model rows.
  function normalize(text: string) {
    const start = text.indexOf(OMX_MODELS_START_MARKER);
    const end = text.indexOf(OMX_MODELS_END_MARKER);
    if (start >= 0 && end > start) text = text.slice(0, start) + text.slice(end);
    return text.replaceAll('~/.codex/', './.codex/').replaceAll('\r\n', '\n').trimEnd();
  }
  const normalized = normalize(content);
  if (normalized === normalize(addGeneratedAgentsMarker(template)) || historicalRenders.has(hash(normalized))) return true;
  for (const installMode of ['legacy', 'plugin'] as const) {
    for (const scope of ['user', 'project'] as const) {
      for (const teamEnabled of [true, false]) {
        const rendered = renderGuidance(template, { installMode, scope, teamEnabled }).markdown;
        if (normalized === normalize(addGeneratedAgentsMarker(rendered))) return true;
      }
    }
  }
  return false;
}

// Pre-manifest setup outputs, normalized by knownLegacyRender. No Git history required at runtime.
const historicalRenders = new Set([
  // 0.22.68 (f9fb1055), legacy and plugin, Team on/off and both scopes.
  '2404ec0c7ee9d5386fe8d394411c95297ea5394c3b8dbbfa781ecd938f42faa9',
  '34c078c745ceda13d70107e58fbe753b37ff758e88cd32dc8f7d035d378db95b',
  'ead157eb8ced1d875a8e5c44b0f2642adce0be868ed7ea931169763a5a0c41a9',
  '553e930e93a8fdb2040aefd2a6c53c53ce64ed7267d177392fc3f1695e086ed9',
  'd7aca6bc75fa3a9885ad30e6924d23ad129711a9a338c1ab178ae1173f064e4d',
  '5b99f4c134be4a962cc1618fe54ab04d0d9790ca971ef52cdd5339e81688650e',
  // Development baseline 0f845714.
  '291d01ba0d13722a1ff2f62625d0118345b59fd92dc1abb22dad29f1a7172311',
  '27e697a2d0c2616679f0fb8171a8c136dadf169ad95c9390ef61db57dac4cb42',
  '654027b9bdcf8c9f522d3d7a3402b87ecdfcab11d5effa609caa0094d3e2a24a',
  '500c35ccb3250d269d83783473bdf89c27a0bbdc3ea045e34d963181d63da5ce',
  '324406fd5643aacd44b2eeb801bff5a11def2c1b5986fec88413a7739635eb64',
  'ec0550b7b9b53c8271f8be2a3320da094dc657b6c6b9be3d34716f0e1c173cf0',
  // #3635 Conductor denial migration fixture.
  '2ed1e101eadd8378a3cfc934a87007b4e09c25fccd19239fe7ef81618c93ee7a',
]);

export function uninstallGuidance(plan: GuidancePlan): string | null {
  const { owner, existing } = plan;
  if (plan.problem || owner.kind === 'user-owned' || owner.kind === 'omx-init') return existing;
  if (owner.kind === 'omx-model-block') {
    return plan.tracked ? existing.slice(0, owner.start) + existing.slice(owner.end) : existing;
  }
  const managed = generatedRegion(existing);
  if (managed === undefined) return existing;
  const policies = extractUserOmxPolicyBlocks(managed);
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const retained = policies.join(eol + eol);
  if (owner.kind === 'omx-managed-block') {
    const before = existing.slice(0, owner.start);
    const after = existing.slice(owner.end);
    if (!retained && plan.separator && before.endsWith(plan.separator) &&
        after === (plan.separator.startsWith('\r') ? '\r\n' : '\n')) {
      return before.slice(0, -plan.separator.length);
    }
    const text = before + retained + after;
    if (!text.trim()) return null;
    // Legacy setup appended one blank line before the managed suffix.
    if (!plan.tracked && !retained && after === eol && before.endsWith(eol + eol)) return before.slice(0, -eol.length);
    return text;
  }
  return retained ? retained + eol : null;
}

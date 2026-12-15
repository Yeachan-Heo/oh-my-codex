import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, type TestContext } from 'node:test';
import {
  addGeneratedAgentsMarker, classifyAgentsFile, OMX_AGENTS_CONTRACT_HEADING, OMX_GENERATED_AGENTS_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER as start, OMX_MANAGED_AGENTS_END_MARKER as end,
  OMX_USER_POLICY_START_MARKER as policyStart, OMX_USER_POLICY_END_MARKER as policyEnd,
  upsertManagedAgentsBlock,
} from '../agents-md.js';
import { upsertAgentsModelTable, OMX_MODELS_END_MARKER } from '../agents-model-table.js';
import { renderGuidance } from '../guidance-renderer.js';
import { planGuidanceChange, uninstallGuidance } from '../guidance-ownership.js';

const generated = `${OMX_GENERATED_AGENTS_MARKER}\n${OMX_AGENTS_CONTRACT_HEADING}\nGenerated text\n`;
const policy = `${policyStart}\r\nKeep personal notes.\r\n${policyEnd}`;

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'omx-guidance-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'AGENTS.md');
  return { dir, path, record: join(dir, '.omx', 'agents-guidance.json'), plan: () => planGuidanceChange(path, 'project') };
}

it('never adopts malformed ownership or incomplete policies during merge', () => {
  for (const text of [start, end, end + start, start + start + end + end, start + end + start + end,
    policyStart, policyEnd, policyStart + policyStart + policyEnd, policyStart + start + policyEnd + end]) {
    const before = text + generated;
    assert.match(classifyAgentsFile(before).kind, /malformed|ambiguous/);
    assert.equal(upsertManagedAgentsBlock(before, generated), before);
  }
});

it('leaves the project prefix, suffix, CRLF and inline policies intact', async t => {
  const { path, plan, record } = await fixture(t);
  const prefix = 'User\r\n  \r\n';
  const suffix = '\r\n  project footer';
  const before = prefix + start + '\r\n' + generated + policy + '\r\n' + end + suffix;
  const next = upsertManagedAgentsBlock(before, generated);
  assert.ok(next.startsWith(prefix + start));
  assert.ok(next.endsWith(end + suffix));
  assert.ok(next.includes(policy));
  await plan().apply(next);
  assert.equal(uninstallGuidance(plan()), prefix + policy + suffix);
  assert.doesNotMatch(await readFile(record, 'utf8'), /User|footer|personal notes/);
  await writeFile(path, next.replace('project footer', 'new footer'));
  assert.equal(plan().problem, undefined);
});

it('ignores standalone policy lines without masking changes to adjacent generated text', async t => {
  const { path, plan } = await fixture(t);
  await plan().apply(generated);
  for (const eol of ['\n', '\r\n']) {
    const edited = generated.replace('Generated text', `${policy}${eol}Generated text`);
    await writeFile(path, edited);
    assert.equal(plan().problem, undefined);
    assert.equal(uninstallGuidance(plan())?.trimEnd(), policy);
    await writeFile(path, edited.replace('Generated text', 'Changed text'));
    assert.match(plan().problem ?? '', /Local edits/);
  }
  await writeFile(path, generated.replace('Generated text', `Generated${policy} text`));
  assert.equal(plan().problem, undefined);
});

it('protects edits made before or during a refresh and stale manifests after interruption', async t => {
  const { path, plan, record } = await fixture(t);
  await plan().apply(generated);
  const state = await readFile(record, 'utf8');
  const refresh = plan();
  const changed = generated + 'local note\n';
  await writeFile(path, changed);
  await assert.rejects(refresh.apply(generated), /changed during planning/);
  assert.equal(await readFile(record, 'utf8'), state);
  assert.match(plan().problem ?? '', /Local edits/);
  assert.equal(uninstallGuidance(plan()), changed);
  await writeFile(record, '{"schemaVersion":99}');
  assert.match(plan().problem ?? '', /Unknown/);
  await writeFile(record, '{');
  assert.match(plan().problem ?? '', /Invalid/);
  assert.equal(await readFile(path, 'utf8'), changed);
});

it('refuses nested and crossing policy projections before refresh or uninstall', async t => {
  const { path, plan, record } = await fixture(t);
  await plan().apply(generated);
  const baseline = await readFile(record, 'utf8');
  const open = '<!-- OMX:POLICY-SOURCE:START -->';
  const close = '<!-- OMX:POLICY-SOURCE:END -->';
  for (const markers of [
    [policyStart, open, 'Keep this rule.', close, policyEnd],
    [open, policyStart, 'Keep this rule.', policyEnd, close],
    [policyStart, open, 'Keep this rule.', policyEnd, close],
    [open, policyStart, 'Keep this rule.', close, policyEnd],
  ]) {
    const text = generated + markers.join('\n') + '\n';
    await writeFile(path, text);
    const refresh = plan();
    assert.equal(refresh.owner.kind, 'ambiguous');
    assert.ok(refresh.problem);
    assert.equal(uninstallGuidance(refresh), text);
    await assert.rejects(refresh.apply(generated), /ambiguous/);
    assert.equal(await readFile(path, 'utf8'), text);
    assert.equal(await readFile(record, 'utf8'), baseline);
  }
});

it('removes a separate projection without removing the inline policy', async t => {
  const { dir, plan, record } = await fixture(t);
  const source = join(dir, '.omx-policy.md');
  await writeFile(source, 'external rule');
  const initial = plan();
  await initial.apply(initial.projectPolicy(generated + policy));
  assert.doesNotMatch(await readFile(record, 'utf8'), /external rule|Keep personal notes/);
  await rm(source);
  const refresh = plan();
  const next = refresh.projectPolicy(refresh.existing);
  assert.ok(next.includes(policy));
  assert.doesNotMatch(next, /POLICY-SOURCE|external rule/);
  await refresh.apply(next);
  assert.equal(uninstallGuidance(plan())?.trim(), policy);
});

it('keeps policies in a separately editable file and detects edits to their projection', async t => {
  const { dir, path, plan, record } = await fixture(t);
  const source = join(dir, '.omx-policy.md');
  await writeFile(source, 'original policy');
  const first = plan();
  await first.apply(first.projectPolicy(generated));
  assert.doesNotMatch(await readFile(record, 'utf8'), /original policy/);
  await writeFile(source, 'updated policy');
  const refresh = plan();
  const next = refresh.projectPolicy(refresh.existing);
  assert.equal(next.split('updated policy').length, 2);
  assert.doesNotMatch(next, /original policy/);
  await refresh.apply(next);
  await writeFile(path, next.replace('updated policy', 'manual edit'));
  assert.match(plan().problem ?? '', /Local edits/);
  assert.equal(await readFile(source, 'utf8'), 'updated policy');
});

it('refuses changed policy sources and unverified file identities', async t => {
  const { dir, path, plan } = await fixture(t);
  const original = plan();
  const rendered = original.projectPolicy(generated);
  await writeFile(join(dir, '.omx-policy.md'), 'new policy');
  await assert.rejects(original.apply(rendered), /changed during planning/);
  if (process.platform !== 'win32') {
    await symlink(join(dir, '.omx-policy.md'), path);
    assert.throws(plan, /Unverified/);
  }
});

it('keeps LF merge boundaries stable with a CRLF external policy', async t => {
  const { dir, path, plan } = await fixture(t);
  await writeFile(path, 'Project');
  await writeFile(join(dir, '.omx-policy.md'), 'First\r\nSecond\r\n');
  const setup = plan();
  const merged = setup.projectPolicy(upsertManagedAgentsBlock(setup.existing, generated));
  await setup.apply(merged);
  const refresh = plan();
  assert.equal(uninstallGuidance(refresh), 'Project');
  assert.equal(refresh.projectPolicy(upsertManagedAgentsBlock(refresh.existing, generated)), merged);
});

it('does not follow a redirected state directory', { skip: process.platform === 'win32' }, async t => {
  const { dir, plan } = await fixture(t);
  await mkdir(join(dir, 'other'));
  await symlink(join(dir, 'other'), join(dir, '.omx'));
  assert.throws(plan, /Unverified/);
});

it('keeps an unrecognized legacy file even when it contains the expected header', async t => {
  const { path, plan } = await fixture(t);
  const edited = generated + 'Copied edits.\n';
  await writeFile(path, edited);
  const change = plan();
  assert.match(change.problem ?? '', /legacy/i);
  assert.equal(uninstallGuidance(change), edited);
  await assert.rejects(change.apply(generated), /legacy/i);
  assert.equal(await readFile(path, 'utf8'), edited);
});

it('retains duplicate policies and refuses malformed policies in a standalone file', async t => {
  const { path, plan } = await fixture(t);
  await plan().apply(`${generated}${policy}\r\n${policy}\r\n`);
  const snapshot = plan();
  const result = uninstallGuidance(snapshot);
  assert.equal(result, `${policy}\r\n\r\n${policy}\r\n`);
  await writeFile(path, snapshot.existing.replace(policyEnd, ''));
  assert.match(plan().problem ?? '', /malformed/);
});

it('keeps external user policy through projection, refresh, and uninstall', async t => {
  const { dir, path } = await fixture(t);
  await mkdir(join(dir, 'omx'));
  const source = join(dir, 'omx', 'user-policy.md');
  await writeFile(source, 'personal text');
  const setup = planGuidanceChange(path, 'user');
  await setup.apply(setup.projectPolicy(generated));
  const refresh = planGuidanceChange(path, 'user');
  assert.equal(refresh.projectPolicy(refresh.existing), refresh.existing);
  const removal = planGuidanceChange(path, 'user');
  assert.equal(uninstallGuidance(removal), null);
  await removal.apply(null, true);
  assert.equal(await readFile(source, 'utf8'), 'personal text');
});

for (const user of ['Project', 'Project\n', 'Project\n\n', 'First\r\nLast', 'First\r\nLast\n']) {
  it(`retains original project bytes for ${JSON.stringify(user)}`, async t => {
    const { path, plan } = await fixture(t);
    await writeFile(path, user);
    await plan().apply(upsertManagedAgentsBlock(user, generated));
    const first = plan();
    await first.apply(upsertManagedAgentsBlock(first.existing, generated + 'updated\n'));
    assert.equal(uninstallGuidance(plan()), user);
  });
}

it('protects unrecorded changes after interrupted first publication and reports the same diagnostic', async t => {
  const { path, plan } = await fixture(t);
  const before = upsertManagedAgentsBlock('User', generated + 'manual edit\n');
  await writeFile(path, before);
  const change = plan();
  assert.match(change.problem ?? '', /legacy/);
  assert.equal(planGuidanceChange(path, 'project', 'inspect').problem, change.problem);
  assert.equal(uninstallGuidance(change), before);
  await assert.rejects(change.apply(generated), /legacy/);
});

it('preserves named access ACLs when replacing guidance', { skip: process.platform !== 'linux' }, async t => {
  if (['getfacl', 'setfacl'].some(tool => spawnSync(tool, ['--version']).status !== 0)) {
    return t.skip('requires Linux acl tools');
  }
  const { path, plan } = await fixture(t);
  await writeFile(path, 'Project\n', { mode: 0o600 });
  execFileSync('setfacl', ['-m', 'u:65534:r--,g::---', path]);
  const acl = () => execFileSync('getfacl', ['-cn', path], { encoding: 'utf8' });
  const before = acl();
  assert.match(before, /user:65534:r--/);
  await plan().apply(upsertManagedAgentsBlock('Project\n', generated));
  assert.equal(acl(), before);
});

it('preserves shared guidance permissions under a restrictive umask', { skip: process.platform === 'win32' }, async t => {
  const { path, plan } = await fixture(t);
  await writeFile(path, 'Project\n');
  await chmod(path, 0o664);
  const next = upsertManagedAgentsBlock('Project\n', generated);
  const previous = process.umask(0o077);
  try {
    await plan().apply(next);
  } finally {
    process.umask(previous);
  }
  assert.equal(await readFile(path, 'utf8'), next);
  assert.equal((await stat(path)).mode & 0o777, 0o664);
});

it('adopts intact custom-provider tables but rejects local rules inside them', async t => {
  const { dir, path, plan } = await fixture(t);
  for (const model of ['', 'model = "custom-model"']) {
    const home = await mkdtemp(join(dir, 'provider-'));
    await writeFile(join(home, 'config.toml'), `model_provider = "custom"\n${model}\n`);
    const table = upsertAgentsModelTable('Header', {
      frontierModel: 'leader', frontierAgentModel: 'frontier', sparkModel: 'fast', subagentDefaultModel: 'standard',
    }, undefined, { codexHomeOverride: home });
    assert.ok(table.includes(model ? '`custom-model`' : 'provider default'));
    await writeFile(path, table);
    assert.equal(plan().problem, undefined);
    await writeFile(path, table.replace(OMX_MODELS_END_MARKER, `Local rule\n${OMX_MODELS_END_MARKER}`));
    assert.match(plan().problem ?? '', /Unrecognized legacy/);
  }
});

it('rejects unrecorded table edits and keeps owner checks consistent for inspect and uninstall', async t => {
  const { path, plan } = await fixture(t);
  const table = upsertAgentsModelTable('Header', {
    frontierModel: 'leader', frontierAgentModel: 'frontier', sparkModel: 'fast', subagentDefaultModel: 'standard',
  }) + 'Footer';
  const changed = table.replace(OMX_MODELS_END_MARKER, `Keep this local rule.\n${OMX_MODELS_END_MARKER}`);
  await writeFile(path, changed);
  const adoption = plan();
  assert.match(adoption.problem ?? '', /Unrecognized legacy OMX:MODELS/);
  assert.equal(planGuidanceChange(path, 'project', 'inspect').problem, adoption.problem);
  assert.equal(uninstallGuidance(adoption), changed);
  await assert.rejects(adoption.apply(table), /Unrecognized legacy/);
  assert.equal(await readFile(path, 'utf8'), changed);
});

it('validates model-only boundaries before publishing or previewing an in-place merge', async t => {
  const { path, plan } = await fixture(t);
  const original = 'Header\n<!-- OMX:MODELS:START -->\n<!-- Auto-generated by omx setup -->\n<!-- OMX:MODELS:END -->\nFooter';
  await writeFile(path, original);
  const change = plan();
  const duplicate = original + upsertManagedAgentsBlock('', generated + original);
  assert.throws(() => change.validate(duplicate), /Invalid proposed/);
  await assert.rejects(change.apply(duplicate), /Invalid proposed/);
  const damaged = upsertManagedAgentsBlock(original, generated).replace('Footer', 'Lost');
  assert.throws(() => change.validate(damaged), /outside the managed block/);
  await assert.rejects(change.apply(damaged), /outside the managed block/);
  assert.equal(await readFile(path, 'utf8'), original);
});

it('adopts untracked guidance with standalone policy lines but protects adjacent edits', async t => {
  const { path, plan } = await fixture(t);
  const template = await readFile(new URL('../../../templates/AGENTS.md', import.meta.url), 'utf8');
  const original = addGeneratedAgentsMarker(renderGuidance(template, {
    scope: 'user', installMode: 'legacy', teamEnabled: true,
  }).markdown);
  for (const eol of ['\n', '\r\n']) {
    const before = original.replace('<operating_principles>', `${policy}${eol}<operating_principles>`);
    await writeFile(path, before);
    assert.equal(plan().problem, undefined);
    assert.equal(uninstallGuidance(plan())?.trimEnd(), policy);
    await writeFile(path, before.replace('<operating_principles>', 'Local rule\n<operating_principles>'));
    assert.match(plan().problem ?? '', /legacy/);
  }
});

it('checks real model sections before adopting untracked standalone and merged guidance', async t => {
  const { path, plan } = await fixture(t);
  const template = await readFile(new URL('../../../templates/AGENTS.md', import.meta.url), 'utf8');
  const original = addGeneratedAgentsMarker(renderGuidance(template, {
    scope: 'user', installMode: 'legacy', teamEnabled: true,
  }).markdown);
  const table = upsertAgentsModelTable(original, {
    frontierModel: 'leader-model', frontierAgentModel: 'frontier', sparkModel: 'fast', subagentDefaultModel: 'standard',
  });
  for (const source of [original, table]) {
    for (const before of [source, upsertManagedAgentsBlock('Project\n', source)]) {
      await writeFile(path, before);
      assert.equal(plan().problem, undefined);
      const edited = before.replace(OMX_MODELS_END_MARKER, `Always run my local checks.\n${OMX_MODELS_END_MARKER}`);
      await writeFile(path, edited);
      const change = plan();
      assert.match(change.problem ?? '', /legacy/);
      assert.equal(planGuidanceChange(path, 'project', 'inspect').problem, change.problem);
      assert.equal(uninstallGuidance(change), edited);
      await assert.rejects(change.apply(before), /legacy/);
      assert.ok(await readFile(path, 'utf8') === edited);
    }
  }
});

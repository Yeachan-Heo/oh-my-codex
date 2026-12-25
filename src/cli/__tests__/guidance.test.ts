import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  removeTeamWorkerInstructionsFile,
  writeTeamWorkerInstructionsFile,
  writeWorkerRoleInstructionsFile,
} from '../../team/worker-bootstrap.js';
import { sessionLaunchContextPath, writeSessionLaunchContext } from '../../hooks/session-context.js';
import { OMX_MODELS_END_MARKER, OMX_MODELS_START_MARKER } from '../../utils/agents-model-table.js';
import {
  addGeneratedAgentsMarker,
  agentsGuidanceRecordPath,
  agentsUserPolicySourcePath,
  OMX_MANAGED_AGENTS_END_MARKER,
  OMX_MANAGED_AGENTS_START_MARKER,
  OMX_USER_POLICY_END_MARKER,
  OMX_USER_POLICY_PROJECTION_END_MARKER,
  OMX_USER_POLICY_PROJECTION_START_MARKER,
  OMX_USER_POLICY_START_MARKER,
  managedAgentsDigest,
  serializeAgentsGuidanceRecord,
  upsertManagedAgentsBlock,
} from '../../utils/agents-md.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const workerArgs = ['--profile', 'worker', '--team', 'example', '--worker', 'worker-1', '--json'];

function isolatedEnv(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('OMX_') || key.startsWith('CODEX_')) delete env[key];
  }
  return {
    ...env,
    HOME: join(root, 'home'),
    USERPROFILE: join(root, 'home'),
    CODEX_HOME: join(root, 'home', '.codex'),
    OMX_AUTO_UPDATE: '0',
  };
}

function inspect(root: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, [join(repoRoot, 'dist', 'cli', 'omx.js'), 'guidance', 'inspect', ...args], {
    cwd: join(root, 'project'),
    env: { ...isolatedEnv(root), ...env },
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.notEqual(result.status, null);
  return result;
}

async function fixture(): Promise<string> {
  // The inspector rejects symlinked ancestors, including a temp directory alias.
  const root = await mkdtemp(join(await realpath(tmpdir()), 'omx-guidance-private-account-'));
  await mkdir(join(root, 'home', '.codex'), { recursive: true });
  await mkdir(join(root, 'project'));
  return root;
}

// Capture directories and link identities too, without following inspection targets.
async function snapshot(root: string, dir = root): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  for (const name of (await readdir(dir)).sort()) {
    const path = join(dir, name);
    const info = await lstat(path);
    const key = relative(root, path);
    result[key] = {
      mode: info.mode,
      mtimeMs: info.mtimeMs,
      content: info.isSymbolicLink() ? await readlink(path)
        : info.isDirectory() ? null : (await readFile(path)).toString('base64'),
    };
    if (info.isDirectory()) Object.assign(result, await snapshot(root, path));
  }
  return result;
}

async function withEnv(
  updates: Record<string, string | undefined>,
  run: () => Promise<void>,
): Promise<void> {
  const saved = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(updates)) {
    saved.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function compose(root: string): Promise<Buffer> {
  const saved = process.env.CODEX_HOME;
  process.env.CODEX_HOME = join(root, 'home', '.codex');
  try {
    const path = await writeTeamWorkerInstructionsFile('example', join(root, 'project'), 'WORKER_RULE');
    return await readFile(path);
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = saved;
  }
}

function assertPrivate(output: string, secrets: string[]): void {
  for (const secret of secrets) assert.ok(!output.includes(secret), `output leaked a private fixture value`);
}

describe('omx guidance inspect CLI', () => {
  it('measures the real #4521 worker artifact and identifies repeated managed bytes', async () => {
    const root = await fixture();
    try {
      const generated = addGeneratedAgentsMarker(await readFile(join(repoRoot, 'templates', 'AGENTS.md'), 'utf8'));
      await writeFile(join(root, 'home', '.codex', 'AGENTS.md'), upsertManagedAgentsBlock('USER_RULE', generated));
      await writeFile(join(root, 'project', 'AGENTS.md'), upsertManagedAgentsBlock('PROJECT_RULE', generated));
      const output = await compose(root);
      const heading = '# oh-my-codex - Intelligent Multi-Agent Orchestration';
      assert.equal(output.toString().split(heading).length - 1, 2);
      assert.ok(output.indexOf('USER_RULE') < output.indexOf('PROJECT_RULE'));
      assert.ok(output.indexOf('PROJECT_RULE') < output.indexOf('WORKER_RULE'));
      const before = await snapshot(root);
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.schemaVersion, 1);
      assert.equal(report.profile, 'worker');
      assert.equal(report.mode, 'observed-files');
      assert.equal(report.totals.generatedFileBytes, output.byteLength);
      assert.equal(report.sources.at(-1).managedCopies, 2);
      assert.equal(report.sources.at(-1).ownership, 'omx-managed-block');
      const firstCopy = output.subarray(output.indexOf('USER_RULE') + 'USER_RULE'.length, output.indexOf('PROJECT_RULE'));
      assert.equal(report.totals.repeatedComponentBytes, Buffer.byteLength(firstCopy.toString().trim()));
      assert.equal(report.totals.observedInputTokens, null);
      assert.ok(Array.isArray(report.sources));
      assertPrivate(result.stdout + result.stderr, [root, 'USER_RULE', 'PROJECT_RULE', 'WORKER_RULE', heading]);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('snapshots per-source scope and UTF-8 byte counts in text and JSON without writes', async () => {
    const root = await fixture();
    try {
      const userContent = 'PRIVATE_USER_CONTENT_α\n';
      const projectContent = 'PRIVATE_PROJECT_CONTENT_β\n';
      await writeFile(join(root, 'home', '.codex', 'AGENTS.md'), userContent);
      await writeFile(join(root, 'project', 'AGENTS.md'), projectContent);
      const userBytes = Buffer.byteLength(userContent);
      const projectBytes = Buffer.byteLength(projectContent);
      const before = await snapshot(root);
      const json = inspect(root, ['--json']);
      const text = inspect(root, []);
      assert.equal(json.status, 0, json.stderr);
      assert.equal(text.status, 0, text.stderr);
      assert.deepEqual(JSON.parse(json.stdout), {
        schemaVersion: 1,
        profile: 'main',
        mode: 'observed-files',
        setup: { scope: 'unknown', installMode: 'unknown', teamMode: 'unknown' },
        sources: [
          {
            id: 'user-override', scope: 'user', channel: 'native-discovery',
            decision: 'missing', reasonCode: 'absent', inputBytes: null,
            contributedBytes: null, managedCopies: null, ownership: null, ownershipRecord: null,
          },
          {
            id: 'user', scope: 'user', channel: 'native-discovery',
            decision: 'observed', reasonCode: 'opaque', inputBytes: userBytes,
            contributedBytes: null, managedCopies: 0, ownership: 'user-owned', ownershipRecord: 'missing',
          },
          {
            id: 'project-override', scope: 'project', channel: 'native-discovery',
            decision: 'missing', reasonCode: 'absent', inputBytes: null,
            contributedBytes: null, managedCopies: null, ownership: null, ownershipRecord: null,
          },
          {
            id: 'project', scope: 'project', channel: 'native-discovery',
            decision: 'observed', reasonCode: 'opaque', inputBytes: projectBytes,
            contributedBytes: null, managedCopies: 0, ownership: 'user-owned', ownershipRecord: 'missing',
          },
        ],
        totals: {
          includedComponentBytes: null, repeatedComponentBytes: null, generatedFileBytes: null,
          overlayBytes: null, assemblySeparatorBytes: null, nativeDiscoveryBytes: null,
          observedInputTokens: null,
        },
        cliSelection: 'unknown',
        modelConsumption: 'unknown',
        findings: [],
      });
      assert.deepEqual(text.stdout.split('\n'), [
        'main (observed-files) | setup: unknown, unknown, team unknown',
        'Source\tScope\tChannel\tBytes\tManaged copies\tOwnership\tRecord\tDecision\tReason',
        'user-override\tuser\tnative-discovery\tunknown\tunknown\tunknown\tunknown\tmissing\tabsent',
        `user\tuser\tnative-discovery\t${userBytes}\t0\tuser-owned\tmissing\tobserved\topaque`,
        'project-override\tproject\tnative-discovery\tunknown\tunknown\tunknown\tunknown\tmissing\tabsent',
        `project\tproject\tnative-discovery\t${projectBytes}\t0\tuser-owned\tmissing\tobserved\topaque`,
        'Generated file bytes: unknown',
        'Repeated component bytes: unknown',
        'Included component bytes: unknown',
        'Assembly separator bytes: unknown',
        'Native discovery bytes: unknown',
        'Overlay bytes: unknown',
        'Observed input tokens: unknown',
        'CLI selection: unknown | Model consumption: unknown',
        '',
      ]);
      assertPrivate(json.stdout + json.stderr + text.stdout + text.stderr, [
        root, 'PRIVATE_USER_CONTENT', 'PRIVATE_PROJECT_CONTENT',
      ]);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('shows ownership and ownership baseline state in text and JSON', async () => {
    const root = await fixture();
    try {
      const agentsPath = join(root, 'project', 'AGENTS.md');
      const content = upsertManagedAgentsBlock('# Local wrapper\n', 'Managed rule\n');
      await writeFile(agentsPath, content);
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      const record = serializeAgentsGuidanceRecord(content, 'project');
      assert.ok(record);
      await mkdir(dirname(recordPath), { recursive: true });
      await writeFile(recordPath, record);
      const before = await snapshot(root);

      const validJson = inspect(root, ['--scope', 'project', '--json']);
      const validText = inspect(root, ['--scope', 'project']);
      assert.equal(validJson.status, 0, validJson.stderr);
      assert.equal(validText.status, 0, validText.stderr);
      const validSource = JSON.parse(validJson.stdout).sources.find(
        (source: { id: string }) => source.id === 'project',
      );
      assert.equal(validSource.ownership, 'omx-managed-block');
      assert.equal(validSource.ownershipRecord, 'valid');
      const validLines = validText.stdout.split('\n');
      assert.equal(
        validLines[1],
        'Source\tScope\tChannel\tBytes\tManaged copies\tOwnership\tRecord\tDecision\tReason',
      );
      const validRow = validLines.find((line) => line.startsWith('project\t'));
      assert.ok(validRow);
      assert.deepEqual(validRow.split('\t').slice(5, 7), ['omx-managed-block', 'valid']);
      assert.deepEqual(await snapshot(root), before);

      await rm(recordPath);
      const afterRemoval = await snapshot(root);
      const missingJson = inspect(root, ['--scope', 'project', '--json']);
      const missingText = inspect(root, ['--scope', 'project']);
      assert.equal(missingJson.status, 0, missingJson.stderr);
      assert.equal(missingText.status, 0, missingText.stderr);
      const missingSource = JSON.parse(missingJson.stdout).sources.find(
        (source: { id: string }) => source.id === 'project',
      );
      assert.equal(missingSource.ownershipRecord, 'missing');
      const missingRow = missingText.stdout.split('\n').find((line) => line.startsWith('project\t'));
      assert.ok(missingRow);
      assert.notEqual(missingRow, validRow);
      assert.deepEqual(missingRow.split('\t').slice(5, 7), ['omx-managed-block', 'missing']);
      assert.deepEqual(await snapshot(root), afterRemoval);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores fenced marker examples but compares original bytes inside live regions', async () => {
    const root = await fixture();
    try {
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      const block = (value: string) => [
        OMX_MANAGED_AGENTS_START_MARKER, '~~~', OMX_USER_POLICY_START_MARKER, value, '~~~',
        OMX_MANAGED_AGENTS_END_MARKER,
      ].join('\r\n');
      const live = block('PRIVATE_α');
      const example = [OMX_MANAGED_AGENTS_START_MARKER, 'example', OMX_MANAGED_AGENTS_END_MARKER].join('\n');
      const text = ['```md', example, '```', live, block('PRIVATE_β'), live].join('\n');
      await writeFile(join(team, 'worker-agents.md'), text);
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.sources.at(-1).managedCopies, 3);
      assert.equal(report.totals.repeatedComponentBytes, Buffer.byteLength(live));
      assert.equal(report.totals.generatedFileBytes, Buffer.byteLength(text));
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('counts live managed blocks following a triple-backtick inline code span', async () => {
    const root = await fixture();
    try {
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      const live = [OMX_MANAGED_AGENTS_START_MARKER, 'α', OMX_MANAGED_AGENTS_END_MARKER].join('\n');
      await writeFile(join(team, 'worker-agents.md'), ['```inline code```', '', live, live].join('\n'));
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.sources.at(-1).managedCopies, 2);
      assert.equal(report.totals.repeatedComponentBytes, Buffer.byteLength(live));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('recognizes opening fences after a UTF-8 BOM and across CR-only lines', async () => {
    const root = await fixture();
    try {
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      const live = [OMX_MANAGED_AGENTS_START_MARKER, 'α', OMX_MANAGED_AGENTS_END_MARKER].join('\r');
      for (const [prefix, newline] of [['\uFEFF', '\n'], ['', '\r']]) {
        const text = [prefix + '```md', OMX_USER_POLICY_START_MARKER, '```', live, live].join(newline);
        await writeFile(join(team, 'worker-agents.md'), text);
        const result = inspect(root, workerArgs);
        assert.equal(result.status, 0, result.stderr);
        const report = JSON.parse(result.stdout);
        assert.equal(report.sources.at(-1).managedCopies, 2);
        assert.equal(report.totals.repeatedComponentBytes, Buffer.byteLength(live));
        assert.equal(report.totals.generatedFileBytes, Buffer.byteLength(text));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not equate distinct model tables or arbitrary repeated user prose', async () => {
    const root = await fixture();
    try {
      const template = await readFile(join(repoRoot, 'templates', 'AGENTS.md'), 'utf8');
      const sharedProse = 'PRIVATE_INTENTIONAL_REPEATED_USER_RULE';
      for (const [directory, model] of [
        [join(root, 'home', '.codex'), 'private-user-model'],
        [join(root, 'project'), 'private-project-model'],
      ]) {
        assert.ok(template.includes('<!-- Auto-generated by omx setup -->'));
        const generated = addGeneratedAgentsMarker(template.replace(
          '<!-- Auto-generated by omx setup -->',
          `<!-- Auto-generated by omx setup -->\n| Model | ${model} |`,
        ));
        await writeFile(join(directory, 'AGENTS.md'), upsertManagedAgentsBlock(sharedProse, generated));
      }
      const output = await compose(root);
      const before = await snapshot(root);
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.totals.generatedFileBytes, output.byteLength);
      assert.equal(report.totals.repeatedComponentBytes, 0);
      assertPrivate(result.stdout + result.stderr, [root, sharedProse, 'private-user-model', 'private-project-model']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports a complete policy alongside an orphaned policy marker', async () => {
    const root = await fixture();
    try {
      const path = join(root, 'project', 'AGENTS.md');
      const policy = [OMX_USER_POLICY_START_MARKER, 'PRIVATE_POLICY', OMX_USER_POLICY_END_MARKER];
      for (const [lines, present] of [
        [[...policy, OMX_USER_POLICY_START_MARKER], true],
        [[OMX_USER_POLICY_END_MARKER, ...policy], true],
        [[OMX_USER_POLICY_END_MARKER, OMX_USER_POLICY_START_MARKER], false],
        [[OMX_USER_POLICY_END_MARKER, '```md', ...policy, '```'], false],
      ] as const) {
        await writeFile(path, lines.join('\n'));
        const before = await snapshot(root);
        const result = inspect(root, ['--scope', 'project', '--json']);
        assert.equal(result.status, 0, result.stderr);
        assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_POLICY']);
        const report = JSON.parse(result.stdout);
        const codes = report.findings.map((finding: { code: string }) => finding.code);
        assert.ok(codes.includes('ambiguous-policy'));
        assert.equal(codes.includes('policy-present'), present);
        assert.equal(report.sources.find((s: { id: string }) => s.id === 'project').managedCopies, null);
        assert.deepEqual(await snapshot(root), before);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports multiple project managed regions even with an incomplete policy', async () => {
    const root = await fixture();
    try {
      const block = [OMX_MANAGED_AGENTS_START_MARKER, 'PRIVATE_RULE', OMX_MANAGED_AGENTS_END_MARKER].join('\n');
      await writeFile(join(root, 'project', 'AGENTS.md'), [
        block, block, OMX_USER_POLICY_START_MARKER, 'PRIVATE_POLICY',
      ].join('\n'));
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      const warnings = report.findings.filter((f: { severity: string }) => f.severity === 'warning');
      assert.deepEqual(warnings.map((f: { code: string }) => f.code).sort(), ['ambiguous-agents', 'ambiguous-policy']);
      assert.equal(report.sources.at(-1).managedCopies, null);
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_RULE', 'PRIVATE_POLICY']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns when a policy crosses a project managed boundary', async () => {
    const root = await fixture();
    try {
      await writeFile(join(root, 'project', 'AGENTS.md'), [
        OMX_MANAGED_AGENTS_START_MARKER, OMX_USER_POLICY_START_MARKER, 'PRIVATE_POLICY',
        OMX_MANAGED_AGENTS_END_MARKER, OMX_USER_POLICY_END_MARKER,
      ].join('\n'));
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project']);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes('warning: ambiguous-policy (project)'));
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_POLICY']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns when worker model and policy boundaries cross inside a managed block', async () => {
    const root = await fixture();
    try {
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      const text = [
        OMX_MANAGED_AGENTS_START_MARKER, OMX_MODELS_START_MARKER,
        OMX_USER_POLICY_START_MARKER, 'PRIVATE_POLICY', OMX_MODELS_END_MARKER,
        OMX_USER_POLICY_END_MARKER, OMX_MANAGED_AGENTS_END_MARKER,
      ].join('\n');
      await writeFile(join(team, 'worker-agents.md'), text);
      const before = await snapshot(root);
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.totals.generatedFileBytes, Buffer.byteLength(text));
      assert.equal(report.totals.repeatedComponentBytes, null);
      assert.equal(report.sources.at(-1).managedCopies, null);
      assert.deepEqual(report.findings.map((f: { code: string }) => f.code),
        ['ambiguous-models', 'ambiguous-policy', 'policy-present']);
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_POLICY']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('withholds managed counts and duplicate bytes on malformed external policy projection', async () => {
    const root = await fixture();
    try {
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      const block = [OMX_MANAGED_AGENTS_START_MARKER, 'PRIVATE_RULE', OMX_MANAGED_AGENTS_END_MARKER].join('\n');
      const text = [block, block, OMX_USER_POLICY_PROJECTION_START_MARKER, 'PRIVATE_PROJECTION'].join('\n');
      await writeFile(join(team, 'worker-agents.md'), text);
      const before = await snapshot(root);
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      const source = report.sources.at(-1);
      assert.equal(source.ownership, 'malformed');
      assert.equal(source.managedCopies, null);
      assert.equal(report.totals.repeatedComponentBytes, null);
      assert.deepEqual(report.findings.map((finding: { code: string }) => finding.code), ['ambiguous-projection']);
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_RULE', 'PRIVATE_PROJECTION']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('withholds repeated bytes when distinct worker model tables span managed boundaries', async () => {
    const root = await fixture();
    try {
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      const text = ['PRIVATE_MODEL_A', 'PRIVATE_MODEL_B'].map(model => [
        OMX_MANAGED_AGENTS_START_MARKER, 'core', OMX_MODELS_START_MARKER,
        OMX_MANAGED_AGENTS_END_MARKER, model, OMX_MODELS_END_MARKER,
      ].join('\n')).join('\n');
      await writeFile(join(team, 'worker-agents.md'), text);
      const before = await snapshot(root);
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.totals.generatedFileBytes, Buffer.byteLength(text));
      assert.equal(report.totals.repeatedComponentBytes, null);
      assert.deepEqual(report.findings.map((f: { code: string }) => f.code), ['ambiguous-models']);
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_MODEL']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('flags multiple complete model table regions in non-worker guidance', async () => {
    const root = await fixture();
    try {
      const project = join(root, 'project', 'AGENTS.md');
      const table = (model: string) => [
        OMX_MODELS_START_MARKER, `| Model | ${model} |`, OMX_MODELS_END_MARKER,
      ].join('\n');
      const cases = [
        [
          OMX_MANAGED_AGENTS_START_MARKER,
          table('PRIVATE_MODEL_A'),
          table('PRIVATE_MODEL_B'),
          OMX_MANAGED_AGENTS_END_MARKER,
        ].join('\n'),
        [table('PRIVATE_MODEL_A'), table('PRIVATE_MODEL_B')].join('\n'),
      ];
      for (const text of cases) {
        await writeFile(project, text);
        const before = await snapshot(root);
        const json = inspect(root, ['--scope', 'project', '--json']);
        const rendered = inspect(root, ['--scope', 'project']);
        assert.equal(json.status, 0, json.stderr);
        assert.equal(rendered.status, 0, rendered.stderr);
        const report = JSON.parse(json.stdout);
        assert.deepEqual(report.findings, [{
          code: 'ambiguous-models',
          severity: 'warning',
          sourceIds: ['project'],
          nextStep: 'Check for multiple model tables before refreshing.',
        }]);
        assert.equal(report.sources.find((s: { id: string }) => s.id === 'project').managedCopies, null);
        assert.ok(rendered.stdout.includes(
          'warning: ambiguous-models (project) Check for multiple model tables before refreshing.'));
        assertPrivate(json.stdout + json.stderr + rendered.stdout + rendered.stderr, [root, 'PRIVATE_MODEL']);
        assert.deepEqual(await snapshot(root), before);
      }
      await writeFile(project, [
        OMX_MANAGED_AGENTS_START_MARKER, table('PRIVATE_MODEL_A'), OMX_MANAGED_AGENTS_END_MARKER,
      ].join('\n'));
      const single = JSON.parse(inspect(root, ['--scope', 'project', '--json']).stdout);
      assert.deepEqual(
        single.findings.map((finding: { code: string }) => finding.code),
        ['legacy-guidance-unverified'],
      );
      assert.equal(single.sources.find((s: { id: string }) => s.id === 'project').managedCopies, 1);
      const team = join(root, 'project', '.omx', 'state', 'team', 'example');
      await mkdir(team, { recursive: true });
      await writeFile(join(team, 'worker-agents.md'), [
        OMX_MANAGED_AGENTS_START_MARKER, table('PRIVATE_MODEL_A'), OMX_MANAGED_AGENTS_END_MARKER,
        OMX_MANAGED_AGENTS_START_MARKER, table('PRIVATE_MODEL_B'), OMX_MANAGED_AGENTS_END_MARKER,
      ].join('\n'));
      const worker = JSON.parse(inspect(root, workerArgs).stdout);
      assert.equal(worker.totals.repeatedComponentBytes, 0);
      assert.ok(!worker.findings.some((finding: { code: string }) => finding.code === 'ambiguous-models'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports ambiguous markers and policy without leaking private content or repairing files', async () => {
    const root = await fixture();
    try {
      const policy = 'PRIVATE_POLICY_秘密_do_not_publish';
      const malformed = 'PRIVATE_MALFORMED_GUIDANCE';
      await writeFile(join(root, 'home', '.codex', 'AGENTS.md'), [
        OMX_USER_POLICY_START_MARKER, policy, OMX_USER_POLICY_END_MARKER,
      ].join('\n'));
      await writeFile(join(root, 'project', 'AGENTS.md'), [
        OMX_MANAGED_AGENTS_START_MARKER, malformed, OMX_MANAGED_AGENTS_START_MARKER,
      ].join('\n'));
      const before = await snapshot(root);
      for (const args of [['--json'], []]) {
        const first = inspect(root, args);
        const second = inspect(root, args);
        assert.equal(first.status, 0, first.stderr);
        assert.equal(second.status, 0, second.stderr);
        assert.equal(first.stdout, second.stdout);
        assert.equal(first.stderr, second.stderr);
        assertPrivate(first.stdout + first.stderr, [root, policy, malformed]);
        if (args.includes('--json')) {
          const report = JSON.parse(first.stdout);
          const codes = report.findings.map((finding: { code: string }) => finding.code);
          assert.ok(codes.includes('ambiguous-agents'));
          assert.ok(codes.includes('policy-present'));
          assert.equal(report.totals.observedInputTokens, null);
        }
        assert.deepEqual(await snapshot(root), before);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('identifies the unmatched AGENTS delimiter without exposing or repairing guidance', async () => {
    const root = await fixture();
    try {
      const secret = 'PRIVATE_DAMAGED_BLOCK';
      await writeFile(join(root, 'project', 'AGENTS.md'), `${OMX_MANAGED_AGENTS_START_MARKER}\n${secret}`);
      await writeFile(join(root, 'home', '.codex', 'AGENTS.md'), `${secret}\n${OMX_MANAGED_AGENTS_END_MARKER}`);
      const before = await snapshot(root);
      const json = inspect(root, ['--json']);
      const text = inspect(root, []);
      assert.equal(json.status, 0);
      assert.equal(text.status, 0);
      assertPrivate(json.stdout + json.stderr + text.stdout + text.stderr, [root, secret]);
      const warnings = JSON.parse(json.stdout).findings.filter(
        (finding: { code: string }) => finding.code === 'ambiguous-agents');
      assert.equal(warnings.length, 2);
      for (const [index, origin, delimiter] of [[0, 'user', 'end'], [1, 'project', 'start']] as const) {
        assert.deepEqual(warnings[index].sourceIds, [origin]);
        assert.ok(warnings[index].nextStep.includes(`unmatched OMX:AGENTS ${delimiter}`));
        assert.ok(text.stdout.includes(warnings[index].nextStep));
      }
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a symlinked guidance source with a nonzero exit and leaves the target untouched', async () => {
    const root = await fixture();
    try {
      const target = join(root, 'private-symlink-target');
      await writeFile(target, 'PRIVATE_SYMLINK_CONTENT');
      await symlink(target, join(root, 'project', 'AGENTS.md'));
      const before = await snapshot(root);
      const first = inspect(root, ['--json']);
      const second = inspect(root, ['--json']);
      assert.notEqual(first.status, 0);
      assert.equal(second.status, first.status);
      assert.equal(first.stdout, second.stdout);
      assert.equal(first.stderr, second.stderr);
      assertPrivate(first.stdout + first.stderr, [root, target, 'PRIVATE_SYMLINK_CONTENT']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports unknown for inherited scope names while recognizing legacy setup scopes', async () => {
    const root = await fixture();
    try {
      const state = join(root, 'project', '.omx');
      await mkdir(state);
      for (const [scope, expected] of [['project-local', 'project'], ['constructor', 'unknown'], ['__proto__', 'unknown']]) {
        await writeFile(join(state, 'setup-scope.json'), JSON.stringify({ scope, teamMode: 'disabled' }));
        const result = inspect(root, ['--json']);
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(JSON.parse(result.stdout).setup, { scope: expected, installMode: 'unknown', teamMode: 'disabled' });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns without failing when setup preferences contain invalid JSON', async () => {
    const root = await fixture();
    try {
      const state = join(root, 'project', '.omx');
      await mkdir(state);
      await writeFile(join(state, 'setup-scope.json'), '{"scope":"project","private":"PRIVATE_SETUP_BODY"');
      const before = await snapshot(root);
      const json = inspect(root, ['--scope', 'project', '--json']);
      const text = inspect(root, ['--scope', 'project']);
      assert.equal(json.status, 0, json.stderr);
      assert.equal(text.status, 0, text.stderr);
      assertPrivate(json.stdout + json.stderr + text.stdout + text.stderr, [root, 'PRIVATE_SETUP_BODY']);
      const report = JSON.parse(json.stdout);
      assert.deepEqual(report.setup, { scope: 'unknown', installMode: 'unknown', teamMode: 'unknown' });
      assert.deepEqual(report.findings, [{
        code: 'setup-invalid',
        severity: 'warning',
        sourceIds: ['setup'],
        nextStep: 'Review or remove .omx/setup-scope.json; setup preferences could not be parsed.',
      }]);
      assert.ok(text.stdout.includes(
        'warning: setup-invalid (setup) Review or remove .omx/setup-scope.json; setup preferences could not be parsed.'));
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns when setup preferences are valid JSON but not an object', async () => {
    const root = await fixture();
    try {
      const state = join(root, 'project', '.omx');
      await mkdir(state);
      for (const raw of ['[]', '"project"', '42', 'true']) {
        await writeFile(join(state, 'setup-scope.json'), raw);
        const before = await snapshot(root);
        const json = inspect(root, ['--scope', 'project', '--json']);
        const text = inspect(root, ['--scope', 'project']);
        assert.equal(json.status, 0, json.stderr);
        assert.equal(text.status, 0, text.stderr);
        const report = JSON.parse(json.stdout);
        assert.deepEqual(report.setup, { scope: 'unknown', installMode: 'unknown', teamMode: 'unknown' });
        assert.deepEqual(report.findings, [{
          code: 'setup-invalid',
          severity: 'warning',
          sourceIds: ['setup'],
          nextStep: 'Review or remove .omx/setup-scope.json; setup preferences could not be parsed.',
        }]);
        assert.ok(text.stdout.includes(
          'warning: setup-invalid (setup) Review or remove .omx/setup-scope.json; setup preferences could not be parsed.'));
        assert.deepEqual(await snapshot(root), before);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('distinguishes local session launch-context cleanup and no longer treats the legacy env override as active', async () => {
    const root = await fixture();
    try {
      const project = join(root, 'project');
      const dir = join(project, '.omx', 'state', 'sessions', 'private-session');
      await mkdir(dir, { recursive: true });
      await writeFile(join(project, '.omx', 'setup-scope.json'), JSON.stringify({
        scope: 'user', teamMode: 'disabled', installMode: 'plugin', extra: 'private-setting',
      }));
      await writeFile(join(project, 'AGENTS.md'), 'private-base');
      await writeFile(join(project, 'AGENTS.override.md'), 'private-override');
      await writeSessionLaunchContext(project, 'private-session', {
        version: 1,
        launchAppendix: '秘密',
      });
      const artifactBytes = Buffer.byteLength(await readFile(sessionLaunchContextPath(project, 'private-session'), 'utf8'));
      const args = ['--profile', 'native-child', '--session', 'private-session', '--scope', 'project', '--json'];
      const before = await snapshot(root);
      const result = inspect(root, args, { OMX_MODEL_INSTRUCTIONS_FILE: 'private-path' });
      assert.equal(result.status, 0, result.stderr);
      assertPrivate(result.stdout, ['private-', '秘密', root]);
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.setup, { scope: 'user', teamMode: 'disabled', installMode: 'plugin' });
      assert.deepEqual(report.sources.map((s: { decision: string }) => s.decision), ['observed', 'shadowed', 'observed']);
      assert.equal(report.totals.overlayBytes, artifactBytes);
      assert.equal(report.totals.generatedFileBytes, artifactBytes);
      assert.ok(!report.findings.some((finding: { code: string }) => finding.code === 'instruction-override'));
      const text = inspect(root, args.slice(0, -1), { OMX_MODEL_INSTRUCTIONS_FILE: 'private-path' });
      assert.equal(text.status, 0, text.stderr);
      assertPrivate(text.stdout, ['private-', '秘密', root]);
      assert.deepEqual(text.stdout.split('\n').slice(5, 12), [
        `Generated file bytes: ${artifactBytes}`,
        'Repeated component bytes: unknown',
        'Included component bytes: unknown',
        'Assembly separator bytes: unknown',
        'Native discovery bytes: unknown',
        `Overlay bytes: ${artifactBytes}`,
        'Observed input tokens: unknown',
      ]);
      assert.deepEqual(await snapshot(root), before);
      await rm(dir, { recursive: true });
      const cleaned = JSON.parse(inspect(root, args).stdout);
      assert.equal(cleaned.totals.generatedFileBytes, null);
      assert.equal(cleaned.findings[0].code, 'artifact-absent');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('flags an active Team worker instruction override without opening its target', async () => {
    const root = await fixture();
    try {
      const privateTarget = join(root, 'PRIVATE_OVERRIDE_TARGET.md');
      const before = await snapshot(root);
      const result = inspect(root, workerArgs, { OMX_MODEL_INSTRUCTIONS_FILE: privateTarget });
      assert.equal(result.status, 0, result.stderr);
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_OVERRIDE_TARGET']);
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.findings.find((finding: { code: string }) => finding.code === 'instruction-override'), {
        code: 'instruction-override',
        severity: 'warning',
        sourceIds: ['environment'],
        nextStep: 'Check the explicit instruction override locally; its target was not inspected.',
      });
      const text = inspect(root, workerArgs.slice(0, -1), { OMX_MODEL_INSTRUCTIONS_FILE: privateTarget });
      assert.equal(text.status, 0, text.stderr);
      assert.ok(text.stdout.includes(
        'warning: instruction-override (environment) Check the explicit instruction override locally; its target was not inspected.'));
      assertPrivate(text.stdout + text.stderr, [root, 'PRIVATE_OVERRIDE_TARGET']);
      const inactive = inspect(root, workerArgs, {
        OMX_MODEL_INSTRUCTIONS_FILE: privateTarget,
        OMX_BYPASS_DEFAULT_SYSTEM_PROMPT: '0',
      });
      assert.equal(inactive.status, 0, inactive.stderr);
      assert.ok(!JSON.parse(inactive.stdout).findings.some(
        (finding: { code: string }) => finding.code === 'instruction-override'));
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('finds a session launch-context artifact under the configured OMX state root', async () => {
    const root = await fixture();
    try {
      const project = join(root, 'project');
      const stateRoot = join(root, 'state-root');
      await mkdir(stateRoot);
      const savedOmxRoot = process.env.OMX_ROOT;
      const savedStateRoot = process.env.OMX_STATE_ROOT;
      const savedTeamRoot = process.env.OMX_TEAM_STATE_ROOT;
      delete process.env.OMX_STATE_ROOT;
      delete process.env.OMX_TEAM_STATE_ROOT;
      process.env.OMX_ROOT = stateRoot;
      let artifactPath = '';
      try {
        artifactPath = await writeSessionLaunchContext(project, 'private-session', {
          version: 1,
          launchAppendix: 'PRIVATE_OVERLAY',
        });
      } finally {
        if (savedOmxRoot === undefined) delete process.env.OMX_ROOT;
        else process.env.OMX_ROOT = savedOmxRoot;
        if (savedStateRoot === undefined) delete process.env.OMX_STATE_ROOT;
        else process.env.OMX_STATE_ROOT = savedStateRoot;
        if (savedTeamRoot === undefined) delete process.env.OMX_TEAM_STATE_ROOT;
        else process.env.OMX_TEAM_STATE_ROOT = savedTeamRoot;
      }
      const before = await snapshot(root);
      const result = inspect(root, [
        '--profile', 'native-child', '--session', 'private-session', '--scope', 'project', '--json',
      ], { OMX_ROOT: stateRoot });
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      const session = report.sources.find((source: { id: string }) => source.id === 'session');
      assert.equal(session.decision, 'observed');
      const artifactBytes = Buffer.byteLength(await readFile(artifactPath, 'utf8'));
      assert.equal(report.totals.overlayBytes, artifactBytes);
      assert.equal(report.totals.generatedFileBytes, artifactBytes);
      assert.ok(!report.findings.some((finding: { code: string }) => finding.code === 'artifact-absent'));
      assertPrivate(result.stdout + result.stderr, [root, 'PRIVATE_OVERLAY', 'private-session']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('finds shared and role Team artifacts under the configured team state root', async () => {
    const root = await fixture();
    try {
      const project = join(root, 'project');
      const teamStateRoot = join(root, 'team-state');
      await mkdir(teamStateRoot);
      const teamEnv = {
        CODEX_HOME: join(root, 'home', '.codex'),
        OMX_TEAM_STATE_ROOT: teamStateRoot,
      };
      let sharedPath = '';
      let rolePath = '';
      await withEnv(teamEnv, async () => {
        sharedPath = await writeTeamWorkerInstructionsFile('example', project, 'PRIVATE_OVERLAY');
        rolePath = await writeWorkerRoleInstructionsFile(
          'example', 'worker-1', project, sharedPath, 'executor', 'PRIVATE_ROLE',
        );
      });
      assert.equal(sharedPath, join(teamStateRoot, 'team', 'example', 'worker-agents.md'));
      assert.equal(rolePath, join(teamStateRoot, 'team', 'example', 'workers', 'worker-1', 'AGENTS.md'));
      const before = await snapshot(root);
      const shared = inspect(root, ['--profile', 'worker', '--team', 'example', '--json'], {
        OMX_TEAM_STATE_ROOT: teamStateRoot,
      });
      const worktree = inspect(root, workerArgs, { OMX_TEAM_STATE_ROOT: teamStateRoot });
      assert.equal(shared.status, 0, shared.stderr);
      assert.equal(worktree.status, 0, worktree.stderr);
      const sharedReport = JSON.parse(shared.stdout);
      const worktreeReport = JSON.parse(worktree.stdout);
      assert.equal(sharedReport.sources.at(-1).id, 'shared');
      assert.equal(sharedReport.sources.at(-1).decision, 'observed');
      assert.equal(sharedReport.totals.generatedFileBytes, Buffer.byteLength(await readFile(sharedPath, 'utf8')));
      assert.equal(worktreeReport.sources.at(-1).id, 'worktree');
      assert.equal(worktreeReport.sources.at(-1).decision, 'observed');
      assert.equal(worktreeReport.totals.generatedFileBytes, Buffer.byteLength(await readFile(rolePath, 'utf8')));
      assertPrivate(shared.stdout + shared.stderr + worktree.stdout + worktree.stderr,
        [root, 'PRIVATE_OVERLAY', 'PRIVATE_ROLE']);
      assert.deepEqual(await snapshot(root), before);
      await withEnv(teamEnv, async () => {
        await removeTeamWorkerInstructionsFile('example', project);
      });
      await assert.rejects(readFile(sharedPath, 'utf8'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('selects a worktree artifact over the shared file without counting policy as duplicates', async () => {
    const root = await fixture();
    try {
      const state = join(root, 'project', '.omx');
      const dir = join(state, 'state', 'team', 'example', 'workers', 'worker-1');
      await mkdir(dir, { recursive: true });
      await writeFile(join(state, 'setup-scope.json'), JSON.stringify({
        scope: 'project', teamMode: 'enabled', installMode: 'legacy',
      }));
      await writeFile(join(dir, '..', '..', 'worker-agents.md'), 'private-shared');
      const block = upsertManagedAgentsBlock('', `${OMX_USER_POLICY_START_MARKER}private-policy${OMX_USER_POLICY_END_MARKER}`);
      await writeFile(join(dir, 'AGENTS.md'), block.repeat(2));
      const result = inspect(root, workerArgs);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.setup, { scope: 'project', teamMode: 'enabled', installMode: 'legacy' });
      assert.equal(report.sources.at(-1).id, 'worktree');
      assert.equal(report.totals.generatedFileBytes, Buffer.byteLength(block.repeat(2)));
      assert.equal(report.totals.repeatedComponentBytes, 0);
      assertPrivate(result.stdout, ['private-', root]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('treats legacy single-digest ownership records as valid baselines read-only', async () => {
    const root = await fixture();
    try {
      const agentsPath = join(root, 'project', 'AGENTS.md');
      const content = addGeneratedAgentsMarker([
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        'AGENTS.md is the top-level operating contract for the workspace.',
        '',
      ].join('\n'));
      await writeFile(agentsPath, content);
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      await mkdir(dirname(recordPath), { recursive: true });
      const digest = managedAgentsDigest(content);
      assert.ok(digest);
      await writeFile(recordPath, JSON.stringify({ version: 1, sha256: digest }) + '\n');

      const before = await snapshot(root);
      const report = JSON.parse(inspect(root, ['--scope', 'project', '--json']).stdout);
      const source = report.sources.find((entry: { id: string }) => entry.id === 'project');
      assert.equal(source.ownershipRecord, 'valid');
      assert.equal(
        report.findings.some((finding: { code: string }) => finding.code === 'ownership-record-invalid'),
        false,
      );
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('accepts maximum-length Team identifiers but rejects invalid names before artifact lookup', async () => {
    const root = await fixture();
    try {
      const team = 'a'.repeat(30);
      const worker = 'b'.repeat(64);
      const run = (name: string, member: string) =>
        inspect(root, ['--profile', 'worker', '--team', name, '--worker', member, '--json']);
      const valid = run(team, worker);
      assert.equal(valid.status, 0, valid.stderr);
      assert.equal(JSON.parse(valid.stdout).findings[0].code, 'artifact-absent');
      for (const [name, member] of [[team + 'a', worker], [team, worker + 'b'], ['private.team', worker], [team, 'Private_Worker']]) {
        const result = run(name, member);
        assert.equal(result.status, 1);
        assert.equal(result.stdout, '');
        assertPrivate(result.stderr, [name, member, root]);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects invalid and incomplete selectors without echoing their values or writing files', async () => {
    const root = await fixture();
    try {
      const privateValue = 'PRIVATE_SELECTOR_VALUE';
      const before = await snapshot(root);
      const invalid = [
        ['--session', 'a', '--session', 'b'],
        ['--session', `${privateValue}.invalid`],
        ['--session', 'a'.repeat(65)],
        ['--session='],
        ['--profile', privateValue],
        ['--scope', privateValue],
        ['--profile'],
        ['--scope'],
        ['--profile', 'worker'],
        ['--profile', 'worker', '--team', `../${privateValue}`, '--worker', 'worker-1'],
        ['--profile', 'worker', '--team', 'example', '--worker', `../${privateValue}`],
        ['--profile', 'worker', '--team', 'example', '--worker'],
        ['--unknown', privateValue],
      ];
      for (const args of invalid) {
        const result = inspect(root, [...args, '--json']);
        assert.notEqual(result.status, 0, `accepted invalid arguments: ${args[0]}`);
        assertPrivate(result.stdout + result.stderr, [root, privateValue]);
        assert.deepEqual(await snapshot(root), before);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores indented code marker examples when inspecting project guidance', async () => {
    const root = await fixture();
    try {
      const secret = 'PRIVATE_INDENTED_EXAMPLE';
      const text = [
        `    ${OMX_MANAGED_AGENTS_START_MARKER}`,
        `    ${secret}`,
        `    ${OMX_MANAGED_AGENTS_END_MARKER}`,
        '',
        '# Local notes',
      ].join('\n');
      await writeFile(join(root, 'project', 'AGENTS.md'), text);
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 0, result.stderr);
      assertPrivate(result.stdout + result.stderr, [root, secret]);
      const report = JSON.parse(result.stdout);
      const project = report.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(project.ownership, 'user-owned');
      assert.equal(project.managedCopies, 0);
      assert.deepEqual(report.findings, []);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores inline code marker examples when inspecting project guidance', async () => {
    const root = await fixture();
    try {
      const secret = 'PRIVATE_INLINE_EXAMPLE';
      const text = [
        `Literal markers: \`${OMX_MANAGED_AGENTS_START_MARKER}\` and \`${OMX_MANAGED_AGENTS_END_MARKER}\`.`,
        `Policy example: \`${OMX_USER_POLICY_START_MARKER}\` ${secret} \`${OMX_USER_POLICY_END_MARKER}\`.`,
        '',
        '# Local notes',
      ].join('\n');
      await writeFile(join(root, 'project', 'AGENTS.md'), text);
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 0, result.stderr);
      assertPrivate(result.stdout + result.stderr, [root, secret]);
      const report = JSON.parse(result.stdout);
      const project = report.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(project.ownership, 'user-owned');
      assert.equal(project.managedCopies, 0);
      assert.deepEqual(report.findings, []);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports shared ownership classification and versioned record status read-only', async () => {
    const root = await fixture();
    try {
      const agentsPath = join(root, 'project', 'AGENTS.md');
      const generated = addGeneratedAgentsMarker([
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        'AGENTS.md is the top-level operating contract for the workspace.',
        '',
      ].join('\n'));
      const content = upsertManagedAgentsBlock('# User wrapper\n', generated);
      await writeFile(agentsPath, content);
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      await mkdir(dirname(recordPath), { recursive: true });
      const baseline = serializeAgentsGuidanceRecord(content, 'project');
      assert.ok(baseline);
      await writeFile(recordPath, baseline);

      const before = await snapshot(root);
      const valid = JSON.parse(inspect(root, ['--scope', 'project', '--json']).stdout);
      const validSource = valid.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(validSource.ownership, 'omx-managed-block');
      assert.equal(validSource.ownershipRecord, 'valid');
      assert.deepEqual(valid.findings, []);
      assert.deepEqual(await snapshot(root), before);

      const edited = content.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited managed guidance',
      );
      await writeFile(agentsPath, edited);
      const beforeMismatch = await snapshot(root);
      const mismatch = JSON.parse(inspect(root, ['--scope', 'project', '--json']).stdout);
      const mismatchSource = mismatch.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(mismatchSource.ownershipRecord, 'mismatch');
      assert.ok(mismatch.findings.some((finding: { code: string }) => finding.code === 'ownership-record-mismatch'));
      assertPrivate(JSON.stringify(mismatch), ['locally edited managed guidance']);
      assert.deepEqual(await snapshot(root), beforeMismatch);

      const parsed = JSON.parse(baseline) as { schemaVersion: number };
      await writeFile(recordPath, JSON.stringify({ ...parsed, schemaVersion: 2 }) + '\n');
      const beforeInvalid = await snapshot(root);
      const invalid = JSON.parse(inspect(root, ['--scope', 'project', '--json']).stdout);
      const invalidSource = invalid.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(invalidSource.ownershipRecord, 'invalid');
      assert.ok(invalid.findings.some((finding: { code: string }) => finding.code === 'ownership-record-invalid'));
      assert.deepEqual(await snapshot(root), beforeInvalid);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports an ownership baseline written for another scope as a mismatch', async () => {
    const root = await fixture();
    try {
      const agentsPath = join(root, 'project', 'AGENTS.md');
      const generated = addGeneratedAgentsMarker([
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        'AGENTS.md is the top-level operating contract for the workspace.',
        '',
      ].join('\n'));
      const content = upsertManagedAgentsBlock('# User wrapper\n', generated);
      await writeFile(agentsPath, content);
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      await mkdir(dirname(recordPath), { recursive: true });
      const baseline = serializeAgentsGuidanceRecord(content, 'user');
      assert.ok(baseline);
      await writeFile(recordPath, baseline);

      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        sources: Array<{ id: string; ownershipRecord: string | null }>;
        findings: Array<{ code: string; sourceIds: string[] }>;
      };
      const source = report.sources.find((entry) => entry.id === 'project');
      assert.equal(source?.ownershipRecord, 'scope-mismatch');
      assert.ok(report.findings.some((finding) =>
        finding.code === 'ownership-record-scope-mismatch' && finding.sourceIds.includes('project')));
      assertPrivate(result.stdout + result.stderr, [root, 'User wrapper']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports ownership record and legacy edit diagnostics for Team worker inputs', async () => {
    const root = await fixture();
    try {
      const agentsPath = join(root, 'project', 'AGENTS.md');
      const generated = addGeneratedAgentsMarker([
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        'AGENTS.md is the top-level operating contract for the workspace.',
        '',
      ].join('\n'));
      const content = upsertManagedAgentsBlock('# User wrapper\n', generated);
      await writeFile(agentsPath, content);
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      await mkdir(dirname(recordPath), { recursive: true });
      const baseline = serializeAgentsGuidanceRecord(content, 'project');
      assert.ok(baseline);
      await writeFile(recordPath, baseline);
      const edited = content.replace(
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        '# locally edited worker input',
      );
      await writeFile(agentsPath, edited);

      const beforeMismatch = await snapshot(root);
      const mismatch = inspect(root, workerArgs);
      assert.equal(mismatch.status, 0, mismatch.stderr);
      const mismatchReport = JSON.parse(mismatch.stdout);
      const mismatchSource = mismatchReport.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(mismatchSource.ownershipRecord, 'mismatch');
      assert.ok(mismatchReport.findings.some((finding: { code: string; sourceIds: string[] }) =>
        finding.code === 'ownership-record-mismatch' && finding.sourceIds.includes('project')));
      assertPrivate(mismatch.stdout + mismatch.stderr, [root, 'locally edited worker input']);
      assert.deepEqual(await snapshot(root), beforeMismatch);

      await rm(recordPath, { force: true });
      const beforeLegacy = await snapshot(root);
      const legacy = inspect(root, workerArgs);
      assert.equal(legacy.status, 0, legacy.stderr);
      const legacyReport = JSON.parse(legacy.stdout);
      const legacySource = legacyReport.sources.find((source: { id: string }) => source.id === 'project');
      assert.equal(legacySource.ownershipRecord, 'missing');
      assert.ok(legacyReport.findings.some((finding: { code: string; sourceIds: string[] }) =>
        finding.code === 'legacy-guidance-unverified' && finding.sourceIds.includes('project')));
      assertPrivate(legacy.stdout + legacy.stderr, [root, 'locally edited worker input']);
      assert.deepEqual(await snapshot(root), beforeLegacy);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns when a baseline-less external policy projection does not match its source', async () => {
    const root = await fixture();
    try {
      const codexHome = join(root, 'home', '.codex');
      const sourcePath = agentsUserPolicySourcePath(codexHome);
      await mkdir(dirname(sourcePath), { recursive: true });
      const sourceRule = 'Private external rule from source.';
      await writeFile(sourcePath, `${sourceRule}\n`);
      const generated = addGeneratedAgentsMarker([
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        'AGENTS.md is the top-level operating contract for the workspace.',
        '',
      ].join('\n'));
      const projected = `${generated}\n${OMX_USER_POLICY_PROJECTION_START_MARKER}\n${sourceRule}\n${OMX_USER_POLICY_PROJECTION_END_MARKER}\n`;
      const agentsPath = join(codexHome, 'AGENTS.md');
      await writeFile(agentsPath, projected);

      const matching = inspect(root, ['--scope', 'user', '--json']);
      assert.equal(matching.status, 0, matching.stderr);
      const matchingReport = JSON.parse(matching.stdout) as {
        findings: Array<{ code: string }>;
      };
      assert.ok(!matchingReport.findings.some((finding) => finding.code === 'policy-projection-unverified'));

      const localEdit = 'Private local edit to projection.';
      await writeFile(agentsPath, projected.replace(sourceRule, localEdit));
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'user', '--json']);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        findings: Array<{ code: string; severity: string; sourceIds: string[] }>;
      };
      const warning = report.findings.find((finding) => finding.code === 'policy-projection-unverified');
      assert.ok(warning);
      assert.equal(warning.severity, 'warning');
      assert.deepEqual(warning.sourceIds, ['user']);
      assertPrivate(result.stdout + result.stderr, [root, localEdit, sourceRule]);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports an unreadable ownership record as an incomplete inspection', async () => {
    const root = await fixture();
    try {
      const agentsPath = join(root, 'project', 'AGENTS.md');
      await writeFile(agentsPath, '# PRIVATE_AGENTS_BODY\n');
      const target = join(root, 'PRIVATE_RECORD_TARGET');
      await writeFile(target, 'PRIVATE_RECORD_CONTENT');
      const recordPath = agentsGuidanceRecordPath(agentsPath);
      await mkdir(dirname(recordPath), { recursive: true });
      await symlink(target, recordPath);

      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 1, result.stderr);
      assertPrivate(result.stdout + result.stderr, [
        root, 'PRIVATE_RECORD_TARGET', 'PRIVATE_RECORD_CONTENT', 'PRIVATE_AGENTS_BODY',
      ]);
      const report = JSON.parse(result.stdout);
      const source = report.sources.find((entry: { id: string }) => entry.id === 'project');
      assert.equal(source.ownershipRecord, 'unreadable');
      assert.ok(report.findings.some((finding: { code: string; severity: string }) =>
        finding.code === 'ownership-record-unreadable' && finding.severity === 'error'));
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns about unverified legacy guidance in a model-table-only AGENTS.md without a baseline', async () => {
    const root = await fixture();
    try {
      await writeFile(join(root, 'project', 'AGENTS.md'), [
        '# User wrapper',
        OMX_MODELS_START_MARKER,
        '| Role | Tier | Model | Reasoning Effort | Use Case |',
        '| --- | --- | --- | --- | --- |',
        '| leader | frontier | `local-model` | high | Coordinating |',
        OMX_MODELS_END_MARKER,
      ].join('\n'));
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        findings: Array<{ code: string; severity: string; sourceIds: string[] }>;
      };
      const warning = report.findings.find(
        (finding) => finding.code === 'legacy-guidance-unverified',
      );
      assert.ok(warning);
      assert.equal(warning.severity, 'warning');
      assert.deepEqual(warning.sourceIds, ['project']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('warns about unverified managed guidance in an AGENTS.md without a generated marker or baseline', async () => {
    const root = await fixture();
    try {
      await writeFile(join(root, 'project', 'AGENTS.md'), [
        '# User wrapper',
        OMX_MANAGED_AGENTS_START_MARKER,
        '# oh-my-codex - Intelligent Multi-Agent Orchestration',
        'AGENTS.md is the top-level operating contract for the workspace.',
        'Local edit inside a baseline-less managed block.',
        OMX_MANAGED_AGENTS_END_MARKER,
      ].join('\n'));
      const before = await snapshot(root);
      const result = inspect(root, ['--scope', 'project', '--json']);
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        findings: Array<{ code: string; severity: string; sourceIds: string[] }>;
      };
      const warning = report.findings.find(
        (finding) => finding.code === 'legacy-guidance-unverified',
      );
      assert.ok(warning);
      assert.equal(warning.severity, 'warning');
      assert.deepEqual(warning.sourceIds, ['project']);
      assert.deepEqual(await snapshot(root), before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  for (const scope of ['user', 'project'] as const) {
    it(`warns when a baseline-less legacy ${scope}-scope AGENTS.md has local edits`, async () => {
      const root = await fixture();
      try {
        const project = join(root, 'project');
        const setupResult = spawnSync(
          process.execPath,
          [
            join(repoRoot, 'dist', 'cli', 'omx.js'),
            'setup',
            '--scope',
            scope,
            '--install-mode',
            'legacy',
            '--team-mode',
            'disabled',
          ],
          {
            cwd: project,
            env: isolatedEnv(root),
            encoding: 'utf8',
            timeout: 30_000,
            maxBuffer: 4 * 1024 * 1024,
          },
        );
        assert.ifError(setupResult.error);
        assert.equal(setupResult.status, 0, setupResult.stderr || setupResult.stdout);

        const agentsPath = join(
          scope === 'user' ? join(root, 'home', '.codex') : project,
          'AGENTS.md',
        );
        const generated = await readFile(agentsPath, 'utf8');
        const recordPath = agentsGuidanceRecordPath(agentsPath);
        await rm(recordPath);

        const pristine = inspect(root, ['--scope', scope, '--json']);
        assert.equal(pristine.status, 0, pristine.stderr);
        const pristineReport = JSON.parse(pristine.stdout) as {
          findings: Array<{ code: string }>;
        };
        assert.ok(
          !pristineReport.findings.some((finding) => finding.code === 'legacy-guidance-unverified'),
        );

        const paddedPolicy = generated.replace(
          '<guidance_schema_contract>\nCanonical guidance schema:',
          `<guidance_schema_contract>\n\n${[OMX_USER_POLICY_START_MARKER, 'Keep durable operator rule.', OMX_USER_POLICY_END_MARKER].join('\n')}\n\nCanonical guidance schema:`,
        );
        assert.notEqual(paddedPolicy, generated);
        await writeFile(agentsPath, paddedPolicy);
        const paddedBefore = await snapshot(root);
        const padded = inspect(root, ['--scope', scope, '--json']);
        assert.equal(padded.status, 0, padded.stderr);
        const paddedReport = JSON.parse(padded.stdout) as {
          findings: Array<{ code: string }>;
        };
        assert.ok(
          !paddedReport.findings.some((finding) => finding.code === 'legacy-guidance-unverified'),
        );
        assert.deepEqual(await snapshot(root), paddedBefore);

        const customProviderNote = 'Auto-generated by `omx setup`. Native roles inherit the custom provider’s effective model unless pinned by `.omx-config.json` `agentModels[role]`. Tiers describe roles, not model selection.';
        const providerDrifted = generated.replace(
          /^Auto-generated by `omx setup` from the current `config\.toml`.*$/m,
          customProviderNote,
        );
        assert.notEqual(providerDrifted, generated);
        await writeFile(agentsPath, providerDrifted);
        const providerBefore = await snapshot(root);
        const providerResult = inspect(root, ['--scope', scope, '--json']);
        assert.equal(providerResult.status, 0, providerResult.stderr);
        const providerReport = JSON.parse(providerResult.stdout) as {
          findings: Array<{ code: string }>;
        };
        assert.ok(
          !providerReport.findings.some((finding) => finding.code === 'legacy-guidance-unverified'),
        );
        assert.deepEqual(await snapshot(root), providerBefore);

        const modelEdited = generated.replace(
          '## Model Capability Table',
          '## Locally edited model table heading',
        );
        assert.notEqual(modelEdited, generated);
        await writeFile(agentsPath, modelEdited);
        const modelResult = inspect(root, ['--scope', scope, '--json']);
        assert.equal(modelResult.status, 0, modelResult.stderr);
        const modelReport = JSON.parse(modelResult.stdout) as {
          findings: Array<{ code: string; severity: string; sourceIds: string[] }>;
        };
        const modelWarning = modelReport.findings.find(
          (finding) => finding.code === 'legacy-guidance-unverified',
        );
        assert.ok(modelWarning);
        assert.equal(modelWarning.severity, 'warning');
        assert.deepEqual(modelWarning.sourceIds, [scope]);

        const secret = 'PRIVATE_LEGACY_AGENTS_EDIT_4523';
        const edited = generated.replace(
          'AGENTS.md is the top-level operating contract for the workspace.',
          `AGENTS.md is the top-level operating contract for the workspace.\n${secret}`,
        );
        assert.notEqual(edited, generated);
        await writeFile(agentsPath, edited);

        const before = await snapshot(root);
        const result = inspect(root, ['--scope', scope, '--json']);
        assert.equal(result.status, 0, result.stderr);
        const report = JSON.parse(result.stdout) as {
          findings: Array<{ code: string; severity: string; sourceIds: string[] }>;
        };
        const warning = report.findings.find(
          (finding) => finding.code === 'legacy-guidance-unverified',
        );
        assert.ok(warning);
        assert.equal(warning.severity, 'warning');
        assert.deepEqual(warning.sourceIds, [scope]);
        assertPrivate(result.stdout + result.stderr, [root, secret]);
        assert.deepEqual(await snapshot(root), before);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});

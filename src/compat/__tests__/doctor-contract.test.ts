import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

interface CompatRunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(testDir, '..', '..', '..');
const defaultTarget = join(repoRoot, 'dist', 'cli', 'omx.js');
const fixturesRoot = join(repoRoot, 'src', 'compat', 'fixtures', 'doctor');
const SAFE_DOCTOR_RECOVERY = 'Review warnings above. Follow the check-specific recovery guidance.';
const SAFE_DOCTOR_FAILURE = 'Review failed checks above. Follow the check-specific recovery guidance; inspect invalid or ambiguous hook documents manually because doctor will not modify them.';

function readFixture(name: string): string {
  return readFileSync(join(fixturesRoot, name), 'utf-8');
}

function shouldSkipForSpawnPermissions(err?: string): boolean {
  return typeof err === 'string' && /(EPERM|EACCES)/i.test(err);
}

function resolveCompatTarget(): { command: string; argsPrefix: string[] } {
  const override = process.env.OMX_COMPAT_TARGET?.trim();
  const targetPath = override
    ? (isAbsolute(override) ? override : resolve(process.cwd(), override))
    : defaultTarget;

  if (targetPath.endsWith('.js')) {
    return { command: process.execPath, argsPrefix: [targetPath] };
  }

  return { command: targetPath, argsPrefix: [] };
}

function runCompatTarget(cwd: string, argv: string[], envOverrides: Record<string, string> = {}): CompatRunResult {
  const target = resolveCompatTarget();
  const env = { ...process.env };
  for (const key of [
    'OMX_ROOT',
    'OMX_STATE_ROOT',
    'OMX_TEAM_STATE_ROOT',
    'OMX_SESSION_ID',
    'CODEX_SESSION_ID',
    'USE_OMX_EXPLORE_CMD',
  ]) {
    delete env[key];
  }
  const result = spawnSync(target.command, [...target.argsPrefix, ...argv], {
    cwd,
    encoding: 'utf-8',
    env: { ...env, ...envOverrides },
  });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error?.message };
}

function normalizeInstallDoctorOutput(text: string, home: string, cwd: string): string {
  const repoStateDir = join(cwd, '.omx', 'state').replace(/\\/g, '/');
  const expectedGuidance = /^  \[XX\] /m.test(text) ? SAFE_DOCTOR_FAILURE : SAFE_DOCTOR_RECOVERY;
  return text
    .replaceAll(join(home, '.codex').replace(/\\/g, '/'), '<CODEX_HOME>')
    .replaceAll(`/private${repoStateDir}`, '<REPO_STATE_DIR>')
    .replaceAll(repoStateDir, '<REPO_STATE_DIR>')
    .replace(/\\/g, '/')
    .split('\n')
    .map((line) => {
      if (line.startsWith('  [OK] Codex CLI:') || line.startsWith('  [XX] Codex CLI:')) {
        return '  [CODEX_CLI_STATUS]';
      }
      if (line.startsWith('  [OK] Node.js:')) {
        return '  [OK] Node.js: <NODE_VERSION>';
      }
      if (line.startsWith('  [OK] Process identity:') || line.startsWith('  [XX] Process identity:')) {
        return '  [PROCESS_IDENTITY_STATUS]';
      }
      if (line.startsWith('  [OK] Explore Harness:') || line.startsWith('  [!!] Explore Harness:')) {
        return '  [EXPLORE_HARNESS_STATUS]';
      }
      if (line.startsWith('  [OK] Spark quota routing:') || line.startsWith('  [!!] Spark quota routing:')) {
        return '  [SPARK_ROUTING_STATUS]';
      }
      if (line.startsWith('  [OK] Native agent configuration:') || line.startsWith('  [!!] Native agent configuration:')) {
        return '  [NATIVE_AGENT_CONFIG_STATUS]';
      }
      if (line.startsWith('Results: ')) {
        return 'Results: <RESULTS>';
      }
      if (line === expectedGuidance) {
        return 'Run <SETUP_FOLLOWUP>';
      }
      return line;
    })
    .join('\n');
}

describe('compat doctor contract', () => {
  it('matches onboarding warning copy for first setup expectations', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-compat-doctor-'));
    const home = join(wd, 'home');
    const codexHome = join(home, '.codex');
    await mkdir(codexHome, { recursive: true });
    await writeFile(join(codexHome, 'config.toml'), '[mcp_servers.non_omx]\ncommand = "node"\n');

    try {
      const result = runCompatTarget(wd, ['doctor'], { HOME: home, CODEX_HOME: codexHome });
      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, Number.parseInt(readFixture('install-onboarding.exitcode.txt').trim(), 10), result.stderr || result.stdout);
      assert.equal(result.stderr, '');
      const expected = readFixture('install-onboarding.stdout.txt');
      const expectedWithIdentity = process.platform === 'darwin' || process.platform === 'win32'
        ? expected.replace('  [OK] Node.js: <NODE_VERSION>\n', '  [OK] Node.js: <NODE_VERSION>\n  [PROCESS_IDENTITY_STATUS]\n')
        : expected;
      const platformExpected = process.platform === 'darwin'
        ? expectedWithIdentity.replace(
            '  [OK] Repo artifact ownership:',
            '  [OK] State lock namespace: absent — No APFS lease namespace or marker observed.\n  [OK] Repo artifact ownership:',
          )
        : expectedWithIdentity;
      assert.equal(normalizeInstallDoctorOutput(result.stdout, home, wd), platformExpected);
      assert.doesNotMatch(result.stdout, /^Review (?:warnings|failed checks) above\.[^\n]*--force/m);
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });

  it('matches doctor --team resume_blocker behavior', async () => {
    const wd = await mkdtemp(join(tmpdir(), 'omx-compat-doctor-team-'));
    try {
      const teamRoot = join(wd, '.omx', 'state', 'team', 'alpha');
      await mkdir(join(teamRoot, 'workers', 'worker-1'), { recursive: true });
      await writeFile(join(teamRoot, 'config.json'), JSON.stringify({ name: 'alpha', tmux_session: 'omx-team-alpha' }));
      const fakeBin = join(wd, 'bin');
      await mkdir(fakeBin, { recursive: true });
      const tmuxPath = join(fakeBin, 'tmux');
      await writeFile(tmuxPath, '#!/bin/sh\n# list-sessions success with no sessions\nexit 0\n');
      await chmod(tmuxPath, 0o755);

      const result = runCompatTarget(wd, ['doctor', '--team'], { PATH: `${fakeBin}:${process.env.PATH || ''}` });
      if (shouldSkipForSpawnPermissions(result.error)) return;
      assert.equal(result.status, Number.parseInt(readFixture('team-resume-blocker.exitcode.txt').trim(), 10), result.stderr || result.stdout);
      assert.equal(result.stderr, '');
      assert.equal(result.stdout.replace(/\\/g, '/'), readFixture('team-resume-blocker.stdout.txt'));
    } finally {
      await rm(wd, { recursive: true, force: true });
    }
  });
});

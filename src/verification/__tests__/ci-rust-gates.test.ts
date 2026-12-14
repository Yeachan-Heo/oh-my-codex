import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';

function readCiWorkflow(): string {
  const workflowPath = join(process.cwd(), '.github', 'workflows', 'ci.yml');
  assert.equal(existsSync(workflowPath), true, `missing workflow: ${workflowPath}`);
  return readFileSync(workflowPath, 'utf-8').replace(/\r\n/g, '\n');
}

function jobBlock(workflow: string, jobName: string): string {
  const startMatch = workflow.match(new RegExp(`(^|\n)  ${jobName}:\n`));
  assert.ok(startMatch?.index !== undefined, `missing CI job block for ${jobName}`);

  const start = startMatch.index + startMatch[1].length;
  const afterJobHeader = start + `  ${jobName}:\n`.length;
  const nextJobOffset = workflow.slice(afterJobHeader).search(/\n  [a-z0-9-]+:\n/);
  const end = nextJobOffset === -1 ? workflow.length : afterJobHeader + nextJobOffset;
  return workflow.slice(start, end);
}

function assertJobIf(workflow: string, jobName: string, expected: RegExp): void {
  assert.match(jobBlock(workflow, jobName), expected, `${jobName} should have the expected lane predicate`);
}

function jobIsActive(workflow: string, jobName: string, outputs: Record<string, string>): boolean {
  const condition = jobBlock(workflow, jobName).match(/^    if: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(condition, `${jobName} must have a lane predicate`);
  const flags = condition.split(' || ').map((term) => {
    const match = term.match(/^needs\.changes\.outputs\.(\w+) == 'true'$/);
    assert.ok(match, `Unsupported lane predicate: ${term}`);
    assert.ok(match[1] in outputs, `No classifier output for ${match[1]}`);
    return outputs[match[1]];
  });
  return flags.includes('true');
}

function compiledTestFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return compiledTestFiles(path);
    return entry.isFile() && entry.name.endsWith('.test.js') ? [path] : [];
  });
}

function classifyChangedPaths(paths: string[]): Record<string, string> {
  const workflow = readCiWorkflow();
  const changesJob = jobBlock(workflow, 'changes');
  const match = changesJob.match(/node <<'NODE'\n(?<script>[\s\S]*?)\n\s+NODE/);
  assert.ok(match?.groups?.script, 'missing inline changed-path classifier script');

  const cwd = mkdtempSync(join(tmpdir(), 'omx-ci-classifier-'));
  const outputPath = join(cwd, 'github-output.txt');
  try {
    writeFileSync(
      join(cwd, 'changed-files.tsv'),
      paths.map((path) => `M\t${path}`).join('\n'),
    );
    execFileSync(process.execPath, ['-e', match.groups.script], {
      cwd,
      env: {
        ...process.env,
        GITHUB_OUTPUT: outputPath,
        full_suite: 'false',
        reason: 'targeted',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return Object.fromEntries(
      readFileSync(outputPath, 'utf-8')
        .trim()
        .split(/\n/)
        .filter(Boolean)
        .map((line) => {
          const index = line.indexOf('=');
          return [line.slice(0, index), line.slice(index + 1)];
        }),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe('CI Rust gates', () => {

  it('runs fork pull-request CI on GitHub-hosted runners instead of skipping lane detection', () => {
    const workflow = readCiWorkflow();
    const changesJob = jobBlock(workflow, 'changes');
    const ciStatusJob = jobBlock(workflow, 'ci-status');

    assert.doesNotMatch(changesJob, /head\.repo\.full_name == github\.repository/);
    assert.doesNotMatch(changesJob, /^\s+if:\s*github\.event_name != 'pull_request'/m);
    assert.match(changesJob, /^\s+runs-on:\s*ubuntu-latest$/m);
    assert.match(ciStatusJob, /^\s+runs-on:\s*ubuntu-latest$/m);
    assert.doesNotMatch(workflow, /runs-on:.*(?:self-hosted|gajae-layofflabs|gajae-code-heavy)/);
  });

  it('detects changed-file lanes once and exposes fail-closed outputs for targeted CI', () => {
    const workflow = readCiWorkflow();
    const changesJob = jobBlock(workflow, 'changes');

    assert.match(workflow, /changes:\s*\n\s+name:\s*Detect CI lanes/);
    for (const outputName of [
      'full_suite',
      'docs_changed',
      'docs_only',
      'ts_changed',
      'rust_changed',
      'native_changed',
      'shared_config_changed',
      'runtime_bridge_only',
      'reason',
    ]) {
      assert.equal(changesJob.includes(`${outputName}: $` + `{{ steps.classify.outputs.${outputName} }}`), true);
    }

    assert.match(changesJob, /fetch-depth:\s*0/);
    assert.match(changesJob, /pull request targets main/);
    assert.match(changesJob, /push to main/);
    assert.match(changesJob, /missing or first-push base sha/);
    assert.match(changesJob, /unable to resolve diff commits/);
    assert.match(changesJob, /empty diff or classifier uncertainty/);
    assert.match(changesJob, /shared config, workflow, manifest, lockfile, or packaging change/);
  });

  it('classifies docs, TypeScript, Rust/native, shared config, renames, and unknown paths explicitly', () => {
    const workflow = readCiWorkflow();
    const changesJob = jobBlock(workflow, 'changes');

    assert.match(changesJob, /function pathsFromNameStatus/);
    assert.match(changesJob, /if \(\/\^\[RC\]\/\.test\(status\)\) return parts\.slice\(1, 3\)/);
    assert.match(changesJob, /function isDocs\(path\)/);
    assert.match(changesJob, /\^docs\\\//);
    assert.match(changesJob, /README\|CHANGELOG\|CONTRIBUTING\|COVERAGE\|DEMO\|RELEASE_BODY\|RELEASE_PROTOCOL/);
    assert.match(changesJob, /function isTs\(path\)/);
    assert.match(changesJob, /\^src\\\/\.\*\\\.\(ts\|tsx\|mts\|cts\)\$/);
    assert.match(changesJob, /function isRust\(path\)/);
    assert.match(changesJob, /Cargo\.lock/);
    assert.match(changesJob, /function isNative\(path\)/);
    assert.match(changesJob, /dist-workspace\.toml/);
    assert.match(changesJob, /function isSharedConfig\(path\)/);
    assert.match(changesJob, /\^\\\.github\\\//);
    assert.match(changesJob, /package\(-lock\)\?\\\.json/);
    assert.match(changesJob, /function isGjcPlanningEvidence\(path\)/);
    assert.match(changesJob, /function isGjcRuntimeAffecting\(path\)/);
    assert.match(changesJob, /const unknown = paths\.filter/);
  });

  it('keeps benign .gjc planning and quality evidence artifacts out of full-suite CI', () => {
    const result = classifyChangedPaths([
      '.gjc/plans/prd-issue-2663.md',
      '.gjc/ultragoal/ledger.jsonl',
      '.gjc/quality-gates/final-quality-gate.json',
      '.gjc/session-1/planning-evidence/test-spec.json',
    ]);

    assert.equal(result.full_suite, 'false');
    assert.equal(result.ts_changed, 'false');
    assert.equal(result.shared_config_changed, 'false');
    assert.equal(result.reason, 'gjc planning/evidence artifacts only');
  });

  it('routes runtime-affecting .gjc artifacts to the focused TypeScript/runtime gate without full-suite fallback', () => {
    const result = classifyChangedPaths(['.gjc/runtime/session-state.json']);

    assert.equal(result.full_suite, 'false');
    assert.equal(result.ts_changed, 'true');
    assert.equal(result.shared_config_changed, 'false');
    assert.match(result.reason, /gjc runtime-affecting artifact/);
  });

  it('keeps unknown .gjc paths fail-closed while preserving normal TS/config behavior', () => {
    const unknownGjc = classifyChangedPaths(['.gjc/random/output.bin']);
    assert.deepEqual(
      {
        full_suite: unknownGjc.full_suite,
        reason: unknownGjc.reason,
      },
      {
        full_suite: 'true',
        reason: 'unclassified path(s): .gjc/random/output.bin',
      },
    );

    const sourceChange = classifyChangedPaths(['src/verification/ci-status.ts']);
    assert.equal(sourceChange.full_suite, 'false');
    assert.equal(sourceChange.ts_changed, 'true');

    const compatFixtureChange = classifyChangedPaths(['src/compat/fixtures/doctor/install-onboarding.stdout.txt']);
    assert.equal(compatFixtureChange.full_suite, 'false');
    assert.equal(compatFixtureChange.ts_changed, 'true');
    assert.equal(compatFixtureChange.reason, 'targeted');

    const workflowChange = classifyChangedPaths(['.github/workflows/ci.yml']);
    assert.equal(workflowChange.full_suite, 'true');
    assert.equal(workflowChange.shared_config_changed, 'true');
    assert.equal(workflowChange.reason, 'shared config, workflow, manifest, lockfile, or packaging change');
  });

  it('reports lane-selection reason and actual failing gates in CI status output', () => {
    const statusJob = jobBlock(readCiWorkflow(), 'ci-status');

    assert.match(statusJob, /CI lane reason: \$\{REASON:-unknown\}/);
    assert.match(statusJob, /failing_active_gates=\(\)/);
    assert.match(statusJob, /failing_active_gates\+=\("\$name=\$result"\)/);
    assert.match(statusJob, /Actual failing active CI gate\(s\):/);
    assert.match(statusJob, /Lane-selection reason: \$\{REASON:-unknown\}; full_suite=\$\{FULL_SUITE:-unknown\}/);
  });

  it('gates expensive jobs by lane while preserving full-suite fail-closed behavior', () => {
    const workflow = readCiWorkflow();

    assertJobIf(workflow, 'docs-check', /full_suite == 'true'.*docs_changed == 'true'/s);
    for (const jobName of ['rustfmt', 'clippy', 'rust-tests']) {
      assertJobIf(workflow, jobName, /full_suite == 'true'.*rust_changed == 'true'.*native_changed == 'true'/s);
    }
    for (const jobName of ['lint', 'typecheck', 'test', 'coverage-team-critical', 'ralph-persistence-gate']) {
      assertJobIf(workflow, jobName, /full_suite == 'true'.*ts_changed == 'true'.*shared_config_changed == 'true'/s);
    }
    assertJobIf(
      workflow,
      'build-dist',
      /full_suite == 'true'.*ts_changed == 'true'.*rust_changed == 'true'.*native_changed == 'true'.*shared_config_changed == 'true'/s,
    );
    assertJobIf(workflow, 'build', /full_suite == 'true'.*rust_changed == 'true'.*native_changed == 'true'.*shared_config_changed == 'true'/s);
  });

  it('routes runtime-only changes to the focused Node bridge job and preserves existing filters', () => {
    const workflow = readCiWorkflow();
    const jobs = ['build-dist', 'test-runtime-bridge', 'test', 'docs-check'];
    const cases = [
      { paths: ['crates/omx-runtime-core/src/engine.rs'], active: ['build-dist', 'test-runtime-bridge'] },
      { paths: ['crates/omx-runtime/src/main.rs'], active: ['build-dist', 'test-runtime-bridge'] },
      { paths: ['src/runtime/bridge.ts'], active: ['build-dist', 'test'] },
      { paths: ['docs/getting-started.html'], active: ['docs-check'] },
      { paths: ['crates/omx-explore/src/main.rs'], active: ['build-dist'] },
      { paths: ['.github/workflows/ci.yml'], active: ['build-dist', 'test', 'docs-check'], fullSuite: 'true' },
      { paths: ['crates/omx-runtime/src/main.rs', 'src/runtime/bridge.ts'], active: ['build-dist', 'test'] },
    ];

    for (const { paths, active, fullSuite = 'false' } of cases) {
      const outputs = classifyChangedPaths(paths);
      assert.equal(outputs.full_suite, fullSuite, paths.join(', '));
      assert.deepEqual(jobs.filter((job) => jobIsActive(workflow, job, outputs)), active, paths.join(', '));
    }
  });

  it('assigns every compiled Node test to exactly one full-suite lane', () => {
    const testJob = jobBlock(readCiWorkflow(), 'test');
    const rows = testJob.split('\n    steps:')[0].split(/^ {10}- /m).slice(1);
    const testRoots = rows.flatMap((row) => {
      const lane = row.match(/^ {12}lane: (\S+)$/m)?.[1];
      assert.ok(lane, 'Each Node test matrix row must name a lane');
      if (lane === 'smoke') return [];

      const roots = row.match(/^ {12}test-roots: >-?\n((?: {14}\S+\n)+)/m)?.[1];
      assert.ok(roots, `Missing test-roots for ${lane}`);
      return roots.trim().split(/\s+/);
    });

    const files = compiledTestFiles('dist').sort();
    assert.ok(files.length > 0, 'Build dist before checking Node test groups');
    const problems: string[] = [];
    for (const file of files) {
      const matches = testRoots.filter((root) => file === root || file.startsWith(`${root}/`));
      if (matches.length === 0) problems.push(`Unassigned: ${file}`);
      if (matches.length > 1) problems.push(`Overlapping roots for ${file}: ${matches.join(', ')}`);
    }

    assert.deepEqual(problems, [], 'Each compiled Node test must appear in exactly one full-suite lane');
  });

  it('fails the focused workflow step if the required Node case fails, is skipped, or is missing', {
    skip: process.platform !== 'linux',
  }, () => {
    const bridgeJob = jobBlock(readCiWorkflow(), 'test-runtime-bridge');
    const script = bridgeJob.split('\n        run: |\n')[1];
    assert.ok(script, 'Missing focused bridge test script');
    assert.match(bridgeJob, /^        shell: bash$/m);

    const cwd = mkdtempSync(join(tmpdir(), 'omx-ci-bridge-test-'));
    try {
      const file = join(cwd, 'dist/runtime/__tests__/bridge.test.js');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `
        const { test } = require('node:test');
        const outcome = process.env.BRIDGE_TEST_OUTCOME;
        const name = 'captures real runtime dispatch records larger than the pipe buffer limit';
        test(outcome === 'missing' ? 'unrelated case' : name, { skip: outcome === 'skipped' }, () => {
          if (outcome === 'failure') throw new Error('fixture failure');
        });
      `);

      const env: NodeJS.ProcessEnv = { ...process.env, RUNNER_TEMP: cwd };
      delete env.NODE_TEST_CONTEXT;
      env.PATH = `${dirname(process.execPath)}:${env.PATH ?? ''}`;
      for (const outcome of ['success', 'failure', 'skipped', 'missing']) {
        env.BRIDGE_TEST_OUTCOME = outcome;
        const completed = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
          cwd, env, encoding: 'utf8',
        });
        assert.ifError(completed.error);
        assert.equal(completed.status, outcome === 'success' ? 0 : 1, `${outcome}\n${completed.stdout}${completed.stderr}`);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('requires rustfmt, clippy, and Rust test coverage gates plus an explicit Rust toolchain setup for the final native build lane', () => {
    const workflow = readCiWorkflow();
    const rustTestsJob = jobBlock(workflow, 'rust-tests');

    assert.match(workflow, /rustfmt:/);
    assert.match(workflow, /components:\s*rustfmt/);
    assert.match(workflow, /cargo fmt --all --check/);

    assert.match(workflow, /clippy:/);
    assert.match(workflow, /components:\s*clippy/);
    assert.match(workflow, /cargo clippy --workspace --all-targets -- -D warnings/);

    assert.match(workflow, /rust-tests:/);
    assert.match(workflow, /name:\s*Rust Tests \+ Coverage Signal/);
    assert.match(workflow, /components:\s*llvm-tools-preview/);
    assert.match(workflow, /taiki-e\/install-action@cargo-llvm-cov/);
    assert.match(workflow, /cargo llvm-cov --workspace --summary-only/);
    assert.match(workflow, /cargo llvm-cov --manifest-path crates\/omx-sparkshell\/Cargo\.toml --summary-only/);
    assert.match(workflow, /cat coverage\/rust\/omx-sparkshell-summary\.txt/);
    assert.doesNotMatch(rustTestsJob, /--lcov|output-path|Upload Rust coverage artifact/);

    assert.match(
      workflow,
      /build:\s*\n(?:.*\n)*?\s+- name: Setup Rust\s*\n\s+uses: dtolnay\/rust-toolchain@v1\s*\n\s+with:\s*\n\s+toolchain: stable(?:.*\n)*?\s+- name: Download prebuilt dist artifact\s*\n\s+uses: actions\/download-artifact@v8(?:.*\n)*?\s+- run: npm run build:explore:release(?:.*\n)*?\s+- run: npm run build:sparkshell/m,
    );
  });

  it('reuses a prebuilt dist artifact on every compiled lane and also builds it for Rust/native changes', () => {
    const workflow = readCiWorkflow();
    const testJob = jobBlock(workflow, 'test');

    assert.match(workflow, /build-dist:/);
    assert.match(workflow, /name:\s*Build dist artifact/);
    assert.match(workflow, /name:\s*Upload prebuilt dist artifact/);
    assert.match(workflow, /name:\s*ci-dist-node20/);
    assert.match(jobBlock(workflow, 'build-dist'), /rust_changed == 'true'/);
    assert.match(jobBlock(workflow, 'build-dist'), /native_changed == 'true'/);
    for (const jobName of ['test', 'test-runtime-bridge', 'coverage-team-critical', 'ralph-persistence-gate', 'build']) {
      const job = jobBlock(workflow, jobName);
      assert.match(job, /^    needs: \[changes, build-dist\]$/m, `${jobName} must wait for dist`);
      assert.match(
        job,
        /name:\s*Download prebuilt dist artifact\s*\n\s+uses:\s*actions\/download-artifact@v8\s*\n\s+with:\s*\n\s+name:\s*ci-dist-node20\s*\n\s+path:\s*dist/,
        `${jobName} must download the shared dist artifact`,
      );
    }

    assert.match(testJob, /^\s+- name:\s*Run grouped full-suite lane\s*\n(?:.*\n)*?^\s+run:\s*\|\n\s+node dist\/scripts\/run-test-files\.js/m);
    assert.doesNotMatch(testJob, /^\s+npm run build$/m);
  });

  it('provisions the current Rust runtime explicitly for Linux and Darwin state-mutating Node lanes', () => {
    const workflow = readCiWorkflow();
    for (const jobName of ['ralplan-preflight-macos', 'test', 'test-runtime-bridge', 'coverage-team-critical', 'ralph-persistence-gate']) {
      const job = jobBlock(workflow, jobName);
      assert.match(job, /OMX_RUNTIME_BINARY:\s*\$\{\{ github\.workspace \}\}\/target\/debug\/omx-runtime/);
      assert.match(job, /uses:\s*dtolnay\/rust-toolchain@v1/);
      assert.match(job, /toolchain:\s*stable/);
      assert.match(job, /name:\s*Build current omx-runtime for state-mutating Node tests/);
      assert.match(job, /run:\s*npm run build:runtime/);
    }
  });

  it('defines the native-cache-integrity matrix and aggregate-status contract exactly', () => {
    const workflow = readCiWorkflow();
    const nativeCacheJob = jobBlock(workflow, 'native-cache-integrity');
    const ciStatusJob = jobBlock(workflow, 'ci-status');

    assert.match(nativeCacheJob, /^    runs-on:\s*\$\{\{ matrix\.os \}\}$/m);
    assert.match(nativeCacheJob, /^    timeout-minutes:\s*30$/m);
    assert.match(nativeCacheJob, /^    needs:\s*\[changes, build-dist\]$/m);
    assert.match(nativeCacheJob, /^    if: \$\{\{ needs\.changes\.outputs\.full_suite == 'true' \|\| needs\.changes\.outputs\.ts_changed == 'true' \|\| needs\.changes\.outputs\.native_changed == 'true' \|\| needs\.changes\.outputs\.shared_config_changed == 'true' \}\}$/m);
    assert.match(nativeCacheJob, /strategy:\s*\n\s+fail-fast:\s*false\s*\n\s+matrix:\s*\n\s+os:\s*\[ubuntu-latest, macos-latest, windows-latest, windows-11-arm\]/);
    assert.match(nativeCacheJob, /uses:\s*actions\/checkout@v7/);
    assert.match(nativeCacheJob, /uses:\s*actions\/setup-node@v7\s*\n\s+with:\s*\n\s+node-version:\s*20\s*\n\s+cache:\s*npm/);
    assert.match(nativeCacheJob, /run:\s*npm ci/);
    assert.match(nativeCacheJob, /name:\s*Download prebuilt dist artifact\s*\n\s+uses:\s*actions\/download-artifact@v8\s*\n\s+with:\s*\n\s+name:\s*ci-dist-node20\s*\n\s+path:\s*dist/);
    assert.match(nativeCacheJob, /node --test\s*\\\n\s+dist\/cli\/__tests__\/native-assets\.test\.js\s*\\\n\s+dist\/cli\/__tests__\/sparkshell-cli\.test\.js\s*\\\n\s+dist\/cli\/__tests__\/api\.test\.js\s*\\\n\s+dist\/scripts\/__tests__\/verify-native-release-assets\.test\.js\s*\\\n\s+dist\/verification\/__tests__\/native-release-manifest\.test\.js\s*\\\n\s+dist\/verification\/__tests__\/explore-harness-release-workflow\.test\.js\s*\\\n\s+dist\/verification\/__tests__\/ci-rust-gates\.test\.js/);

    assert.match(ciStatusJob, /^    if: always\(\)$/m);
    assert.match(ciStatusJob, /NATIVE_CACHE_INTEGRITY_RESULT: \$\{\{ needs\.native-cache-integrity\.result \}\}/);
    assert.match(ciStatusJob, /if \[\[ "\$FULL_SUITE" == "true" \]\] \|\| bool_any "\$TS_CHANGED" "\$NATIVE_CHANGED" "\$SHARED_CONFIG_CHANGED"; then native_cache_integrity_active=true; fi/);
    assert.match(ciStatusJob, /check_job native-cache-integrity "\$NATIVE_CACHE_INTEGRITY_RESULT" "\$native_cache_integrity_active"/);
  });

  it('requires the bridge result in CI Status when the workflow selects the focused job', {
    skip: process.platform !== 'linux',
  }, () => {
    const workflow = readCiWorkflow();
    const statusJob = jobBlock(workflow, 'ci-status');
    const script = statusJob.split('\n        run: |\n')[1];
    assert.ok(script, 'Missing CI Status script');

    const cases = [
      { path: 'crates/omx-runtime-core/src/engine.rs', bridgeRequired: true },
      { path: 'docs/getting-started.html', bridgeRequired: false },
    ];
    for (const { path, bridgeRequired } of cases) {
      const outputs = classifyChangedPaths([path]);
      const env: NodeJS.ProcessEnv = { ...process.env };
      const bindings = statusJob.matchAll(/^ {10}([A-Z_]+): \$\{\{ needs\.([\w-]+)\.(?:outputs\.(\w+)|result) \}\}$/gm);
      for (const [, name, job, output] of bindings) {
        if (output) {
          env[name] = outputs[output];
        } else {
          env[name] = job === 'changes' || jobIsActive(workflow, job, outputs) ? 'success' : 'skipped';
        }
      }

      for (const result of ['success', 'skipped', 'failure', 'cancelled']) {
        env.TEST_RUNTIME_BRIDGE_RESULT = result;
        const completed = spawnSync('bash', ['-c', script], { env, encoding: 'utf8' });
        assert.ifError(completed.error);
        const accepted = result === 'success' || (!bridgeRequired && result === 'skipped');
        assert.equal(completed.status, accepted ? 0 : 1, `${path} / ${result}\n${completed.stdout}${completed.stderr}`);
        if (bridgeRequired && !accepted) {
          assert.ok(completed.stdout.includes(`test-runtime-bridge must succeed when active, got ${result}`));
        }
      }
    }
  });

  it('uses npm package caching without skipping clean dependency installs', () => {
    const workflow = readCiWorkflow();

    for (const jobName of ['lint', 'typecheck', 'build-dist', 'test', 'test-runtime-bridge', 'test-windows-js', 'coverage-team-critical', 'ralph-persistence-gate', 'native-cache-integrity', 'build']) {
      const job = jobBlock(workflow, jobName);

      assert.match(job, /uses:\s*actions\/setup-node@v7/);
      assert.match(job, /cache:\s*npm/);
      assert.match(job, /run:\s*npm ci/);
      assert.doesNotMatch(job, /uses:\s*actions\/cache@v4/);
      assert.doesNotMatch(job, /path:\s*node_modules/);
      assert.doesNotMatch(job, /cache-hit != 'true'/);
    }

    for (const jobName of ['clippy', 'rust-tests', 'build']) {
      assert.match(jobBlock(workflow, jobName), /uses:\s*Swatinem\/rust-cache@v2/);
    }

    const windowsHistoryJob = jobBlock(workflow, 'test-windows-js');
    assert.match(windowsHistoryJob, /runs-on:\s*\$\{\{ matrix\.os \}\}/);
    assert.match(windowsHistoryJob, /os:\s*windows-latest[\s\S]*os:\s*windows-11-arm/);
    assert.match(windowsHistoryJob, /timeout-minutes:\s*30/);
    assert.match(windowsHistoryJob, /run:\s*npm ci --ignore-scripts/);
    assert.match(windowsHistoryJob, /node --test/);
    assert.match(windowsHistoryJob, /serializes concurrent JSONL cleanup appends/);
    assert.match(windowsHistoryJob, /runs project resume integration on Windows/);
  });

  it('avoids path-filtered CI triggers so required checks cannot be skipped into a pending state', () => {
    const workflow = readCiWorkflow();

    assert.match(workflow, /^on:\n  push:\n    branches: \[main, dev, experimental\/dev\]\n  pull_request:\n    branches: \[main, dev, experimental\/dev\]/m);
    assert.doesNotMatch(workflow, /^\s+paths:\s*/m);
    assert.doesNotMatch(workflow, /^\s+paths-ignore:\s*/m);
  });

  it('marks every active CI lane as required and reported in the CI status gate while accepting inactive skipped lanes', () => {
    const workflow = readCiWorkflow();
    const ciStatusJob = jobBlock(workflow, 'ci-status');
    const requiredJobs = [
      'changes',
      'docs-check',
      'rustfmt',
      'clippy',
      'rust-tests',
      'native-rust-darwin',
      'native-rust-windows',
      'lint',
      'typecheck',
      'build-dist',
      'ralplan-preflight-macos',
      'test',
      'test-runtime-bridge',
      'test-windows-js',
      'coverage-team-critical',
      'ralph-persistence-gate',
      'native-cache-integrity',
      'build',
    ];

    assert.equal(ciStatusJob.match(/^    needs: (.+)$/m)?.[1], `[${requiredJobs.join(', ')}]`);

    for (const jobName of requiredJobs) {
      const envName = jobName.toUpperCase().replaceAll('-', '_');
      assert.equal(ciStatusJob.includes(`${envName}_RESULT: $` + `{{ needs.${jobName}.result }}`), true, `${jobName} result should be captured`);
      assert.match(ciStatusJob, new RegExp(`echo "  ${jobName}: \\$${envName}_RESULT"`), `${jobName} result should be reported`);
    }

    assert.match(ciStatusJob, /check_job\(\) \{/);
    assert.match(ciStatusJob, /must succeed when active/);
    assert.match(ciStatusJob, /inactive lane should be success or skipped/);
    assert.match(ciStatusJob, /docs_active=false/);
    assert.match(ciStatusJob, /rust_active=false/);
    assert.match(ciStatusJob, /ts_active=false/);
    assert.match(ciStatusJob, /dist_active=false/);
    assert.match(ciStatusJob, /build_active=false/);
    assert.match(ciStatusJob, /native_cache_integrity_active=false/);
    assert.match(ciStatusJob, /check_job native-cache-integrity "\$NATIVE_CACHE_INTEGRITY_RESULT" "\$native_cache_integrity_active"/);
    assert.match(ciStatusJob, /All required CI checks passed for active lanes/);
  });

  it('keeps expensive report-only coverage out of the required CI path', () => {
    const workflow = readCiWorkflow();

    assert.doesNotMatch(workflow, /^  coverage-ts-full:/m);
    assert.doesNotMatch(workflow, /needs\.coverage-ts-full\.result/);
  });

  it('runs typecheck once while retaining the Node 22 smoke lane for runtime coverage', () => {
    const workflow = readCiWorkflow();
    const typecheckJob = jobBlock(workflow, 'typecheck');
    const testJob = jobBlock(workflow, 'test');

    assert.doesNotMatch(typecheckJob, /matrix:/);
    assert.match(typecheckJob, /node-version:\s*20/);
    assert.match(testJob, /node-version:\s*22\n\s+lane:\s*smoke/);
  });

  it('adds timeout-minutes to every CI job so stalled Actions runs fail instead of hanging indefinitely', () => {
    const workflow = readCiWorkflow();

    for (const jobName of [
      'changes',
      'docs-check',
      'rustfmt',
      'clippy',
      'rust-tests',
      'lint',
      'typecheck',
      'build-dist',
      'test',
      'test-runtime-bridge',
      'coverage-team-critical',
      'ralph-persistence-gate',
      'native-cache-integrity',
      'build',
      'ci-status',
    ]) {
      assert.match(
        workflow,
        new RegExp(`${jobName}:\\s*\\n(?:.*\\n)*?\\s+timeout-minutes:\\s*\\d+`, 'm'),
        `${jobName} should define timeout-minutes`,
      );
    }
  });
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../src/scripts/demo-team-e2e.sh', import.meta.url));
const cleanupInput = { team_name: 'resolved-demo-team', force: true, confirm_issues: true };
const preservationError = /error operation=cleanup code=operation_failed: shutdown_worktree_preservation_failed:worker-1:index locked; worktree and team state retained/;

// Match the CLI contract: JSON errors go to stdout, text errors to stderr.
const omxStub = String.raw`#!/usr/bin/env bash
set -eu
case "$1:$2" in
  team:6:executor) echo 'Team started: resolved-demo-team' ;;
  team:status)
    if (( TEAM_DEMO_TEST_STATUS_EXIT != 0 )); then
      echo 'status: worker lookup failed' >&2
      exit "$TEAM_DEMO_TEST_STATUS_EXIT"
    fi
    ;;
  team:api)
    case "$3" in
      create-task) echo '{"data":{"task":{"id":"1"}}}' ;;
      claim-task) echo '{"data":{"claimToken":"claim"}}' ;;
      mailbox-list) echo '{"data":{"messages":[{"message_id":"message"}]}}' ;;
      get-summary) echo '{"schema_version":"1.0","operation":"get-summary","ok":true}' ;;
      transition-task-status|send-message|mailbox-mark-notified|mailbox-mark-delivered) ;;
      cleanup)
        printf '%s\n' "$5" >> cleanup.jsonl
        if (( $(wc -l < cleanup.jsonl) == 1 && TEAM_DEMO_TEST_CLEANUP_EXIT != 0 )); then
          message='shutdown_worktree_preservation_failed:worker-1:index locked; worktree and team state retained'
          if [[ "$#" == 6 && "$6" == --json ]]; then
            printf '{"ok":false,"error":{"code":"operation_failed","message":"%s"}}\n' "$message"
          else
            printf 'error operation=cleanup code=operation_failed: %s\n' "$message" >&2
          fi
          exit "$TEAM_DEMO_TEST_CLEANUP_EXIT"
        fi
        echo 'ok operation=cleanup'
        ;;
      *) exit 99 ;;
    esac
    ;;
  *) exit 99 ;;
esac
`;

function runDemo({ statusExit = 0, cleanupExit = 0 } = {}) {
  const fixture = mkdtempSync(join(tmpdir(), 'omx-team-demo-test-'));
  try {
    writeFileSync(join(fixture, 'omx'), omxStub, { mode: 0o700 });
    const result = spawnSync('bash', [script], {
      cwd: fixture,
      encoding: 'utf8',
      env: {
        // Keep caller shell startup settings out of the demo and stub.
        PATH: `${fixture}${delimiter}${process.env.PATH ?? ''}`,
        WORKER_COUNT: '6',
        TEAM_TASK: 'team cleanup test',
        TEAM_NAME: 'expected-demo-team',
        OMX_TEAM_WORKER_CLI_MAP: 'codex,codex,codex,claude,claude,claude',
        TEAM_DEMO_TEST_STATUS_EXIT: String(statusExit),
        TEAM_DEMO_TEST_CLEANUP_EXIT: String(cleanupExit),
      },
      timeout: 15_000,
    });
    assert.ifError(result.error);
    const cleanupCalls = readFileSync(join(fixture, 'cleanup.jsonl'), 'utf8').trim().split('\n')
      .map((line) => JSON.parse(line));
    return { result, cleanupCalls };
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

const canRunDemo = process.platform !== 'win32'
  && ['bash', 'jq'].every((command) => spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0);

describe('Team demo helper cleanup', { skip: !canRunDemo && 'requires POSIX Bash and jq' }, () => {
  it('suppresses routine cleanup output and skips the exit retry after success', () => {
    const { result, cleanupCalls } = runDemo();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /E2E demo complete\./);
    assert.doesNotMatch(result.stdout, /ok operation=cleanup/);
    assert.deepEqual(cleanupCalls, [cleanupInput]);
  });

  it('prints the first preservation error and stays failed when the retry succeeds', () => {
    const { result, cleanupCalls } = runDemo({ cleanupExit: 1 });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, preservationError);
    assert.doesNotMatch(result.stdout, /E2E demo complete\./);
    assert.deepEqual(cleanupCalls, [cleanupInput, cleanupInput]);
  });

  it('prints a cleanup error from the exit trap and preserves the earlier demo failure', () => {
    const { result, cleanupCalls } = runDemo({ statusExit: 23, cleanupExit: 1 });
    assert.equal(result.status, 23, result.stderr);
    assert.match(result.stderr, /^status: worker lookup failed\n/);
    assert.match(result.stderr, preservationError);
    assert.doesNotMatch(result.stdout, /E2E demo complete\./);
    assert.deepEqual(cleanupCalls, [cleanupInput]);
  });
});

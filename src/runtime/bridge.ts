/**
 * TS Runtime Bridge — thin wrapper over omx-runtime binary.
 *
 * All semantic state mutations route through `execCommand()`.
 * All state queries read Rust-authored compatibility JSON files.
 * Set OMX_RUNTIME_BRIDGE=0 to disable bridge (fallback to TS-direct).
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, readFileSync, existsSync, fstatSync, mkdtempSync, openSync, closeSync, readSync, rmSync, statSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCanonicalTeamStateRoot } from '../team/state-root.js';
import { getPackageRoot } from '../utils/package.js';
import { resolveCommandPathForPlatform } from '../utils/platform-command.js';
import { safeJsonParse } from '../utils/safe-json.js';

const __bridge_dirname = dirname(fileURLToPath(import.meta.url));

const SHA256_SIDECAR_SUFFIX = '.sha256';
const SHA256_LINE = /^[0-9a-f]{64}\n$/;

/**
 * Binary paths whose sha256 already matched, keyed by the binary's stat
 * identity plus the expected digest. The sidecar is re-read on every call, so
 * a changed or malformed sidecar is never masked; only the hash is skipped.
 */
const verifiedBinaryKeys = new Map<string, string>();

/**
 * Stat identity for a runtime binary so a replaced or removed executable is
 * never masked by a cached schema-compatibility check.
 */
function runtimeBinaryStatIdentity(binaryPath: string): string | null {
  const statCandidate = (candidate: string) => {
    try {
      return { path: candidate, stat: statSync(candidate) };
    } catch {
      return null;
    }
  };
  let resolved = statCandidate(binaryPath);
  if (!resolved && !binaryPath.includes('/') && !binaryPath.includes('\\')) {
    const lookedUp = resolveCommandPathForPlatform(binaryPath);
    if (lookedUp) resolved = statCandidate(lookedUp);
  }
  return resolved
    ? `${resolved.path}\0${resolved.stat.size}\0${resolved.stat.mtimeMs}\0${resolved.stat.ino}`
    : null;
}

// A FIFO cannot stall runtime discovery. Check the descriptor and its visible
// name before accepting bytes read from the cache.
function readRegularRuntimeFile<T>(
  path: string, limit: number, read: (fd: number, before: BigIntStats) => T,
): T {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const before = fstatSync(descriptor, { bigint: true });
    if (!before.isFile() || before.size > limit) throw new Error('Invalid runtime file');
    const result = read(descriptor, before);
    const matches = (current: BigIntStats) => current.isFile()
      && current.dev === before.dev && current.ino === before.ino && current.size === before.size
      && current.ctimeNs === before.ctimeNs && current.mtimeNs === before.mtimeNs;
    if (!matches(fstatSync(descriptor, { bigint: true })) || !matches(statSync(path, { bigint: true }))) {
      throw new Error('Runtime file changed');
    }
    return result;
  } finally { closeSync(descriptor); }
}

function readBoundedRuntimeText(path: string, limit: number): string {
  return readRegularRuntimeFile(path, limit, (fd, stat) => {
    const buffer = Buffer.alloc(Number(stat.size) + 1);
    const count = readSync(fd, buffer, 0, buffer.length, 0);
    if (BigInt(count) !== stat.size) throw new Error('Runtime file changed');
    return buffer.subarray(0, count).toString('utf8');
  });
}

function isVerifiedDarwinRuntimeBinary(candidatePath: string, inspection: boolean): boolean {
  try {
    const expected = readBoundedRuntimeText(`${candidatePath}${SHA256_SIDECAR_SUFFIX}`, 65);
    if (!SHA256_LINE.test(expected)) return false;
    const digest = expected.slice(0, 64);
    const key = readRegularRuntimeFile(candidatePath, Infinity, (fd, stat) => {
      const currentKey = `${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}:${digest}`;
      if (verifiedBinaryKeys.get(candidatePath) === currentKey) return currentKey;
      const hash = createHash('sha256');
      const chunk = Buffer.alloc(64 * 1024);
      let remaining = stat.size;
      while (remaining > 0n) {
        const count = readSync(fd, chunk, 0, remaining < chunk.length ? Number(remaining) : chunk.length, null);
        if (!count) throw new Error('Runtime binary changed');
        remaining -= BigInt(count);
        hash.update(chunk.subarray(0, count));
      }
      return hash.digest('hex') === digest ? currentKey : null;
    });
    if (!key) return false;
    if (!inspection) verifiedBinaryKeys.set(candidatePath, key);
    return true;
  } catch { return false; }
}

export function isVerifiedCachedRuntimeBinarySync(candidatePath: string): boolean {
  if (process.platform === 'darwin') return isVerifiedDarwinRuntimeBinary(candidatePath, false);
  try {
    const sidecarPath = `${candidatePath}${SHA256_SIDECAR_SUFFIX}`;
    if (!existsSync(candidatePath) || !existsSync(sidecarPath)) return false;
    const expected = readFileSync(sidecarPath, 'utf-8');
    if (!SHA256_LINE.test(expected)) return false;
    const stat = statSync(candidatePath);
    const key = `${stat.size}:${stat.mtimeMs}:${stat.ino}:${expected.slice(0, 64)}`;
    if (verifiedBinaryKeys.get(candidatePath) === key) return true;
    const digest = createHash('sha256').update(readFileSync(candidatePath)).digest('hex');
    if (digest !== expected.slice(0, 64)) return false;
    verifiedBinaryKeys.set(candidatePath, key);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Types matching Rust JSON schema
// ---------------------------------------------------------------------------

export interface RuntimeSnapshot {
  schema_version: number;
  authority: AuthoritySnapshot;
  backlog: BacklogSnapshot;
  replay: ReplaySnapshot;
  readiness: ReadinessSnapshot;
}

export interface AuthoritySnapshot {
  owner: string | null;
  lease_id: string | null;
  leased_until: string | null;
  stale: boolean;
  stale_reason: string | null;
}

export interface BacklogSnapshot {
  pending: number;
  notified: number;
  delivered: number;
  failed: number;
}

export interface ReplaySnapshot {
  cursor: string | null;
  pending_events: number;
  last_replayed_event_id: string | null;
  deferred_leader_notification: boolean;
}

export interface ReadinessSnapshot {
  ready: boolean;
  reasons: string[];
}

// Rust RuntimeCommand variants (serde tag="command")
export type RuntimeCommand =
  | { command: 'AcquireAuthority'; owner: string; lease_id: string; leased_until: string }
  | { command: 'RenewAuthority'; owner: string; lease_id: string; leased_until: string }
  | { command: 'QueueDispatch'; request_id: string; target: string; metadata?: Record<string, unknown> }
  | { command: 'MarkNotified'; request_id: string; channel: string }
  | { command: 'MarkDelivered'; request_id: string }
  | { command: 'MarkFailed'; request_id: string; reason: string }
  | { command: 'RemoveDispatchRecords'; request_ids: string[] }
  | { command: 'RequestReplay'; cursor?: string }
  | { command: 'CaptureSnapshot' }
  | { command: 'CreateMailboxMessage'; team_name?: string; message_id: string; from_worker: string; to_worker: string; body: string }
  | { command: 'MarkMailboxNotified'; team_name?: string; message_id: string }
  | { command: 'MarkMailboxDelivered'; team_name?: string; message_id: string };

// Rust RuntimeEvent variants (serde tag="event")
export type RuntimeEvent =
  | { event: 'AuthorityAcquired'; owner: string; lease_id: string; leased_until: string }
  | { event: 'AuthorityRenewed'; owner: string; lease_id: string; leased_until: string }
  | { event: 'DispatchQueued'; request_id: string; target: string; metadata?: Record<string, unknown> }
  | { event: 'DispatchNotified'; request_id: string; channel: string }
  | { event: 'DispatchDelivered'; request_id: string }
  | { event: 'DispatchFailed'; request_id: string; reason: string }
  | { event: 'DispatchRecordsRemoved'; request_ids: string[] }
  | { event: 'ReplayRequested'; cursor?: string }
  | { event: 'SnapshotCaptured'; dispatch_records?: DispatchRecord[] }
  | { event: 'MailboxMessageCreated'; team_name?: string | null; message_id: string; from_worker: string; to_worker: string; body?: string }
  | { event: 'MailboxNotified'; team_name?: string | null; message_id: string }
  | { event: 'MailboxDelivered'; team_name?: string | null; message_id: string };

export interface DispatchRecord {
  request_id: string;
  target: string;
  status: 'pending' | 'notified' | 'delivered' | 'failed';
  created_at: string;
  notified_at: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
}

export interface MailboxRecord {
  team_name?: string | null;
  message_id: string;
  from_worker: string;
  to_worker: string;
  body: string;
  created_at: string;
  notified_at: string | null;
  delivered_at: string | null;
}

// ---------------------------------------------------------------------------
// Bridge class
// ---------------------------------------------------------------------------

/**
 * Raised when the runtime protocol or compatibility output is invalid.
 *
 * Distinguishing parse failure from spawn failure (which `run()` already wraps
 * in a generic `Error`) lets callers — e.g. dispatch loops in
 * `team/state/dispatch.ts` — react with a typed `instanceof` check instead of
 * inspecting error messages, and to mark the affected command failed without
 * tearing down the surrounding watcher loop.
 */
export class RuntimeBridgeError extends Error {
  readonly context: { command?: string; stdoutPreview?: string; cause?: unknown };

  constructor(
    message: string,
    context: { command?: string; stdoutPreview?: string; cause?: unknown } = {},
  ) {
    super(message);
    this.name = 'RuntimeBridgeError';
    this.context = context;
  }
}

export interface RuntimeBinaryDiscoveryOptions {
  debugPath?: string;
  releasePath?: string;
  fallbackBinary?: string;
  exists?: (path: string) => boolean;
  platform?: NodeJS.Platform;
  inspection?: boolean;
}

function binaryNameForPlatform(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'omx-runtime.exe' : 'omx-runtime';
}

export function resolveRuntimeBinaryPath(options: RuntimeBinaryDiscoveryOptions = {}): string {
  const exists = options.exists ?? existsSync;
  const platform = options.platform ?? process.platform;
  const envOverride = process.env.OMX_RUNTIME_BINARY?.trim();
  if (envOverride) return envOverride;

  // Prefer the managed verified-runtime cache for npm installs (macOS arm64
  // `omx-runtime` is not shipped inside the npm tarball — it lives in the
  // GitHub release manifest and is hydrated to the native cache). Check the
  // verified cache BEFORE repo-local target fallbacks so a global install
  // does not fall back to `omx-runtime` on PATH via the old resolution order.
  // Only active when caller uses the default `exists` (production path) to
  // preserve test determinism when a custom `exists` is injected.
  if (!options.exists) {
    try {
      let version: string | undefined;
      try {
        const packagePath = join(getPackageRoot(), 'package.json');
        const raw = options.inspection ? readBoundedRuntimeText(packagePath, 1024 * 1024)
          : readFileSync(packagePath, 'utf-8');
        version = (JSON.parse(raw) as { version?: string }).version?.trim();
      } catch { /* no version — skip cache check */ }
      if (version) {
        // Lazy require to avoid static cycle: native-assets ↔ bridge.
        // Must go through createRequire(): this module compiles to ESM
        // ("type": "module"), where a bare `require()` throws a ReferenceError
        // that the catch below would otherwise swallow, silently skipping the
        // verified cache lookup and falling back to a PATH-only resolution.
        const nodeRequire = createRequire(import.meta.url);
        const { resolveCachedNativeBinaryCandidatePaths } = nodeRequire('../cli/native-assets.js') as typeof import('../cli/native-assets.js');
        const cands = resolveCachedNativeBinaryCandidatePaths('omx-runtime' as never, version, platform as NodeJS.Platform, process.arch, process.env as unknown as Record<string, string>);
        const verifyCandidate = options.inspection
          ? (p: string) => isVerifiedDarwinRuntimeBinary(p, true) : isVerifiedCachedRuntimeBinarySync;
        for (const p of cands) if (verifyCandidate(p)) return p;
      }
    } catch { /* best-effort */ }
  }

  const binaryName = binaryNameForPlatform(platform);
  const workspaceDebug = options.debugPath
    ? platform === 'win32'
      ? `${options.debugPath}.exe`
      : options.debugPath
    : resolve(__bridge_dirname, '../../target/debug', binaryName);
  if (exists(workspaceDebug)) return workspaceDebug;

  const workspaceRelease = options.releasePath
    ? platform === 'win32'
      ? `${options.releasePath}.exe`
      : options.releasePath
    : resolve(__bridge_dirname, '../../target/release', binaryName);
  if (exists(workspaceRelease)) return workspaceRelease;

  return options.fallbackBinary ?? binaryName;
}

export function resolveBridgeStateDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return resolveCanonicalTeamStateRoot(cwd, env);
}

export function isStrictDispatchRecord(record: unknown): record is DispatchRecord {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const value = record as Record<string, unknown>;
  const requiredFields = [
    'request_id', 'target', 'status', 'created_at', 'notified_at',
    'delivered_at', 'failed_at', 'reason', 'metadata',
  ];
  if (requiredFields.some((field) => !Object.prototype.hasOwnProperty.call(value, field))) return false;
  const requestId = value.request_id as string;
  const target = value.target as string;
  return typeof requestId === 'string'
    && requestId.trim().length > 0
    && requestId === requestId.trim()
    && typeof target === 'string'
    && target.trim().length > 0
    && target === target.trim()
    && ['pending', 'notified', 'delivered', 'failed'].includes(String(value.status))
    && typeof value.created_at === 'string'
    && (value.notified_at === null || typeof value.notified_at === 'string')
    && (value.delivered_at === null || typeof value.delivered_at === 'string')
    && (value.failed_at === null || typeof value.failed_at === 'string')
    && (value.reason === null || typeof value.reason === 'string')
    && (value.metadata === null || (typeof value.metadata === 'object' && !Array.isArray(value.metadata)));
}

export class RuntimeBridge {
  private binaryPath: string;
  private stateDir: string | undefined;
  private enabled: boolean;
  private compatibleBinaryIdentity: string | null = null;

  constructor(options: { stateDir?: string; binaryPath?: string } = {}) {
    this.enabled = process.env.OMX_RUNTIME_BRIDGE !== '0';
    this.stateDir = options.stateDir;
    this.binaryPath = options.binaryPath ?? resolveRuntimeBinaryPath();
  }

  /** Whether the bridge is enabled (OMX_RUNTIME_BRIDGE != '0'). */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** Execute a RuntimeCommand and return the resulting RuntimeEvent. */
  execCommand(cmd: RuntimeCommand, options?: { compact?: boolean }): RuntimeEvent {
    this.assertCompatible();
    // The executing process checks its own capability before touching state.
    const args = ['exec-scoped', JSON.stringify(cmd)];
    if (this.stateDir) args.push(`--state-dir=${this.stateDir}`);
    if (options?.compact) args.push('--compact');
    let stdout: string;
    try {
      stdout = this.run(args, cmd.command === 'CaptureSnapshot');
    } catch (cause) {
      if (cause instanceof Error && (cause.message.includes('unknown subcommand `exec-scoped`')
        || cause.message.includes('omx-runtime requires team-mailbox-scope-v1'))) {
        throw new RuntimeBridgeError('omx-runtime requires exec-scoped with team-mailbox-scope-v1; rebuild or upgrade the runtime', { command: 'schema', cause });
      }
      throw cause;
    }
    // Non-JSON stdout means the runtime contract was violated (truncated pipe,
    // schema drift, panic before flush). Surface a typed error so dispatch
    // callers can mark the command failed instead of bubbling SyntaxError up
    // through unrelated layers.
    try {
      return JSON.parse(stdout) as RuntimeEvent;
    } catch (cause) {
      throw new RuntimeBridgeError(
        `omx-runtime exec returned non-JSON output for ${cmd.command}`,
        { command: cmd.command, stdoutPreview: stdout.slice(0, 200), cause },
      );
    }
  }

  /** Remove dispatch records through the authoritative events-backed runtime store. */
  removeDispatchRecords(requestIds: readonly string[]): Extract<RuntimeEvent, { event: 'DispatchRecordsRemoved' }> {
    const event = this.execCommand({ command: 'RemoveDispatchRecords', request_ids: [...requestIds] });
    if (event.event !== 'DispatchRecordsRemoved') {
      throw new RuntimeBridgeError('omx-runtime returned an unexpected dispatch removal event', {
        command: 'RemoveDispatchRecords',
      });
    }
    return event;
  }

  /** Read the current RuntimeSnapshot. */
  readSnapshot(): RuntimeSnapshot {
    const args = ['snapshot', '--json'];
    if (this.stateDir) args.push(`--state-dir=${this.stateDir}`);
    const stdout = this.run(args);
    // Same parse hazard as execCommand: a partial snapshot pipe surfaces
    // here as a SyntaxError that the caller almost never expects.
    try {
      return JSON.parse(stdout) as RuntimeSnapshot;
    } catch (cause) {
      throw new RuntimeBridgeError('omx-runtime snapshot returned non-JSON output', {
        command: 'snapshot',
        stdoutPreview: stdout.slice(0, 200),
        cause,
      });
    }
  }

  /** Initialize a fresh state directory. */
  initStateDir(dir: string): void {
    this.assertCompatible();
    this.run(['init', dir]);
    this.stateDir = dir;
  }

  /** Read a Rust-authored compatibility file as typed JSON. */
  readCompatFile<T>(filename: string): T | null {
    if (!this.stateDir) return null;
    const filePath = join(this.stateDir, filename);
    if (!existsSync(filePath)) return null;
    // Compat files cross a Rust→JS boundary and can be observed mid-rename
    // (`writeAtomic` swaps a tmp file into place) or empty (truncate-then-write).
    // The only sane recovery is to return null so HUD/dispatch fall through to
    // their JS-inferred state for this tick — throwing here would abort the
    // entire query path. `readFileSync` itself can also raise EACCES/EISDIR
    // on edge cases; treat those identically.
    let content: string;
    try {
      content = readFileSync(filePath, 'utf-8');
    } catch {
      return null;
    }
    return safeJsonParse<T | null>(content, null);
  }

  /** Read authority snapshot from compatibility file. */
  readAuthority(): AuthoritySnapshot | null {
    return this.readCompatFile<AuthoritySnapshot>('authority.json');
  }

  /** Read readiness snapshot from compatibility file. */
  readReadiness(): ReadinessSnapshot | null {
    return this.readCompatFile<ReadinessSnapshot>('readiness.json');
  }

  /** Read backlog snapshot from compatibility file. */
  readBacklog(): BacklogSnapshot | null {
    return this.readCompatFile<BacklogSnapshot>('backlog.json');
  }

  /**
   * Read dispatch records from compatibility file.
   * Transforms Rust format ({ records: [...] }) to flat array,
   * and maps `target` → `to_worker` + merges metadata fields.
   */
  readDispatchRecords(): DispatchRecord[] {
    const raw = this.readCompatFile<{ records: DispatchRecord[] }>('dispatch.json');
    if (!raw?.records) return [];
    return raw.records;
  }

  /** Read authoritative dispatch compatibility output, failing closed on unavailable or malformed state. */
  readDispatchRecordsStrict(): DispatchRecord[] {
    if (!this.stateDir) throw new RuntimeBridgeError('dispatch compatibility state directory is unavailable', { command: 'dispatch-read' });
    const filePath = join(this.stateDir, 'dispatch.json');
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
    } catch (cause) {
      throw new RuntimeBridgeError('dispatch compatibility output is unavailable or malformed', { command: 'dispatch-read', cause });
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { records?: unknown }).records)) {
      throw new RuntimeBridgeError('dispatch compatibility output has an invalid shape', { command: 'dispatch-read' });
    }
    const records = (parsed as { records: unknown[] }).records;
    if (records.some((record) => !isStrictDispatchRecord(record))) {
      throw new RuntimeBridgeError('dispatch compatibility output contains an invalid record', { command: 'dispatch-read' });
    }
    return records as DispatchRecord[];
  }

  /** Read mailbox records from compatibility file. */
  readMailboxRecords(): MailboxRecord[] {
    const raw = this.readCompatFile<{ records: MailboxRecord[] }>('mailbox.json');
    if (!raw?.records) return [];
    return raw.records;
  }

  // -------------------------------------------------------------------------
  // Runtime validation and process execution
  // -------------------------------------------------------------------------

  /** Validate the runtime before callers perform non-runtime side effects. */
  assertCompatible(): void {
    const binaryIdentity = runtimeBinaryStatIdentity(this.binaryPath);
    if (binaryIdentity !== null && this.compatibleBinaryIdentity === binaryIdentity) return;
    let stdout: string;
    try {
      stdout = this.run(['schema', '--json']);
    } catch (cause) {
      if (isRuntimeTransportError(cause)) throw cause;
      throw new RuntimeBridgeError(cause instanceof Error ? cause.message : 'omx-runtime schema failed', { command: 'schema', cause });
    }
    let schema;
    try {
      schema = JSON.parse(stdout);
    } catch (cause) {
      throw new RuntimeBridgeError('omx-runtime schema returned non-JSON output', { command: 'schema', cause });
    }
    if (!Array.isArray(schema?.capabilities) || !schema.capabilities.includes('team-mailbox-scope-v1')) {
      throw new RuntimeBridgeError('omx-runtime requires team-mailbox-scope-v1; rebuild or upgrade the runtime', { command: 'schema' });
    }
    const expectedCommands = [
      'acquire-authority', 'renew-authority', 'queue-dispatch',
      'mark-notified', 'mark-delivered', 'mark-failed', 'remove-dispatch-records',
      'request-replay', 'capture-snapshot',
    ];
    const missing = expectedCommands.filter((command) => !Array.isArray(schema.commands) || !schema.commands.includes(command));
    if (missing.length > 0) {
      throw new RuntimeBridgeError(`omx-runtime schema missing commands: ${missing.join(', ')}`, { command: 'schema' });
    }
    this.compatibleBinaryIdentity = binaryIdentity;
  }

  private run(args: string[], spoolStdout = false): string {
    // Full dispatch snapshots can exceed execFileSync's pipe buffer.
    const outputDir = spoolStdout ? mkdtempSync(join(tmpdir(), 'omx-runtime-output-')) : undefined;
    const outputPath = outputDir ? join(outputDir, 'stdout') : undefined;
    let outputFd: number | undefined;
    try {
      if (outputPath) outputFd = openSync(outputPath, 'wx', 0o600);
      let result: string;
      try {
        result = execFileSync(this.binaryPath, args, {
          encoding: 'utf-8',
          timeout: 10_000,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          stdio: ['pipe', outputFd ?? 'pipe', 'pipe'],
        });
      } catch (err: unknown) {
        const execErr = err as { stderr?: string; message?: string };
        const stderr = execErr.stderr?.trim() ?? execErr.message ?? 'unknown error';
        throw new Error(`omx-runtime ${args[0]} failed: ${stderr}`, { cause: err });
      }
      return outputPath ? readFileSync(outputPath, 'utf-8') : result;
    } finally {
      if (outputFd !== undefined) closeSync(outputFd);
      if (outputDir) rmSync(outputDir, { recursive: true, force: true });
    }
  }
}

// ---------------------------------------------------------------------------
// Module-level bridge cache for convenience
// ---------------------------------------------------------------------------

const defaultBridges = new Map<string, RuntimeBridge>();

function defaultBridgeCacheKey(stateDir: string | undefined): string {
  return [
    stateDir ? resolve(stateDir) : '',
    process.env.OMX_RUNTIME_BINARY ?? '',
    process.env.OMX_RUNTIME_BRIDGE ?? '',
    process.env.OMX_NATIVE_CACHE_DIR ?? '',
    process.env.PATH ?? process.env.Path ?? '',
  ].join('\0');
}

export function getDefaultBridge(stateDir?: string): RuntimeBridge {
  const key = defaultBridgeCacheKey(stateDir);
  let bridge = defaultBridges.get(key);
  if (!bridge) {
    bridge = new RuntimeBridge({ stateDir });
    defaultBridges.set(key, bridge);
  }
  return bridge;
}

export function isRuntimeTransportError(error: unknown): boolean {
  const cause = error instanceof Error
    ? error.cause as (NodeJS.ErrnoException & { signal?: string | null; status?: number | null }) | undefined
    : undefined;
  return typeof cause?.code === 'string'
    && cause.status == null
    && cause.signal == null
    && ['EACCES', 'ENOENT', 'ENOTDIR', 'ENOEXEC', 'EPERM'].includes(cause.code);
}

export function preflightRuntimeBridge(stateDir: string): void {
  if (!isBridgeEnabled()) return;
  try {
    getDefaultBridge(stateDir).assertCompatible();
  } catch (error) {
    if (!isRuntimeTransportError(error)) throw error;
  }
}

export function isBridgeEnabled(): boolean {
  return process.env.OMX_RUNTIME_BRIDGE !== '0';
}

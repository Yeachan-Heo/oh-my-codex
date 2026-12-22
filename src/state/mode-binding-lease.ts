import { spawn, execFileSync, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, realpath, rmdir, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBaseStateDir } from '../mcp/state-paths.js';
import { JsonChildClient } from './pinned-atomic-file-darwin-client.js';
import { pinAtomicFile } from './pinned-atomic-file.js';
import { resolveRuntimeBinaryPath } from '../runtime/bridge.js';

interface PinnedLockNamespace {
  path: string;
  handle: FileHandle;
  identity: { dev: number; ino: number };
  marker?: { path: string; handle: FileHandle; bytes: Buffer; ctimeNs: bigint; mtimeNs: bigint };
  birthNs?: bigint;
}

export interface CanonicalModeBindingIdentity {
  path: string;
  leasePath: string;
  namespacePath: string;
  stateRootPath: string;
  stateRootIdentity: { dev: number; ino: number } | null;
}

interface ModeBindingOwnerContext {
  held: ReadonlySet<string>;
  excluded: ReadonlySet<string>;
  bindings: ReadonlyMap<string, {
    leasePath: string;
    authorizedBaseStateDir?: string;
    stateRootIdentity: { dev: number; ino: number } | null;
  }>;
  authorizedRoots: ReadonlySet<string>;
}

const ownerContext = new AsyncLocalStorage<ModeBindingOwnerContext>();
const ownerQueues = new Map<string, Promise<void>>();

async function withLocalOwnerQueue<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const tail = ownerQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolveGate) => { release = resolveGate; });
  const queued = tail.finally(() => gate);
  ownerQueues.set(key, queued);
  await tail.catch(() => undefined);
  try { return await operation(); }
  finally {
    release();
    if (ownerQueues.get(key) === queued) ownerQueues.delete(key);
  }
}

async function canonicalizeProspectivePath(path: string): Promise<string> {
  const missing: string[] = [];
  let cursor = path;
  for (;;) {
    try { return join(await realpath(cursor), ...missing.reverse()); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(cursor);
      if (parent === cursor) throw error;
      missing.push(basename(cursor));
      cursor = parent;
    }
  }
}

export function assertCanonicalModeBindingLeaseSupported(): void {
  assertSupportedPlatform();
}

export async function resolveValidatedCanonicalModeBinding(
  path: string,
  authorizedBaseStateDir?: string,
): Promise<CanonicalModeBindingIdentity> {
  assertSupportedPlatform();
  const absolute = resolve(path);
  const selectedRoot = authorizedBaseStateDir ? resolve(authorizedBaseStateDir) : null;
  const stateMarker = `${sep}.omx${sep}state${sep}`;
  const markerIndex = absolute.lastIndexOf(stateMarker);
  let rawStateRoot: string;
  let relative: string;
  if (selectedRoot) {
    const prefix = `${selectedRoot}${sep}`;
    if (!absolute.startsWith(prefix)) throw new Error('mode binding path must be inside the authorized state root');
    rawStateRoot = selectedRoot;
    relative = absolute.slice(prefix.length);
  } else {
    if (markerIndex < 1) throw new Error('mode binding path must be inside canonical .omx/state');
    rawStateRoot = absolute.slice(0, markerIndex + stateMarker.length - 1);
    relative = absolute.slice(markerIndex + stateMarker.length);
  }
  const parts = relative.split(sep);
  const validName = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/u.test(value);
  const validSession = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value);
  if (!(parts.length === 1 && validName(parts[0])
    || parts.length === 3 && parts[0] === 'sessions' && validSession(parts[1]) && validName(parts[2]))) {
    throw new Error('mode binding path has an invalid canonical scope');
  }
  const canonicalStateRoot = await canonicalizeProspectivePath(rawStateRoot);
  const canonicalPath = join(canonicalStateRoot, ...parts);
  const canonicalOwnerPath = join(canonicalStateRoot, parts.at(-1)!);
  const namespaceParent = basename(canonicalStateRoot) === 'state' && basename(dirname(canonicalStateRoot)) === '.omx'
    ? dirname(dirname(canonicalStateRoot))
    : dirname(canonicalStateRoot);
  const namespacePath = join(namespaceParent, '.omx-state-locks');
  let stateRootIdentity: { dev: number; ino: number } | null = null;
  try {
    const visibleRoot = await lstat(canonicalStateRoot);
    if (!visibleRoot.isDirectory() || visibleRoot.isSymbolicLink()) throw new Error('authorized state root must be a real directory');
    stateRootIdentity = { dev: visibleRoot.dev, ino: visibleRoot.ino };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return {
    path: canonicalPath,
    leasePath: join(namespacePath, `${canonicalModeBindingLeaseKey(canonicalOwnerPath)}.lock`),
    namespacePath,
    stateRootPath: canonicalStateRoot,
    stateRootIdentity,
  };
}

export async function withCanonicalModeBindingLease<T>(
  binding: CanonicalModeBindingIdentity,
  operation: () => Promise<T>,
): Promise<T> {
  assertSupportedPlatform();
  const namespace = await pinCanonicalStateLockNamespace(binding.namespacePath);
  const key = basename(binding.leasePath).slice(0, -'.lock'.length);
  let mutex: JsonChildClient | undefined;
  let client: JsonChildClient | undefined;
  let primaryError: unknown;
  try {
    mutex = new JsonChildClient(spawn(resolveRuntimeBinaryPath(), [
      'lease-mutex', namespace.path, String(namespace.identity.dev), String(namespace.identity.ino), `${key}.mutex`,
    ], { cwd: namespace.path, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), 'canonical mode binding native mutex');
    await mutex.initialize({ timeoutMs: 35_000 });
    await assertPinnedLockNamespace(namespace);
    await mutex.request({ op: 'assert' });
    const nonce = `${Date.now()}-${randomBytes(12).toString('hex')}`;
    const child = spawn(process.execPath,
      [fileURLToPath(new URL('./mode-binding-lease-helper.js', import.meta.url)), key, nonce,
        String(namespace.identity.dev), String(namespace.identity.ino)],
      { cwd: namespace.path, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    canonicalModeBindingLeaseTestHooks.onHelperSpawn?.(child);
    client = new JsonChildClient(child, 'canonical mode binding lease helper');
    await client.initialize({ timeoutMs: 35_000 });
    await assertPinnedLockNamespace(namespace);
    await client.request({ op: 'assert' });
    await canonicalModeBindingLeaseTestHooks.afterAcquire?.(namespace.path);
    await assertPinnedLockNamespace(namespace);
    await mutex.request({ op: 'assert' });
    await client.request({ op: 'assert' });
    const result = await operation();
    await assertPinnedLockNamespace(namespace);
    await mutex.request({ op: 'assert' });
    await client.request({ op: 'assert' });
    await assertPinnedStateRoot(binding);
    return result;
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    let cleanupError: unknown;
    try { await client?.close(); } catch (error) { cleanupError = error; }
    try { await mutex?.close(); } catch (error) { cleanupError ??= error; }
    try { await namespace.marker?.handle.close(); } catch (error) { cleanupError ??= error; }
    try { await namespace.handle.close(); } catch (error) { cleanupError ??= error; }
    if (primaryError === undefined && cleanupError !== undefined) throw cleanupError;
  }
}

export async function withModeBindingOwnerTransaction<T>(
  path: string,
  work: () => Promise<T>,
  authorizedBaseStateDir?: string,
): Promise<T> {
  const inherited = ownerContext.getStore();
  const rawPath = resolve(path);
  const inheritedBinding = inherited?.bindings.get(rawPath);
  const contains = (root: string) => {
    const candidate = relative(resolve(root), rawPath);
    return candidate === '' || candidate !== '..'
      && !candidate.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && !isAbsolute(candidate);
  };
  const inheritedAuthority = [...(inherited?.authorizedRoots ?? [])].find(contains);
  const selectedAuthority = getBaseStateDir();
  const effectiveAuthority = authorizedBaseStateDir ?? inheritedBinding?.authorizedBaseStateDir
    ?? inheritedAuthority ?? (contains(selectedAuthority) ? selectedAuthority : undefined);
  let binding: CanonicalModeBindingIdentity;
  try { binding = await resolveValidatedCanonicalModeBinding(path, effectiveAuthority); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOTSUP') throw error;
    const fallbackIdentity = `legacy:${rawPath}`;
    if (inherited?.held.has(fallbackIdentity)) return work();
    const runFallback = () => {
      const held = new Set(inherited?.held ?? []);
      const excluded = new Set(inherited?.excluded ?? []);
      const bindings = new Map(inherited?.bindings ?? []);
      const authorizedRoots = new Set(inherited?.authorizedRoots ?? []);
      held.add(fallbackIdentity);
      excluded.delete(fallbackIdentity);
      bindings.set(rawPath, {
        leasePath: fallbackIdentity,
        authorizedBaseStateDir: effectiveAuthority,
        stateRootIdentity: null,
      });
      if (effectiveAuthority) authorizedRoots.add(resolve(effectiveAuthority));
      return ownerContext.run({ held, excluded, bindings, authorizedRoots }, work);
    };
    return withLocalOwnerQueue(fallbackIdentity, runFallback);
  }
  const lockIdentity = binding.leasePath;
  if (inheritedBinding && inheritedBinding.leasePath !== lockIdentity) {
    throw new Error('mode binding path identity changed inside the owner transaction');
  }
  if (inheritedBinding?.stateRootIdentity && (!binding.stateRootIdentity
    || binding.stateRootIdentity.dev !== inheritedBinding.stateRootIdentity.dev
    || binding.stateRootIdentity.ino !== inheritedBinding.stateRootIdentity.ino)) {
    throw new Error('mode binding state root identity changed inside the owner transaction');
  }
  if (inherited?.held.has(lockIdentity)) {
    if (inheritedBinding && !inheritedBinding.stateRootIdentity && binding.stateRootIdentity) {
      inheritedBinding.stateRootIdentity = binding.stateRootIdentity;
    }
    return work();
  }
  const runWithLease = async () => {
    const held = new Set(inherited?.held ?? []);
    const excluded = new Set(inherited?.excluded ?? []);
    const bindings = new Map(inherited?.bindings ?? []);
    const authorizedRoots = new Set(inherited?.authorizedRoots ?? []);
    held.add(lockIdentity);
    excluded.delete(lockIdentity);
    const ownerBinding = {
      leasePath: lockIdentity,
      authorizedBaseStateDir: effectiveAuthority,
      stateRootIdentity: binding.stateRootIdentity,
    };
    bindings.set(rawPath, ownerBinding);
    if (effectiveAuthority) authorizedRoots.add(resolve(effectiveAuthority));
    const result = await ownerContext.run({ held, excluded, bindings, authorizedRoots }, work);
    const finalBinding = await resolveValidatedCanonicalModeBinding(path, effectiveAuthority);
    if (ownerBinding.stateRootIdentity && (!finalBinding.stateRootIdentity
      || finalBinding.stateRootIdentity.dev !== ownerBinding.stateRootIdentity.dev
      || finalBinding.stateRootIdentity.ino !== ownerBinding.stateRootIdentity.ino)) {
      throw new Error('mode binding state root identity changed inside the owner transaction');
    }
    return result;
  };
  if (inherited?.excluded.has(lockIdentity)) return withCanonicalModeBindingLease(binding, runWithLease);
  return withLocalOwnerQueue(lockIdentity, () => withCanonicalModeBindingLease(binding, runWithLease));
}

export function outsideModeBindingOwnerTransaction<T>(work: () => T): T {
  const inherited = ownerContext.getStore();
  const excluded = new Set(inherited?.excluded ?? []);
  for (const path of inherited?.held ?? []) excluded.add(path);
  return ownerContext.run({ held: new Set(), excluded, bindings: new Map(), authorizedRoots: new Set() }, work);
}

export async function assertModeBindingOwnerIdentity(path: string, authorizedBaseStateDir?: string): Promise<void> {
  const context = ownerContext.getStore();
  const rawPath = resolve(path);
  const owner = context?.bindings.get(rawPath);
  if (!owner || !context?.held.has(owner.leasePath)) throw new Error('canonical state owner transaction missing');
  const binding = await resolveValidatedCanonicalModeBinding(path, authorizedBaseStateDir ?? owner.authorizedBaseStateDir);
  if (binding.leasePath !== owner.leasePath || owner.stateRootIdentity && (!binding.stateRootIdentity
    || binding.stateRootIdentity.dev !== owner.stateRootIdentity.dev
    || binding.stateRootIdentity.ino !== owner.stateRootIdentity.ino)) {
    throw new Error('mode binding state root identity changed inside the owner transaction');
  }
}

function assertSupportedPlatform(): void {
  const platform = canonicalModeBindingLeaseTestHooks.platform ?? process.platform;
  if (platform !== 'darwin' && platform !== 'linux') {
    throw Object.assign(new Error(`canonical mode binding leases are unsupported on ${platform}`), { code: 'ENOTSUP' });
  }
}

function canonicalModeBindingLeaseKey(path: string): string {
  return createHash('sha256').update(resolve(path)).digest('hex');
}

async function assertPinnedStateRoot(binding: CanonicalModeBindingIdentity): Promise<void> {
  if (!binding.stateRootIdentity) return;
  const visible = await lstat(binding.stateRootPath);
  if (!visible.isDirectory() || visible.isSymbolicLink()
    || visible.dev !== binding.stateRootIdentity.dev || visible.ino !== binding.stateRootIdentity.ino) {
    throw new Error('mode binding state root identity changed inside the owner transaction');
  }
}

async function readLockNamespaceIdentity(path: string): Promise<{ dev: number; ino: number }> {
  const value = await lstat(path);
  if (!value.isDirectory() || value.isSymbolicLink()) throw new Error('canonical mode binding lease namespace must be a real directory');
  return { dev: value.dev, ino: value.ino };
}

async function assertPinnedLockNamespace(namespace: PinnedLockNamespace): Promise<void> {
  const opened = await namespace.handle.stat();
  const visible = await readLockNamespaceIdentity(namespace.path);
  if (opened.dev !== namespace.identity.dev || opened.ino !== namespace.identity.ino
    || visible.dev !== namespace.identity.dev || visible.ino !== namespace.identity.ino) {
    throw new Error('canonical mode binding lease namespace changed');
  }
  if (process.platform === 'darwin') {
    const precise = await namespace.handle.stat({ bigint: true });
    if (precise.uid !== BigInt(process.getuid!()) || (precise.mode & 0o022n) !== 0n
        || namespace.birthNs !== undefined && precise.birthtimeNs !== namespace.birthNs) {
      throw new Error('canonical mode binding lease namespace metadata changed');
    }
  }
  if (namespace.marker) {
    await assertDarwinMarker(namespace.marker);
  }
}

function parseNamespaceMarker(bytes: Buffer): { dev: number; ino: number } | null {
  try {
    const parsed = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    return typeof parsed.dev === 'number' && typeof parsed.ino === 'number'
      ? { dev: parsed.dev, ino: parsed.ino }
      : null;
  } catch {
    return null;
  }
}

// Keep the durable marker independent of mount-local st_dev. Live descriptor
// and path checks still use st_dev + st_ino throughout the native lease.
async function darwinEvidence(handle: FileHandle): Promise<{ canonical: Buffer; bootNs: bigint; birthNs: bigint }> {
  const stat = await handle.stat({ bigint: true });
  const result = spawnSync(resolveRuntimeBinaryPath(), ['namespace-identity'], {
    stdio: ['ignore', 'pipe', 'pipe', handle.fd], encoding: 'utf8', timeout: 5000,
  });
  if (result.error || result.status !== 0) throw new Error('canonical mode binding lease APFS identity unavailable');
  const { volume, bootNs } = JSON.parse(result.stdout) as { volume: string; bootNs: string };
  if (typeof volume !== 'string' || !/^[0-9a-f]{32}$/.test(volume) || /^0+$/.test(volume)
      || typeof bootNs !== 'string' || !/^[1-9][0-9]*$/.test(bootNs)
      || stat.ino <= 0n || stat.ino > BigInt(Number.MAX_SAFE_INTEGER) || stat.birthtimeNs <= 0n) {
    throw new Error('canonical mode binding lease APFS identity unavailable');
  }
  const canonical = Buffer.from(`${JSON.stringify({ version: 2, volume, ino: Number(stat.ino), birthNs: String(stat.birthtimeNs) })}\n`);
  const observedBoot = BigInt(bootNs);
  const simulatedBoot = canonicalModeBindingLeaseTestHooks.bootNs;
  return { canonical, bootNs: simulatedBoot !== undefined && simulatedBoot > observedBoot ? simulatedBoot : observedBoot, birthNs: stat.birthtimeNs };
}

async function assertDarwinMarker(marker: NonNullable<PinnedLockNamespace['marker']>): Promise<void> {
  const before = await marker.handle.stat({ bigint: true });
  const visible = await lstat(marker.path, { bigint: true });
  const bytes = Buffer.alloc(marker.bytes.length + 1);
  const { bytesRead } = await marker.handle.read(bytes, 0, bytes.length, 0);
  const after = await marker.handle.stat({ bigint: true });
  const finalVisible = await lstat(marker.path, { bigint: true });
  if (!before.isFile() || !visible.isFile() || before.nlink !== 1n || visible.nlink !== 1n
      || before.uid !== BigInt(process.getuid!()) || (before.mode & 0o022n) !== 0n || before.dev !== visible.dev || before.ino !== visible.ino
      || before.ctimeNs !== marker.ctimeNs || before.mtimeNs !== marker.mtimeNs
      || before.size !== visible.size || before.ctimeNs !== visible.ctimeNs || before.mtimeNs !== visible.mtimeNs
      || before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs
      || finalVisible.dev !== before.dev || finalVisible.ino !== before.ino || finalVisible.ctimeNs !== before.ctimeNs
      || bytesRead !== marker.bytes.length || !bytes.subarray(0, bytesRead).equals(marker.bytes)) {
    throw new Error('canonical mode binding lease namespace marker changed');
  }
}

// Publish a descriptor-pinned new directory using atomic no-replace rename.
// A contender that loses publication may only remove its own empty directory.
function renameNoReplace(from: string, to: string): boolean {
  const { outcome } = JSON.parse(execFileSync(resolveRuntimeBinaryPath(), ['fs-rename-no-replace', from, to], {
    encoding: 'utf8', timeout: 5000,
  })) as { outcome: string };
  if (outcome === 'moved') return true;
  if (outcome === 'not-moved') return false;
  throw new Error('namespace initialization no-replace unavailable');
}

async function openDarwinNamespace(path: string): Promise<{ handle: FileHandle; evidence?: Awaited<ReturnType<typeof darwinEvidence>> }> {
  const flags = fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW;
  const openExisting = async () => {
    await readLockNamespaceIdentity(path);
    try { return await open(path, flags); }
    catch (error) {
      // Preserve the explicit unsafe-namespace diagnostic if a symlink or
      // non-directory replaced the observed path before open.
      if (['ELOOP', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        await readLockNamespaceIdentity(path);
      }
      throw error;
    }
  };
  try { return { handle: await openExisting() }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  let markerExists = false;
  try { await lstat(`${path}.identity.json`); markerExists = true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (markerExists) {
    // A concurrent creator may already have published; an orphan marker must
    // never acquire a newly created namespace.
    return { handle: await openExisting() };
  }
  const temp = await mkdtemp(`${path}.init-`);
  const opened = await open(temp, flags);
  let moved = false;
  try {
    const stat = await opened.stat();
    const visible = await readLockNamespaceIdentity(temp);
    if (stat.dev !== visible.dev || stat.ino !== visible.ino) throw new Error('namespace initialization directory changed');
    const evidence = await darwinEvidence(opened);
    if (renameNoReplace(temp, path)) {
      moved = true;
      return { handle: opened, evidence };
    }
    // Close and remove the losing temporary directory before opening the winner.
  } finally {
    if (!moved) {
      try {
        const stat = await opened.stat();
        const visible = await readLockNamespaceIdentity(temp);
        if (stat.dev !== visible.dev || stat.ino !== visible.ino) throw new Error('namespace initialization directory changed');
        await rmdir(temp);
      } finally { await opened.close(); }
    }
  }
  return { handle: await openExisting() };
}

// A complete marker becomes visible atomically. Never overwrite an existing
// marker, even if a different process creates it after the initial check.
async function publishDarwinMarker(namespace: PinnedLockNamespace, markerPath: string, bytes: Buffer): Promise<{ dev: bigint; ino: bigint }> {
  const temp = `${markerPath}.init-${randomBytes(16).toString('hex')}`;
  const handle = await open(temp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
  let moved = false;
  try {
    await handle.writeFile(bytes);
    await handle.sync();
    const before = await handle.stat({ bigint: true });
    const visible = await lstat(temp, { bigint: true });
    if (!visible.isFile() || visible.nlink !== 1n || visible.dev !== before.dev || visible.ino !== before.ino) {
      throw new Error('canonical mode binding lease namespace marker initialization changed');
    }
    await canonicalModeBindingLeaseTestHooks.beforeNamespacePublication?.(namespace.path);
    await assertPinnedLockNamespace(namespace);
    const finalSource = await lstat(temp, { bigint: true });
    if (!finalSource.isFile() || finalSource.nlink !== 1n || finalSource.dev !== before.dev || finalSource.ino !== before.ino
        || finalSource.mtimeNs !== before.mtimeNs || finalSource.ctimeNs !== before.ctimeNs) {
      throw new Error('canonical mode binding lease namespace marker initialization changed');
    }
    if (!renameNoReplace(temp, markerPath)) {
      throw new Error('canonical mode binding lease namespace marker already exists or publication unavailable');
    }
    moved = true;
    const published = await lstat(markerPath, { bigint: true });
    if (!published.isFile() || published.dev !== before.dev || published.ino !== before.ino || published.nlink !== 1n) {
      throw new Error('canonical mode binding lease namespace marker initialization changed');
    }
    await assertPinnedLockNamespace(namespace);
    return { dev: before.dev, ino: before.ino };
  } finally {
    try {
      if (!moved) {
        const before = await handle.stat();
        const visible = await lstat(temp);
        if (!visible.isFile() || visible.dev !== before.dev || visible.ino !== before.ino || visible.nlink !== 1) {
          throw new Error('canonical mode binding lease namespace marker initialization changed');
        }
        await unlink(temp);
      }
    } finally { await handle.close(); }
  }
}

async function pinDarwinNamespace(path: string): Promise<PinnedLockNamespace> {
  const markerPath = `${path}.identity.json`;
  const { handle, evidence: creationEvidence } = await openDarwinNamespace(path);
  try {
    const stat = await handle.stat();
    const namespace: PinnedLockNamespace = { path, handle, identity: { dev: stat.dev, ino: stat.ino } };
    if (stat.uid !== process.getuid!() || (stat.mode & 0o022) !== 0) throw new Error('canonical mode binding lease namespace owner mismatch');
    await assertPinnedLockNamespace(namespace);
    const evidence = creationEvidence ?? await darwinEvidence(handle);
    namespace.birthNs = evidence.birthNs;
    const publication = creationEvidence ? await publishDarwinMarker(namespace, markerPath, evidence.canonical) : undefined;
    // A missing marker can be a concurrent creator. Only that creator may publish.
    for (let attempt = 0; ; attempt++) {
      let markerHandle: FileHandle;
      try { markerHandle = await open(markerPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || attempt >= 200) throw error;
        await assertPinnedLockNamespace(namespace);
        await new Promise<void>((done) => setTimeout(done, 10));
        continue;
      }
      try {
        const metadata = await markerHandle.stat({ bigint: true });
        if (publication && (metadata.dev !== publication.dev || metadata.ino !== publication.ino)) {
          throw new Error('canonical mode binding lease namespace marker initialization changed');
        }
        if (!metadata.isFile() || metadata.size > 256n) throw new Error('canonical mode binding lease namespace marker malformed');
        const buffer = Buffer.alloc(257);
        const { bytesRead } = await markerHandle.read(buffer, 0, buffer.length, 0);
        if (bytesRead > 256) throw new Error('canonical mode binding lease namespace marker malformed');
        const bytes = buffer.subarray(0, bytesRead);
        const legacy = Buffer.from(`${JSON.stringify(namespace.identity)}\n`);
        if (!bytes.equals(evidence.canonical)
            && !(bytes.equals(legacy) && !creationEvidence && evidence.birthNs > evidence.bootNs
              && metadata.birthtimeNs > evidence.bootNs)) {
          throw new Error('canonical mode binding lease namespace marker malformed or namespace identity mismatch');
        }
        namespace.marker = { path: markerPath, handle: markerHandle, bytes, ctimeNs: metadata.ctimeNs, mtimeNs: metadata.mtimeNs };
        await assertPinnedLockNamespace(namespace);
        return namespace;
      } catch (error) { await markerHandle.close(); throw error; }
    }
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function pinCanonicalStateLockNamespace(namespacePath: string): Promise<PinnedLockNamespace> {
  if (process.platform === 'darwin') return pinDarwinNamespace(namespacePath);
  const markerPath = `${namespacePath}.identity.json`;
  try { await mkdir(namespacePath, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const identity = await readLockNamespaceIdentity(namespacePath);
  const handle = await open(namespacePath, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
  const namespace = { path: namespacePath, handle, identity };
  try {
    await assertPinnedLockNamespace(namespace);
    const canonical = Buffer.from(`${JSON.stringify(identity)}\n`);
    const recorded = await pinCanonicalNamespaceMarker(markerPath, canonical, identity, namespace);
    if (recorded.dev !== identity.dev || recorded.ino !== identity.ino) {
      throw new Error('canonical mode binding lease namespace identity mismatch');
    }
    await assertPinnedLockNamespace(namespace);
    return namespace;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function pinCanonicalNamespaceMarker(
  markerPath: string,
  canonical: Buffer,
  identity: { dev: number; ino: number },
  namespace: PinnedLockNamespace,
): Promise<{ dev: number; ino: number }> {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    await assertPinnedLockNamespace(namespace);
    let marker: Awaited<ReturnType<typeof pinAtomicFile>>;
    try {
      marker = await pinAtomicFile(markerPath);
    } catch (error) {
      if (!isConcurrentMarkerPublication(error) || attempt === 31) throw error;
      await new Promise<void>((resolveRetry) => setTimeout(resolveRetry, 5));
      continue;
    }
    try {
      const bytes = marker.bytes;
      if (bytes !== null && bytes.equals(canonical)) return identity;
      const repairable = bytes === null
        || bytes.length < canonical.length && canonical.subarray(0, bytes.length).equals(bytes);
      if (!repairable) {
        const recorded = parseNamespaceMarker(bytes!);
        const normalized = recorded ? Buffer.from(`${JSON.stringify(recorded)}\n`) : null;
        if (!recorded || !normalized?.equals(bytes!)) {
          throw new Error('canonical mode binding lease namespace marker malformed');
        }
        return recorded;
      }
      try {
        await assertPinnedLockNamespace(namespace);
        await marker.replace(canonical);
        await assertPinnedLockNamespace(namespace);
        return identity;
      } catch (error) {
        // Replacement failures are reconciled by reopening the marker. A
        // winner is accepted only if the next pinned read is byte-exact;
        // tamper remains terminal, and persistent I/O failure is bounded.
        if (attempt === 31) throw error;
      }
    } finally {
      await marker.close();
    }
    await new Promise<void>((resolveRetry) => setTimeout(resolveRetry, 5));
  }
  throw new Error('canonical mode binding lease namespace marker retry exhausted');
}

function isConcurrentMarkerPublication(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('pinned atomic file appeared:') || message.includes('pinned atomic file changed')
    || message === 'pinned Darwin replace recovery is ambiguous'
    || message === 'supervisor completion mismatch'
    || message === 'file-invalid' || message === 'file-changed'
    || message === 'file-appeared' || message === 'recovered-file-changed';
}

const canonicalModeBindingLeaseTestHooks: {
  bootNs?: bigint;
  beforeNamespacePublication?: (namespacePath: string) => void | Promise<void>;
  afterAcquire?: (namespacePath: string) => void | Promise<void>;
  onHelperSpawn?: (child: ChildProcessWithoutNullStreams) => void;
  platform?: NodeJS.Platform;
} = {};

export function __setCanonicalModeBindingLeaseTestHooksForTests(
  hooks: typeof canonicalModeBindingLeaseTestHooks,
): void {
  canonicalModeBindingLeaseTestHooks.bootNs = hooks.bootNs;
  canonicalModeBindingLeaseTestHooks.beforeNamespacePublication = hooks.beforeNamespacePublication;
  canonicalModeBindingLeaseTestHooks.afterAcquire = hooks.afterAcquire;
  canonicalModeBindingLeaseTestHooks.onHelperSpawn = hooks.onHelperSpawn;
  canonicalModeBindingLeaseTestHooks.platform = hooks.platform;
}

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { __setCrossProcessPublishBarrierForTest } from '../../../subagents/tracker.js';
import { dispatchHookEvent } from '../dispatcher.js';
import { buildHookEvent } from '../events.js';
import { clearHookPluginState, createHookPluginSdk } from '../sdk.js';
import { hookPluginDataPath } from '../sdk/paths.js';

const pluginName = 'state-test';
const seed = '{"seed":true}';
const runnerPlugin = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function onHookEvent({ context }, sdk) {
  const { dataPath, label, key, value } = context;
  if (!label) {
    await Promise.all(Object.entries(context.entries).map(([key, value]) => sdk.state.write(key, value)));
    return;
  }

  const marker = (name) => join(process.cwd(), label + '-' + name);
  function signal(name, value) {
    const path = marker(name);
    fs.writeFileSync(path + '.tmp', JSON.stringify(value));
    fs.renameSync(path + '.tmp', path);
  }
  const readFileSync = fs.readFileSync;
  fs.readFileSync = function (path, ...args) {
    const bytes = readFileSync(path, ...args);
    if (path === dataPath) {
      signal('read', { pid: process.pid, state: JSON.parse(bytes) });
      while (!fs.existsSync(marker('release'))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
    return bytes;
  };
  const linkSync = fs.linkSync;
  let reportedContention = false;
  fs.linkSync = function (from, to) {
    try {
      linkSync(from, to);
    } catch (error) {
      if (!reportedContention && to === dataPath + '.lock' && error.code === 'EEXIST') {
        signal('waiting', process.pid);
        reportedContention = true;
      }
      throw error;
    }
  };
  syncBuiltinESMExports();
  if (context.delete) await sdk.state.delete(key);
  else await sdk.state.write(key, value);
}
`;

async function withStateFixture(test: (cwd: string, path: string) => Promise<void>): Promise<void> {
  const cwd = await mkdtemp(join(realpathSync(tmpdir()), 'omx-hook-plugin-state-'));
  const previousRoot = process.env.OMX_ROOT;
  process.env.OMX_ROOT = cwd;
  try {
    const path = hookPluginDataPath(cwd, pluginName);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, seed);
    await test(cwd, path);
  } finally {
    if (previousRoot === undefined) delete process.env.OMX_ROOT;
    else process.env.OMX_ROOT = previousRoot;
    await rm(cwd, { recursive: true, force: true });
  }
}

async function waitForMarker(cwd: string, name: string, unexpected?: string): Promise<string> {
  const path = join(cwd, name);
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (unexpected) assert.equal(existsSync(join(cwd, unexpected)), false, `${unexpected} before lock release`);
    if (existsSync(path)) return readFile(path, 'utf8');
    await delay(5);
  }
  assert.fail(`Missing runner marker ${name}`);
}

async function dispatch(cwd: string, context: Record<string, unknown>, timeoutMs = 10_000): Promise<void> {
  const { results } = await dispatchHookEvent(buildHookEvent('post-tool-use', { context }), {
    cwd,
    enabled: true,
    timeoutMs,
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, true, JSON.stringify(results[0]));
}

async function installPlugin(cwd: string): Promise<void> {
  const hooks = join(cwd, '.omx', 'hooks');
  await mkdir(hooks, { recursive: true });
  await writeFile(join(hooks, `${pluginName}.mjs`), runnerPlugin);
}

const cases = [
  {
    title: 'keeps different keys from two runners',
    first: { key: 'first', value: 1 },
    second: { key: 'second', value: 2 },
    afterFirst: { seed: true, first: 1 },
    final: { seed: true, first: 1, second: 2 },
  },
  {
    title: 'orders writes to the same key by lock acquisition',
    first: { key: 'counter', value: 1 },
    second: { key: 'counter', value: 2 },
    afterFirst: { seed: true, counter: 1 },
    final: { seed: true, counter: 2 },
  },
  {
    title: 'deletes a key written by the previous lock holder',
    first: { key: 'target', value: 1 },
    second: { key: 'target', delete: true },
    afterFirst: { seed: true, target: 1 },
    final: { seed: true },
  },
];

for (const { title, first, second, afterFirst, final } of cases) {
  it(title, async () => {
    await withStateFixture(async (cwd, dataPath) => {
      await installPlugin(cwd);
      const release = (label: string) => writeFile(join(cwd, `${label}-release`), '');
      const running = [dispatch(cwd, { ...first, dataPath, label: 'first' })];
      // Register rejection handlers while waiting for the file signals.
      const settled = running.map((job) => job.catch(() => {}));
      try {
        const firstRead = JSON.parse(await waitForMarker(cwd, 'first-read'));
        assert.deepEqual(firstRead.state, { seed: true });
        const contender = dispatch(cwd, { ...second, dataPath, label: 'second' });
        running.push(contender);
        settled.push(contender.catch(() => {}));
        const contenderPid = JSON.parse(await waitForMarker(cwd, 'second-waiting', 'second-read'));
        const owner = JSON.parse(await readFile(`${dataPath}.lock`, 'utf8'));
        assert.equal(owner.pid, firstRead.pid);
        assert.notEqual(owner.pid, contenderPid);
        assert.equal(await readFile(dataPath, 'utf8'), seed);

        await release('first');
        const secondRead = JSON.parse(await waitForMarker(cwd, 'second-read'));
        assert.equal(secondRead.pid, contenderPid);
        assert.deepEqual(secondRead.state, afterFirst);
        await release('second');
        await Promise.all(running);
        assert.deepEqual(JSON.parse(await readFile(dataPath, 'utf8')), final);
      } finally {
        await Promise.all([release('first'), release('second')]);
        await Promise.all(settled);
      }
    });
  });
}

it('keeps concurrent Promise.all writes within a single runner', async () => {
  await withStateFixture(async (cwd, path) => {
    await installPlugin(cwd);
    const entries = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`key-${i}`, i]));
    await dispatch(cwd, { entries }, 30_000);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { seed: true, ...entries });
  });
});

it('rejects malformed or non-object state without changing its bytes', async () => {
  await withStateFixture(async (cwd, path) => {
    const { state } = createHookPluginSdk({ cwd, pluginName, event: buildHookEvent('post-tool-use') });
    const invalidUtf8 = Buffer.concat([Buffer.from('{"seed":"'), Buffer.from([0xff]), Buffer.from('"}')]);
    const invalidStates = ['{"seed":true,\n', 'null', '[]', '3'].map((value) => Buffer.from(value));
    for (const bytes of [...invalidStates, invalidUtf8]) {
      await writeFile(path, bytes);
      await assert.rejects(state.all(), /JSON.*hook plugin state file/);
      await assert.rejects(state.read('seed', false), /JSON.*hook plugin state file/);
      await assert.rejects(state.write('new', true), /JSON.*hook plugin state file/);
      await assert.rejects(state.delete('seed'), /JSON.*hook plugin state file/);
      await assert.rejects(clearHookPluginState(cwd, pluginName), /JSON.*hook plugin state file/);
      assert.deepEqual(await readFile(path), bytes);
      assert.deepEqual(await readdir(dirname(path)), ['data.json']);
    }
  });
});

it('clears both files from the plugin root selected at invocation', async () => {
  await withStateFixture(async (cwd, path) => {
    const tmuxPath = join(dirname(path), 'tmux.json');
    const otherRoot = join(cwd, 'other-root');
    const otherTmuxPath = join(otherRoot, '.omx', 'state', 'hooks', 'plugins', pluginName, 'tmux.json');
    await mkdir(dirname(otherTmuxPath), { recursive: true });
    await writeFile(tmuxPath, '{}');
    await writeFile(otherTmuxPath, '{}');
    const clearing = clearHookPluginState(cwd, pluginName);
    process.env.OMX_ROOT = otherRoot;
    await clearing;
    await assert.rejects(readFile(path), { code: 'ENOENT' });
    await assert.rejects(readFile(tmuxPath), { code: 'ENOENT' });
    assert.equal(await readFile(otherTmuxPath, 'utf8'), '{}');
  });
});

it('keeps the published file intact on publication failure and permits a retry', async () => {
  await withStateFixture(async (cwd, path) => {
    const { state } = createHookPluginSdk({ cwd, pluginName, event: buildHookEvent('post-tool-use') });
    if (process.platform !== 'win32') await chmod(path, 0o640);
    __setCrossProcessPublishBarrierForTest(() => {
      assert.equal(readFileSync(path, 'utf8'), seed);
      throw new Error('injected publication failure');
    });
    try {
      await assert.rejects(state.write('failed', 1), /injected publication failure/);
    } finally {
      __setCrossProcessPublishBarrierForTest(null);
    }
    assert.equal(await readFile(path, 'utf8'), seed);
    assert.deepEqual(await readdir(dirname(path)), ['data.json']);
    await state.write('retried', 2);
    assert.deepEqual(await state.all(), { seed: true, retried: 2 });
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o640);
  });
});

it('preserves the write restriction on a read-only state file', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async () => {
  await withStateFixture(async (cwd, path) => {
    const { state } = createHookPluginSdk({ cwd, pluginName, event: buildHookEvent('post-tool-use') });
    await chmod(path, 0o400);
    await assert.rejects(state.write('new', true), { code: 'EACCES' });
    await assert.rejects(state.delete('seed'), { code: 'EACCES' });
    assert.equal(await readFile(path, 'utf8'), seed);
    assert.equal((await stat(path)).mode & 0o777, 0o400);
    assert.deepEqual(await readdir(dirname(path)), ['data.json']);
  });
});

it('preserves a linked state file and its target on rejected updates', { skip: process.platform === 'win32' }, async () => {
  await withStateFixture(async (cwd, path) => {
    const { state } = createHookPluginSdk({ cwd, pluginName, event: buildHookEvent('post-tool-use') });
    const target = join(cwd, 'linked-state.json');
    await rename(path, target);
    await symlink(target, path);
    await assert.rejects(state.write('new', true), /symbolic link/);
    await assert.rejects(state.delete('seed'), /symbolic link/);
    assert.equal(await readlink(path), target);
    assert.equal(await readFile(target, 'utf8'), seed);
  });
});

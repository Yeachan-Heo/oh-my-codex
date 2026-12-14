import { spawn } from 'node:child_process';
import { closeSync, writeSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const [, , runnerPath, graceMs] = process.argv;

process.once('message', ({ nodeOptions }: { nodeOptions?: string }) => {
  if (!process.connected) return;
  // Remain in the group and reap the runner before the final group signal.
  process.on('SIGTERM', () => {});

  const runner = spawn(process.execPath, [runnerPath], {
    stdio: 'inherit',
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
  });
  const runnerReaped = new Promise<void>((resolve) => {
    runner.once('exit', () => resolve());
    runner.on('error', (error) => {
      if (runner.pid !== undefined) return;
      try {
        writeSync(2, error.message);
      } catch {
        // The caller may already have closed stderr.
      }
      resolve();
    });
  });
  void runnerReaped.then(() => {
    for (const fd of [0, 1, 2]) closeSync(fd);
    if (process.connected) process.send?.('runner-exited', () => {});
  });

  let released = false;
  process.once('message', (message) => {
    if (message !== 'release') return;
    released = true;
    if (process.connected) process.disconnect?.();
  });
  process.once('disconnect', async () => {
    if (released) return;

    process.kill(0, 'SIGTERM');
    await delay(Number(graceMs));
    runner.kill('SIGKILL');
    await runnerReaped;
    // The dispatcher lives outside this group and reaps this supervisor.
    process.kill(0, 'SIGKILL');
  });
});

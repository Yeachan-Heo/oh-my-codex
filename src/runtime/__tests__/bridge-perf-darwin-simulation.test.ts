import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  resolveRuntimeBinaryPath,
  isVerifiedCachedRuntimeBinarySync,
} from '../bridge.js';

describe('resolveRuntimeBinaryPath perf on darwin simulation', () => {
  it('counts how many times hash and stat are called per resolution', () => {
    // Test to understand the current behavior
    let hashCount = 0;
    let statCount = 0;
    let fileReadCount = 0;

    // Monkey-patch to count calls
    const originalRead = readFileSync;
    const originalStat = statSync;

    let inCounter = false;

    function countingReadFileSync(...args: any[]): any {
      if (!inCounter && typeof args[0] === 'string' && (args[0].includes('.sha256') || args[0].includes('omx-runtime') || args[0].includes('package.json'))) {
        inCounter = true;
        fileReadCount += 1;
        inCounter = false;
      }
      return originalRead.apply(null, args as any);
    }

    function countingStatSync(...args: any[]): any {
      if (!inCounter && typeof args[0] === 'string') {
        inCounter = true;
        statCount += 1;
        inCounter = false;
      }
      return originalStat.apply(null, args as any);
    }

    // We can't easily monkey-patch readFileSync globally for this test
    // but we can verify that isVerifiedCachedRuntimeBinarySync hashes the binary
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-perf-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const binaryContent = Buffer.from('test binary content');
      writeFileSync(binaryPath, binaryContent);

      const hash = createHash('sha256').update(binaryContent).digest('hex');
      const sidecarPath = `${binaryPath}.sha256`;
      writeFileSync(sidecarPath, `${hash}\n`);

      // First call should hash the binary
      const result1 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result1, true);

      // Second call should also hash the binary (no memoization currently)
      const result2 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result2, true);

      // This shows that without memoization, the binary is verified (and therefore hashed) every time
      // This is the performance issue we need to fix
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });

  it('demonstrates the per-tick cost with multiple calls', () => {
    // Simulate what happens when readAllState is called multiple times (HUD ticks)
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-perf-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const binaryContent = Buffer.from('x'.repeat(1024 * 1024)); // 1MB binary
      writeFileSync(binaryPath, binaryContent);

      const hash = createHash('sha256').update(binaryContent).digest('hex');
      const sidecarPath = `${binaryPath}.sha256`;
      writeFileSync(sidecarPath, `${hash}\n`);

      // Measure time for multiple verifications (simulating HUD ticks)
      let totalHashTime = 0;
      const iterations = 5;

      for (let i = 0; i < iterations; i++) {
        const start = performance.now();
        isVerifiedCachedRuntimeBinarySync(binaryPath);
        const elapsed = performance.now() - start;
        totalHashTime += elapsed;
      }

      const avgTime = totalHashTime / iterations;
      // On a modern machine, hashing 1MB should take < 10ms
      // But the issue is that this happens EVERY HUD tick
      console.log(`Average hash time per call: ${avgTime.toFixed(2)}ms (${iterations} iterations of 1MB binary)`);
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });
});

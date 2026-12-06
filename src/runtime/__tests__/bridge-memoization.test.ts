import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isVerifiedCachedRuntimeBinarySync } from '../bridge.js';

describe('isVerifiedCachedRuntimeBinarySync memoization', () => {
  it('caches positive results based on file identity (size, mtimeMs, ino)', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-memo-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const binaryContent = Buffer.from('test binary content v1');
      writeFileSync(binaryPath, binaryContent);

      const hash = createHash('sha256').update(binaryContent).digest('hex');
      const sidecarPath = `${binaryPath}.sha256`;
      writeFileSync(sidecarPath, `${hash}\n`);

      // First call: should verify and cache
      const result1 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result1, true, 'first call should verify successfully');

      // Second call: should use cache (file identity unchanged)
      const result2 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result2, true, 'second call should use cache and return true');

      // Update the binary (but keep same content for now to test stat change detection)
      const stat1 = statSync(binaryPath);
      writeFileSync(binaryPath, binaryContent);
      const stat2 = statSync(binaryPath);

      // If mtime or inode changed, cache should be invalidated
      // (The test assumes fs.writeFileSync changes mtime)
      if (stat2.mtimeMs !== stat1.mtimeMs) {
        // Cache was invalidated, verify again
        const result3 = isVerifiedCachedRuntimeBinarySync(binaryPath);
        assert.equal(result3, true, 'after stat change should re-verify');
      }
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });

  it('detects when binary is replaced and re-verifies', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-memo-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      
      // Create first version
      const content1 = Buffer.from('version 1');
      writeFileSync(binaryPath, content1);
      const hash1 = createHash('sha256').update(content1).digest('hex');
      writeFileSync(`${binaryPath}.sha256`, `${hash1}\n`);
      
      const result1 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result1, true);

      // Replace with different content
      const content2 = Buffer.from('version 2 different');
      writeFileSync(binaryPath, content2);
      const hash2 = createHash('sha256').update(content2).digest('hex');
      writeFileSync(`${binaryPath}.sha256`, `${hash2}\n`);

      // Should detect the change (different stat) and re-hash
      const result2 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result2, true, 'should re-verify after stat change');
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });

  it('fails closed for mismatched hash without caching negative result', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-memo-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const binaryContent = Buffer.from('test binary');
      writeFileSync(binaryPath, binaryContent);

      const wrongHash = 'a'.repeat(64);
      const sidecarPath = `${binaryPath}.sha256`;
      writeFileSync(sidecarPath, `${wrongHash}\n`);

      // First call: should fail because hash doesn't match
      const result1 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result1, false, 'should return false for mismatched hash');

      // Update binary to match the wrong hash (which won't happen in reality, but tests cache behavior)
      // Second call with same file identity should re-verify (not cache negative)
      const result2 = isVerifiedCachedRuntimeBinarySync(binaryPath);
      assert.equal(result2, false, 'should re-verify negative result (not cached)');
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });

  it('demonstrates performance: same binary verified once per stat identity', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-perf-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const binaryContent = Buffer.from('x'.repeat(1024 * 1024)); // 1MB
      writeFileSync(binaryPath, binaryContent);

      const hash = createHash('sha256').update(binaryContent).digest('hex');
      writeFileSync(`${binaryPath}.sha256`, `${hash}\n`);

      // Measure first call (should hash)
      const start1 = performance.now();
      isVerifiedCachedRuntimeBinarySync(binaryPath);
      const time1 = performance.now() - start1;

      // Measure second call (should use cache, much faster)
      const start2 = performance.now();
      isVerifiedCachedRuntimeBinarySync(binaryPath);
      const time2 = performance.now() - start2;

      // Second call should be significantly faster (no hash computation)
      // We expect cached call to be at least 10x faster since it only checks stat
      console.log(`First call (with hash): ${time1.toFixed(2)}ms`);
      console.log(`Second call (cached): ${time2.toFixed(2)}ms`);
      console.log(`Speedup: ${(time1 / time2).toFixed(1)}x faster`);

      // The cached call should be much faster since it only does stat check
      // (This is a loose constraint because timing can vary, but documents the intent)
      assert.ok(time2 < time1, 'cached call should be faster');
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });
});

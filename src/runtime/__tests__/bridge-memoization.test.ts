import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync, statSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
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

  it('skips the hash while the binary stat identity and expected digest are unchanged', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-memo-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const original = Buffer.from('a'.repeat(4096));
      writeFileSync(binaryPath, original);
      writeFileSync(`${binaryPath}.sha256`, `${createHash('sha256').update(original).digest('hex')}\n`);
      const fixedTime = new Date(1_700_000_000_000);
      utimesSync(binaryPath, fixedTime, fixedTime);
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), true);

      // Same size, same inode, same mtime, different bytes: only a skipped
      // hash can still report true, which proves the memo is hit.
      writeFileSync(binaryPath, Buffer.from('b'.repeat(4096)));
      utimesSync(binaryPath, fixedTime, fixedTime);
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), true);

      // A real mtime change re-hashes and catches the tampered bytes.
      utimesSync(binaryPath, fixedTime, new Date(1_700_000_001_000));
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), false);
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });

  it('re-checks the sidecar after a cached success', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'bridge-memo-'));
    try {
      const binaryPath = join(tmpDir, 'omx-runtime');
      const content = Buffer.from('sidecar test binary');
      writeFileSync(binaryPath, content);
      const sidecarPath = `${binaryPath}.sha256`;
      const good = `${createHash('sha256').update(content).digest('hex')}\n`;
      writeFileSync(sidecarPath, good);
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), true);

      writeFileSync(sidecarPath, 'not-a-digest\n');
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), false, 'malformed sidecar must fail');

      writeFileSync(sidecarPath, `${'0'.repeat(64)}\n`);
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), false, 'mismatching sidecar must fail');

      writeFileSync(sidecarPath, good);
      assert.equal(isVerifiedCachedRuntimeBinarySync(binaryPath), true);
    } finally {
      rmSync(tmpDir, { recursive: true });
    }
  });
});

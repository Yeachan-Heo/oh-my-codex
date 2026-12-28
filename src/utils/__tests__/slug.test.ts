import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toUnicodeSlug } from '../slug.js';

describe('toUnicodeSlug', () => {
  it('keeps the existing slug for ASCII input', () => {
    assert.equal(toUnicodeSlug('  Fix: Login_flow (v2)!  ', 80), 'fix-login-flow-v2');
  });

  it('keeps letters and combining marks from other scripts', () => {
    assert.equal(toUnicodeSlug('결제 API 개선', 80), '결제-api-개선');
    assert.equal(toUnicodeSlug('支付/优化', 80), '支付-优化');
    assert.equal(toUnicodeSlug('हिन्दी नाम', 80), 'हिन्दी-नाम');
  });

  it('gives composed and decomposed names the same slug', () => {
    assert.equal(toUnicodeSlug('결제-개선'.normalize('NFD'), 80), '결제-개선');
  });

  it('strips path separators and traversal segments', () => {
    assert.equal(toUnicodeSlug('../../결제/../개선', 80), '결제-개선');
  });

  it('truncates by code point without splitting surrogate pairs', () => {
    assert.equal(toUnicodeSlug('𠮷'.repeat(5), 3), '𠮷'.repeat(3));
  });

  it('caps the slug at 255 UTF-8 bytes without splitting a code point', () => {
    assert.equal(toUnicodeSlug('𠮷'.repeat(64), 80), '𠮷'.repeat(63));
    assert.equal(toUnicodeSlug(`ab${'𠮷'.repeat(64)}`, 80), `ab${'𠮷'.repeat(63)}`);
    assert.equal(toUnicodeSlug('가'.repeat(100), 80), '가'.repeat(80));
  });

  it('does not end in a separator when truncation lands on one', () => {
    for (const letter of ['a', '가']) {
      const slug = toUnicodeSlug(`${letter.repeat(47)} next`, 48);
      assert.equal(slug, letter.repeat(47));
      assert.equal(toUnicodeSlug(slug, 48), slug);
    }
    // Same at the byte cap: 252 + 2 + 1 bytes puts the separator on the 255th byte.
    assert.equal(toUnicodeSlug(`${'𠮷'.repeat(63)}ab 가`, 80), `${'𠮷'.repeat(63)}ab`);
  });

  it('returns an empty string when nothing usable remains', () => {
    assert.equal(toUnicodeSlug('🎉 !!!', 80), '');
  });
});

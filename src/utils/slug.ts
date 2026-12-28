/**
 * Path-safe slug that keeps letters, marks and digits from every script, so
 * names such as `결제-개선` and `로그인-개선` stay distinct instead of both
 * collapsing to the caller's fallback. NFC-normalized because macOS can hand
 * back decomposed file names. ASCII input yields the same slug as `[^a-z0-9]+`.
 *
 * Returns an empty string when nothing usable remains; callers own the fallback.
 */
export function toUnicodeSlug(value: string, maxLength: number): string {
  const slug = value
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  // Truncate by code point so a surrogate pair is never split.
  return Array.from(slug).slice(0, maxLength).join('');
}

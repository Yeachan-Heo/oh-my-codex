// Common POSIX limit for a single path component, in bytes.
const MAX_COMPONENT_BYTES = 255;

/**
 * Path-safe slug that keeps letters, marks and digits from every script, so
 * names such as `결제-개선` and `로그인-개선` stay distinct instead of both
 * collapsing to the caller's fallback. NFC-normalized because macOS can hand
 * back decomposed file names. ASCII input is split the same way as `[^a-z0-9]+`.
 *
 * `maxLength` counts code points; the result also never exceeds 255 UTF-8 bytes.
 * Returns an empty string when nothing usable remains; callers own the fallback.
 */
export function toUnicodeSlug(value: string, maxLength: number): string {
  const slug = value
    .toLowerCase()
    // Invisible (emoji `⚙️` carries one). Drop before NFC, since a selector blocks composition.
    .replace(/\p{Variation_Selector}/gu, '')
    .normalize('NFC')
    // \p{M} minus enclosing marks (\p{Me}), so the keycap in `1️⃣` acts as a separator.
    .replace(/[^\p{L}\p{Mn}\p{Mc}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  // Truncate by code point so a surrogate pair is never split.
  let result = '';
  let bytes = 0;
  for (const char of Array.from(slug).slice(0, maxLength)) {
    bytes += Buffer.byteLength(char, 'utf8');
    if (bytes > MAX_COMPONENT_BYTES) break;
    result += char;
  }
  // Truncation can land on a separator; trim it so slugifying the result again is a no-op.
  return result.replace(/-+$/, '');
}

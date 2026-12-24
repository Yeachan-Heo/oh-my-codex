/**
 * Encode literal text for a direct tmux argv such as
 * `tmux send-keys -t <target> -l -- <text>` or
 * `tmux set-buffer -b <name> -- <text>`.
 *
 * tmux parses an unescaped trailing `;` in an argument as a command separator
 * and drops it before the target command receives the payload. Backslash-escaping
 * only that terminating separator preserves it, including when the payload
 * already ends with one or more literal backslashes.
 *
 * This encoding applies to direct argv calls only: payloads embedded in a
 * single-quoted tmux command string (for example `if-shell`) are already
 * protected by that transport and must stay unescaped.
 */
export function encodeTmuxLiteralText(text: string): string {
  return text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
}

export function normalizeTmuxLiteralLinebreaks(text: string): string {
  // `send-keys -l` without bracketed paste treats CR/LF as submit keys, both
  // in direct argv and in single-quoted guarded command strings.
  return text.replace(/\r\n?|\n/g, ' ');
}

export function buildTmuxLiteralSendKeysArgv(target: string, text: string): string[] {
  const safe = normalizeTmuxLiteralLinebreaks(text);
  return ['send-keys', '-t', target, '-l', '--', encodeTmuxLiteralText(safe)];
}

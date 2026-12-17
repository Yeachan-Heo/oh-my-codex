/**
 * Encode literal text for a direct `tmux send-keys -t <target> -l -- <text>` argv.
 *
 * tmux parses an unescaped trailing `;` in an argument as a command separator
 * and drops it before send-keys receives the payload. Backslash-escaping only
 * that terminating separator preserves it, including when the payload already
 * ends with one or more literal backslashes.
 *
 * This encoding applies to direct argv calls only: payloads embedded in a
 * single-quoted tmux command string (for example `if-shell`) are already
 * protected by that transport and must stay unescaped.
 */
export function encodeTmuxLiteralText(text: string): string {
  return text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
}

export function buildTmuxLiteralSendKeysArgv(target: string, text: string): string[] {
  return ['send-keys', '-t', target, '-l', '--', encodeTmuxLiteralText(text)];
}

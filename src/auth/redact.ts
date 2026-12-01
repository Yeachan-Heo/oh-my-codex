import { StringDecoder } from "node:string_decoder";

const JSON_OAUTH_TOKEN_FIELD_PATTERN = /(["'](?:access_token|refresh_token|id_token)["']\s*:\s*)(["'])(?:\\.|(?!\2)[^\\])*\2/gi;

const SECRET_PATTERNS: RegExp[] = [
  JSON_OAUTH_TOKEN_FIELD_PATTERN,
  /\b(?:access|refresh|id)_token\b\s*[:=]\s*["']?[^"'\s,}]+/gi,
  /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\b(?:session|auth|api)[_-]?token\b\s*[:=]\s*["']?[^"'\s,}]+/gi,
  // GitHub tokens: ghp_ (classic PAT), gho_ (OAuth), ghu_ (user-to-server), ghs_ (server-to-server), ghr_ (refresh)
  /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/g,
  // GitHub fine-grained PAT
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // AWS Access Key ID (AKIA followed by 16-32 alphanumeric chars)
  /\bAKIA[0-9A-Z]{16,}\b/g,
];

export function redactAuthSecrets(value: unknown): string {
  let text = value instanceof Error ? value.message : String(value);
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (match) => {
      if (pattern === JSON_OAUTH_TOKEN_FIELD_PATTERN) {
        return match.replace(/(:\s*)(["']).*\2$/s, "$1$2[REDACTED]$2");
      }
      const separator = match.match(/[:=]/)?.[0];
      if (separator) return `${match.slice(0, match.indexOf(separator) + 1)} [REDACTED]`;
      if (/^bearer\s/i.test(match)) return "Bearer [REDACTED]";
      // Preserve token type prefixes for GitHub and AWS tokens
      if (/^gh[pousr]_/.test(match)) return `${match.slice(0, 4)}[REDACTED]`;
      if (/^github_pat_/.test(match)) return "github_pat_[REDACTED]";
      if (/^AKIA/.test(match)) return "AKIA[REDACTED]";
      return "[REDACTED]";
    });
  }
  return text;
}

const MAX_STDERR_RECORD_LENGTH = 64 * 1024;
/**
 * A boundary decision only inspects the tail of the buffer, so a small window
 * of suppressed text is as authoritative as the whole record.
 */
const SECRET_BOUNDARY_WINDOW_LENGTH = 256;

/** Keep pretty-printed token fields together when the value starts on the next line. */
const INCOMPLETE_SECRET_PATTERN = /(?:["']?(?:access_token|refresh_token|id_token|(?:session|auth|api)[_-]?token)["']?\s*[:=]?|\bbearer)\s*$/i;

/**
 * Retains the trailing bytes needed to judge the next newline boundary.
 * Whitespace runs are collapsed so an unbounded blank tail cannot push a key
 * name out of the window; the boundary pattern ends in `\s*$` and matches a
 * collapsed run identically.
 */
function appendSecretBoundaryWindow(window: string, text: string): string {
  const joined = `${window}${text}`.replace(/\s{2,}/g, " ");
  return joined.length > SECRET_BOUNDARY_WINDOW_LENGTH
    ? joined.slice(-SECRET_BOUNDARY_WINDOW_LENGTH)
    : joined;
}

/** Redact complete stderr records rather than arbitrary OS pipe chunks. */
export function createAuthStderrRedactor(emit: (text: string) => void): {
  write: (chunk: Buffer) => void;
  end: () => void;
} {
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let dropping = false;
  // Trailing bytes of the suppressed record, kept so suppression can end at a
  // boundary that is provably not inside a pretty-printed token field.
  let suppressedBoundaryWindow = "";
  const accept = (text: string) => {
    for (const part of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      if (dropping) {
        // Never release suppressed bytes. Resume only once a newline boundary
        // is reached whose retained tail cannot precede a secret value.
        suppressedBoundaryWindow = appendSecretBoundaryWindow(suppressedBoundaryWindow, part);
        if (!part.endsWith("\n")) continue;
        if (INCOMPLETE_SECRET_PATTERN.test(suppressedBoundaryWindow)) continue;
        dropping = false;
        suppressedBoundaryWindow = "";
        continue;
      }
      pending += part;
      if (pending.length > MAX_STDERR_RECORD_LENGTH) {
        emit("[omx auth] oversized stderr record suppressed\n");
        const boundaryWindow = appendSecretBoundaryWindow("", pending);
        pending = "";
        // A part ending in a newline already completed the oversized record, so
        // suppression must stop here instead of consuming the next record.
        // Keep suppressing only when the retained tail could precede a secret
        // value, or when the record is still open.
        if (part.endsWith("\n") && !INCOMPLETE_SECRET_PATTERN.test(boundaryWindow)) {
          suppressedBoundaryWindow = "";
          dropping = false;
          continue;
        }
        suppressedBoundaryWindow = boundaryWindow;
        dropping = true;
        continue;
      }
      if (!part.endsWith("\n")) continue;
      if (!INCOMPLETE_SECRET_PATTERN.test(pending)) {
        emit(redactAuthSecrets(pending));
        pending = "";
      }
    }
  };
  return {
    write: (chunk) => accept(decoder.write(chunk)),
    end: () => {
      accept(decoder.end());
      if (pending) emit(redactAuthSecrets(pending));
      pending = "";
    },
  };
}

import { analyzeTomlSource } from "./toml-source.js";

// Quoted table keys may themselves contain brackets (for example project paths).
const TABLE_HEADER = /^\[.+\]\s*(#.*)?$/;

export function readTopLevelTomlString(
  content: string,
  key: string,
): string | null {
  let inTopLevel = true;
  const { lines, lineStartsOutsideMultiline } = analyzeTomlSource(content);
  for (const [index, line] of lines.entries()) {
    if (!lineStartsOutsideMultiline[index]) continue;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (TABLE_HEADER.test(trimmed)) {
      inTopLevel = false;
      continue;
    }
    if (!inTopLevel) continue;
    const keyMatch = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=\s*([\s\S]*)$/);
    if (!keyMatch || keyMatch[1] !== key) continue;
    const rawValue = keyMatch[2];
    if (rawValue.startsWith('"""') || rawValue.startsWith("'''")) {
      const linesWithEol = splitLinesWithEol(content);
      let end = index;
      while (end + 1 < lines.length && !lineStartsOutsideMultiline[end + 1]) {
        end += 1;
      }
      let rawBlock = rawValue.slice(3);
      for (let lineIndex = index + 1; lineIndex <= end; lineIndex += 1) {
        rawBlock += linesWithEol[lineIndex - 1]!.eol + linesWithEol[lineIndex]!.text;
      }
      return parseTomlMultilineStringValue(rawBlock, rawValue[0] as '"' | "'");
    }
    const match = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^#]*?)\s*(?:#.*)?$/);
    if (!match || match[1] !== key) continue;
    return parseTomlStringValue(match[2]);
  }
  return null;
}

export function upsertTopLevelTomlString(
  content: string,
  key: string,
  value: string,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const assignment = `${key} = "${escapeTomlString(value)}"`;

  if (!content.trim()) {
    return assignment + eol;
  }

  const { lines, lineStartsOutsideMultiline, isUnambiguous } = analyzeTomlSource(content);
  if (!isUnambiguous) throw new Error("Cannot update TOML with unterminated strings");
  let replaced = false;
  let inTopLevel = true;

  for (let i = 0; i < lines.length; i++) {
    if (!lineStartsOutsideMultiline[i]) continue;
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (TABLE_HEADER.test(trimmed)) {
      inTopLevel = false;
      continue;
    }
    if (!inTopLevel) continue;
    const match = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
    if (match && match[1] === key) {
      let end = i;
      while (end + 1 < lines.length && !lineStartsOutsideMultiline[end + 1]) {
        end += 1;
      }
      lines.splice(i, end - i + 1, assignment);
      replaced = true;
      break;
    }
  }

  if (!replaced) {
    const firstTableIndex = lines.findIndex((line, index) =>
      lineStartsOutsideMultiline[index] && TABLE_HEADER.test(line.trim()),
    );
    if (firstTableIndex >= 0) {
      lines.splice(firstTableIndex, 0, assignment);
    } else {
      lines.push(assignment);
    }
  }

  let out = lines.join(eol);
  if (!out.endsWith(eol)) out += eol;
  return out;
}

/** Single-character escapes allowed inside a TOML basic (double-quoted) string. */
const BASIC_STRING_ESCAPES: Record<string, string> = {
  b: "\b",
  t: "\t",
  n: "\n",
  f: "\f",
  r: "\r",
  '"': '"',
  "\\": "\\",
};

/** Inverse of BASIC_STRING_ESCAPES, plus the control characters a basic string cannot hold raw. */
const BASIC_STRING_ESCAPE_BY_CHAR: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  "\b": "\\b",
  "\t": "\\t",
  "\n": "\\n",
  "\f": "\\f",
  "\r": "\\r",
};

/**
 * TOML basic strings forbid surrogate code points: `\uXXXX` and `\UXXXXXXXX` must
 * name a scalar value, so `\uD800`-`\uDFFF` (and a UTF-16 surrogate pair spelled as
 * two `\u` escapes) are invalid instead of a character. `@iarna/toml` rejects them.
 */
function isTomlSurrogateCodePoint(codePoint: number): boolean {
  return codePoint >= 0xd800 && codePoint <= 0xdfff;
}

/**
 * Decode the body of a TOML basic string.
 *
 * `upsertTopLevelTomlString` writes values with `escapeTomlString`, so reading has
 * to decode the same escapes; otherwise the reader hands back the raw TOML text and
 * every read/upsert cycle re-escapes it (`C:\Users` -> `C:\\Users` -> `C:\\\\Users`).
 * Unknown escape sequences are kept verbatim instead of throwing, matching this
 * helper's tolerant read behavior, and surrogate escapes are kept verbatim because
 * decoding them would put an unpaired surrogate into the returned string.
 */
function decodeTomlBasicString(raw: string, multiline = false): string {
  let out = "";
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] ?? "";
    if (char !== "\\") {
      out += char;
      continue;
    }

    const next = raw[index + 1];
    if (next === undefined) {
      out += char;
      break;
    }

    const simple = BASIC_STRING_ESCAPES[next];
    if (simple !== undefined) {
      out += simple;
      index += 1;
      continue;
    }

    if (multiline) {
      const lineTrimMatch = raw.slice(index + 1).match(/^[ \t]*\r?\n[ \t\r\n]*/);
      if (lineTrimMatch) {
        index += lineTrimMatch[0].length;
        continue;
      }
    }

    if (next === "u" || next === "U") {
      const hexLength = next === "u" ? 4 : 8;
      const hex = raw.slice(index + 2, index + 2 + hexLength);
      if (hex.length === hexLength && /^[0-9A-Fa-f]+$/.test(hex)) {
        const codePoint = Number.parseInt(hex, 16);
        if (codePoint <= 0x10ffff && !isTomlSurrogateCodePoint(codePoint)) {
          out += String.fromCodePoint(codePoint);
          index += 1 + hexLength;
          continue;
        }
      }
      out += char;
      continue;
    }

    out += char;
  }
  return out;
}

function splitLinesWithEol(content: string): Array<{ text: string; eol: string }> {
  const result: Array<{ text: string; eol: string }> = [];
  const regex = /\r?\n/g;
  let start = 0;
  let match: RegExpExecArray | null = regex.exec(content);
  while (match !== null) {
    result.push({ text: content.slice(start, match.index), eol: match[0] });
    start = match.index + match[0].length;
    match = regex.exec(content);
  }
  result.push({ text: content.slice(start), eol: "" });
  return result;
}

function parseTomlMultilineStringValue(
  rawBlock: string,
  delimiter: '"' | "'",
): string | null {
  const isBasic = delimiter === '"';
  let bodyEnd = -1;
  let closingEnd = -1;

  for (let index = 0; index < rawBlock.length; index += 1) {
    const char = rawBlock[index]!;
    if (isBasic && char === "\\") {
      index += 1;
      continue;
    }
    if (char !== delimiter) continue;

    let runEnd = index + 1;
    while (rawBlock[runEnd] === delimiter) runEnd += 1;
    const runLength = runEnd - index;
    if (runLength >= 3) {
      // TOML permits at most two extra delimiter characters immediately before
      // the closing triple delimiter as string content.
      if (runLength > 5) return null;
      bodyEnd = runEnd - 3;
      closingEnd = runEnd;
      break;
    }
    index = runEnd - 1;
  }

  if (bodyEnd < 0 || closingEnd < 0) return null;
  if (!/^[ \t]*(?:#[^\r\n]*)?$/.test(rawBlock.slice(closingEnd))) return null;

  let body = rawBlock.slice(0, bodyEnd);
  // TOML trims a single newline immediately following the opening delimiter.
  if (body.startsWith("\r\n")) body = body.slice(2);
  else if (body.startsWith("\n")) body = body.slice(1);

  return isBasic ? decodeTomlBasicString(body, true) : body;
}

function parseTomlStringValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return decodeTomlBasicString(trimmed.slice(1, -1));
  }
  // Literal strings never contain escapes, so their body is returned verbatim.
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function escapeTomlString(value: string): string {
  let out = "";
  for (const char of value) {
    const escaped = BASIC_STRING_ESCAPE_BY_CHAR[char];
    if (escaped !== undefined) {
      out += escaped;
      continue;
    }
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint < 0x20 || codePoint === 0x7f) {
      out += `\\u${codePoint.toString(16).padStart(4, "0").toUpperCase()}`;
      continue;
    }
    out += char;
  }
  return out;
}

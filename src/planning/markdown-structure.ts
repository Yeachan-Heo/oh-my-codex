export type MarkdownFenceChar = '`' | '~';

export interface MarkdownFenceState {
  readonly char: MarkdownFenceChar;
  readonly length: number;
}

export interface MarkdownVisibilityState {
  readonly fence: MarkdownFenceState | null;
  readonly commentDepth: number;
}

export type MarkdownScanState = 'normal' | 'fenced' | 'indented-code' | 'comment';

interface MarkdownFenceMarker {
  readonly char: MarkdownFenceChar;
  readonly length: number;
  readonly suffix: string;
}

export interface MarkdownLineInspection {
  readonly scanState: MarkdownScanState;
  readonly visibleText: string;
  readonly nextState: MarkdownVisibilityState;
}

const MARKDOWN_FENCE_PATTERN =
  /^(?: {0,3})(?<marker>`{3,}|~{3,})(?<suffix>[^\r\n]*)$/;
const MARKDOWN_FENCE_CLOSE_SUFFIX_PATTERN = /^[ \t]*$/;
const MARKDOWN_COMMENT_LINE_PATTERN = /^(?: {0,3})<!--/;
const MARKDOWN_COMMENT_OPEN = '<!--';
const MARKDOWN_COMMENT_CLOSE = '-->';

export const INITIAL_MARKDOWN_VISIBILITY_STATE: MarkdownVisibilityState = {
  fence: null,
  commentDepth: 0,
};

function readMarkdownFenceMarker(line: string): MarkdownFenceMarker | null {
  const markerMatch = line.match(MARKDOWN_FENCE_PATTERN);
  const marker = markerMatch?.groups?.marker ?? null;
  if (!marker) {
    return null;
  }
  const char = marker[0];
  if (char !== '`' && char !== '~') {
    return null;
  }
  return {
    char,
    length: marker.length,
    suffix: markerMatch?.groups?.suffix ?? '',
  };
}

export function isIndentedMarkdownCodeLine(line: string): boolean {
  return /^(?: {4,}|\t)/.test(line);
}

function advanceMarkdownCommentDepth(
  activeDepth: number,
  line: string,
): number {
  if (activeDepth === 0 && !MARKDOWN_COMMENT_LINE_PATTERN.test(line)) {
    return 0;
  }

  let depth = activeDepth;
  let index = 0;

  while (index < line.length) {
    const nextOpen = line.indexOf(MARKDOWN_COMMENT_OPEN, index);
    const nextClose = line.indexOf(MARKDOWN_COMMENT_CLOSE, index);

    if (nextOpen === -1 && nextClose === -1) {
      break;
    }
    if (nextOpen !== -1 && (nextClose === -1 || nextOpen < nextClose)) {
      depth += 1;
      index = nextOpen + MARKDOWN_COMMENT_OPEN.length;
      continue;
    }
    if (depth > 0) {
      depth -= 1;
    }
    index = nextClose + MARKDOWN_COMMENT_CLOSE.length;
  }

  return depth;
}

function advanceMarkdownFenceState(
  activeFence: MarkdownFenceState | null,
  line: string,
): MarkdownFenceState | null {
  const marker = readMarkdownFenceMarker(line);
  if (!marker) {
    return activeFence;
  }
  if (activeFence) {
    if (
      marker.char === activeFence.char
      && marker.length >= activeFence.length
      && MARKDOWN_FENCE_CLOSE_SUFFIX_PATTERN.test(marker.suffix)
    ) {
      return null;
    }
    return activeFence;
  }
  // Backtick fence info strings cannot contain backticks (unlike tilde fences).
  if (marker.char === '`' && marker.suffix.includes('`')) {
    return null;
  }
  return { char: marker.char, length: marker.length };
}

function isMarkdownCommentLine(
  state: MarkdownVisibilityState,
  line: string,
): boolean {
  return state.commentDepth > 0 || MARKDOWN_COMMENT_LINE_PATTERN.test(line);
}

function isEscapedMarkdownBacktick(line: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && line[cursor] === '\\'; cursor -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function maskMarkdownInlineCode(line: string): string {
  let masked = '';
  let copiedUntil = 0;
  let index = 0;
  while (index < line.length) {
    if (line[index] !== '`' || isEscapedMarkdownBacktick(line, index)) {
      index += 1;
      continue;
    }
    let openEnd = index;
    while (openEnd < line.length && line[openEnd] === '`') openEnd += 1;
    const runLength = openEnd - index;
    let closeEnd = -1;
    let search = openEnd;
    while (search < line.length) {
      if (line[search] !== '`') {
        search += 1;
        continue;
      }
      let runEnd = search;
      while (runEnd < line.length && line[runEnd] === '`') runEnd += 1;
      if (runEnd - search === runLength) {
        closeEnd = runEnd;
        break;
      }
      search = runEnd;
    }
    if (closeEnd === -1) {
      index = openEnd;
      continue;
    }
    masked += line.slice(copiedUntil, index) + ' '.repeat(closeEnd - index);
    copiedUntil = closeEnd;
    index = closeEnd;
  }
  return copiedUntil === 0 ? line : masked + line.slice(copiedUntil);
}

export function inspectMarkdownLine(
  state: MarkdownVisibilityState,
  line: string,
): MarkdownLineInspection {
  if (state.fence) {
    return {
      scanState: 'fenced',
      visibleText: '',
      nextState: {
        fence: advanceMarkdownFenceState(state.fence, line),
        commentDepth: state.commentDepth,
      },
    };
  }

  if (isMarkdownCommentLine(state, line)) {
    return {
      scanState: 'comment',
      visibleText: '',
      nextState: {
        fence: null,
        commentDepth: advanceMarkdownCommentDepth(state.commentDepth, line),
      },
    };
  }

  if (isIndentedMarkdownCodeLine(line)) {
    return {
      scanState: 'indented-code',
      visibleText: '',
      nextState: state,
    };
  }

  const nextFence = advanceMarkdownFenceState(null, line);
  return {
    scanState: nextFence ? 'fenced' : 'normal',
    visibleText: nextFence ? '' : maskMarkdownInlineCode(line),
    nextState: {
      fence: nextFence,
      commentDepth: 0,
    },
  };
}

// Mask Markdown code lines (fenced and indented) so marker examples in code
// blocks are not treated as live guidance boundaries.
export function maskMarkdownFencedLines(content: string): string {
  let state = INITIAL_MARKDOWN_VISIBILITY_STATE;
  return content.replace(/[^\r\n]+/g, (line, offset: number) => {
    const inspection = inspectMarkdownLine(
      state,
      offset === 0 ? line.replace(/^\uFEFF/, '') : line,
    );
    state = inspection.nextState;
    if (inspection.scanState === 'fenced' || inspection.scanState === 'indented-code') {
      return ' '.repeat(line.length);
    }
    return inspection.scanState === 'normal' ? maskMarkdownInlineCode(line) : line;
  });
}

export function collectMarkdownVisibleMatches(
  content: string,
  pattern: RegExp,
): RegExpMatchArray[] {
  const lines = content.split(/\r?\n/);
  const globalFlags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  let state = INITIAL_MARKDOWN_VISIBILITY_STATE;
  const matches: RegExpMatchArray[] = [];
  const visibleChunkLines: string[] = [];

  const flushVisibleChunk = (): void => {
    if (visibleChunkLines.length === 0) {
      return;
    }
    matches.push(
      ...visibleChunkLines
        .join('\n')
        .matchAll(new RegExp(pattern.source, globalFlags)),
    );
    visibleChunkLines.length = 0;
  };

  for (const line of lines) {
    const inspection = inspectMarkdownLine(state, line);
    if (inspection.scanState === 'normal') {
      visibleChunkLines.push(inspection.visibleText);
    } else {
      flushVisibleChunk();
    }
    state = inspection.nextState;
  }

  flushVisibleChunk();
  return matches;
}

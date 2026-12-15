#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

async function read(path: string): Promise<string> { return await readFile(path, 'utf-8'); }

const guidanceMarker = /<!--\s*OMX:GUIDANCE:/;

function replaceBetween(file: string, text: string, startMarker: string, endMarker: string, replacement: string): string {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  // Require canonical delimiters, but count compact or padded duplicates too.
  const markers = Array.from(text.matchAll(/<!--\s*(OMX:GUIDANCE:[^\s<>]+?)\s*-->/g), m => `<!-- ${m[1]} -->`);
  if (start === -1 || end < start || markers.filter(m => m === startMarker).length !== 1
    || markers.filter(m => m === endMarker).length !== 1
    || guidanceMarker.test(text.slice(start + startMarker.length, end))) {
    throw new Error(`${file}: expected one non-nested pair: ${startMarker} .. ${endMarker}`);
  }
  if (!replacement || guidanceMarker.test(replacement)) {
    throw new Error(`${file}: empty fragment or embedded guidance marker for ${startMarker}`);
  }
  return text.slice(0, start + startMarker.length) + '\n' + replacement.trimEnd() + '\n' + text.slice(end);
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const op = (await read('docs/prompt-guidance-fragments/core-operating-principles.md')).trim();
  const sr = (await read('docs/prompt-guidance-fragments/leader-specialist-routing.md')).trim();
  const vs = (await read('docs/prompt-guidance-fragments/core-verification-and-sequencing.md')).trim();
  const exC = (await read('docs/prompt-guidance-fragments/executor-constraints.md')).trim();
  const exO = (await read('docs/prompt-guidance-fragments/executor-output.md')).trim();
  const plC = (await read('docs/prompt-guidance-fragments/planner-constraints.md')).trim();
  const plI = (await read('docs/prompt-guidance-fragments/planner-investigation.md')).trim();
  const plO = (await read('docs/prompt-guidance-fragments/planner-output.md')).trim();
  const vfC = (await read('docs/prompt-guidance-fragments/verifier-constraints.md')).trim();
  const vfI = (await read('docs/prompt-guidance-fragments/verifier-investigation.md')).trim();

  const targets: Array<{ file: string; replacements: Array<[string, string, string]> }> = [
    {
      file: 'AGENTS.md',
      replacements: [
        ['<!-- OMX:GUIDANCE:OPERATING:START -->', '<!-- OMX:GUIDANCE:OPERATING:END -->', op],
        ['<!-- OMX:GUIDANCE:SPECIALIST-ROUTING:START -->', '<!-- OMX:GUIDANCE:SPECIALIST-ROUTING:END -->', sr],
        ['<!-- OMX:GUIDANCE:VERIFYSEQ:START -->', '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->', vs],
      ],
    },
    {
      file: 'templates/AGENTS.md',
      replacements: [
        ['<!-- OMX:GUIDANCE:OPERATING:START -->', '<!-- OMX:GUIDANCE:OPERATING:END -->', op],
        ['<!-- OMX:GUIDANCE:SPECIALIST-ROUTING:START -->', '<!-- OMX:GUIDANCE:SPECIALIST-ROUTING:END -->', sr],
        ['<!-- OMX:GUIDANCE:VERIFYSEQ:START -->', '<!-- OMX:GUIDANCE:VERIFYSEQ:END -->', vs],
      ],
    },
    {
      file: 'prompts/executor.md',
      replacements: [
        ['<!-- OMX:GUIDANCE:EXECUTOR:CONSTRAINTS:START -->', '<!-- OMX:GUIDANCE:EXECUTOR:CONSTRAINTS:END -->', exC],
        ['<!-- OMX:GUIDANCE:EXECUTOR:OUTPUT:START -->', '<!-- OMX:GUIDANCE:EXECUTOR:OUTPUT:END -->', exO],
      ],
    },
    {
      file: 'prompts/planner.md',
      replacements: [
        ['<!-- OMX:GUIDANCE:PLANNER:CONSTRAINTS:START -->', '<!-- OMX:GUIDANCE:PLANNER:CONSTRAINTS:END -->', plC],
        ['<!-- OMX:GUIDANCE:PLANNER:INVESTIGATION:START -->', '<!-- OMX:GUIDANCE:PLANNER:INVESTIGATION:END -->', plI],
        ['<!-- OMX:GUIDANCE:PLANNER:OUTPUT:START -->', '<!-- OMX:GUIDANCE:PLANNER:OUTPUT:END -->', plO],
      ],
    },
    {
      file: 'prompts/verifier.md',
      replacements: [
        ['<!-- OMX:GUIDANCE:VERIFIER:CONSTRAINTS:START -->', '<!-- OMX:GUIDANCE:VERIFIER:CONSTRAINTS:END -->', vfC],
        ['<!-- OMX:GUIDANCE:VERIFIER:INVESTIGATION:START -->', '<!-- OMX:GUIDANCE:VERIFIER:INVESTIGATION:END -->', vfI],
      ],
    },
  ];

  // Validate the entire set before updating any shared guidance.
  const updates = new Map<string, string>();
  for (const target of targets) {
    if (target.file === 'AGENTS.md' && !existsSync(target.file)) continue;
    const text = await read(target.file);
    let expected = text;
    for (const [start, end, replacement] of target.replacements) {
      expected = replaceBetween(target.file, expected, start, end, replacement);
    }
    if (expected !== text) updates.set(target.file, expected);
  }

  if (check) {
    if (updates.size) throw new Error(`prompt_guidance_fragment_drift:${[...updates.keys()].join(',')}`);
    console.log('prompt guidance check ok');
    return;
  }
  for (const [file, expected] of updates) await writeFile(file, expected);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

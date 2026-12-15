#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { renderGuidance } from '../utils/guidance-renderer.js';

async function read(path: string): Promise<string> { return await readFile(path, 'utf-8'); }

const guidanceMarker = /<!--\s*OMX:GUIDANCE:/;

function validatePairs(file: string, text: string): void {
  let open: string | undefined;
  const seen = new Set<string>();
  // Match the reserved prefix even when the rest of the marker is malformed.
  for (const [, id, edge] of text.matchAll(/<!--\s*OMX:GUIDANCE:(?:([^\s<>]+):(START|END)\s*-->)?/g)) {
    if (!id) throw new Error(`${file}: malformed guidance marker`);
    if (edge === 'START' && !open && !seen.has(id)) {
      open = id;
      seen.add(id);
    } else if (edge === 'END' && open === id) {
      open = undefined;
    } else {
      throw new Error(`${file}: expected one non-nested pair for ${id}`);
    }
  }
  if (open) throw new Error(`${file}: missing guidance end for ${open}`);
}

function replaceBetween(file: string, text: string, startMarker: string, endMarker: string, replacement: string): string {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start === -1 || end < start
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
    validatePairs(target.file, text);
    let expected = text;
    for (const [start, end, replacement] of target.replacements) {
      expected = replaceBetween(target.file, expected, start, end, replacement);
    }
    if (target.file === 'templates/AGENTS.md') {
      // Validate the canonical modules without writing an installed variant.
      renderGuidance(expected, { scope: 'user', installMode: 'legacy', teamEnabled: true });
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

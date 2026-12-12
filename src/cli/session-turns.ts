import { writeFile } from 'node:fs/promises';
import { buildSessionTurns, type SessionTurnsOptions, type SessionTurnsReport } from '../session-history/turns.js';

const HELP = `Usage: omx session turns <session-id> [options]

Profile recorded turns in a local active or archived session, using an exact id or
unique prefix. Tool time is the union of measured intervals inside each turn;
parallel calls are not counted twice. Only metadata is displayed.

Options:
  --turn <id>          Select an exact turn id (including sequential reuse)
  --status <status>    completed | aborted | incomplete
  --sort <order>       chronological | duration | tools | failures (default: chronological)
  --min-duration <ms>  Select turns with at least this known duration
  --offset <n>         Skip n matching turns (default: 0)
  --limit <n>          Display 1-1000 matching turns (default: 20)
  --codex-home <path>  Inspect only the supplied Codex home
  --json              Emit structured JSON
  --output <path>      Save to a new owner-only file; never overwrite existing files
  -h, --help           Show this help

Summary and diagnostics cover the whole session, before filters and pagination.
Completed means a recorded turn end, not proven task success. Incomplete does not
prove a turn is running. Unattributable events remain in session diagnostics.
Partial tool time is a lower bound. Other elapsed time is reported only with full
timing coverage; it is not an estimate of model time, idle time, or CPU usage.

Examples:
  omx session turns <id> --sort duration --limit 5
  omx session turns <id> --sort failures
  omx session turns <id> --status aborted --json --output aborted-turns.json
`;

export function parseSessionTurnsArgs(args: string[]): { options: SessionTurnsOptions; json: boolean; output?: string } {
  const parsed: { options: SessionTurnsOptions; json: boolean; output?: string } = { options: { session: '' }, json: false };
  const valuedFlags = new Set(['--turn', '--status', '--sort', '--min-duration', '--offset', '--limit', '--codex-home', '--output']);
  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (token === '--json') { parsed.json = true; continue; }
    if (!token.startsWith('-')) {
      if (!token.trim() || parsed.options.session) throw new Error(`Unexpected session turns argument: ${token}`);
      parsed.options.session = token.trim();
      continue;
    }
    const separator = token.indexOf('=');
    const flag = separator < 0 ? token : token.slice(0, separator);
    if (!valuedFlags.has(flag)) throw new Error(`Unknown session turns option: ${token}`);
    const value = separator < 0 ? args[++index] : token.slice(separator + 1);
    if (!value?.trim() || (separator < 0 && value.startsWith('-'))) throw new Error(`Missing value after ${flag}.`);
    switch (flag) {
      case '--turn': parsed.options.turn = value; break;
      case '--codex-home': parsed.options.codexHomeDir = value; break;
      case '--output': parsed.output = value; break;
      case '--status':
        if (value !== 'completed' && value !== 'aborted' && value !== 'incomplete') throw new Error('Invalid --status: expected completed, aborted, or incomplete.');
        parsed.options.status = value;
        break;
      case '--sort':
        if (value !== 'chronological' && value !== 'duration' && value !== 'tools' && value !== 'failures') {
          throw new Error('Invalid --sort: expected chronological, duration, tools, or failures.');
        }
        parsed.options.sort = value;
        break;
      case '--limit':
      case '--offset':
      case '--min-duration': {
        const min = flag === '--limit' ? 1 : 0;
        const max = flag === '--limit' ? 1000 : Number.MAX_SAFE_INTEGER;
        const number = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
          throw new Error(`Invalid ${flag}: expected an integer between ${min} and ${max}.`);
        }
        if (flag === '--limit') parsed.options.limit = number;
        else if (flag === '--offset') parsed.options.offset = number;
        else parsed.options.minDurationMs = number;
        break;
      }
    }
  }
  if (!parsed.options.session) throw new Error(`Missing session id.\n${HELP}`);
  return parsed;
}

function plain(value: string): string { return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' '); }
function duration(value: number | null): string { return value === null ? 'unknown' : `${value}ms`; }

export function formatSessionTurns(report: SessionTurnsReport): string {
  const { summary, selection, diagnostics } = report;
  const lines = [
    `Session turns: ${plain(report.session_id)}${report.archived ? ' (archived)' : ''}`,
    `Whole session: ${summary.turns} turn(s), ${summary.completed} completed, ${summary.aborted} aborted, ${summary.incomplete} incomplete.`,
    `Tools: ${summary.tool_calls} call(s), ${summary.assigned_tool_calls} assigned, ${summary.failed_tools} failed; compactions=${summary.compactions}.`,
    `Timing: ${summary.measured_turns} measured turn(s), ${summary.fully_measured_turns} with complete tool-time coverage.`,
    'Tool time merges overlapping intervals; partial measurements are lower bounds.',
    'Other elapsed time is not model time or CPU usage. Completed is not proven success; incomplete is not proof of a running turn.',
    '', `Turns: ${report.turns.length} shown, ${selection.matched_turns} match(es), offset=${selection.offset}, sort=${selection.sort}.`,
  ];
  if (!report.turns.length) lines.push('No turns matched this page.');
  for (const turn of report.turns) {
    lines.push('', `#${turn.index} ${plain(turn.turn_id ?? '(missing id)')} ${turn.status} L${turn.start_line}-${turn.end_line ?? '?'}`);
    lines.push(`  started=${turn.started_at ?? 'unknown'} ended=${turn.ended_at ?? 'unknown'} duration=${duration(turn.duration_ms)}`);
    lines.push(`  tool_time=${duration(turn.tool_time_ms)} coverage=${turn.tool_time_complete ? 'complete' : 'partial'} other_time=${duration(turn.other_time_ms)} peak_parallel=${turn.peak_parallel_tools ?? 'unknown'}`);
    lines.push(`  calls=${turn.tool_calls} completed=${turn.completed_tools} failed=${turn.failed_tools} incomplete=${turn.incomplete_tools} measured=${turn.measured_tool_calls} late_results=${turn.late_tool_results}`);
    lines.push(`  compactions=${turn.compactions} orphan_outputs=${turn.orphan_outputs} ambiguous_events=${turn.ambiguous_events}`);
    for (const tool of turn.tools) {
      const label = `${plain(tool.name ?? '(unknown)')}${tool.namespace === null ? '' : ` namespace=${plain(tool.namespace)}`}`;
      lines.push(`    ${label}: calls=${tool.calls} failed=${tool.failed} incomplete=${tool.incomplete} measured=${tool.measured_calls} sum=${duration(tool.total_duration_ms)} max=${duration(tool.max_duration_ms)}`);
    }
  }
  if (selection.has_more) lines.push('', `More turns available; use --offset ${selection.offset + report.turns.length} with the same filters and sort.`);
  const gaps = Object.entries(diagnostics).filter(([, count]) => count > 0);
  if (gaps.length) lines.push('', `Read/attribution gaps: ${gaps.map(([name, count]) => `${name}=${count}`).join(' ')}.`);
  return `${lines.join('\n')}\n`;
}

export async function sessionTurnsCommand(args: string[]): Promise<void> {
  if (args.some((arg) => arg === '--help' || arg === '-h') || args[0] === 'help') {
    console.log(HELP.trim());
    return;
  }
  const parsed = parseSessionTurnsArgs(args);
  const report = await buildSessionTurns(parsed.options);
  const content = parsed.json ? `${JSON.stringify(report, null, 2)}\n` : formatSessionTurns(report);
  if (parsed.output) {
    await writeFile(parsed.output, content, { encoding: 'utf-8', flag: 'wx', mode: 0o600 });
    console.error(`Saved session turns to ${plain(parsed.output)}`);
  } else {
    await new Promise<void>((resolve, reject) => {
      process.stdout.write(content, (error) => error ? reject(error) : resolve());
    });
  }
}

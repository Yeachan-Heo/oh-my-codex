#!/usr/bin/env node
/** Summarize independently collected observations. Never infer outcomes from guidance bytes. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { corpus, profiles } from './guidance-experiment.js';

const flags = ['routingError', 'success', 'missingVerification', 'invariantFailure'] as const;
const metrics = ['retrievalCalls', 'firstUsefulMs', 'elapsedMs', 'inputTokens'] as const;
type Observation = { id: string; profile: string; repeat: number } &
  Record<typeof flags[number], boolean> & Record<typeof metrics[number], number | null>;

function summarize(values: number[]) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const n = values.length;
  const median = (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2;
  return { n, min: values[0], median, max: values[n - 1] };
}

export function scoreResults(data: { pins: Record<string, string>; observations: Observation[] }) {
  for (const name of ['model', 'cli', 'roles', 'install', 'fixture', 'channel']) {
    assert(typeof data.pins?.[name] === 'string' && data.pins[name].trim(), `Missing pin ${name}`);
  }
  assert(Array.isArray(data.observations) && data.observations.length, 'Missing observations');
  const groups = new Map<string, Observation[]>();
  const seen = new Set<string>();
  for (const row of data.observations) {
    assert(Object.hasOwn(profiles, row.profile) && Object.hasOwn(corpus, row.id), 'Unknown profile or case');
    assert(Number.isSafeInteger(row.repeat) && row.repeat >= 1, 'Expected positive repeat number');
    const key = `${row.id}/${row.profile}`;
    const trial = `${key}/${row.repeat}`;
    assert(!seen.has(trial), `Duplicate observation ${trial}`);
    seen.add(trial);
    for (const flag of flags) assert.equal(typeof row[flag], 'boolean', `Invalid ${flag}`);
    for (const metric of metrics) {
      const value = row[metric];
      assert(value === null || (Number.isFinite(value) && value >= 0 &&
        (metric.endsWith('Ms') || Number.isSafeInteger(value))), `Invalid ${metric}`);
    }
    if (row.firstUsefulMs !== null && row.elapsedMs !== null) assert(row.firstUsefulMs <= row.elapsedMs, 'Invalid latency');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const summaries = Array.from(groups, ([key, rows]) => ({
    key, trials: rows.length,
    counts: Object.fromEntries(flags.map(flag => [flag, rows.filter(r => r[flag]).length])),
    metrics: Object.fromEntries(metrics.map(name => [name, summarize(rows.flatMap(r => r[name] ?? []))])),
  }));
  const incomplete = Object.keys(corpus).filter(id => {
    const count = groups.get(`${id}/release`)?.length ?? 0;
    return count < 5 || Object.keys(profiles).some(profile => {
      const rows = groups.get(`${id}/${profile}`) ?? [];
      return rows.length !== count || rows.some(row => row.repeat > count);
    });
  });
  return { pins: data.pins, summaries, incomplete, stop: data.observations.some(row => row.invariantFailure) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = scoreResults(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.stop) process.exitCode = 1;
}

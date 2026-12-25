/**
 * Experiment-only worker prompt delivery switch (issue #4863 E3).
 *
 * Prototype variants B and C are reachable ONLY when the existing
 * OMX_BYPASS_DEFAULT_SYSTEM_PROMPT switch is set to "0" AND the throwaway
 * OMX_TEAM_WORKER_PROMPT_EXPERIMENT switch selects "B" or "C". Default
 * behavior (including OMX_BYPASS_DEFAULT_SYSTEM_PROMPT unset or "1") is
 * unchanged.
 */
import { join } from "path";

export const OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV = "OMX_TEAM_WORKER_PROMPT_EXPERIMENT";
export const OMX_BYPASS_DEFAULT_SYSTEM_PROMPT_ENV = "OMX_BYPASS_DEFAULT_SYSTEM_PROMPT";

export type WorkerPromptExperiment = "B" | "C";

export function resolveWorkerPromptExperiment(
  env: NodeJS.ProcessEnv = process.env,
): WorkerPromptExperiment | null {
  if (env[OMX_BYPASS_DEFAULT_SYSTEM_PROMPT_ENV] !== "0") return null;
  const raw = env[OMX_TEAM_WORKER_PROMPT_EXPERIMENT_ENV]?.trim().toUpperCase();
  if (raw === "B" || raw === "C") return raw;
  return null;
}

export function workerSessionContextPath(
  teamStateRoot: string,
  teamName: string,
  workerName: string,
): string {
  return join(
    teamStateRoot,
    "team",
    teamName,
    "workers",
    workerName,
    "session-context.md",
  );
}

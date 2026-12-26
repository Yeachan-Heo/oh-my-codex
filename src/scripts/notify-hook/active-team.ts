import { existsSync } from 'fs';
import { readdir } from 'fs/promises';
import { join } from 'path';
import { readTeamManifestV2Snapshot, readTeamPhase, type TeamPhaseState } from '../../team/state.js';
import { resolveCanonicalTeamStateRoot } from '../../team/state-root.js';
import { TEAM_NAME_SAFE_PATTERN } from '../../team/contracts.js';
import { isTerminalPhase, safeString } from './utils.js';

export interface NotifyCanonicalActiveTeam {
  teamName: string;
  phase: string;
  phaseState: TeamPhaseState;
  ownerSessionId: string;
  path: string;
  source: 'canonical_fallback';
}

export async function listNotifyCanonicalActiveTeams(
  cwd: string,
  currentSessionId: string,
  skipTeamNames: ReadonlySet<string> | undefined = undefined,
): Promise<NotifyCanonicalActiveTeam[]> {
  const sessionId = safeString(currentSessionId).trim();
  if (!sessionId) return [];

  const teamsRoot = join(resolveCanonicalTeamStateRoot(cwd), 'team');
  if (!existsSync(teamsRoot)) return [];

  const entries = await readdir(teamsRoot, { withFileTypes: true }).catch(() => []);
  const teams: NotifyCanonicalActiveTeam[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const teamName = entry.name.trim();
    if (!teamName || !TEAM_NAME_SAFE_PATTERN.test(teamName)) continue;
    if (skipTeamNames?.has(teamName)) continue;

    const [manifest, phaseState] = await Promise.all([
      readTeamManifestV2Snapshot(teamName, cwd),
      readTeamPhase(teamName, cwd),
    ]);
    if (!manifest || !phaseState) continue;

    const ownerSessionId = safeString(manifest.leader?.session_id).trim();
    if (!ownerSessionId || ownerSessionId !== sessionId) continue;

    const phase = safeString(phaseState.current_phase).trim();
    if (!phase || isTerminalPhase(phase)) continue;

    teams.push({
      teamName,
      phase,
      phaseState,
      ownerSessionId,
      path: join(teamsRoot, teamName, 'phase.json'),
      source: 'canonical_fallback',
    });
  }
  return teams;
}

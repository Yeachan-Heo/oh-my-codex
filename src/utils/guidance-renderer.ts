import { AGENT_DEFINITIONS } from '../agents/definitions.js';
import { getInstallableNativeAgentNames, TEAM_MODE_NATIVE_AGENT_NAMES } from '../agents/policy.js';
import { readCatalogManifest } from '../catalog/reader.js';
import type { SetupInstallMode, SetupScope } from '../cli/setup-preferences.js';
import { getExplicitSkillDefinition } from '../hooks/keyword-registry.js';

export interface GuidanceContext {
  scope: SetupScope;
  installMode: SetupInstallMode;
  teamEnabled: boolean;
}

// The opening directive stays at byte zero. Each subsequent marker starts a
// fragment that ends at the next marker, independent of headings and wrapping.
const MODULES = [
  'autonomy', 'native-delegation', 'team-delegation', 'identity',
  'legacy-discovery', 'plugin-discovery', 'runtime-markers', 'team-markers',
  'operating', 'routing', 'team-routing', 'solo-routing', 'native-protocol',
  'roles', 'keywords', 'team-launch', 'workflows', 'team-coordination',
  'models', 'verification', 'lifecycle', 'team-ownership', 'cancellation',
  'team-protocol', 'ultragoal',
] as const;

type ModuleId = typeof MODULES[number];

export function resolveGuidanceModules(context: GuidanceContext): ModuleId[] {
  return MODULES.filter((id) => {
    if (id.startsWith('team-')) return context.teamEnabled;
    if (id === 'solo-routing') return !context.teamEnabled;
    if (id === 'legacy-discovery') return context.installMode === 'legacy';
    if (id === 'plugin-discovery') return context.installMode === 'plugin';
    return true;
  });
}

export function guidanceAgentDefinitions(teamEnabled: boolean) {
  if (teamEnabled) return AGENT_DEFINITIONS;
  return Object.fromEntries(Object.entries(AGENT_DEFINITIONS).filter(
    ([name]) => !TEAM_MODE_NATIVE_AGENT_NAMES.has(name),
  ));
}

function readModules(template: string): Map<ModuleId, string> {
  const parts = template.replaceAll('\r\n', '\n').split(/^<!-- OMX:MODULE:([a-z-]+) -->\n/m);
  const modules = new Map<ModuleId, string>();
  for (const [index, id] of MODULES.entries()) {
    const actual = index === 0 ? 'autonomy' : parts[index * 2 - 1];
    if (id !== actual) throw new Error(`Expected guidance module ${id}, found ${actual ?? 'end of template'}`);
    let body = parts[index * 2];
    // Alternate fragments are hidden in the standalone, default Markdown view.
    if (id === 'plugin-discovery' || id === 'solo-routing') {
      const alternate = /^<!--\n([\s\S]*\n)-->\n$/.exec(body);
      if (!alternate) throw new Error(`Malformed alternate guidance module ${id}`);
      body = alternate[1];
    }
    if (!body.trim() || body.includes('<!-- OMX:MODULE:')) throw new Error(`Invalid guidance module ${id}`);
    modules.set(id, body);
  }
  if (parts.length !== MODULES.length * 2 - 1) throw new Error('Unexpected trailing guidance module');
  return modules;
}

function validateReferences(modules: Map<ModuleId, string>, context: GuidanceContext): void {
  for (const path of ['prompts', 'skills', 'agents']) {
    if (!modules.get('legacy-discovery')!.includes(`\`~/.codex/${path}\``)) {
      throw new Error(`Missing guidance path: ${path}`);
    }
  }
  if (modules.get('plugin-discovery')!.split('{{skillPaths}}').length !== 2) {
    throw new Error('Invalid plugin guidance skill paths');
  }
  const catalog = readCatalogManifest();
  const installable = getInstallableNativeAgentNames(catalog);
  const definitions = guidanceAgentDefinitions(context.teamEnabled);
  for (const [, role] of modules.get('roles')!.matchAll(/`([a-zA-Z0-9][a-zA-Z0-9_-]*)`/g)) {
    if (!Object.hasOwn(definitions, role) || !installable.has(role)) {
      throw new Error(`Unavailable guidance role: ${role}`);
    }
  }
  const activeSkills = new Set(catalog.skills.filter(skill => skill.status === 'active').map(skill => skill.name));
  for (const id of ['routing', 'team-routing', 'native-protocol', 'keywords', 'team-launch', 'workflows'] as const) {
    for (const [, token] of modules.get(id)!.matchAll(/\$([a-z][a-z0-9-]*)/g)) {
      if (id === 'native-protocol' && token === 'name') continue;
      if (id === 'keywords' && (token === 'name' || token === 'skill')) continue;
      if (id === 'workflows' && ['ralph', 'ultrawork', 'pipeline'].includes(token)) continue;
      const trigger = getExplicitSkillDefinition(token);
      if (!trigger || !activeSkills.has(trigger.skill)) {
        throw new Error(`Unavailable guidance workflow: $${token}`);
      }
    }
  }
  // Direct helpers such as $ai-slop-cleaner have a skill card without a keyword trigger.
  for (const [, token] of modules.get('verification')!.matchAll(/`\$([a-z][a-z0-9-]*)`/g)) {
    if (!activeSkills.has(token)) throw new Error(`Unavailable guidance skill: $${token}`);
  }
  const lifecycle = modules.get('lifecycle')!;
  if (!/\[[^\]]+\]\(#durable-runtime-invariants-canonical-ssot\)/.test(lifecycle)
    || !/^## Durable Runtime Invariants \(canonical SSOT\)$/m.test(lifecycle)) {
    throw new Error('Broken guidance link or heading for durable runtime invariants');
  }
  for (const [id, marker] of [
    ['operating', 'GUIDANCE:OPERATING'], ['roles', 'GUIDANCE:SPECIALIST-ROUTING'],
    ['verification', 'GUIDANCE:VERIFYSEQ'], ['models', 'MODELS'],
    ['runtime-markers', 'RUNTIME'], ['team-markers', 'TEAM:WORKER'],
  ] as const) {
    const body = modules.get(id)!;
    const start = `<!-- OMX:${marker}:START -->`;
    const end = `<!-- OMX:${marker}:END -->`;
    if (body.split(start).length !== 2 || body.split(end).length !== 2 || body.indexOf(start) > body.indexOf(end)) {
      throw new Error(`Invalid guidance markers: ${marker}`);
    }
  }
}

/** Render only the packaged template. User notes and managed overlays are composed afterwards. */
export function renderGuidance(template: string, context: GuidanceContext) {
  const moduleIds = resolveGuidanceModules(context);
  const modules = readModules(template);
  validateReferences(modules, context);
  const home = context.scope === 'project' ? './.codex' : '~/.codex';
  const markdown = moduleIds.map((id) => {
    const body = modules.get(id)!;
    if (id === 'legacy-discovery') {
      return body.replace(/`~\/.codex\/(prompts|skills|agents)`/g, `\`${home}/$1\``);
    }
    if (id === 'plugin-discovery') {
      const skillPaths = context.scope === 'project'
        ? '`./.codex/skills` for project scope, or `~/.codex/skills` for user-installed skills'
        : '`~/.codex/skills`';
      return body.replace('{{skillPaths}}', skillPaths);
    }
    return body;
  }).join('');
  return { markdown, moduleIds };
}

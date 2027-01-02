/**
 * oh-my-codex CLI
 * Multi-agent orchestration for OpenAI Codex CLI
 */

import { execFileSync, spawn, type ChildProcess } from "child_process";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "path";
import { appendFileSync, chmodSync, closeSync, constants as fsConstants, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "fs";
import type { BigIntStats } from "fs";
import { access, chmod, copyFile, cp, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, symlink, utimes, writeFile } from "fs/promises";
import { constants as osConstants, homedir } from "os";
import { createHash, randomUUID } from "crypto";
import { once } from "node:events";
import {
  setup,
  SETUP_MCP_MODES,
  SETUP_SCOPES,
  SETUP_TEAM_MODES,
  type SetupInstallMode,
  type SetupMcpMode,
  type SetupScope,
  type SetupTeamMode,
} from "./setup.js";
import { uninstall } from "./uninstall.js";
import { version } from "./version.js";
import { tmuxHookCommand } from "./tmux-hook.js";
import { hooksCommand } from "./hooks.js";
import { hudCommand } from "../hud/index.js";
import { sidecarCommand } from "../sidecar/index.js";
import { teamCommand } from "./team.js";
import { ralphCommand } from "./ralph.js";
import { ralplanCommand } from "./ralplan.js";
import { qualityGatesCommand } from "../bin/quality-gates-cli.js";
import { autopilotCommand } from "./autopilot.js";
import { ultragoalCommand } from "./ultragoal.js";
import { performanceGoalCommand } from "./performance-goal.js";
import { askCommand } from "./ask.js";
import { questionCommand } from "./question.js";
import { stateCommand } from "./state.js";
import {
  cleanupCommand,
  cleanupOmxMcpProcesses,
  findLaunchSafeCleanupCandidates,
  type CleanupDependencies,
  type CleanupResult,
} from "./cleanup.js";
import { exploreCommand } from "./explore.js";
import { sparkshellCommand } from "./sparkshell.js";
import { supervisionCommand } from "./supervision.js";
import { apiCommand } from "./api.js";
import { agentsInitCommand } from "./agents-init.js";
import { agentsCommand } from "./agents.js";
import { sessionCommand } from "./session-search.js";
import { subagentsCommand } from "./subagents.js";
import { urlCommand } from "./url.js";
import { autoresearchCommand } from "./autoresearch.js";
import { autoresearchGoalCommand } from "./autoresearch-goal.js";
import { mcpParityCommand } from "./mcp-parity.js";
import { mcpServeCommand } from "./mcp-serve.js";
import { adaptCommand } from "./adapt.js";
import { listCommand } from "./list.js";
import { authCommand } from "./auth.js";
import { missionCommand } from "./mission.js";
import {
  resolveCodexGlobalOptionValue,
  runAuthHotswap,
} from "../auth/hotswap.js";
import {
  MADMAX_FLAG,
  CODEX_BYPASS_FLAG,
  LOW_REASONING_FLAG,
  MEDIUM_REASONING_FLAG,
  HIGH_REASONING_FLAG,
  XHIGH_REASONING_FLAG,
  SPARK_FLAG,
  MADMAX_SPARK_FLAG,
  CONFIG_FLAG,
} from "./constants.js";
import {
  assertWritableStateScopeUnchanged,
  getBaseStateDir,
  getStateDir,
  isModeStateFilename,
  listModeStateFilesWithScopePreference,
  resolveWritableStateScope,
  type ModeStateFileRef,
} from "../mcp/state-paths.js";
import { evaluateRalphCompletionAuditEvidence, isRalphCompletePhase } from "../ralph/completion-audit.js";
import { normalizeTerminalWorkflowState } from "../state/terminal-normalization.js";
import { terminalLifecycleOutcomeFromRunOutcome } from "../runtime/run-outcome.js";
import { refreshAutopilotRunState } from "../runtime/run-state.js";
import { withModeBindingOwnerTransaction } from "../state/mode-binding-lease.js";
import { readProcessStartIdentity } from "../state/process-identity.js";
import {
  parseWatcherPidRecord,
  publishWatcherPidFile,
  removeWatcherPidFileIfUnchanged,
  watcherProcessMatches,
  type WatcherPidRecord,
} from "../state/watcher-pid.js";
import {
  readPersistedSetupPreferences,
  resolveCodexConfigPathForLaunch,
  resolveCodexHomeForLaunch,
  resolveProjectLocalCodexHomeForLaunch,
} from "./codex-home.js";
import { warnIfNativeSessionContextHooksUnavailable } from "./native-session-context-warning.js";
import { discoverProjectRuntimeCodexHomes } from "./project-runtime-codex-homes.js";
import {
  readRuntimeProjectTrustBaseline,
  seedCredentialIntoRuntimeHome,
  SEEDED_RUNTIME_AUTH_MANIFEST_NAME,
  writeRuntimeCodexHomeManifest,
} from "./launch-credential-provenance.js";
import {
  discoverOmxPluginCacheDirs,
  hasLocalOmxPluginEnablement,
  materializePackagedOmxPluginCache,
  packagedOmxPluginVersion,
  resolvePackagedOmxMarketplace,
  upsertLocalOmxMarketplaceRegistration,
  upsertLocalOmxPluginEnablement,
} from "./plugin-marketplace.js";
import { readTopLevelTomlString, upsertTopLevelTomlString } from "../utils/toml.js";
import {
  ROOT_REASONING_EFFORTS,
  isUnsupportedRootReasoningEffort,
  normalizeUnsupportedRootReasoningEffort,
} from "../config/models.js";
import {
  allocateIsolatedStateRoot,
  resolveStateIsolationConfig,
} from "../config/state-isolation.js";


export {
  readPersistedSetupPreferences,
  readPersistedSetupScope,
  resolveCodexConfigPathForLaunch,
  resolveCodexHomeForLaunch,
  resolveProjectLocalCodexHomeForLaunch,
} from "./codex-home.js";
import {
  SKILL_ACTIVE_STATE_MODE,
  extractSessionIdFromInitializedStatePath,
  listActiveSkills,
  syncCanonicalSkillStateForMode,
  updateRootSkillActiveStateForStateDir,
  type SkillActiveStateLike,
} from "../state/skill-active.js";
import { isTrackedWorkflowMode } from "../state/workflow-transition.js";
import { validateDetachedAdvisorySessionSkillTransition } from "../ralplan/advisory-detached-transition.js";
import { maybeCheckAndPromptUpdate, runImmediateUpdate, type UpdateChannel } from "./update.js";
import { nativeRuntimeCommand } from "./native-runtime.js";
import { maybePromptGithubStar } from "./star-prompt.js";
import {
  removeSessionLaunchContext,
  writeSessionLaunchContext,
} from "../hooks/session-context.js";
import {
  closeLaunchSessionBindingOnce,
  establishLaunchSessionBinding,
  readNativeSessionOwnerEvidence,
  readSessionPointer,
  recoverDeadSessionPointer,
  readSessionState,
  resolveSessionPointerContext,
  sessionOwnerFileIdentityMatches,
  finalizeBoundOnce,
  isSessionPointerLaunchAbort,
  normalizeSessionId,
  resetSessionMetrics,
  type LaunchSessionBinding,
  type EstablishmentCleanupEvidence,
  type SessionState,
} from "../hooks/session.js";

import {
  isSessionPointerAbortPointerStatus,
  reportSessionPointerNextSteps,
  sessionPointerGuidanceStatusFromAbort,
  sessionPointerGuidanceStatusFromPointerStatus,
} from "./session-pointer-guidance.js";

import { probeActualTmuxInstanceEvidence, tmuxEvidenceBindsCandidate } from "../scripts/notify-hook/managed-tmux.js";
import {
  buildClientAttachedReconcileHookName,
  buildReconcileHudResizeArgs,
  buildRegisterClientAttachedReconcileArgs,
  buildRegisterResizeHookArgs,
  buildResizeHookName,
  buildResizeHookTarget,
  buildScheduleDelayedHudResizeArgs,
  buildUnregisterClientAttachedReconcileArgs,
  buildUnregisterResizeHookArgs,
  enableMouseScrolling,
  isMsysOrGitBash,
  isNativeWindows,
  isTmuxAvailable,
} from "../team/tmux-session.js";
import { getPackageRoot } from "../utils/package.js";
import { codexConfigPath, codexHome, omxRoot, rememberOmxLaunchContext, resolveOmxCliEntryPath, selectRuntimeCodexHomePath } from "../utils/paths.js";
import {
  captureProjectScopeTrustBaseline,
  cleanCodexModelAvailabilityNuxIfNeeded,
  planProjectScopeTrustWriteback,
  repairConfigIfNeeded,
  repairProjectScopeTrustStateForLaunch,
} from "../config/generator.js";
import { isCodexConfigSidecar, readCodexConfig, updateCodexConfig } from "../config/config-file.js";
import { HUD_TMUX_HEIGHT_LINES, HUD_TMUX_MIN_LAUNCH_WINDOW_HEIGHT_LINES, HUD_TMUX_ULTRAGOAL_HEIGHT_LINES, isTmuxWindowTooCrampedForHudSplit } from "../hud/constants.js";
import { OMX_TMUX_HUD_OWNER_ENV, reapStaleCurrentLeaderHudPanes } from "../hud/reconcile.js";
import { readHudLayoutProjection, readUltragoalState } from "../hud/state.js";
import {
  createHudWatchPane as createSharedHudWatchPane,
  killTmuxPane as killSharedTmuxPane,
  listCurrentWindowHudPaneIds,
  listCurrentWindowPanes,
  buildHudRuntimeEnv,
  writeHudWatchCommand,
  parseCanonicalTmuxPaneId,
  detachedHudNeedsBootstrapResize,
  parsePaneIdFromTmuxOutput,
  boundHudHeight,
  reapDeadHudPanes,
  registerHudResizeHook,
  OMX_TMUX_HUD_LEADER_PANE_ENV,
  type RegisterHudResizeHookOptions,
  readCurrentWindowSize,
  resizeTmuxPane,
  unregisterHudResizeHook,
} from "../hud/tmux.js";

export { parseTmuxPaneSnapshot, isHudWatchPane, findHudWatchPaneIds } from "../hud/tmux.js";

rememberOmxLaunchContext({ argv1: process.argv[1], cwd: process.cwd(), env: process.env });
import {
  classifySpawnError,
  resolveTmuxBinaryForPlatform,
  spawnPlatformCommandSync,
} from "../utils/platform-command.js";
import { buildHookEvent } from "../hooks/extensibility/events.js";
import { dispatchHookEvent } from "../hooks/extensibility/dispatcher.js";
import {
  collectInheritableTeamWorkerArgs as collectInheritableTeamWorkerArgsShared,
  parseTeamWorkerLaunchArgs,
  resolveTeamWorkerLaunchArgs,
  resolveTeamLowComplexityDefaultModel,
  serializeTeamWorkerLaunchArgs,
  TEAM_WORKER_INHERITED_MODEL_ENV,
} from "../team/model-contract.js";

import {
  parseWorktreeMode,
  planWorktreeTarget,
  ensureWorktree,
} from "../team/worktree.js";
import { resolveVerifiedDetachedTeamContext, type VerifiedDetachedTeamContext } from "../team/state-root.js";
import { ensureReusableNodeModules } from "../utils/repo-deps.js";
import { appendGitInfoExclude } from "../utils/git-layout.js";
import { findLatestSession } from "../session-history/search.js";
import {
  isWellFormedOmxSessionId,
  revalidateOmxResumeSession,
  resolveLatestOmxResumeSession,
  resolveOmxResumeSession,
  type OmxResumeMapping,
} from "../session-history/omx-resume.js";
import { extractCodexDirectoryOverride, formatResumeBlock, resolveEffectiveSessionCwd, resolveResumeSessionTarget } from "./resume-hint.js";
import { resolveWorktreeToolContext, worktreeToolContextEnv } from "../utils/worktree-tool-context.js";
import {
  coordinateRuntimeCodexHomeShutdown,
  removeRuntimeCodexHomeForCleanup,
  type CleanupRuntimeCodexHomeDependencies,
} from "./runtime-codex-home-shutdown.js";
import {
  OMX_NOTIFY_TEMP_CONTRACT_ENV,
  parseNotifyTempContractFromArgs,
  serializeNotifyTempContract,
  type NotifyTempContract,
  type ParseNotifyTempContractResult,
} from "../notifications/temp-contract.js";
import { execInjectCommand } from "../exec/followup.js";
import { imagegenCommand } from "../imagegen/continuation.js";
import { capabilitiesCommand } from "./capabilities.js";

export function resolveNotifyFallbackWatcherScript(pkgRoot = getPackageRoot()): string {
  return resolveDistScript(pkgRoot, "notify-fallback-watcher.js");
}

export function resolveHookDerivedWatcherScript(pkgRoot = getPackageRoot()): string {
  return resolveDistScript(pkgRoot, "hook-derived-watcher.js");
}

export function resolveNotifyHookScript(pkgRoot = getPackageRoot()): string {
  return resolveDistScript(pkgRoot, "notify-hook.js");
}

function resolveDistScript(pkgRoot: string, scriptName: string): string {
  return join(pkgRoot, "dist", "scripts", scriptName);
}

export const HELP = `
oh-my-codex (omx) - Multi-agent orchestration for Codex CLI

Usage:
  omx           Launch Codex CLI (detached tmux by default on supported interactive terminals)
  omx exec      Run codex exec non-interactively with OMX AGENTS/overlay injection
  omx exec inject <session-id> --prompt <text>
                Queue audited follow-up instructions for a running non-interactive exec job
  omx mission <file>
                Run a prompt/checklist file sequentially through omx exec with durable summary
  omx imagegen continuation <session-id> --artifact <name>
                Queue a Stop-hook continuation for built-in image generation turns
  omx setup     Install skills, prompts, CLI-first config, and scope-specific AGENTS.md
                (user scope prompts for legacy vs plugin skill delivery when needed)
  omx setup --plugin --repair-plugin-cache
                Repair stale managed caches or verified dead-publisher claims without global force mode
  omx update    Install the stable channel now, then refresh setup
  omx update --stable
                Install/rollback to npm stable (oh-my-codex@latest), then refresh setup
  omx update --dev
                Install the upstream dev branch, then refresh setup
  omx update --codex
                Also update Codex CLI after OMX succeeds
                (stable: codex update; dev: npm install -g @openai/codex@alpha)
  omx native-runtime hydrate
                Retry native runtime cache hydration in the foreground and report errors
  omx uninstall Remove OMX configuration and clean up installed artifacts
  omx doctor    Check installation health
  omx guidance inspect [--json]  Inspect guidance files without launching Codex
  omx list      List packaged OMX skills and native agent prompts (--json)
  omx quality-gates list --stage <deep-interview|ralplan|code-review> --json
                List configured custom quality gates for a workflow stage
  omx cleanup   Kill orphaned OMX MCP server processes (preserves temporary directories)
  omx doctor --team  Check team/swarm runtime health diagnostics
  omx ask       Ask local provider CLI (claude|gemini|throng) and write artifact output
  omx auth      Manage Codex OAuth auth slots (add|list|use)
  omx question  OMX-owned blocking question UI entrypoint for agent-invoked user questions
  omx adapt     Scaffold OMX-owned adapter foundations for persistent external targets
  omx resume    Resume Codex sessions (supports --project and --codex-home <path>)
  omx explore   DEPRECATED compatibility command; use normal repo inspection or omx sparkshell
  omx api       Run native omx-api localhost gateway commands (serve|status|stop|generate)
  omx session   Search and summarize local session history (--codex-home <path> escape hatch)
                Export active or archived conversations as Markdown or JSON
                Includes session lock diagnostics and verified-dead pointer recovery
  omx subagents output <thread-id> [--turn <turn-id>]
                Print a completed subagent's exact final report from its Codex rollout, sha256-verified
  omx url       Passive URL reader (read <url> --json)
  omx capabilities
                Lock/check deterministic configured tool, skill, agent, and observation surfaces
  omx agents-init [path]
                Bootstrap lightweight AGENTS.md files for a repo/subtree
  omx agents    Manage Codex native agent TOML files
  omx deepinit [path]
                Alias for agents-init (lightweight AGENTS bootstrap only)
  omx team      Spawn parallel worker panes in tmux and bootstrap inbox/task state
  omx ralph     Launch Codex with ralph persistence mode active
  omx ralplan   Adapted Ralplan authority support; preflight applies only when native role routing is unavailable
                and adapted Ralplan authority is requested; ordinary work remains under its own workflow gates
  omx ultragoal Create, resume, and checkpoint durable multi-goal plans over Codex goal mode
  omx performance-goal
                Create, hand off, and gate evaluator-backed performance goals
  omx autoresearch-goal
                Create, hand off, and gate professor-critic research goals
  omx autoresearch [DEPRECATED] Use $autoresearch; direct CLI launch removed
  omx version   Show version information
  omx tmux-hook Manage tmux prompt injection workaround (init|status|validate|test)
  omx hooks     Manage hook plugins (init|status|validate|test)
  omx hud       Show HUD statusline (--watch, --json, --preset=NAME)
  omx sidecar   Show read-only team/multi-agent visualization (--watch, --json, --tmux)
  omx state     Read/write/list OMX mode state and inspect the lock namespace
  omx notepad   JSON CLI surface for OMX notepad operations
  omx project-memory
                JSON CLI surface for OMX project-memory operations
  omx trace     JSON CLI surface for OMX trace operations
  omx code-intel
                JSON CLI surface for OMX code-intel operations
  omx wiki      JSON CLI surface for OMX wiki operations
  omx mcp-serve Launch an OMX stdio MCP server target (plugin/runtime use)
  omx sparkshell <command> [args...]
  omx sparkshell --tmux-pane <pane-id> [--tail-lines <100-1000>]
                Run native sparkshell sidecar for direct command execution or explicit tmux-pane summarization
                (also used as an adaptive backend for qualifying read-only explore tasks)
  omx supervision [--omx-session-id <id>] [--cpu-sampling-seconds <n>] [--no-analyze] [--publish-issues] [--json] [<user-prompt>]
                Check live OMX sessions, rank findings P0-P3, optionally open public GitHub issues
  omx help      Show this help message
  omx status    Show active modes and state
  omx cancel    Cancel active execution modes
  omx reasoning Show or set model reasoning effort (low|medium|high|xhigh)

Options:
  --yolo        Launch Codex in yolo mode (shorthand for: omx launch --yolo)
  --low         Launch Codex with low reasoning effort
                (shorthand for: -c model_reasoning_effort="low")
  --medium      Launch Codex with medium reasoning effort
                (shorthand for: -c model_reasoning_effort="medium")
  --high        Launch Codex with high reasoning effort
                (shorthand for: -c model_reasoning_effort="high")
  --xhigh       Launch Codex with xhigh reasoning effort
                (shorthand for: -c model_reasoning_effort="xhigh")
  --madmax      DANGEROUS: bypass Codex approvals and sandbox
                (alias for --dangerously-bypass-approvals-and-sandbox)
  --spark       Use the configured spark-lane model for team workers only
                Workers get the configured low-complexity team model; leader model unchanged
  --madmax-spark  spark model for workers + bypass approvals for leader and workers
                (shorthand for: --spark --madmax)
  --notify-temp  Enable temporary notification routing for this run/session only
  --hotswap     Run a direct Codex session that rotates auth slots on 429/quota and resumes
  --direct       Launch the interactive leader directly without OMX tmux/HUD management
  --tmux         Launch the interactive leader session in detached tmux
  --discord      Select Discord provider for temporary notification mode
  --slack        Select Slack provider for temporary notification mode
  --telegram     Select Telegram provider for temporary notification mode
  --custom <name>
                Select custom/OpenClaw gateway name for temporary notification mode
  -w, --worktree[=<name>]
                Launch Codex in a git worktree (detached when no name is given)
  --force       Force reinstall (overwrite existing files)
  --merge-agents
                Merge OMX-managed AGENTS.md sections and persist that explicit policy for this project root
  --no-merge-agents
                Persist an explicit non-merge policy; current non-merge behavior remains contextual
  --clear-merge-agents-policy
                Clear the persisted AGENTS merge policy for this project root
  --dry-run     Show what would be done without doing it
  --plugin      Use Codex plugin delivery for omx setup and remove legacy OMX-managed user/project components
  --disable-hooks
                Disable only OMX-owned hook registrations and related enablement; preserve foreign hooks and .omx artifacts
  --repair-state Archive stale state projections under .omx/archive/ during omx doctor
  --legacy      Use legacy setup delivery for omx setup, overriding persisted plugin mode
  --install-mode <legacy|plugin>
                Explicit setup install mode (canonical form; --legacy/--plugin are aliases)
  --mcp <none|compat>
                Explicit setup MCP mode (default: none; compat enables first-party MCP compatibility and shared registry sync)
  --no-mcp      Alias for --mcp=none
  --with-mcp    Alias for --mcp=compat
  --disable-team
                Disable Team skill/context generation for setup (default remains enabled)
  --enable-team Re-enable Team skill/context generation for setup
  --team-mode <enabled|disabled>
                Explicit Team setup mode
  --keep-config Skip config.toml cleanup during uninstall
  --purge       Remove .omx/ cache directory during uninstall
  --verbose     Show detailed output
  --scope       Setup scope for "omx setup" only:
                user | project

Launch policy:
  OMX_LAUNCH_POLICY=auto
                Use the default policy: detached tmux when supported, direct otherwise
  OMX_LAUNCH_POLICY=direct
                Run without OMX tmux/HUD management
  OMX_LAUNCH_POLICY=tmux
                Force OMX-managed detached tmux launch
  OMX_LAUNCH_POLICY=detached-tmux
                Force OMX-managed detached tmux launch
  CLI policy flags (--direct/--tmux) override OMX_LAUNCH_POLICY; the last flag before -- wins.
  Unset or empty OMX_LAUNCH_POLICY returns to auto/default behavior.
  Config files are intentionally not used for launch policy in this release.
`;

const REASONING_KEY = "model_reasoning_effort";
const TEAM_WORKER_LAUNCH_ARGS_ENV = "OMX_TEAM_WORKER_LAUNCH_ARGS";
const TEAM_INHERIT_LEADER_FLAGS_ENV = "OMX_TEAM_INHERIT_LEADER_FLAGS";
const OMX_INSTANCE_OPTION = "@omx_instance_id";
const OMX_RALPH_APPEND_INSTRUCTIONS_FILE_ENV =
  "OMX_RALPH_APPEND_INSTRUCTIONS_FILE";
const OMX_AUTORESEARCH_APPEND_INSTRUCTIONS_FILE_ENV =
  "OMX_AUTORESEARCH_APPEND_INSTRUCTIONS_FILE";
const REASONING_MODES = ROOT_REASONING_EFFORTS;
type ReasoningMode = (typeof REASONING_MODES)[number];
const REASONING_MODE_SET = new Set<string>(REASONING_MODES);
const REASONING_USAGE = "Usage: omx reasoning <low|medium|high|xhigh>";

function unsupportedLaunchShorthandError(flag: "--max" | "--ultra"): Error {
  const guidance = flag === "--max"
    ? 'No --max shorthand exists; use agentReasoning for per-agent "max" or pass -c model_reasoning_effort=... directly to Codex.'
    : '"ultra" is not an OMX root or per-agent reasoning value and is not an alias for "max".';
  return new Error(`Unsupported OMX launch shorthand "${flag}".\n${guidance}\nRun "omx help" for usage.`);
}

const ALLOWED_SHELLS = new Set([
  "/bin/sh",
  "/bin/bash",
  "/bin/zsh",
  "/bin/dash",
  "/bin/fish",
  "/usr/bin/sh",
  "/usr/bin/bash",
  "/usr/bin/zsh",
  "/usr/bin/dash",
  "/usr/bin/fish",
  "/usr/local/bin/bash",
  "/usr/local/bin/zsh",
  "/usr/local/bin/fish",
  "/opt/local/bin/zsh",
  "/opt/homebrew/bin/zsh",
]);
const CODEX_VERSION_FLAGS = new Set(["--version", "-V"]);
const TMUX_EXTENDED_KEYS_MODE = "always";
const TMUX_EXTENDED_KEYS_FALLBACK_MODE = "off";
const TMUX_EXTENDED_KEYS_LEASE_DIR = "tmux-extended-keys";
const TMUX_EXTENDED_KEYS_LOCK_RETRY_MS = 20;
const TMUX_EXTENDED_KEYS_LOCK_MAX_ATTEMPTS = 100;
const TMUX_EXTENDED_KEYS_LOCK_STALE_MS = 30_000;
export const DETACHED_LEADER_READY_TIMEOUT_MS = 120_000;

type CliCommand =
  | "launch"
  | "exec"
  | "mission"
  | "capabilities"
  | "imagegen"
  | "setup"
  | "update"
  | "list"
  | "quality-gates"
  | "agents"
  | "agents-init"
  | "deepinit"
  | "uninstall"
  | "doctor"
  | "cleanup"
  | "auth"
  | "ask"
  | "question"
  | "adapt"
  | "explore"
  | "api"
  | "sparkshell"
  | "supervision"
  | "team"
  | "session"
  | "subagents"
  | "url"
  | "resume"
  | "version"
  | "tmux-hook"
  | "hooks"
  | "hud"
  | "sidecar"
  | "state"
  | "notepad"
  | "project-memory"
  | "trace"
  | "code-intel"
  | "wiki"
  | "mcp-serve"
  | "status"
  | "cancel"
  | "help"
  | "reasoning"
  | "codex-native-hook"
  | string;

const RESUME_HELP = `Usage: omx resume [--project] [--codex-home <path>] [codex resume options]

Read-only help does not prepare or launch a Codex session.`;

const NESTED_HELP_COMMANDS = new Set<CliCommand>([
  "ask",
  "question",
  "cleanup",
  "auth",
  "adapt",
  "explore",
  "autoresearch",
  "autoresearch-goal",
  "agents",
  "agents-init",
  "deepinit",
  "exec",
  "capabilities",
  "mission",
  "native-runtime",
  "imagegen",
  "hooks",
  "list",
  "hud",
  "sidecar",
  "state",
  "notepad",
  "project-memory",
  "trace",
  "code-intel",
  "wiki",
  "mcp-serve",
  "ralph",
  "ralplan",
  "ultragoal",
  "performance-goal",
  "resume",
  "session",
  "subagents",
  "url",
  "api",
  "sparkshell",
  "supervision",
  "team",
  "tmux-hook",
]);

export interface ResolvedCliInvocation {
  command: CliCommand;
  launchArgs: string[];
}

export type SetupMergeAgentsPolicyArg =
  | { kind: "set"; value: boolean }
  | { kind: "clear" }
  | undefined;

export function resolveSetupAgentsMergePolicyArg(args: string[]): SetupMergeAgentsPolicyArg {
  let policy: SetupMergeAgentsPolicyArg;
  const setPolicy = (next: Exclude<SetupMergeAgentsPolicyArg, undefined>, source: string): void => {
    if (policy && (policy.kind !== next.kind || (policy.kind === "set" && next.kind === "set" && policy.value !== next.value))) {
      throw new Error(`Conflicting setup AGENTS merge policy flags: ${source} conflicts with another merge policy selector.`);
    }
    policy = next;
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--merge-agents" || arg === "--no-merge-agents" || arg === "--clear-merge-agents-policy") {
      const next = args[index + 1];
      if (next && !next.startsWith("--")) {
        throw new Error(`Setup AGENTS merge policy flags do not accept values: ${arg} ${next}`);
      }
      if (arg === "--merge-agents") {
        setPolicy({ kind: "set", value: true }, arg);
      } else if (arg === "--no-merge-agents") {
        setPolicy({ kind: "set", value: false }, arg);
      } else {
        setPolicy({ kind: "clear" }, arg);
      }
    } else if (
      arg.startsWith("--merge-agents=") ||
      arg.startsWith("--no-merge-agents=") ||
      arg.startsWith("--clear-merge-agents-policy=")
    ) {
      throw new Error(`Setup AGENTS merge policy flags do not accept values: ${arg}`);
    }
  }
  return policy;
}

export function resolveSetupMergeAgentsArg(args: string[]): boolean | undefined {
  const policy = resolveSetupAgentsMergePolicyArg(args);
  return policy?.kind === "set" ? policy.value : undefined;
}

export function resolveSetupInstallModeArg(args: string[]): SetupInstallMode | undefined {
  let value: SetupInstallMode | undefined;
  const setValue = (next: SetupInstallMode, source: string): void => {
    if (value && value !== next) {
      throw new Error(
        `Conflicting setup install mode flags: ${source} selects ${next}, but another flag already selected ${value}`,
      );
    }
    value = next;
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--plugin") {
      setValue("plugin", arg);
      continue;
    }
    if (arg === "--legacy") {
      setValue("legacy", arg);
      continue;
    }
    if (arg === "--install-mode") {
      const next = args[index + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(
          `Missing setup install mode value after --install-mode. Expected one of: legacy, plugin`,
        );
      }
      if (next !== "legacy" && next !== "plugin") {
        throw new Error(
          `Invalid setup install mode: ${next}. Expected one of: legacy, plugin`,
        );
      }
      setValue(next, arg);
      index += 1;
      continue;
    }
    if (arg.startsWith("--install-mode=")) {
      const next = arg.slice("--install-mode=".length);
      if (next !== "legacy" && next !== "plugin") {
        throw new Error(
          `Invalid setup install mode: ${next}. Expected one of: legacy, plugin`,
        );
      }
      setValue(next, "--install-mode");
    }
  }

  return value;
}

export function resolveSetupRepairPluginCacheArg(args: string[]): boolean {
  let requested = false;
  for (const arg of args) {
    if (arg === "--repair-plugin-cache") {
      requested = true;
    } else if (arg.startsWith("--repair-plugin-cache=")) {
      throw new Error("--repair-plugin-cache does not accept a value.");
    }
  }
  return requested;
}


export function resolveSetupMcpModeArg(args: string[]): SetupMcpMode | undefined {
  let value: SetupMcpMode | undefined;
  const setValue = (next: SetupMcpMode, source: string): void => {
    if (value && value !== next) {
      throw new Error(
        `Conflicting setup MCP mode flags: ${source} selects ${next}, but another flag already selected ${value}`,
      );
    }
    value = next;
  };
  const parseValue = (next: string): SetupMcpMode => {
    if (!SETUP_MCP_MODES.includes(next as SetupMcpMode)) {
      throw new Error(
        `Invalid setup MCP mode: ${next}. Expected one of: none, compat`,
      );
    }
    return next as SetupMcpMode;
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--no-mcp") {
      setValue("none", arg);
      continue;
    }
    if (arg === "--with-mcp") {
      setValue("compat", arg);
      continue;
    }
    if (arg === "--mcp") {
      const next = args[index + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(
          `Missing setup MCP mode value after --mcp. Expected one of: none, compat`,
        );
      }
      setValue(parseValue(next), arg);
      index += 1;
      continue;
    }
    if (arg.startsWith("--mcp=")) {
      setValue(parseValue(arg.slice("--mcp=".length)), "--mcp");
    }
  }

  return value;
}

export function resolveSetupScopeArg(args: string[]): SetupScope | undefined {
  let value: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--scope") {
      const next = args[index + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(
          `Missing setup scope value after --scope. Expected one of: ${SETUP_SCOPES.join(", ")}`,
        );
      }
      value = next;
      index += 1;
      continue;
    }
    if (arg.startsWith("--scope=")) {
      value = arg.slice("--scope=".length);
    }
  }
  if (!value) return undefined;
  if (SETUP_SCOPES.includes(value as SetupScope)) {
    return value as SetupScope;
  }
  throw new Error(
    `Invalid setup scope: ${value}. Expected one of: ${SETUP_SCOPES.join(", ")}`,
  );
}

export function resolveSetupTeamModeArg(args: string[]): SetupTeamMode | undefined {
  let value: SetupTeamMode | undefined;
  const setValue = (next: SetupTeamMode, source: string): void => {
    if (value && value !== next) {
      throw new Error(
        `Conflicting setup Team mode flags: ${source} selects ${next}, but another flag already selected ${value}`,
      );
    }
    value = next;
  };
  const parseValue = (next: string): SetupTeamMode => {
    if (!SETUP_TEAM_MODES.includes(next as SetupTeamMode)) {
      throw new Error(
        `Invalid setup Team mode: ${next}. Expected one of: enabled, disabled`,
      );
    }
    return next as SetupTeamMode;
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--disable-team" || arg === "--no-team") {
      setValue("disabled", arg);
      continue;
    }
    if (arg === "--enable-team" || arg === "--team") {
      setValue("enabled", arg);
      continue;
    }
    if (arg === "--team-mode") {
      const next = args[index + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(
          `Missing setup Team mode value after --team-mode. Expected one of: enabled, disabled`,
        );
      }
      setValue(parseValue(next), arg);
      index += 1;
      continue;
    }
    if (arg.startsWith("--team-mode=")) {
      setValue(parseValue(arg.slice("--team-mode=".length)), "--team-mode");
    }
  }

  return value;
}

function splitOmxArgsAtEndOfOptions(args: string[]): {
  omxArgs: string[];
  suffix: string[];
} {
  const endOfOptionsIndex = args.indexOf("--");
  if (endOfOptionsIndex === -1) return { omxArgs: args, suffix: [] };
  return {
    omxArgs: args.slice(0, endOfOptionsIndex),
    suffix: args.slice(endOfOptionsIndex),
  };
}

export function resolveCliInvocation(args: string[]): ResolvedCliInvocation {
  const firstArg = args[0];
  if (firstArg === "--help" || firstArg === "-h") {
    return { command: "help", launchArgs: [] };
  }
  if (firstArg === "--version" || firstArg === "-v") {
    return { command: "version", launchArgs: [] };
  }
  if (!firstArg || firstArg.startsWith("--")) {
    return { command: "launch", launchArgs: firstArg ? args : [] };
  }
  if (firstArg === "launch") {
    return { command: "launch", launchArgs: args.slice(1) };
  }
  if (firstArg === "exec") {
    return { command: "exec", launchArgs: args.slice(1) };
  }
  if (firstArg === "resume") {
    return { command: "resume", launchArgs: args.slice(1) };
  }
  if (firstArg === "__detached-session-leader") {
    return { command: firstArg, launchArgs: args.slice(1) };
  }
  return { command: firstArg, launchArgs: [] };
}

export interface ResolvedUpdateArgs {
  channel: UpdateChannel;
  codex: boolean;
}

export function resolveUpdateArgs(args: string[]): ResolvedUpdateArgs {
  let channel: UpdateChannel = 'stable';
  let sawStable = false;
  let sawDev = false;
  let codex = false;

  for (const arg of args) {
    if (arg === '--stable') {
      sawStable = true;
      channel = 'stable';
      continue;
    }
    if (arg === '--dev') {
      sawDev = true;
      channel = 'dev';
      continue;
    }
    if (arg === '--codex') {
      codex = true;
      continue;
    }
    throw new Error(
      `Unknown omx update option: ${arg}. Expected no flags, --stable, --dev, or --codex.`,
    );
  }

  if (sawStable && sawDev) {
    throw new Error('omx update --dev and --stable are mutually exclusive.');
  }

  return { channel, codex };
}

export function resolveNotifyTempContract(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): ParseNotifyTempContractResult {
  return parseNotifyTempContractFromArgs(args, env);
}

export function commandOwnsLocalHelp(command: CliCommand): boolean {
  return NESTED_HELP_COMMANDS.has(command);
}

export type CodexLaunchPolicy = "inside-tmux" | "detached-tmux" | "direct";

const OMX_LAUNCH_POLICY_ENV = "OMX_LAUNCH_POLICY";
let warnedInvalidEnvLaunchPolicy = false;

function splitLeaderLaunchPolicyArgs(args: string[]): {
  explicitPolicy?: CodexLaunchPolicy;
  remainingArgs: string[];
} {
  const remainingArgs: string[] = [];
  let explicitPolicy: CodexLaunchPolicy | undefined;
  let passthroughOnly = false;

  for (const arg of args) {
    if (passthroughOnly) {
      remainingArgs.push(arg);
      continue;
    }

    if (arg === "--") {
      passthroughOnly = true;
      remainingArgs.push(arg);
      continue;
    }

    if (arg === "--direct") {
      explicitPolicy = "direct";
      continue;
    }

    if (arg === "--tmux") {
      explicitPolicy = "detached-tmux";
      continue;
    }

    remainingArgs.push(arg);
  }

  return { explicitPolicy, remainingArgs };
}

export function resolveLeaderLaunchPolicyOverride(
  args: string[],
): CodexLaunchPolicy | undefined {
  return splitLeaderLaunchPolicyArgs(args).explicitPolicy;
}

export function resolveEnvLaunchPolicyOverride(
  env: NodeJS.ProcessEnv = process.env,
): CodexLaunchPolicy | undefined {
  const rawValue = env[OMX_LAUNCH_POLICY_ENV]?.trim();
  if (!rawValue) return undefined;

  const value = rawValue.toLowerCase();
  if (value === "auto") return undefined;
  if (value === "direct") return "direct";
  if (value === "tmux" || value === "detached-tmux") return "detached-tmux";

  if (!warnedInvalidEnvLaunchPolicy) {
    warnedInvalidEnvLaunchPolicy = true;
    console.warn(
      `[omx] warning: invalid ${OMX_LAUNCH_POLICY_ENV}="${rawValue}". ` +
        "Expected direct, tmux, detached-tmux, or auto. Falling back to auto/default launch policy.",
    );
  }
  return undefined;
}

export function resolveEffectiveLeaderLaunchPolicyOverride(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): CodexLaunchPolicy | undefined {
  return (
    resolveLeaderLaunchPolicyOverride(args) ?? resolveEnvLaunchPolicyOverride(env)
  );
}

export function resolveCodexLaunchPolicy(
  env: NodeJS.ProcessEnv = process.env,
  _platform: NodeJS.Platform = process.platform,
  tmuxAvailable: boolean = isTmuxAvailable(),
  nativeWindows: boolean = isNativeWindows(),
  stdinIsTTY: boolean = Boolean(process.stdin.isTTY),
  stdoutIsTTY: boolean = Boolean(process.stdout.isTTY),
  explicitPolicy?: CodexLaunchPolicy,
): CodexLaunchPolicy {
  if (explicitPolicy === "direct") return "direct";
  if (env.TMUX) return "inside-tmux";
  if (explicitPolicy === "detached-tmux") return tmuxAvailable ? "detached-tmux" : "direct";
  if (_platform === "win32") return "direct";
  if (nativeWindows) return "direct";
  if (!stdinIsTTY || !stdoutIsTTY) return "direct";
  return tmuxAvailable ? "detached-tmux" : "direct";
}

type ExecFileSyncFailure = NodeJS.ErrnoException & {
  status?: number | null;
  signal?: NodeJS.Signals | null;
};

function resolveTmuxExecutableForLaunch(): string {
  return resolveTmuxBinaryForPlatform() || "tmux";
}


export interface PreparedCodexHomeForLaunch {
  codexHomeOverride?: string;
  sqliteHomeOverride?: string;
  projectLocalCodexHomeForCleanup?: string;
  runtimeCodexHomeForCleanup?: string;
}

export const CODEX_SQLITE_HOME_ENV = "CODEX_SQLITE_HOME";

export function runtimeCodexHomePath(
  cwd: string,
  sessionId: string,
): string {
  return selectRuntimeCodexHomePath(cwd, sessionId);
}

async function linkOrCopyCodexHomeEntry(
  source: string,
  destination: string,
  createSymlink: typeof symlink = symlink,
): Promise<void> {
  const stat = await lstat(source);
  try {
    await createSymlink(source, destination, stat.isDirectory() && process.platform === "win32" ? "junction" : undefined);
  } catch {
    if (stat.isDirectory()) {
      await cp(source, destination, { recursive: true, force: true, verbatimSymlinks: true });
      return;
    }
    await copyFile(source, destination);
  }
}

async function copyFilePreservingTimestamps(
  source: string,
  destination: string,
  options: {
    allowTopLevelSymlink?: boolean;
    afterSourceOpen?: () => Promise<void>;
    afterStage?: (temporary: string, destination: string) => Promise<void>;
    sourceRoot?: string;
    destinationRoot?: string;
    expectedSourceStat?: { dev: number; ino: number };
  } = {},
): Promise<void> {
  const sourcePath = options.allowTopLevelSymlink === true ? await realpath(source) : source;
  const sourceRoot = options.sourceRoot ? await realpath(options.sourceRoot) : undefined;
  const destinationRoot = options.destinationRoot ? await realpath(options.destinationRoot) : undefined;
  if (sourceRoot) await assertHistoryPathWithin(sourcePath, sourceRoot);
  if (destinationRoot) await assertHistoryDestinationParentWithin(destination, destinationRoot);
  const sourceHandle = await open(sourcePath, fsConstants.O_RDONLY | historyNoFollowFlag());
  let destinationHandle;
  const temporary = `${destination}.omx-history-${randomUUID()}`;
  try {
    const sourceStat = await sourceHandle.stat();
    if (!sourceStat.isFile()) throw new Error(`history source is not a regular file: ${source}`);
    if (options.expectedSourceStat && !hasSameHistoryIdentity(sourceStat, options.expectedSourceStat)) {
      throw new HistoryEntryChangedError(`history source changed during copy: ${source}`);
    }
    await options.afterSourceOpen?.();
    if (destinationRoot) await assertHistoryDestinationParentWithin(destination, destinationRoot);
    await mkdir(dirname(destination), { recursive: true });
    destinationHandle = await open(
      temporary,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | historyNoFollowFlag(),
      historyDestinationMode(sourceStat.mode),
    );
    const buffer = Buffer.alloc(64 * 1024);
    let position = 0;
    const copiedHash = createHash("sha256");
    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      copiedHash.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        const { bytesWritten } = await destinationHandle.write(buffer, written, bytesRead - written);
        written += bytesWritten;
      }
      position += bytesRead;
    }
    const copiedSourceStat = await sourceHandle.stat();
    if (!hasSameHistoryVersion(copiedSourceStat, sourceStat)) {
      throw new HistoryEntryChangedError(`history source content changed during copy: ${source}`);
    }
    const verificationHash = createHash("sha256");
    position = 0;
    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      verificationHash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    if (verificationHash.digest("hex") !== copiedHash.digest("hex")) {
      throw new HistoryEntryChangedError(`history source bytes changed during copy: ${source}`);
    }
    await destinationHandle.chmod(historyDestinationMode(sourceStat.mode));
    await destinationHandle.utimes(sourceStat.atime, sourceStat.mtime);
    await destinationHandle.close();
    destinationHandle = undefined;
    await options.afterStage?.(temporary, destination);
    const stagedStat = await lstat(temporary);
    if (!stagedStat.isFile() || stagedStat.isSymbolicLink() || stagedStat.nlink !== 1) {
      throw new Error(`history staging path is not a regular file: ${temporary}`);
    }
    if (destinationRoot) await assertHistoryDestinationParentWithin(destination, destinationRoot);
    await publishHistoryReplacement(temporary, destination, false);
  } finally {
    await destinationHandle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    await sourceHandle.close();
  }
}

async function readHistoryFileWithoutSymlink(
  source: string,
  allowTopLevelSymlink = false,
  sourceRoot?: string,
): Promise<string> {
  const sourcePath = allowTopLevelSymlink === true ? await realpath(source) : source;
  const canonicalSourceRoot = sourceRoot ? await realpath(sourceRoot) : undefined;
  if (canonicalSourceRoot) await assertHistoryPathWithin(sourcePath, canonicalSourceRoot);
  const sourceHandle = await open(sourcePath, fsConstants.O_RDONLY | historyNoFollowFlag());
  try {
    const sourceStat = await sourceHandle.stat();
    if (!sourceStat.isFile()) throw new Error(`history source is not a regular file: ${source}`);
    return await sourceHandle.readFile("utf-8");
  } finally {
    await sourceHandle.close();
  }
}

async function writeHistoryFileAtomically(
  destination: string,
  contents: string,
  mode: number,
  destinationRoot?: string,
): Promise<void> {
  const canonicalDestinationRoot = destinationRoot ? await realpath(destinationRoot) : undefined;
  if (canonicalDestinationRoot) await assertHistoryDestinationParentWithin(destination, canonicalDestinationRoot);
  const destinationMode = historyDestinationMode(mode);
  const temporary = `${destination}.omx-history-${randomUUID()}`;
  let destinationHandle;
  try {
    destinationHandle = await open(
      temporary,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | historyNoFollowFlag(),
      destinationMode,
    );
    await destinationHandle.writeFile(contents, "utf-8");
    await destinationHandle.chmod(destinationMode);
    await destinationHandle.close();
    destinationHandle = undefined;
    if (canonicalDestinationRoot) await assertHistoryDestinationParentWithin(destination, canonicalDestinationRoot);
    await publishHistoryReplacement(temporary, destination, false);
  } finally {
    await destinationHandle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function isCodexSqliteArtifact(entryName: string): boolean {
  return /^(?:state|logs)_\d+\.sqlite(?:-(?:shm|wal))?$/.test(entryName);
}

const PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES = new Set([
  "sessions",
  "history.jsonl",
  "session_index.jsonl",
]);

// Mirroring these files into the runtime CODEX_HOME would cause Codex to load
// them as user-scope config alongside the canonical project-scope copies under
// <cwd>/.codex, duplicating every native hook and asking the user to re-trust
// hooks on every launch. See GH issue #2470.
const USER_GLOBAL_AGENTS_FILE_NAMES = ["AGENTS.override.md", "AGENTS.md"] as const;

// Project-local .codex entries are mirrored into CODEX_HOME and therefore
// become user-scope configuration. Keep native project configuration in its
// canonical location, and materialize the caller's real user-global AGENTS
// source separately below.
const PROJECT_LAUNCH_RUNTIME_SKIPPED_ENTRY_NAMES = new Set([
  "hooks.json",
  SEEDED_RUNTIME_AUTH_MANIFEST_NAME,
  ...USER_GLOBAL_AGENTS_FILE_NAMES,
]);

function shouldMirrorProjectLaunchRuntimeEntry(entryName: string, includeHistoryArtifacts: boolean): boolean {
  if (PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES.has(entryName)) return true;
  if (isCodexSqliteArtifact(entryName)) return includeHistoryArtifacts;
  return true;
}

function isRegularHistoryTarget(sourceStat: { isDirectory(): boolean; isFile(): boolean }): boolean {
  return sourceStat.isDirectory() || sourceStat.isFile();
}

export function historyDestinationMode(sourceMode: number): number {
  const permissions = sourceMode & 0o777;
  return permissions | ((permissions & 0o070) << 3) | ((permissions & 0o007) << 6);
}

function historyNoFollowFlag(): number {
  return process.platform === "win32" ? 0 : (fsConstants.O_NOFOLLOW ?? 0);
}

function isHistoryPathWithin(candidate: string, root: string): boolean {
  const normalizedRoot = process.platform === "win32" ? win32.normalize(root).toLowerCase() : root;
  const normalizedCandidate = process.platform === "win32" ? win32.normalize(candidate).toLowerCase() : candidate;
  const path = process.platform === "win32"
    ? win32.relative(normalizedRoot, normalizedCandidate)
    : relative(normalizedRoot, normalizedCandidate);
  const escapes = path === ".." || path.startsWith(`..${sep}`);
  return path === "" || (!escapes && !isAbsolute(path));
}

async function assertHistoryPathWithin(path: string, root: string, allowMissing = false): Promise<void> {
  const canonicalRoot = root;
  const canonicalPath = await realpath(path).catch((error) => {
      if (allowMissing && isUnresolvableHistoryLinkError(error)) return undefined;
      throw error;
    });
  if (canonicalPath && !isHistoryPathWithin(canonicalPath, canonicalRoot)) {
    throw new Error(`history path escapes its authorized root: ${path}`);
  }
}

async function assertHistoryDestinationParentWithin(destination: string, root: string): Promise<void> {
  await assertHistoryPathWithin(dirname(destination), root);
}

async function assertHistoryDestinationDirectorySafe(destination: string, root: string): Promise<void> {
  const destinationStat = await lstat(destination);
  if (!destinationStat.isDirectory() || destinationStat.isSymbolicLink()) {
    throw new HistoryEntryChangedError(`history destination changed during copy: ${destination}`);
  }
  await assertHistoryPathWithin(destination, root);
}

async function chmodHistoryDestination(
  destination: string,
  mode: number,
  tolerateForeignOwner: boolean,
): Promise<void> {
  try {
    await chmod(destination, mode);
  } catch (error) {
    if (tolerateForeignOwner && (error as NodeJS.ErrnoException).code === "EPERM") return;
    throw error;
  }
}

async function utimesHistoryDestination(
  destination: string,
  atime: Date,
  mtime: Date,
  tolerateForeignOwner: boolean,
): Promise<void> {
  try {
    await utimes(destination, atime, mtime);
  } catch (error) {
    if (tolerateForeignOwner && (error as NodeJS.ErrnoException).code === "EPERM") return;
    throw error;
  }
}

async function publishHistoryReplacement(
  temporary: string,
  destination: string,
  recursive: boolean,
): Promise<void> {
  try {
    await rename(temporary, destination);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EEXIST" && code !== "EPERM" && code !== "ENOTEMPTY") throw error;
  }
  const backup = `${destination}.omx-history-backup-${randomUUID()}`;
  await rename(destination, backup);
  try {
    await rename(temporary, destination);
  } catch (error) {
    await rename(backup, destination).catch(() => undefined);
    throw error;
  }
  await rm(backup, { recursive, force: true }).catch(() => undefined);
}

function isUnresolvableHistoryLinkError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP";
}

class HistoryEntryChangedError extends Error {
  code = "ESTALE";
}

function isDiscardableHistoryCopyError(error: unknown): boolean {
  return isUnresolvableHistoryLinkError(error) || error instanceof HistoryEntryChangedError;
}

const HISTORY_PERSISTENCE_LOCK_TIMEOUT_MS = 5_000;
const HISTORY_PERSISTENCE_LOCK_STALE_MS = 30_000;
const HISTORY_PERSISTENCE_LOCK_HEARTBEAT_MS = 5_000;
const HISTORY_PERSISTENCE_LOCK_RENAME_RETRIES = 20;
const HISTORY_PERSISTENCE_LOCK_RENAME_RETRY_DELAY_MS = 10;

interface HistoryPersistenceLockOptions {
  timeoutMs?: number;
  staleMs?: number;
  heartbeatMs?: number;
}

interface HistoryPersistenceLockLease {
  root: string;
  lockPath: string;
  token: string;
  lockIdentity: { dev: number; ino: number };
  heartbeat: ReturnType<typeof setInterval>;
  waitForHeartbeat: () => Promise<void>;
}

interface HistoryPersistenceLockOwner {
  token: string;
  pid: number;
  startIdentity?: string;
}

async function readHistoryPersistenceLockOwner(
  lockPath: string,
): Promise<HistoryPersistenceLockOwner | null | undefined> {
  try {
    const raw = await readFile(join(lockPath, "owner.json"), "utf-8");
    const parts = raw.split("\n");
    const completeLines = raw.endsWith("\n") || parts.length === 1 ? parts.filter(Boolean) : parts.slice(0, -1).filter(Boolean);
    const owner = JSON.parse(completeLines.at(-1) ?? "") as {
      token?: unknown;
      pid?: unknown;
      startIdentity?: unknown;
    };
    if (typeof owner.token !== "string" || typeof owner.pid !== "number") return null;
    if (owner.startIdentity !== undefined && typeof owner.startIdentity !== "string") return null;
    return { token: owner.token, pid: owner.pid, startIdentity: owner.startIdentity };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return null;
  }
}

async function historyProcessStartIdentity(pid: number): Promise<string | undefined> {
  if (process.platform !== "linux") return undefined;
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf-8");
    const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
    return fields[19] ? `${pid}:${fields[19]}` : undefined;
  } catch {
    return undefined;
  }
}

async function isHistoryProcessAlive(owner: HistoryPersistenceLockOwner): Promise<boolean | undefined> {
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    return true;
  }
  if (!owner.startIdentity) return undefined;
  const currentIdentity = await historyProcessStartIdentity(owner.pid);
  if (!currentIdentity) return undefined;
  return currentIdentity === owner.startIdentity;
}

async function historyLockIsCurrent(lease: HistoryPersistenceLockLease): Promise<boolean> {
  const lockStat = await lstat(lease.lockPath).catch(() => undefined);
  if (!lockStat || !lockStat.isDirectory() || lockStat.isSymbolicLink()) return false;
  if (!hasSameHistoryIdentity(lockStat, lease.lockIdentity)) return false;
  const owner = await readHistoryPersistenceLockOwner(lease.lockPath);
  return owner?.token === lease.token;
}

async function retireHistoryLock(
  lockPath: string,
  root: string,
  expectedIdentity: { dev: number; ino: number },
  expectedToken?: string,
): Promise<void> {
  const currentStat = await lstat(lockPath).catch(() => undefined);
  if (!currentStat || !currentStat.isDirectory() || currentStat.isSymbolicLink()) return;
  if (!hasSameHistoryIdentity(currentStat, expectedIdentity)) return;
  if (expectedToken) {
    const owner = await readHistoryPersistenceLockOwner(lockPath);
    if (owner?.token !== expectedToken) return;
  }
  const retiredPath = `${lockPath}.retired-${randomUUID()}`;
  let retired = false;
  for (let attempt = 0; attempt < HISTORY_PERSISTENCE_LOCK_RENAME_RETRIES; attempt += 1) {
    try {
      await rename(lockPath, retiredPath);
      retired = true;
      break;
    } catch {
      if (attempt + 1 < HISTORY_PERSISTENCE_LOCK_RENAME_RETRIES) {
        await new Promise((resolveWait) => setTimeout(resolveWait, HISTORY_PERSISTENCE_LOCK_RENAME_RETRY_DELAY_MS));
      }
    }
  }
  if (!retired) return;
  await assertHistoryPathWithin(retiredPath, root);
  await rm(retiredPath, { recursive: true, force: true }).catch(() => undefined);
}

export async function releaseHistoryPersistenceLock(lease: HistoryPersistenceLockLease): Promise<void> {
  clearInterval(lease.heartbeat);
  await lease.waitForHeartbeat();
  if (!(await historyLockIsCurrent(lease))) return;
  await retireHistoryLock(lease.lockPath, lease.root, lease.lockIdentity, lease.token);
}

export async function acquireHistoryPersistenceLock(
  root: string,
  options: HistoryPersistenceLockOptions = {},
): Promise<HistoryPersistenceLockLease> {
  root = await realpath(root);
  const lockPath = join(root, ".omx-history.lock");
  const ownerPath = join(lockPath, "owner.json");
  const timeoutMs = options.timeoutMs ?? HISTORY_PERSISTENCE_LOCK_TIMEOUT_MS;
  const staleMs = options.staleMs ?? HISTORY_PERSISTENCE_LOCK_STALE_MS;
  const heartbeatMs = options.heartbeatMs ?? HISTORY_PERSISTENCE_LOCK_HEARTBEAT_MS;
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await mkdir(lockPath, { mode: 0o700 });
      const lockStat = await lstat(lockPath);
      if (!lockStat.isDirectory() || lockStat.isSymbolicLink()) {
        throw new Error(`history persistence lock is not a private directory: ${lockPath}`);
      }
      await assertHistoryPathWithin(lockPath, root);
      const lockIdentity = { dev: lockStat.dev, ino: lockStat.ino };
      if (process.platform !== "win32" && (lockStat.mode & 0o077) !== 0) {
        throw new Error(`history persistence lock is not private: ${lockPath}`);
      }
      const token = randomUUID();
      const startIdentity = await historyProcessStartIdentity(process.pid);
      const initialOwnerPath = `${ownerPath}.${randomUUID()}.tmp`;
      await writeFile(
        initialOwnerPath,
        `${JSON.stringify({ token, pid: process.pid, startIdentity, heartbeatAt: Date.now() })}\n`,
        { flag: "wx", mode: 0o600 },
      );
      await rename(initialOwnerPath, ownerPath);
      let heartbeatInFlight = Promise.resolve();
      const runHeartbeat = async () => {
        let temporaryOwnerPath: string | undefined;
        try {
          const owner = await readHistoryPersistenceLockOwner(lockPath);
          if (owner?.token !== token) return;
          if (process.platform === "win32") {
            const currentLockStat = await lstat(lockPath);
            if (!hasSameHistoryIdentity(currentLockStat, lockIdentity)) return;
            await utimes(lockPath, new Date(), new Date());
            await writeFile(ownerPath, `${JSON.stringify({ token, pid: process.pid, startIdentity, heartbeatAt: Date.now() })}\n`, { flag: "a" });
            return;
          }
          temporaryOwnerPath = `${ownerPath}.${randomUUID()}.tmp`;
          await writeFile(
            temporaryOwnerPath,
            `${JSON.stringify({ token, pid: process.pid, startIdentity, heartbeatAt: Date.now() })}\n`,
            { flag: "wx", mode: 0o600 },
          );
          const currentLockStat = await lstat(lockPath);
          const currentOwner = await readHistoryPersistenceLockOwner(lockPath);
          if (!hasSameHistoryIdentity(currentLockStat, lockIdentity) || currentOwner?.token !== token) {
            await rm(temporaryOwnerPath, { force: true }).catch(() => undefined);
            return;
          }
          await rename(temporaryOwnerPath, ownerPath);
        } catch {
          // A contender may have removed a dead owner's lock between checks.
          if (temporaryOwnerPath) await rm(temporaryOwnerPath, { force: true }).catch(() => undefined);
        }
      };
      const heartbeat = setInterval(() => {
        heartbeatInFlight = heartbeatInFlight.then(runHeartbeat, runHeartbeat);
      }, heartbeatMs);
      heartbeat.unref?.();
      return { root, lockPath, token, lockIdentity, heartbeat, waitForHeartbeat: () => heartbeatInFlight };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const lockStat = await lstat(lockPath).catch(() => undefined);
      if (!lockStat) continue;
      if (lockStat?.isSymbolicLink()) throw new Error(`history persistence lock is a symlink: ${lockPath}`);
      const owner = await readHistoryPersistenceLockOwner(lockPath);
      const lockAge = lockStat ? Date.now() - lockStat.mtimeMs : 0;
      if (owner && owner !== null && (await isHistoryProcessAlive(owner)) === false) {
        const ownerStat = await stat(join(lockPath, "owner.json")).catch(() => undefined);
        if (ownerStat && Date.now() - ownerStat.mtimeMs > staleMs) {
          await retireHistoryLock(lockPath, root, lockStat ? { dev: lockStat.dev, ino: lockStat.ino } : { dev: -1, ino: -1 }, owner.token);
          continue;
        }
      } else if (owner === undefined && lockAge > staleMs) {
        await retireHistoryLock(lockPath, root, lockStat ? { dev: lockStat.dev, ino: lockStat.ino } : { dev: -1, ino: -1 });
        continue;
      }
      if (process.platform !== "win32" && (lockStat.mode & 0o077) !== 0) {
        throw new Error(`history persistence lock is not private: ${lockPath}`);
      }
      if (Date.now() >= deadline) throw new Error(`timed out waiting for history persistence lock: ${lockPath}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

function hasSameHistoryIdentity(
  actual: { dev: number; ino: number },
  expected: { dev: number; ino: number },
): boolean {
  return actual.dev === expected.dev && actual.ino === expected.ino;
}

function hasSameHistoryVersion(
  actual: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number },
  expected: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number },
): boolean {
  return hasSameHistoryIdentity(actual, expected)
    && actual.size === expected.size
    && actual.mtimeMs === expected.mtimeMs
    && actual.ctimeMs === expected.ctimeMs;
}

async function inspectProjectLaunchRuntimeHistoryEntry(source: string) {
  // Durable history names are an explicit allowlist. Follow only the named
  // entry's top-level link so a directory link is classified as a directory;
  // the destination remains the fixed runtime history path below.
  let linkStat;
  try {
    linkStat = await lstat(source);
  } catch (error) {
    if (isUnresolvableHistoryLinkError(error)) return undefined;
    throw error;
  }
  if (!linkStat.isSymbolicLink()) return { linkStat, targetStat: linkStat, targetRealpath: undefined };
  try {
    return { linkStat, targetStat: await stat(source), targetRealpath: await realpath(source) };
  } catch (error) {
    if (isUnresolvableHistoryLinkError(error)) return { linkStat, targetStat: undefined };
    throw error;
  }
}

async function historyEntryStillMatches(
  source: string,
  inspection: Awaited<ReturnType<typeof inspectProjectLaunchRuntimeHistoryEntry>>,
): Promise<boolean> {
  if (!inspection) return false;
  const current = await inspectProjectLaunchRuntimeHistoryEntry(source);
  const inspectedTarget = inspection.targetStat;
  const currentTarget = current?.targetStat;
  if (!current || !inspectedTarget || !currentTarget) return false;
  if (current.linkStat.dev !== inspection.linkStat.dev || current.linkStat.ino !== inspection.linkStat.ino) return false;
  if (inspection.targetRealpath !== current.targetRealpath) return false;
  return (
    currentTarget.dev === inspectedTarget.dev &&
    currentTarget.ino === inspectedTarget.ino
  );
}

function uniqueJsonlLines(contents: string): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of contents.split(/\r?\n/)) {
    if (line === "" || seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  return lines;
}

async function persistProjectLaunchRuntimeJsonlArtifact(
  source: string,
  destination: string,
  sourceRoot: string,
  destinationRoot: string,
  sourceMode: number,
  expectedSourceStat: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number },
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const destinationInspection = await inspectProjectLaunchRuntimeHistoryEntry(destination);
    if (destinationInspection && !destinationInspection.targetStat?.isFile()) return;
    const destinationPath = destinationInspection?.targetRealpath ?? destination;
    await assertHistoryPathWithin(destinationPath, destinationRoot, true);
    const destinationVersion = destinationInspection?.targetStat;
    const existing = destinationInspection ? await readHistoryFileWithoutSymlink(destinationPath, false, destinationRoot) : "";
    const sourceContents = await readHistoryFileWithoutSymlink(source, false, sourceRoot);
    const sourceStat = await stat(source);
    if (!hasSameHistoryVersion(sourceStat, expectedSourceStat)) {
      throw new HistoryEntryChangedError(`history source changed during JSONL read: ${source}`);
    }
    const latestDestinationInspection = await inspectProjectLaunchRuntimeHistoryEntry(destination);
    const latestDestinationVersion = latestDestinationInspection?.targetStat;
    if (
      (destinationVersion && !latestDestinationVersion) ||
      (!destinationVersion && latestDestinationVersion) ||
      (destinationVersion && latestDestinationVersion && !hasSameHistoryVersion(latestDestinationVersion, destinationVersion))
    ) {
      continue;
    }
    const separator = existing === "" || existing.endsWith("\n") || sourceContents === "" ? "" : "\n";
    const lines = uniqueJsonlLines(`${existing}${separator}${sourceContents}`);
    const mode = destinationInspection?.targetStat?.mode ?? historyDestinationMode(sourceMode);
    await writeHistoryFileAtomically(
      destinationPath,
      lines.length > 0 ? `${lines.join("\n")}\n` : "",
      mode,
      destinationRoot,
    );
    return;
  }
  throw new HistoryEntryChangedError(`history destination changed during JSONL persistence: ${destination}`);
}

async function resolveHistoryPersistenceLockRoot(
  projectCodexHome: string,
  destinationRoot: string,
): Promise<string[]> {
  const candidates: string[] = [];
  for (const entryName of PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES) {
    const destination = join(projectCodexHome, entryName);
    const inspection = await inspectProjectLaunchRuntimeHistoryEntry(destination);
    const targetStat = inspection?.targetStat;
    const target = inspection?.targetRealpath ?? (targetStat ? await realpath(destination).catch(() => undefined) : undefined);
    if (!target) continue;
    const anchors = [dirname(target), ...(targetStat?.isDirectory() ? [target] : [])];
    for (const anchor of anchors) {
      const canonicalAnchor = await realpath(anchor).catch(() => undefined);
      if (!canonicalAnchor) continue;
      if (await access(canonicalAnchor, fsConstants.W_OK).then(() => true, () => false)) {
        candidates.push(canonicalAnchor);
        break;
      }
    }
  }
  return (candidates.length > 0 ? [...new Set(candidates)] : [destinationRoot]).sort();
}

async function withHistoryPersistenceLocks<T>(roots: string[], action: () => Promise<T>): Promise<T> {
  const leases: HistoryPersistenceLockLease[] = [];
  try {
    for (const root of [...new Set(roots)].sort()) leases.push(await acquireHistoryPersistenceLock(root));
    return await action();
  } finally {
    for (const lease of leases.reverse()) await releaseHistoryPersistenceLock(lease);
  }
}

async function persistProjectLaunchRuntimeHistoryArtifacts(
  runtimeCodexHome: string | undefined,
  projectCodexHome: string | undefined,
  expectedRuntimeStat?: { dev: number; ino: number },
): Promise<boolean> {
  if (!runtimeCodexHome || !projectCodexHome) return true;
  if (!existsSync(runtimeCodexHome)) return true;
  await mkdir(projectCodexHome, { recursive: true });
  const destinationRoot = await realpath(projectCodexHome);
  const lockRoots = await resolveHistoryPersistenceLockRoot(projectCodexHome, destinationRoot);

  return withHistoryPersistenceLocks(lockRoots, async () => {
    let complete = true;
    for (const entryName of PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES) {
    if (expectedRuntimeStat) {
      const runtimeStat = await lstat(runtimeCodexHome).catch(() => undefined);
      if (!runtimeStat || !hasSameHistoryIdentity(runtimeStat, expectedRuntimeStat)) {
        complete = false;
        break;
      }
    }
    const source = join(runtimeCodexHome, entryName);
    const sourceInspection = await inspectProjectLaunchRuntimeHistoryEntry(source);
    if (!sourceInspection?.targetStat || !isRegularHistoryTarget(sourceInspection.targetStat)) continue;
    const sourcePath = sourceInspection.targetRealpath ?? source;
    const sourceRoot = sourceInspection.targetRealpath ?? source;
    if (!(await historyEntryStillMatches(source, sourceInspection))) {
      complete = false;
      continue;
    }
    const destination = join(projectCodexHome, entryName);
    const destinationInspection = await inspectProjectLaunchRuntimeHistoryEntry(destination);
    if (destinationInspection && !destinationInspection.targetStat) {
      complete = false;
      continue;
    }
    if (destinationInspection && !isRegularHistoryTarget(destinationInspection.targetStat)) {
      complete = false;
      continue;
    }
    const destinationPath = destinationInspection?.targetRealpath ?? destination;
    const sourceCanonical = await realpath(sourcePath).catch((error) => {
      if (isDiscardableHistoryCopyError(error)) return undefined;
      throw error;
    });
    const destinationCanonical = await realpath(destinationPath).catch((error) => {
      if (isDiscardableHistoryCopyError(error)) return undefined;
      throw error;
    });
    if (sourceCanonical && destinationCanonical && sourceCanonical === destinationCanonical) continue;
    await assertHistoryPathWithin(destinationPath, destinationRoot, true);
    if (sourceInspection.targetStat.isDirectory()) {
      try {
        await copyProjectLaunchRuntimeHistoryDirectory(sourcePath, destinationPath, false, sourceRoot, destinationRoot, sourceInspection.targetStat);
      } catch (error) {
        if (isDiscardableHistoryCopyError(error)) {
          complete = false;
          continue;
        }
        throw error;
      }
      continue;
    }
    if (entryName === "history.jsonl" || entryName === "session_index.jsonl") {
      try {
        await persistProjectLaunchRuntimeJsonlArtifact(
          sourcePath,
          destinationPath,
          sourceRoot,
          destinationRoot,
          sourceInspection.targetStat.mode,
          sourceInspection.targetStat,
        );
      } catch (error) {
        if (isDiscardableHistoryCopyError(error)) {
          complete = false;
          continue;
        }
        throw error;
      }
      continue;
    }
    if (sourceInspection.targetStat.isFile()) {
      try {
        await copyFilePreservingTimestamps(sourcePath, destinationPath, {
          sourceRoot,
          destinationRoot,
          expectedSourceStat: sourceInspection.targetStat,
        });
      } catch (error) {
        if (isDiscardableHistoryCopyError(error)) {
          complete = false;
          continue;
        }
        throw error;
      }
    }
    }
    return complete;
  });
}

async function ensureProjectLaunchRuntimeHistoryLinks(
  runtimeCodexHome: string,
  projectCodexHome: string,
  skipEntryNames: ReadonlySet<string> = new Set(),
  createSymlink: typeof symlink = symlink,
): Promise<void> {
  await mkdir(projectCodexHome, { recursive: true });
  for (const entryName of PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES) {
    if (skipEntryNames.has(entryName)) continue;
    const runtimeEntry = join(runtimeCodexHome, entryName);
    if (existsSync(runtimeEntry)) continue;
    const projectEntry = join(projectCodexHome, entryName);
    const projectEntryInspection = await inspectProjectLaunchRuntimeHistoryEntry(projectEntry);
    if (
      projectEntryInspection &&
      (!projectEntryInspection.targetStat || !isRegularHistoryTarget(projectEntryInspection.targetStat))
    ) {
      continue;
    }
    if (entryName === "sessions") {
      await mkdir(projectEntry, { recursive: true });
    } else if (!existsSync(projectEntry)) {
      await writeFile(projectEntry, "");
    }
    await linkOrCopyCodexHomeEntry(projectEntry, runtimeEntry, createSymlink);
  }
}

interface MaterializeProjectLaunchRuntimeHistoryOptions {
  onlySymlinks?: boolean;
  beforeCopy?: (entryName: string, source: string, destination: string) => Promise<void>;
  afterValidation?: (entryName: string, source: string, destination: string) => Promise<void>;
  afterStage?: (entryName: string, temporary: string, destination: string) => Promise<void>;
  afterSourceOpen?: (entryName: string, source: string) => Promise<void>;
}

async function materializeProjectLaunchRuntimeHistoryEntries(
  runtimeCodexHome: string,
  sourceCodexHome: string,
  options: MaterializeProjectLaunchRuntimeHistoryOptions = {},
): Promise<Set<string>> {
  const skipEntryNames = new Set<string>();
  const destinationRoot = await realpath(runtimeCodexHome);
  for (const entryName of PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES) {
    const source = join(sourceCodexHome, entryName);
    const sourceInspection = await inspectProjectLaunchRuntimeHistoryEntry(source);
    if (!sourceInspection || !sourceInspection.targetStat) continue;
    if (options.onlySymlinks === true && !sourceInspection.linkStat.isSymbolicLink()) continue;
    const destination = join(runtimeCodexHome, entryName);
    await options.beforeCopy?.(entryName, source, destination);
    if (!(await historyEntryStillMatches(source, sourceInspection))) {
      skipEntryNames.add(entryName);
      continue;
    }
    await options.afterValidation?.(entryName, source, destination);
    if (!(await historyEntryStillMatches(source, sourceInspection))) {
      skipEntryNames.add(entryName);
      continue;
    }
    try {
      const sourceStat = sourceInspection.targetStat;
      if (!sourceStat) continue;
      const sourcePath = sourceInspection.targetRealpath ?? source;
      if (sourceStat.isDirectory()) {
        await replaceProjectLaunchRuntimeHistoryDirectory(
          sourcePath,
          destination,
          false,
          destinationRoot,
          sourceStat,
          options.afterStage
            ? (temporary, stagedDestination) => options.afterStage!(entryName, temporary, stagedDestination)
            : undefined,
        );
        continue;
      }
      if (sourceStat.isFile()) {
        await copyFilePreservingTimestamps(sourcePath, destination, {
          allowTopLevelSymlink: false,
          sourceRoot: sourcePath,
          destinationRoot,
          expectedSourceStat: sourceStat,
          afterStage: options.afterStage
            ? (temporary, stagedDestination) => options.afterStage!(entryName, temporary, stagedDestination)
            : undefined,
          afterSourceOpen: options.afterSourceOpen
            ? () => options.afterSourceOpen!(entryName, sourcePath)
            : undefined,
        });
      }
    } catch (error) {
      if (isDiscardableHistoryCopyError(error)) {
        skipEntryNames.add(entryName);
        continue;
      }
      throw error;
    }
  }
  return skipEntryNames;
}

async function copyProjectLaunchRuntimeHistoryDirectory(
  source: string,
  destination: string,
  allowTopLevelSymlink = false,
  sourceRoot = source,
  destinationRoot = destination,
  expectedSourceStat?: { dev: number; ino: number },
): Promise<void> {
  sourceRoot = await realpath(sourceRoot);
  destinationRoot = await realpath(destinationRoot);
  const sourceStat = allowTopLevelSymlink ? await stat(source) : await lstat(source);
  if (!sourceStat.isDirectory() || (!allowTopLevelSymlink && sourceStat.isSymbolicLink())) return;
  if (expectedSourceStat && !hasSameHistoryIdentity(sourceStat, expectedSourceStat)) {
    throw new HistoryEntryChangedError(`history source changed during directory copy: ${source}`);
  }
  await assertHistoryPathWithin(source, sourceRoot);
  const destinationStat = await lstat(destination).catch((error) => {
    if (isUnresolvableHistoryLinkError(error)) return undefined;
    throw error;
  });
  if (destinationStat && (!destinationStat.isDirectory() || destinationStat.isSymbolicLink())) {
    await rm(destination, { recursive: true, force: true });
  }
  await assertHistoryDestinationParentWithin(destination, destinationRoot);
  const destinationMode =
    destinationStat && destinationStat.isDirectory() && !destinationStat.isSymbolicLink()
      ? destinationStat.mode & historyDestinationMode(sourceStat.mode) & 0o7777
      : undefined;
  const destinationWasExistingDirectory = Boolean(
    destinationStat && destinationStat.isDirectory() && !destinationStat.isSymbolicLink(),
  );
  const sourceDestinationMode = historyDestinationMode(sourceStat.mode);
  await mkdir(destination, { recursive: true, mode: destinationMode ?? sourceDestinationMode });
  await assertHistoryDestinationDirectorySafe(destination, destinationRoot);
  await chmodHistoryDestination(
    destination,
    (destinationMode ?? sourceDestinationMode) | 0o700,
    destinationWasExistingDirectory,
  );
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.name === ".omx-history.lock" || entry.name.startsWith(".omx-history.lock.")) continue;
    const sourceEntry = join(source, entry.name);
    const destinationEntry = join(destination, entry.name);
    const entryStat = await lstat(sourceEntry).catch((error) => {
      if (isUnresolvableHistoryLinkError(error)) return undefined;
      throw error;
    });
    if (!entryStat || entryStat.isSymbolicLink()) continue;
    if (entryStat.isDirectory()) {
      await copyProjectLaunchRuntimeHistoryDirectory(
        sourceEntry,
        destinationEntry,
        false,
        sourceRoot,
        destinationRoot,
        entryStat,
      );
    } else if (entryStat.isFile()) {
      await copyFilePreservingTimestamps(sourceEntry, destinationEntry, {
        sourceRoot,
        destinationRoot,
        expectedSourceStat: entryStat,
      });
    }
  }
  await assertHistoryDestinationDirectorySafe(destination, destinationRoot);
  await chmodHistoryDestination(destination, destinationMode ?? sourceDestinationMode, destinationWasExistingDirectory);
  await assertHistoryDestinationDirectorySafe(destination, destinationRoot);
  await utimesHistoryDestination(
    destination,
    sourceStat.atime,
    sourceStat.mtime,
    destinationWasExistingDirectory,
  );
}

async function replaceProjectLaunchRuntimeHistoryDirectory(
  source: string,
  destination: string,
  allowTopLevelSymlink: boolean,
  destinationRoot: string,
  expectedSourceStat: { dev: number; ino: number },
  afterStage?: (temporary: string, destination: string) => Promise<void>,
): Promise<void> {
  const temporary = `${destination}.omx-history-${randomUUID()}`;
  try {
    const sourceStat = allowTopLevelSymlink ? await stat(source) : await lstat(source);
    if (!sourceStat.isDirectory() || (!allowTopLevelSymlink && sourceStat.isSymbolicLink())) {
      throw new Error(`history source is not a directory: ${source}`);
    }
    if (!hasSameHistoryIdentity(sourceStat, expectedSourceStat)) {
      throw new HistoryEntryChangedError(`history source changed during directory publication: ${source}`);
    }
    await copyProjectLaunchRuntimeHistoryDirectory(
      source,
      temporary,
      allowTopLevelSymlink,
      source,
      destinationRoot,
      sourceStat,
    );
    await afterStage?.(temporary, destination);
    const stagedStat = await lstat(temporary);
    if (!stagedStat.isDirectory() || stagedStat.isSymbolicLink()) {
      throw new Error(`history staging path is not a directory: ${temporary}`);
    }
    await assertHistoryDestinationParentWithin(destination, destinationRoot);
    await publishHistoryReplacement(temporary, destination, true);
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function mergeProjectLaunchRuntimeHistoryEntries(
  runtimeCodexHome: string,
  sourceCodexHome: string,
  mergedHistorySourceRealpaths: Set<string>,
): Promise<void> {
  const destinationRoot = await realpath(runtimeCodexHome);
  for (const entryName of PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES) {
    const source = join(sourceCodexHome, entryName);
    const sourceInspection = await inspectProjectLaunchRuntimeHistoryEntry(source);
    if (!sourceInspection?.targetStat || !isRegularHistoryTarget(sourceInspection.targetStat)) continue;
    const sourceRealpath =
      sourceInspection.targetRealpath ??
      await realpath(source).catch((error) => {
        if (isUnresolvableHistoryLinkError(error)) return undefined;
        throw error;
      });
    if (!sourceRealpath) continue;
    if (mergedHistorySourceRealpaths.has(sourceRealpath)) continue;
    if (!(await historyEntryStillMatches(source, sourceInspection))) continue;
    const destination = join(runtimeCodexHome, entryName);
    const sourceStat = sourceInspection.targetStat;
    if (!sourceStat) continue;
    if (sourceStat.isDirectory()) {
      const destinationStat = await lstat(destination).catch((error) => {
        if (isUnresolvableHistoryLinkError(error)) return undefined;
        throw error;
      });
      if (destinationStat && (!destinationStat.isDirectory() || destinationStat.isSymbolicLink())) {
        await rm(destination, { recursive: true, force: true });
      }
      await mkdir(destination, { recursive: true });
      try {
        await copyProjectLaunchRuntimeHistoryDirectory(
          sourceInspection.targetRealpath ?? source,
          destination,
          false,
          sourceInspection.targetRealpath ?? source,
          destinationRoot,
          sourceStat,
        );
      } catch (error) {
        if (isDiscardableHistoryCopyError(error)) continue;
        throw error;
      }
      mergedHistorySourceRealpaths.add(sourceRealpath);
      continue;
    }
    if (entryName === "sessions") continue;
    if (!sourceStat.isFile()) continue;
    const destinationLinkStat = await lstat(destination).catch((error) => {
      if (isUnresolvableHistoryLinkError(error)) return undefined;
      throw error;
    });
    if (destinationLinkStat?.isSymbolicLink()) {
      await rm(destination, { force: true });
    }
    if (destinationLinkStat && !destinationLinkStat.isSymbolicLink()) {
      const destinationStat = destinationLinkStat;
      if (!destinationStat.isFile()) {
        await rm(destination, { recursive: true, force: true });
        try {
          await copyFilePreservingTimestamps(
            sourceInspection.targetRealpath ?? source,
            destination,
            {
              allowTopLevelSymlink: false,
              sourceRoot: sourceInspection.targetRealpath ?? source,
              destinationRoot,
              expectedSourceStat: sourceStat,
            },
          );
        } catch (error) {
          if (isDiscardableHistoryCopyError(error)) continue;
          throw error;
        }
        mergedHistorySourceRealpaths.add(sourceRealpath);
        continue;
      }
      let existing: string;
      let addition: string;
      try {
        existing = await readHistoryFileWithoutSymlink(destination, false, destinationRoot);
        addition = await readHistoryFileWithoutSymlink(
          sourceInspection.targetRealpath ?? source,
          false,
          sourceInspection.targetRealpath ?? source,
        );
      } catch (error) {
        if (isDiscardableHistoryCopyError(error)) continue;
        throw error;
      }
      const separator = existing === "" || existing.endsWith("\n") || addition === "" ? "" : "\n";
      try {
        await writeHistoryFileAtomically(
          destination,
          `${existing}${separator}${addition}`,
          destinationStat.mode & 0o7777,
          destinationRoot,
        );
      } catch (error) {
        if (isDiscardableHistoryCopyError(error)) continue;
        throw error;
      }
      mergedHistorySourceRealpaths.add(sourceRealpath);
      continue;
    }
    try {
      await copyFilePreservingTimestamps(
        sourceInspection.targetRealpath ?? source,
        destination,
        {
          allowTopLevelSymlink: false,
          sourceRoot: sourceInspection.targetRealpath ?? source,
          destinationRoot,
          expectedSourceStat: sourceStat,
        },
      );
    } catch (error) {
      if (isDiscardableHistoryCopyError(error)) continue;
      throw error;
    }
    mergedHistorySourceRealpaths.add(sourceRealpath);
  }
}

/**
 * Project-scope setup keeps durable Codex config under <repo>/.codex, but the
 * Codex TUI also stores model-availability NUX counters in CODEX_HOME/config.toml.
 * Launch against a session mirror so those runtime writes never dirty the
 * durable project config while preserving the project config as the launch input.
 */
export interface PrepareRuntimeCodexHomeForProjectLaunchOptions {
  includeHistoryArtifacts?: boolean;
  extraHistoryCodexHomes?: string[];
  userCodexHome?: string;
  createSymlink?: typeof symlink;
  beforeHistoryEntryCopy?: MaterializeProjectLaunchRuntimeHistoryOptions["beforeCopy"];
  afterHistoryEntryValidation?: MaterializeProjectLaunchRuntimeHistoryOptions["afterValidation"];
  afterHistoryEntryStage?: MaterializeProjectLaunchRuntimeHistoryOptions["afterStage"];
  afterHistorySourceOpen?: MaterializeProjectLaunchRuntimeHistoryOptions["afterSourceOpen"];
}

function resolveUserCodexHomeForLaunch(env: NodeJS.ProcessEnv): string {
  const explicitCodexHome = env.CODEX_HOME?.trim();
  if (explicitCodexHome) return explicitCodexHome;
  const userHome = env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
  return join(userHome, ".codex");
}

async function materializeUserGlobalAgentsFile(
  runtimeCodexHome: string,
  userCodexHome: string | undefined,
): Promise<void> {
  if (!userCodexHome) return;
  for (const entryName of USER_GLOBAL_AGENTS_FILE_NAMES) {
    const source = join(userCodexHome, entryName);
    let sourceHandle;
    try {
      sourceHandle = await open(source, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn(`[omx] unable to read user-global ${entryName}: ${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    try {
      const sourceStat = await sourceHandle.stat();
      const contents = sourceStat.isFile() ? await sourceHandle.readFile() : undefined;
      // Match Codex's native global discovery contract: override first, then
      // AGENTS.md, using only the first non-empty regular file. Opening the
      // source first preserves normal symlink behavior while keeping selection
      // and copied contents bound to the same open file.
      if (!contents || contents.toString("utf-8").trim() === "") continue;
      const destination = join(runtimeCodexHome, entryName);
      const temporary = `${destination}.omx-agents-${randomUUID()}`;
      const mode = sourceStat.mode & 0o777;
      try {
        await writeFile(temporary, contents, { mode });
        await chmod(temporary, mode);
        await rename(temporary, destination);
        return;
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined);
      }
    } catch (error) {
      console.warn(`[omx] unable to materialize user-global ${entryName}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await sourceHandle.close();
    }
  }
}

export async function prepareRuntimeCodexHomeForProjectLaunch(
  cwd: string,
  sessionId: string,
  projectCodexHome: string,
  options: PrepareRuntimeCodexHomeForProjectLaunchOptions = {},
): Promise<string> {
  const runtimeCodexHome = runtimeCodexHomePath(cwd, sessionId);
  await rm(runtimeCodexHome, { recursive: true, force: true });
  await mkdir(runtimeCodexHome, { recursive: true });

  const projectExists = existsSync(projectCodexHome);
  const projectHooksPath = join(projectCodexHome, "hooks.json");
  const entries = projectExists ? await readdir(projectCodexHome, { withFileTypes: true }) : [];
  let launchConfig = "";
  for (const entry of entries) {
    if (isCodexConfigSidecar(entry.name)) continue;
    if (!shouldMirrorProjectLaunchRuntimeEntry(entry.name, options.includeHistoryArtifacts === true)) continue;
    if (PROJECT_LAUNCH_RUNTIME_SKIPPED_ENTRY_NAMES.has(entry.name)) continue;
    // Keep the runtime credential path independent of project auth.json.
    if (entry.name === "auth.json") continue;
    const source = join(projectCodexHome, entry.name);
    const destination = join(runtimeCodexHome, entry.name);
    if (PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES.has(entry.name)) {
      const sourceInspection = await inspectProjectLaunchRuntimeHistoryEntry(source);
      if (!sourceInspection?.targetStat) continue;
      if (options.includeHistoryArtifacts === true) {
        if (!isRegularHistoryTarget(sourceInspection.targetStat)) continue;
        continue;
      }
    }
    if (entry.name === "config.toml") {
      const { content } = await updateCodexConfig(source, (content) =>
        content === null ? null : repairProjectScopeTrustStateForLaunch(content, projectHooksPath),
      );
      if (content !== null) {
        launchConfig = content;
        await writeFile(destination, content, "utf-8");
      }
      continue;
    }
	if (entry.name === "plugins" && entry.isDirectory()) {
		await cp(source, destination, { recursive: true });
		continue;
	}
    await linkOrCopyCodexHomeEntry(source, destination);
  }
  const trustBaseline = captureProjectScopeTrustBaseline(launchConfig, projectHooksPath);
  if (trustBaseline !== undefined) {
    await writeRuntimeCodexHomeManifest(runtimeCodexHome, { files: [], projectTrustBaseline: trustBaseline });
  }

  let skippedHistoryEntryNames = new Set<string>();
  if (projectExists && options.includeHistoryArtifacts === true) {
    const extraHistoryCodexHomes = options.extraHistoryCodexHomes ?? [];
    const mergingHistory = extraHistoryCodexHomes.length > 0;
    const mergedHistorySourceRealpaths = new Set<string>();
    for (const entryName of PROJECT_LAUNCH_DURABLE_HISTORY_ENTRY_NAMES) {
      const source = join(projectCodexHome, entryName);
      const sourceInspection = await inspectProjectLaunchRuntimeHistoryEntry(source);
      if (!sourceInspection?.targetStat || !isRegularHistoryTarget(sourceInspection.targetStat)) continue;
      const sourceRealpath =
        sourceInspection.targetRealpath ??
        await realpath(source).catch((error) => {
          if (isUnresolvableHistoryLinkError(error)) return undefined;
          throw error;
        });
      if (sourceRealpath) mergedHistorySourceRealpaths.add(sourceRealpath);
    }
    skippedHistoryEntryNames = await materializeProjectLaunchRuntimeHistoryEntries(runtimeCodexHome, projectCodexHome, {
      onlySymlinks: !mergingHistory,
      beforeCopy: options.beforeHistoryEntryCopy,
      afterValidation: options.afterHistoryEntryValidation,
      afterStage: options.afterHistoryEntryStage,
      afterSourceOpen: options.afterHistorySourceOpen,
    });
    for (const extraCodexHome of extraHistoryCodexHomes) {
      await mergeProjectLaunchRuntimeHistoryEntries(runtimeCodexHome, extraCodexHome, mergedHistorySourceRealpaths);
    }
  }
  await ensureProjectLaunchRuntimeHistoryLinks(
    runtimeCodexHome,
    projectCodexHome,
    skippedHistoryEntryNames,
    options.createSymlink,
  );
  await materializeUserGlobalAgentsFile(runtimeCodexHome, options.userCodexHome);


  return runtimeCodexHome;
}

function resolveProjectSqliteHomeForLaunch(
  projectCodexHome: string,
  env: NodeJS.ProcessEnv,
): string | undefined {
  const configured = env[CODEX_SQLITE_HOME_ENV];
  if (typeof configured === "string" && configured.trim() !== "") return undefined;
  return projectCodexHome;
}

export interface PrepareCodexHomeForLaunchOptions {
  includeHistoryArtifacts?: boolean;
  extraHistoryCodexHomes?: string[];
}

export async function prepareCodexHomeForLaunch(
  cwd: string,
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
  options: PrepareCodexHomeForLaunchOptions = {},
): Promise<PreparedCodexHomeForLaunch> {
  const projectLocalCodexHomeForCleanup = resolveProjectLocalCodexHomeForLaunch(cwd, env);
  if (projectLocalCodexHomeForCleanup) {
    const runtimeCodexHome = await prepareRuntimeCodexHomeForProjectLaunch(
      cwd,
      sessionId,
      projectLocalCodexHomeForCleanup,
      {
        includeHistoryArtifacts: options.includeHistoryArtifacts,
        extraHistoryCodexHomes: options.extraHistoryCodexHomes,
        userCodexHome: resolveUserCodexHomeForLaunch(env),
      },
    );
    // The child reads file-backed credentials from the runtime CODEX_HOME.
    await seedCredentialIntoRuntimeHome(runtimeCodexHome, env);
    return {
      codexHomeOverride: runtimeCodexHome,
      sqliteHomeOverride: resolveProjectSqliteHomeForLaunch(projectLocalCodexHomeForCleanup, env),
      projectLocalCodexHomeForCleanup,
      runtimeCodexHomeForCleanup: runtimeCodexHome,
    };
  }

  return {
    codexHomeOverride: resolveCodexHomeForLaunch(cwd, env),
    projectLocalCodexHomeForCleanup,
  };
}

export interface ResumeCodexHomeSelection {
  args: string[];
  explicitCodexHome?: string;
  projectOnly: boolean;
}

export function parseResumeCodexHomeSelection(args: string[]): ResumeCodexHomeSelection {
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const nextArgs: string[] = [];
  let explicitCodexHome: string | undefined;
  let projectOnly = false;

  for (let index = 0; index < omxArgs.length; index += 1) {
    const arg = omxArgs[index];
    if (arg === "--codex-home") {
      const value = omxArgs[index + 1];
      if (!value || value.startsWith("-")) {
        throw new Error("Missing value after --codex-home.");
      }
      explicitCodexHome = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--codex-home=")) {
      explicitCodexHome = arg.slice("--codex-home=".length);
      if (explicitCodexHome.trim() === "") {
        throw new Error("Missing value after --codex-home.");
      }
      continue;
    }
    if (arg === "--project") {
      projectOnly = true;
      continue;
    }
    nextArgs.push(arg);
  }

  return {
    args: [...nextArgs, ...suffix],
    explicitCodexHome,
    projectOnly,
  };
}

export interface ResumePluginPreflightResult {
  status: "unavailable" | "skipped" | "prepared";
  version?: string;
  cacheDir?: string;
  prunedStaleDirs: string[];
  configUpdated: boolean;
}

export interface ResumePluginPreflightOptions {
  projectRoot?: string;
}

async function shouldPreflightResumeOmxPluginState(
  selectedCodexHomeDir: string,
  existingConfig: string,
  options: ResumePluginPreflightOptions,
): Promise<boolean> {
  if (hasLocalOmxPluginEnablement(existingConfig)) return true;
  if (
    options.projectRoot &&
    readPersistedSetupPreferences(options.projectRoot)?.installMode === "plugin"
  ) {
    return true;
  }
  return (await discoverOmxPluginCacheDirs(selectedCodexHomeDir)).length > 0;
}

export async function preflightResumeOmxPluginState(
  codexHomeDir: string | undefined,
  pkgRoot = getPackageRoot(),
  options: ResumePluginPreflightOptions = {},
): Promise<ResumePluginPreflightResult> {
  const selectedCodexHomeDir = codexHomeDir && codexHomeDir.trim() !== ""
    ? codexHomeDir
    : join(homedir(), ".codex");
  const configPath = join(selectedCodexHomeDir, "config.toml");
  const existingConfig = existsSync(configPath) ? await readFile(configPath, "utf-8") : "";
  if (!(await shouldPreflightResumeOmxPluginState(selectedCodexHomeDir, existingConfig, options))) {
    return { status: "skipped", prunedStaleDirs: [], configUpdated: false };
  }

  const packagedMarketplace = await resolvePackagedOmxMarketplace(pkgRoot);
  if (!packagedMarketplace) {
    return { status: "unavailable", prunedStaleDirs: [], configUpdated: false };
  }

  const materialized = await materializePackagedOmxPluginCache(selectedCodexHomeDir, packagedMarketplace);
  const version = materialized.version ?? (await packagedOmxPluginVersion(packagedMarketplace)) ?? undefined;
  const currentCacheDir = materialized.cacheDir ?? (version ? join(selectedCodexHomeDir, "plugins", "cache", "oh-my-codex-local", "oh-my-codex", version) : undefined);
  const prunedStaleDirs: string[] = [];

  await mkdir(selectedCodexHomeDir, { recursive: true });
  const { changed: configUpdated } = await updateCodexConfig(configPath, (current) =>
    upsertLocalOmxMarketplaceRegistration(upsertLocalOmxPluginEnablement(current ?? ""), pkgRoot),
  );

  return {
    status: "prepared",
    version,
    cacheDir: currentCacheDir,
    prunedStaleDirs,
    configUpdated,
  };
}

export { CODEX_GLOBAL_OPTIONS_WITH_SPLIT_VALUE } from "../auth/hotswap.js";

export function findResumeCodexSubcommandIndex(args: string[]): number {
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  for (let index = 0; index < omxArgs.length; index += 1) {
    const arg = omxArgs[index];
    const optionValue = resolveCodexGlobalOptionValue(arg);
    if (optionValue?.valueArity === "single") {
      if (!optionValue.attached) index += 1;
      continue;
    }
    if (optionValue?.valueArity === "variadic") {
      if (optionValue.attached) continue;
      let nextIndex = index + 1;
      while (nextIndex < omxArgs.length && !omxArgs[nextIndex]!.startsWith("-")) nextIndex += 1;
      index = nextIndex - 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return arg === "resume" ? index : -1;
  }
  return -1;
}

export function isResumeCodexLaunch(args: string[]): boolean {
  return findResumeCodexSubcommandIndex(args) >= 0;
}

const RESUME_SESSION_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Explicit positional session UUID following `resume`, if any. */
export function extractExplicitResumeSessionId(args: string[]): string | undefined {
  const resumeIndex = findResumeCodexSubcommandIndex(args);
  if (resumeIndex < 0) return undefined;
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  return omxArgs.slice(resumeIndex + 1).find((arg) => RESUME_SESSION_UUID_PATTERN.test(arg));
}

function resumePositionalSessionIndex(args: string[]): number | undefined {
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  const resumeIndex = findResumeCodexSubcommandIndex(args);
  if (resumeIndex < 0) return undefined;
  for (let index = resumeIndex + 1; index < omxArgs.length; index += 1) {
    const arg = omxArgs[index]!;
    if (arg === "--codex-home") {
      index += 1;
      continue;
    }
    if (arg.startsWith("--codex-home=")) continue;
    const optionValue = resolveCodexGlobalOptionValue(arg);
    if (optionValue?.valueArity === "single") {
      if (!optionValue.attached) index += 1;
      continue;
    }
    if (optionValue?.valueArity === "variadic") {
      if (optionValue.attached) continue;
      let nextIndex = index + 1;
      while (nextIndex < omxArgs.length && !omxArgs[nextIndex]!.startsWith("-")) nextIndex += 1;
      index = nextIndex - 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    return index;
  }
  return undefined;
}

/** Explicit OMX session ID selector after `resume`, if present. */
export function extractExplicitOmxResumeSessionId(args: string[]): string | undefined {
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  const index = resumePositionalSessionIndex(args);
  if (index === undefined) return undefined;
  const candidate = omxArgs[index]!;
  if (!/^omx-/i.test(candidate)) return undefined;
  if (!isWellFormedOmxSessionId(candidate)) {
    throw new Error("omx resume: malformed OMX session ID selector.");
  }
  return candidate;
}

function replaceExplicitOmxResumeSessionId(args: string[], selector: string, nativeSessionId: string): string[] {
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const index = resumePositionalSessionIndex(args);
  if (index === undefined || omxArgs[index] !== selector) {
    throw new Error(`omx resume: unable to preserve OMX session selector ${selector}.`);
  }
  const replaced = [...omxArgs];
  replaced[index] = nativeSessionId;
  return [...replaced, ...suffix];
}

function replaceResumeLastSelector(args: string[], nativeSessionId: string): string[] {
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const resumeIndex = findResumeCodexSubcommandIndex(args);
  if (resumeIndex < 0) throw new Error('omx resume --last: resume subcommand was not found.');
  const selectorIndexes = omxArgs.flatMap((arg, index) => index > resumeIndex && arg === '--last' ? [index] : []);
  if (selectorIndexes.length !== 1) {
    throw new Error('omx resume --last: expected exactly one --last selector.');
  }
  const replaced = [...omxArgs];
  replaced[selectorIndexes[0]!] = nativeSessionId;
  return [...replaced, ...suffix];
}

function resumeRequestsLast(args: string[]): boolean {
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  const resumeIndex = omxArgs.indexOf("resume");
  return resumeIndex >= 0 && omxArgs.slice(resumeIndex + 1).includes("--last");
}

async function prepareResumeCodexHomeForLaunch(
  cwd: string,
  sessionId: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ args: string[]; prepared: PreparedCodexHomeForLaunch }> {
  const selection = parseResumeCodexHomeSelection(args);
  if (selection.explicitCodexHome) {
    const codexHomeOverride = resolve(selection.explicitCodexHome);
    await preflightResumeOmxPluginState(codexHomeOverride, getPackageRoot(), { projectRoot: cwd });
    return {
      args: selection.args,
      prepared: {
        codexHomeOverride,
      },
    };
  }

  const projectHomes = await discoverProjectRuntimeCodexHomes(cwd);
  if (selection.projectOnly) {
    if (projectHomes.length === 0) {
      const emptyRuntimeCodexHome = runtimeCodexHomePath(cwd, sessionId);
      await rm(emptyRuntimeCodexHome, { recursive: true, force: true });
      await mkdir(join(emptyRuntimeCodexHome, "sessions"), { recursive: true });
      await materializeUserGlobalAgentsFile(
        emptyRuntimeCodexHome,
        resolveUserCodexHomeForLaunch(env),
      );
      await preflightResumeOmxPluginState(emptyRuntimeCodexHome, getPackageRoot(), { projectRoot: cwd });
      // The child still needs its file-backed credentials with no project history.
      await seedCredentialIntoRuntimeHome(emptyRuntimeCodexHome, env);
      return {
        args: selection.args,
        prepared: {
          codexHomeOverride: emptyRuntimeCodexHome,
          runtimeCodexHomeForCleanup: emptyRuntimeCodexHome,
        },
      };
    }
    const runtimeCodexHome = await prepareRuntimeCodexHomeForProjectLaunch(cwd, sessionId, projectHomes[0].path, {
      includeHistoryArtifacts: true,
      extraHistoryCodexHomes: projectHomes.slice(1).map((home) => home.path),
      userCodexHome: resolveUserCodexHomeForLaunch(env),
    });
    await preflightResumeOmxPluginState(runtimeCodexHome, getPackageRoot(), { projectRoot: cwd });
    await seedCredentialIntoRuntimeHome(runtimeCodexHome, env);
    return {
      args: selection.args,
      prepared: {
        codexHomeOverride: runtimeCodexHome,
        projectLocalCodexHomeForCleanup: projectHomes[0].path,
        runtimeCodexHomeForCleanup: runtimeCodexHome,
      },
    };
  }

  const prepared = await prepareCodexHomeForLaunch(cwd, sessionId, env, {
    includeHistoryArtifacts: true,
    extraHistoryCodexHomes: projectHomes.map((home) => home.path),
  });
  await preflightResumeOmxPluginState(prepared.codexHomeOverride, getPackageRoot(), { projectRoot: cwd });
  return { args: selection.args, prepared };
}

export async function persistProjectLaunchRuntimeProjectTrustState(
  runtimeCodexHome: string | undefined,
  projectCodexHome: string | undefined,
): Promise<void> {
  if (!runtimeCodexHome || !projectCodexHome) return;
  const runtime = await readCodexConfig(join(runtimeCodexHome, "config.toml"));
  if (runtime === null) return;
  const baseline = await readRuntimeProjectTrustBaseline(runtimeCodexHome);
  if (baseline === undefined) {
    console.warn(`[omx] Skipping project trust write-back because there is no launch baseline in ${join(runtimeCodexHome, SEEDED_RUNTIME_AUTH_MANIFEST_NAME)}`);
    return;
  }
  const applyTrust = planProjectScopeTrustWriteback(baseline, runtime, join(projectCodexHome, "hooks.json"));
  if (!applyTrust) return;

  await mkdir(projectCodexHome, { recursive: true });
  await updateCodexConfig(join(projectCodexHome, "config.toml"), (current) => {
    const next = applyTrust(current ?? "");
    return next === (current ?? "") ? current : next;
  });
}

export async function cleanupRuntimeCodexHome(
  runtimeCodexHomeForCleanup?: string,
  projectCodexHomeForPersistence?: string,
  dependencies: CleanupRuntimeCodexHomeDependencies = {},
): Promise<void> {
  if (!runtimeCodexHomeForCleanup) return;
  const runtimeParent = dirname(runtimeCodexHomeForCleanup);
  const initialParentStat = await lstat(runtimeParent).catch(() => undefined);
  const initialParentRealpath = await realpath(runtimeParent).catch(() => undefined);
  const initialRuntimeStat = await lstat(runtimeCodexHomeForCleanup).catch(() => undefined);
  if (!initialParentStat || !initialParentRealpath || !initialRuntimeStat) return;
  if (initialParentStat.isSymbolicLink()) return;
  try {
    await assertHistoryPathWithin(runtimeCodexHomeForCleanup, initialParentRealpath);
  } catch {
    return;
  }
  await coordinateRuntimeCodexHomeShutdown(runtimeCodexHomeForCleanup, dependencies);
  const historyPersisted = await persistProjectLaunchRuntimeHistoryArtifacts(
    runtimeCodexHomeForCleanup,
    projectCodexHomeForPersistence,
    { dev: initialRuntimeStat.dev, ino: initialRuntimeStat.ino },
  );
  // Incomplete history writeback keeps the runtime home available for recovery.
  if (!historyPersisted) return;
  await persistProjectLaunchRuntimeProjectTrustState(
    runtimeCodexHomeForCleanup,
    projectCodexHomeForPersistence,
  );
  const finalParentStat = await lstat(runtimeParent).catch(() => undefined);
  const finalParentRealpath = await realpath(runtimeParent).catch(() => undefined);
  const finalRuntimeStat = await lstat(runtimeCodexHomeForCleanup).catch(() => undefined);
  if (
    !finalParentStat ||
    finalParentStat.isSymbolicLink() ||
    !finalParentRealpath ||
    finalParentRealpath !== initialParentRealpath ||
    !hasSameHistoryIdentity(finalParentStat, initialParentStat) ||
    !finalRuntimeStat ||
    !hasSameHistoryIdentity(finalRuntimeStat, initialRuntimeStat)
  ) return;
  await removeRuntimeCodexHomeForCleanup(runtimeCodexHomeForCleanup, dependencies);
}

function execTmuxFileSync(
  args: string[],
  options?: Parameters<typeof execFileSync>[2],
): string {
  return execFileSync(resolveTmuxExecutableForLaunch(), args, {
    ...(options ?? {}),
    ...(process.platform === "win32" ? { windowsHide: true } : {}),
  }) as string;
}

type DetachedLeaderAuthority = {
  paneId: string;
  panePid: number;
  sessionName: string;
  sessionId: string;
  sessionCreated: string;
  windowId: string;
  windowIndex: string;
  ownerId: string;
};

type DetachedHudAuthority = {
  paneId: string;
  panePid: number;
  sessionName: string;
  sessionId: string;
  sessionCreated: string;
  windowId: string;
  operationMarker: string;
};

function captureDetachedLeaderAuthority(leaderPaneId: string, expectedSessionName: string, ownerId: string): DetachedLeaderAuthority {
  if (!/^%[0-9]+$/.test(leaderPaneId) || !ownerId) throw new Error("invalid detached leader authority target");
  const output = execTmuxFileSync([
    "display-message", "-p", "-t", leaderPaneId,
    "#{session_name}\t#{session_id}\t#{session_created}\t#{window_index}\t#{window_id}\t#{pane_id}\t#{pane_pid}",
  ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const fields = output.split("\t");
  if (fields.length !== 7) throw new Error("malformed detached leader authority");
  const [sessionName, sessionId, sessionCreated, windowIndex, windowId, paneId, panePid] = fields;
  if (sessionName !== expectedSessionName || paneId !== leaderPaneId || !/^\$[0-9]+$/.test(sessionId)
    || !/^[0-9]+$/.test(sessionCreated) || !/^[0-9]+$/.test(windowIndex)
    || !/^@[0-9]+$/.test(windowId) || !/^[1-9][0-9]*$/.test(panePid)) {
    throw new Error("malformed detached leader authority");
  }
  const parsedPid = Number(panePid);
  if (!Number.isSafeInteger(parsedPid) || parsedPid <= 0) throw new Error("malformed detached leader authority");
  return { paneId, panePid: parsedPid, sessionName, sessionId, sessionCreated, windowId, windowIndex, ownerId };
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function parseDetachedLeaderPaneIdByPid(snapshot: string, leaderPid: number): string {
  if (!Number.isSafeInteger(leaderPid) || leaderPid <= 0) throw new Error("invalid detached leader pid");
  const matches = snapshot
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([paneId, paneDead, panePid]) => /^%[0-9]+$/.test(paneId ?? "") && paneDead === "0" && Number(panePid) === leaderPid)
    .map(([paneId]) => paneId!);
  if (matches.length !== 1) throw new Error("detached leader pane identity is unavailable");
  return matches[0]!;
}

function resolveDetachedLeaderPaneIdentity(
  sessionName: string,
  expectedTmuxSessionId: string | undefined,
  inheritedPane: string | undefined,
  platform: NodeJS.Platform,
  leaderPid: number,
  requireInheritedPane: boolean,
  probeInheritedPane: (paneId: string) => string,
  listPanes: () => string,
): string {
  if (inheritedPane && /^%[0-9]+$/.test(inheritedPane)) {
    try {
      const [observedSessionName, observedSessionId, observedPaneId] = probeInheritedPane(inheritedPane).split("\t");
      if (observedSessionName === sessionName && observedPaneId === inheritedPane
        && (expectedTmuxSessionId === undefined || observedSessionId === expectedTmuxSessionId)) return inheritedPane;
    } catch {
      // Fall through to the platform-specific resolution policy below.
    }
  }
  if (requireInheritedPane || platform === "win32") {
    throw new Error("detached leader inherited pane identity is unavailable");
  }
  return parseDetachedLeaderPaneIdByPid(listPanes(), leaderPid);
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function resolveDetachedLeaderPaneForTest(options: {
  sessionName: string;
  expectedTmuxSessionId?: string;
  inheritedPane?: string;
  platform: NodeJS.Platform;
  leaderPid: number;
  requireInheritedPane: boolean;
  identityOutput: string;
  paneSnapshot: string;
}): string {
  return resolveDetachedLeaderPaneIdentity(
    options.sessionName,
    options.expectedTmuxSessionId,
    options.inheritedPane,
    options.platform,
    options.leaderPid,
    options.requireInheritedPane,
    () => options.identityOutput,
    () => options.paneSnapshot,
  );
}

function detachedLeaderAuthorityCondition(authority: DetachedLeaderAuthority, requireOwner = true): string {
  const conditions = [
    "#{==:#{pane_dead},0}",
    `#{==:#{pane_id},${authority.paneId}}`,
    `#{==:#{pane_pid},${authority.panePid}}`,
    `#{==:#{session_name},${authority.sessionName}}`,
    `#{==:#{session_id},${authority.sessionId}}`,
    `#{==:#{session_created},${authority.sessionCreated}}`,
    `#{==:#{window_id},${authority.windowId}}`,
    ...(requireOwner ? [`#{==:#{@omx_instance_id},${authority.ownerId}}`] : []),
  ];
  return conditions.reduce((combined, condition) => `#{&&:${combined},${condition}}`);
}

function detachedHudAuthorityCondition(
  authority: DetachedHudAuthority,
  requireMarker = true,
  ownerId?: string,
): string {
  const conditions = [
    "#{==:#{pane_dead},0}",
    `#{==:#{pane_id},${authority.paneId}}`,
    `#{==:#{pane_pid},${authority.panePid}}`,
    `#{==:#{session_name},${authority.sessionName}}`,
    `#{==:#{session_id},${authority.sessionId}}`,
    `#{==:#{session_created},${authority.sessionCreated}}`,
    `#{==:#{window_id},${authority.windowId}}`,
    ...(requireMarker ? [`#{m:*OMX_DETACHED_HUD_OPERATION=${authority.operationMarker}*,#{pane_start_command}}`] : []),
    ...(ownerId ? [`#{==:#{@omx_hud_owner},${ownerId}}`] : []),
  ];
  return conditions.reduce((combined, condition) => `#{&&:${combined},${condition}}`);
}

function detachedAuthorityReceipt(): string {
  return `omx_detached_${randomUUID()}`;
}

function describeDetachedLeaderAuthorityMismatch(authority: DetachedLeaderAuthority): string {
  const output = execTmuxFileSync([
    "display-message", "-p", "-t", authority.paneId,
    "#{pane_dead}\t#{pane_id}\t#{pane_pid}\t#{session_name}\t#{session_id}\t#{session_created}\t#{window_id}\t#{@omx_instance_id}",
  ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const observed = output.split("\t");
  if (observed.length !== 8) return "authority observation was malformed";
  const expected = ["0", authority.paneId, String(authority.panePid), authority.sessionName, authority.sessionId, authority.sessionCreated, authority.windowId, authority.ownerId];
  const labels = ["pane_dead", "pane_id", "pane_pid", "session_name", "session_id", "session_created", "window_id", "owner"];
  const mismatches = observed.flatMap((value, index) => value === expected[index] ? [] : [`${labels[index]} expected ${JSON.stringify(expected[index])} observed ${JSON.stringify(value)}`]);
  return mismatches.length > 0 ? mismatches.join(", ") : "authority condition was not observable";
}

function runDetachedLeaderMutation(
  authority: DetachedLeaderAuthority,
  args: string[],
  requireOwner = true,
  retryMissingReceipt = false,
): void {
  const attempts = retryMissingReceipt ? 2 : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const receipt = detachedAuthorityReceipt();
    const success = `${args.map(quoteShellArg).join(" ")} ; display-message -p ${quoteShellArg(receipt)}`;
    const output = execTmuxFileSync([
      "if-shell", "-F", "-t", authority.paneId, detachedLeaderAuthorityCondition(authority, requireOwner),
      success, "display-message -p ''",
    ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (output === receipt) return;
  }
  const mutation = args.length >= 4 && args[0] === "set-option" ? `${args[0]} ${args.at(-2)}` : args[0] ?? "unknown";
  throw new Error(`detached leader authority blocked tmux mutation ${mutation}: ${describeDetachedLeaderAuthorityMismatch(authority)}`);
}

function runDetachedLeaderTagMutation(authority: DetachedLeaderAuthority, ownerId: string): void {
  const receipt = detachedAuthorityReceipt();
  const phaseMarker = ["set-option", "-t", authority.sessionName, "@omx_detached_owner_tag_attempted", "1"].map(quoteShellArg).join(" ");
  const ownerTag = ["set-option", "-t", authority.sessionName, OMX_INSTANCE_OPTION, ownerId].map(quoteShellArg).join(" ");
  const success = `${phaseMarker} ; ${ownerTag} ; display-message -p ${quoteShellArg(receipt)}`;
  const output = execTmuxFileSync([
    "if-shell", "-F", "-t", authority.paneId, detachedLeaderAuthorityCondition(authority, false),
    success, "display-message -p ''",
  ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (output !== receipt) throw new Error(`detached leader authority blocked tmux mutation tag-session: ${describeDetachedLeaderAuthorityMismatch(authority)}`);
}

/**
 * #3578: session-scoped fence for pre-report cleanup when the leader pane no
 * longer exists at all. A normal leader exit with `remain-on-exit off` (set by
 * the tag-session step) removes the pane, so the pane-dead predicate above can
 * never match and rollback leaked a HUD-only session. The replacement fence is
 * evaluated against the SESSION (a server-scoped stable identity), not a pane:
 * exact session_name + session_id + session_created, plus either this launch's
 * @omx_instance_id owner tag or the empty owner state that exists before the
 * tag-session step succeeds. A foreign tag is never accepted. The leader-pane
 * probe is retained as a fail-closed existence check, but is not reused as a
 * pane-targeted destructive sink; a replacement session has a different
 * session_id/session_created and fails the session fence.
 */
export function detachedPreReportSessionCleanupCondition(
  authority: DetachedLeaderAuthority,
  allowUnownedPreTag: boolean,
  requireCapturedDeadPane: boolean,
): string {
  // The tag-session step is the first mutation after new-session. A bootstrap
  // failure can therefore leave a retained dead leader pane in a session whose
  // exact identity is ours but whose owner option is still unset. When the
  // caller has authenticated the pre-tag phase, accept only that empty state
  // or our expected tag; otherwise require our expected tag. A foreign tag
  // remains a hard denial. Session id + creation time prevent a name-reused
  // session from satisfying the pre-tag branch.
  const owner = allowUnownedPreTag
    ? `#{||:#{==:#{@omx_instance_id},${authority.ownerId}},#{==:#{@omx_instance_id},}}`
    : `#{==:#{@omx_instance_id},${authority.ownerId}}`;
  const conditions = [
    `#{==:#{session_name},${authority.sessionName}}`,
    `#{==:#{session_id},${authority.sessionId}}`,
    `#{==:#{session_created},${authority.sessionCreated}}`,
    owner,
  ];
  if (requireCapturedDeadPane) {
    // The session target resolves the active pane without using a pane target.
    // tmux 3.8a clears pane_pid on exit. Require the captured PID whenever
    // available, and always recheck pane identity and death in the same queue.
    conditions.push(
      `#{==:#{pane_id},${authority.paneId}}`,
      "#{==:#{pane_dead},1}",
      `#{||:#{==:#{pane_pid},${authority.panePid}},#{==:#{pane_pid},}}`,
    );
  }
  return conditions.reduce((combined, condition) => `#{&&:${combined},${condition}}`);
}

function detachedPreReportLeaderPaneState(authority: DetachedLeaderAuthority): "absent" | "dead" | "live" | "unknown" {
  // Enumerate the exact named session and classify the captured pane before any
  // destructive command. A live captured leader is always preserved: a report
  // can arrive after the final file read and before a separate tmux command,
  // so timeout-based cleanup must never kill a pane that is still running.
  // Enumeration failures (notably the exact session no longer exists) are
  // fail-closed: unknown topology preserves without mutation.
  try {
    const sessionTarget = authority.sessionName;
    const output = execTmuxFileSync(["list-panes", "-s", "-t", sessionTarget, "-F", "#{pane_id}\t#{pane_dead}"], {
      encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"],
    });
    const row = output.split("\n").map((line) => line.trim()).filter(Boolean).find((line) => line.split("\t")[0] === authority.paneId);
    if (!row) return "absent";
    const paneDead = row.split("\t")[1];
    if (paneDead === "1") return "dead";
    if (paneDead === "0") return "live";
    return "unknown";
  } catch {
    return "unknown";
  }
}

function detachedSessionExists(sessionName: string): boolean {
  try {
    execTmuxFileSync(["has-session", "-t", sessionName], {
      encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"],
    });
    return true;
  } catch {
    return false;
  }
}

function cleanupDetachedPreReportSessionInternal(
  authority: DetachedLeaderAuthority,
  afterTopologyProbe?: () => void,
  allowUnownedPreTag = false,
  authenticatedReadyOrTerminalProbe?: () => boolean,
  afterAuthenticatedReadyOrTerminalProbe?: () => void,
): DetachedPreReportCleanupResult {
  const receipt = detachedAuthorityReceipt();
  const sessionTarget = authority.sessionName;
  const success = `kill-session -t ${quoteShellArg(sessionTarget)} ; display-message -p ${quoteShellArg(receipt)}`;
  // #3562/#3578: probe the exact session topology for diagnostics, but never
  // feed the captured pane id into the destructive sink. The probe is
  // non-atomic; a leader pane can disappear or be reused before the sink runs.
  // The sink therefore targets only the session name and rechecks the complete
  // session identity plus the authenticated owner/pre-tag fence in the same
  // tmux command queue.
  const paneState = detachedPreReportLeaderPaneState(authority);
  if (paneState === "unknown") throw new Error("detached pre-report topology changed before cleanup");
  afterTopologyProbe?.();
  const authenticatedReady = authenticatedReadyOrTerminalProbe?.() === true;
  afterAuthenticatedReadyOrTerminalProbe?.();
  if (authenticatedReady) {
    throw new Error("detached leader became ready or terminal before pre-report cleanup");
  }
  if (paneState === "live") return "preserved-live";
  const sessionScoped = execTmuxFileSync([
    "if-shell", "-F", "-t", sessionTarget, detachedPreReportSessionCleanupCondition(authority, allowUnownedPreTag, paneState === "dead"),
    success, "display-message -p ''",
  ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (sessionScoped !== receipt) throw new Error("detached pre-report topology changed before cleanup");
  return "cleaned";
}

type DetachedPreReportCleanupResult = "cleaned" | "preserved-live";

function cleanupDetachedPreReportSessionWithRetry(
  authority: DetachedLeaderAuthority,
  allowUnownedPreTag: boolean,
  authenticatedReadyOrTerminalProbe?: () => boolean,
  authenticatedFailedReportProbe?: () => boolean,
  retryAuthenticatedFailure = true,
): DetachedPreReportCleanupResult {
  let result: DetachedPreReportCleanupResult;
  try {
    result = cleanupDetachedPreReportSessionInternal(authority, undefined, allowUnownedPreTag, authenticatedReadyOrTerminalProbe);
  } catch (error) {
    // A failed leader may have already removed its own exact session before
    // the parent reaches rollback. Only an authenticated failed report permits
    // acknowledging that disappearance as completed cleanup.
    if (authenticatedFailedReportProbe?.() && !detachedSessionExists(authority.sessionName)) return "cleaned";
    throw error;
  }
  if (result === "cleaned" || !retryAuthenticatedFailure || !authenticatedFailedReportProbe?.()) return result;
  // A failed report may be published while the leader pane is still live. Do
  // not treat that observation as successful cleanup: retain the marker and
  // retry the identity-fenced decision after the leader exits. A later ready,
  // terminal, respawn, or ownership change fails closed inside the retry.
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    blockMs(20);
    try {
      result = cleanupDetachedPreReportSessionInternal(authority, undefined, allowUnownedPreTag, authenticatedReadyOrTerminalProbe);
    } catch (error) {
      if (authenticatedFailedReportProbe() && !detachedSessionExists(authority.sessionName)) return "cleaned";
      throw error;
    }
    if (result === "cleaned") return result;
  }
  throw new Error("detached leader remained live before pre-report cleanup retry");
}

export function cleanupDetachedPreReportSession(
  authority: DetachedLeaderAuthority,
  allowUnownedPreTag = false,
  authenticatedReadyOrTerminalProbe?: () => boolean,
  authenticatedFailedReportProbe?: () => boolean,
  retryAuthenticatedFailure = true,
): DetachedPreReportCleanupResult {
  return cleanupDetachedPreReportSessionWithRetry(authority, allowUnownedPreTag, authenticatedReadyOrTerminalProbe, authenticatedFailedReportProbe, retryAuthenticatedFailure);
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function cleanupDetachedPreReportSessionForTest(
  authority: DetachedLeaderAuthority,
  afterTopologyProbe: () => void,
  allowUnownedPreTag = false,
  authenticatedReadyOrTerminalProbe?: () => boolean,
  afterAuthenticatedReadyOrTerminalProbe?: () => void,
  retryAfterLive = false,
  authenticatedFailedReportProbe?: () => boolean,
): void {
  const result = cleanupDetachedPreReportSessionInternal(authority, afterTopologyProbe, allowUnownedPreTag, authenticatedReadyOrTerminalProbe, afterAuthenticatedReadyOrTerminalProbe);
  if (retryAfterLive && result === "preserved-live") {
    cleanupDetachedPreReportSessionWithRetry(authority, allowUnownedPreTag, authenticatedReadyOrTerminalProbe, authenticatedFailedReportProbe);
  }
}

function runDetachedHudMutation(
  leaderAuthority: DetachedLeaderAuthority,
  hudAuthority: DetachedHudAuthority,
  args: string[],
  requireMarker = true,
): void {
  const receipt = detachedAuthorityReceipt();
  const success = `${args.map(quoteShellArg).join(" ")} ; display-message -p ${quoteShellArg(receipt)}`;
  const hudGuard = `if-shell -F -t ${quoteShellArg(hudAuthority.paneId)} ${quoteShellArg(detachedHudAuthorityCondition(hudAuthority, requireMarker))} ${quoteShellArg(success)} ${quoteShellArg("display-message -p ''")}`;
  const output = execTmuxFileSync([
    "if-shell", "-F", "-t", leaderAuthority.paneId, detachedLeaderAuthorityCondition(leaderAuthority),
    hudGuard, "display-message -p ''",
  ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (output !== receipt) throw new Error("detached leader or HUD authority changed before tmux mutation");
}


function detachedHudPaneProofFormat(): string {
  // The trailing literal sentinel keeps an empty @omx_hud_owner from being
  // trimmed away as trailing whitespace by tmux's format output.
  return "#{pane_id}\t#{pane_pid}\t#{session_name}\t#{session_id}\t#{session_created}\t#{window_id}\t#{pane_dead}\t#{@omx_hud_owner}\t#{pane_start_command}\tEND";
}

type DetachedHudPaneProof = {
  paneId: string;
  panePid: string;
  sessionName: string;
  sessionId: string;
  sessionCreated: string;
  windowId: string;
  paneDead: string;
  paneStartCommand: string;
  hudOwner: string;
};

function parseDetachedHudPaneProofLine(line: string): DetachedHudPaneProof | undefined {
  const fields = line.split("\t");
  // Seven fixed fields, then @omx_hud_owner, then pane_start_command (which may
  // itself contain TAB bytes), then the literal END sentinel.
  if (fields.length < 10 || fields.at(-1) !== "END") return undefined;
  const [paneId, panePid, sessionName, sessionId, sessionCreated, windowId, paneDead, hudOwner] = fields;
  const paneStartCommand = fields.slice(8, -1).join("\t");
  return {
    paneId: paneId ?? "", panePid: panePid ?? "", sessionName: sessionName ?? "",
    sessionId: sessionId ?? "", sessionCreated: sessionCreated ?? "", windowId: windowId ?? "",
    paneDead: paneDead ?? "", paneStartCommand, hudOwner: hudOwner ?? "",
  };
}

function matchesDetachedHudAuthority(proof: DetachedHudPaneProof, authority: DetachedHudAuthority, ownerId?: string): boolean {
  if (proof.paneId !== authority.paneId) return false;
  if (Number(proof.panePid) !== authority.panePid) return false;
  if (proof.paneDead !== "0") return false;
  if (proof.sessionName !== authority.sessionName) return false;
  if (proof.sessionId !== authority.sessionId) return false;
  if (proof.sessionCreated !== authority.sessionCreated) return false;
  if (proof.windowId !== authority.windowId) return false;
  // Marker non-vacuity: tmux reports pane_start_command wrapped in double
  // quotes; the command must begin with the exact env assignment the
  // production split sink injects. A pane whose command merely contains the
  // marker text (e.g. an echo) is not the HUD.
  const markerPrefix = `env OMX_DETACHED_HUD_OPERATION=${authority.operationMarker} `;
  const startCommand = proof.paneStartCommand.replace(/^"|"$/g, "");
  if (!startCommand.startsWith(markerPrefix)) return false;
  if (ownerId !== undefined && proof.hudOwner !== ownerId) return false;
  return true;
}

/**
 * Enumerate the exact expected HUD pane inside its proven session scope and
 * evaluate the full proof locally. The tmux enumeration target is the session
 * name (a server-scoped stable identity), never the pane id: a stale or
 * missing pane proof must resolve to an ordinary fail-closed preserve result
 * instead of an `if-shell -t <stale pane>` evaluation that can tear down the
 * server with the leader and any replacement/foreign panes (#3562).
 * `-s` widens the enumeration to every window of the session: an attached user
 * may select another window, and a window-scoped listing would hide a fully
 * matching HUD in the original window (#3562 review).
 *
 * Preserve (undefined) on malformed enumeration output and any tmux command
 * failure; callers preserve on zero or multiple authority matches.
 */
function listDetachedHudPaneProofsInSession(authority: DetachedHudAuthority): DetachedHudPaneProof[] | undefined {
  try {
    const output = execTmuxFileSync([
      "list-panes", "-s", "-t", authority.sessionName, "-F", detachedHudPaneProofFormat(),
    ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
    const proofs: DetachedHudPaneProof[] = [];
    for (const line of output.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const proof = parseDetachedHudPaneProofLine(trimmed);
      if (!proof) return undefined;
      proofs.push(proof);
    }
    return proofs;
  } catch {
    return undefined;
  }
}

function removeDetachedHudPaneIfAuthorized(authority: DetachedHudAuthority, ownerId?: string): boolean {
  const proofs = listDetachedHudPaneProofsInSession(authority);
  if (!proofs) return false;
  const matching = proofs.filter((proof) => matchesDetachedHudAuthority(proof, authority, ownerId));
  if (matching.length !== 1) return false;
  const receipt = detachedAuthorityReceipt();
  const killed = `killed:${receipt}`;
  const mismatched = `mismatch:${receipt}`;
  try {
    const output = execTmuxFileSync([
      "if-shell", "-F", "-t", matching[0]!.paneId,
      detachedHudAuthorityCondition(authority, true, ownerId),
      `kill-pane -t ${quoteShellArg(matching[0]!.paneId)} ; display-message -p ${quoteShellArg(killed)}`,
      `display-message -p ${quoteShellArg(mismatched)}`,
    ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return output === killed;
  } catch {
    return false;
  }
}

function awaitDetachedHudPaneRemoval(paneId: string): void {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const panes = execTmuxFileSync(["list-panes", "-a", "-F", "#{pane_id}"], {
      encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"],
    }).split("\n").map((value) => value.trim()).filter(Boolean);
    if (!panes.includes(paneId)) return;
    blockMs(20);
  }
  throw new Error("detached HUD topology changed before teardown");
}

export function cleanupDetachedHudPane(authority: DetachedHudAuthority, ownerId?: string): boolean {
  if (!removeDetachedHudPaneIfAuthorized(authority, ownerId)) {
    // A stale, missing, or changed proof is an ordinary fail-closed preserve
    // result. Throwing here would let callers escalate a benign mismatch into
    // broader cleanup; the HUD pane and its session are left untouched.
    return false;
  }
  awaitDetachedHudPaneRemoval(authority.paneId);
  return true;
}

/**
 * Remove the bootstrap HUD after an authenticated finalized leader result.
 *
 * The outer launcher retained the original HUD proof while creating the pane.
 * Revalidate that proof and its owner tag at the tmux mutation sink so failure
 * cleanup stays fail-closed when a pane is replaced or taken over.
 */
export function cleanupFinalizedDetachedHud(
  expected: DetachedHudAuthority | null,
  ownerId: string,
): boolean {
  if (!expected) return false;
  if (!removeDetachedHudPaneIfAuthorized(expected, ownerId)) return false;
  awaitDetachedHudPaneRemoval(expected.paneId);
  return true;
}

function tagDetachedHudPane(leaderAuthority: DetachedLeaderAuthority, authority: DetachedHudAuthority, ownerId: string): void {
  runDetachedHudMutation(leaderAuthority, authority, [
    "set-option", "-pq", "-t", authority.paneId, "@omx_hud_owner", ownerId,
  ], false);
}


function buildDeferredDetachedHudGuard(
  leaderAuthority: DetachedLeaderAuthority,
  hudAuthority: DetachedHudAuthority,
  command: string,
): string {
  const deferredReceipt = detachedAuthorityReceipt();
  // Check inside each guarded sink, including work queued before watch registration.
  const needsBootstrap = detachedHudNeedsBootstrapResize(
    hudAuthority.sessionId, hudAuthority.windowId, leaderAuthority.paneId, hudAuthority.paneId,
  );
  const hudCondition = `#{&&:${detachedHudAuthorityCondition(hudAuthority)},${needsBootstrap}}`;
  let guardedSinkCount = 0;
  const guardedResize = (_match: string, sink: string): string => {
    guardedSinkCount += 1;
    // The stored hook payload is consumed by one outer tmux format pass when
    // run-shell executes it. The injected authority conditions must survive that
    // pass so they are evaluated at execution time against the guarded panes;
    // unescaped, tmux pre-expands them against the hook's own pane and collapses
    // them to constants, denying the resize before the sink is parsed (#3292).
    const outerFormatEscaped = (condition: string): string => condition.replaceAll("#{", "##{");
    const success = `${sink} ; display-message -p ${quoteShellArg(deferredReceipt)}`;
    const hudGuard = `if-shell -F -t ${quoteShellArg(hudAuthority.paneId)} ${quoteShellArg(outerFormatEscaped(hudCondition))} ${quoteShellArg(success)} ${quoteShellArg("")}`;
    return `tmux if-shell -F -t ${quoteShellArg(leaderAuthority.paneId)} ${quoteShellArg(outerFormatEscaped(detachedLeaderAuthorityCondition(leaderAuthority)))} ${quoteShellArg(hudGuard)} ${quoteShellArg("")}`;
  };
  const outerFormatEscapedCommand = command
    .replaceAll('#{pane_id}', '##{pane_id}')
    .replaceAll('#{pane_dead}', '##{pane_dead}')
    .replaceAll('#{pane_pid}', '##{pane_pid}');
  const guardedCommand = outerFormatEscapedCommand.replace(
    /tmux (resize-pane -t %[0-9]+ -y [1-9][0-9]*)/g,
    guardedResize,
  );
  if (guardedSinkCount === 0) {
    throw new Error("detached deferred HUD mutation lacks a recognized resize sink");
  }
  return guardedCommand;
}

export function guardDetachedHudDeferredMutation(
  leaderAuthority: DetachedLeaderAuthority,
  hudAuthority: DetachedHudAuthority,
  args: string[],
): string[] {
  if (args[0] === "set-hook" && typeof args.at(-1) === "string") {
    const hookCommand = args.at(-1)!;
    const runShellPrefix = "run-shell -b ";
    if (!hookCommand.startsWith(runShellPrefix)) {
      throw new Error("detached deferred HUD hook lacks a run-shell command");
    }
    const quotedPayload = hookCommand.slice(runShellPrefix.length);
    if (!quotedPayload.startsWith("'") || !quotedPayload.endsWith("'")) {
      throw new Error("detached deferred HUD hook has an invalid run-shell payload");
    }
    const payload = quotedPayload
      .slice(1, -1)
      .replaceAll(`'"'"'`, "'")
      .replaceAll("'\\''", "'");
    const guardedPayload = buildDeferredDetachedHudGuard(
      leaderAuthority,
      hudAuthority,
      payload,
    );
    return [...args.slice(0, -1), `${runShellPrefix}${quoteShellArg(guardedPayload)}`];
  }
  if (args[0] === "run-shell") {
    const commandIndex = args.length - 1;
    return [...args.slice(0, commandIndex), buildDeferredDetachedHudGuard(leaderAuthority, hudAuthority, args[commandIndex]!)];
  }
  return args;
}

function runDetachedLeaderSplit(authority: DetachedLeaderAuthority, args: string[]): DetachedHudAuthority {
  const receipt = detachedAuthorityReceipt();
  const operationMarker = randomUUID();
  const splitArgs = [...args];
  const targetIndex = splitArgs.indexOf("-t");
  if (targetIndex < 0 || splitArgs[targetIndex + 1] !== authority.sessionName) throw new Error("invalid detached HUD split target");
  splitArgs[targetIndex + 1] = authority.paneId;
  const formatIndex = splitArgs.indexOf("-F");
  if (formatIndex < 0 || splitArgs[formatIndex + 1] !== "#{pane_id}") throw new Error("invalid detached HUD split receipt format");
  const commandIndex = splitArgs.length - 1;
  splitArgs[commandIndex] = `env OMX_DETACHED_HUD_OPERATION=${operationMarker} ${splitArgs[commandIndex]}`;
  splitArgs[formatIndex + 1] = `#{pane_id}\t#{pane_pid}\t#{session_name}\t#{session_id}\t#{session_created}\t#{window_id}\t${receipt}`;
  const output = execTmuxFileSync([
    "if-shell", "-F", "-t", authority.paneId, detachedLeaderAuthorityCondition(authority),
    splitArgs.map(quoteShellArg).join(" "), "display-message -p ''",
  ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const [paneId, panePid, sessionName, sessionId, sessionCreated, windowId, observedReceipt, ...extra] = output.split("\t");
  if (!/^%[0-9]+$/.test(paneId) || !/^[1-9][0-9]*$/.test(panePid) || !sessionName || !/^\$[0-9]+$/.test(sessionId)
    || !/^\d+$/.test(sessionCreated) || !/^@[0-9]+$/.test(windowId) || observedReceipt !== receipt || extra.length !== 0) {
    throw new Error("detached leader authority changed before HUD split");
  }
  const parsedPid = Number(panePid);
  if (!Number.isSafeInteger(parsedPid) || parsedPid <= 0) throw new Error("malformed detached HUD authority");
  return { paneId, panePid: parsedPid, sessionName, sessionId, sessionCreated, windowId, operationMarker };
}

function readTmuxEnvValueForTarget(targetPaneId: string): string | undefined {
  if (!targetPaneId.startsWith("%")) return undefined;
  try {
    const raw = execTmuxFileSync(
      ["display-message", "-p", "-t", targetPaneId, "#{socket_path},#{pid},#{session_id}"],
      { encoding: "utf-8" },
    ).trim();
    return raw.replace(/,\$(\d+)$/, ",$1") || undefined;
  } catch {
    return undefined;
  }
}

type HudResizeHookRegistrar = (
  hudPaneId: string,
  leaderPaneId: string | undefined,
  heightLines: number,
  options?: RegisterHudResizeHookOptions,
) => boolean;

export function buildInsideTmuxHudHookEnv(
  baseEnv: NodeJS.ProcessEnv,
  sessionId: string,
  currentPaneId: string | undefined,
  omxRootOverride?: string,
): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    OMX_SESSION_ID: sessionId,
    [OMX_TMUX_HUD_OWNER_ENV]: "1",
    ...(currentPaneId ? { [OMX_TMUX_HUD_LEADER_PANE_ENV]: currentPaneId } : {}),
    ...(omxRootOverride ? { OMX_ROOT: omxRootOverride } : {}),
  };
}

export function registerInsideTmuxHudResizeHook(options: {
  hudPaneId: string | null;
  currentPaneId: string | undefined;
  cwd: string;
  sessionId: string;
  omxRootOverride?: string;
  baseEnv?: NodeJS.ProcessEnv;
  heightLines?: number;
  register?: HudResizeHookRegistrar;
}): boolean {
  const { hudPaneId, currentPaneId } = options;
  if (!hudPaneId || !currentPaneId) return false;
  const heightLines = Number.isFinite(options.heightLines) && (options.heightLines ?? 0) > 0
    ? Math.floor(options.heightLines ?? HUD_TMUX_HEIGHT_LINES)
    : HUD_TMUX_HEIGHT_LINES;
  return (options.register ?? registerHudResizeHook)(
    hudPaneId,
    currentPaneId,
    heightLines,
    {
      cwd: options.cwd,
      env: buildInsideTmuxHudHookEnv(
        options.baseEnv ?? process.env,
        options.sessionId,
        currentPaneId,
        options.omxRootOverride,
      ),
    },
  );
}

export function buildDetachedHudHookEnv(
  baseEnv: NodeJS.ProcessEnv,
  sessionId: string,
  detachedLeaderPaneId: string,
  tmuxEnvValue: string,
  omxBin: string,
  omxRootOverride?: string,
): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    TMUX: tmuxEnvValue,
    TMUX_PANE: detachedLeaderPaneId,
    OMX_SESSION_ID: sessionId,
    [OMX_TMUX_HUD_OWNER_ENV]: "1",
    ...(omxRootOverride ? { OMX_ROOT: omxRootOverride } : {}),
    OMX_ENTRY_PATH: omxBin,
  };
}

export function registerDetachedHudLayoutReconcileHook(options: {
  hudPaneId: string | null;
  detachedLeaderPaneId: string | null;
  cwd: string;
  sessionId: string;
  omxBin: string;
  omxRootOverride?: string;
  baseEnv?: NodeJS.ProcessEnv;
  readTmuxEnvValue?: (targetPaneId: string) => string | undefined;
  register?: HudResizeHookRegistrar;
}): boolean {
  const { hudPaneId, detachedLeaderPaneId } = options;
  if (!hudPaneId || !detachedLeaderPaneId) return false;
  const tmuxEnvValue = (options.readTmuxEnvValue ?? readTmuxEnvValueForTarget)(detachedLeaderPaneId);
  if (!tmuxEnvValue) return false;
  return (options.register ?? registerHudResizeHook)(
    hudPaneId,
    detachedLeaderPaneId,
    HUD_TMUX_HEIGHT_LINES,
    {
      cwd: options.cwd,
      env: buildDetachedHudHookEnv(
        options.baseEnv ?? process.env,
        options.sessionId,
        detachedLeaderPaneId,
        tmuxEnvValue,
        options.omxBin,
        options.omxRootOverride,
      ),
    },
  );
}

// #3611: this clamp bounds tmux scrollback memory for detached leader sessions,
// but it also decides how much assistant output survives in the pane. At 500
// lines a long session drops multi-line responses out of scrollback while the
// session still holds them (`/copy` returns the whole response), which reads as
// "the response was cut to one line". Keep the clamp, but at a size that holds a
// realistic transcript, and let operators override it.
export const DETACHED_TMUX_HISTORY_LIMIT = 5000;
export const DETACHED_TMUX_HISTORY_LIMIT_MIN = 500;
export const DETACHED_TMUX_HISTORY_LIMIT_MAX = 200_000;
export const DETACHED_TMUX_HISTORY_LIMIT_ENV = "OMX_TMUX_HISTORY_LIMIT";
const TMUX_HOOK_INDEX_MAX = 1_000_000;

// Resolves the scrollback clamp applied to OMX-owned tmux leader sessions.
// Invalid, non-integer, or out-of-range overrides fall back to the default so a
// typo can never silently shrink a user's transcript to nothing.
export function resolveDetachedTmuxHistoryLimit(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env[DETACHED_TMUX_HISTORY_LIMIT_ENV];
  if (raw === undefined) return DETACHED_TMUX_HISTORY_LIMIT;
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) return DETACHED_TMUX_HISTORY_LIMIT;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return DETACHED_TMUX_HISTORY_LIMIT;
  if (parsed < DETACHED_TMUX_HISTORY_LIMIT_MIN) return DETACHED_TMUX_HISTORY_LIMIT_MIN;
  if (parsed > DETACHED_TMUX_HISTORY_LIMIT_MAX) return DETACHED_TMUX_HISTORY_LIMIT_MAX;
  return parsed;
}

function setDetachedTmuxSessionHistoryLimit(
  sessionName: string,
  leaderPaneId?: string | null,
): void {
  const boundedHistoryLimit = String(resolveDetachedTmuxHistoryLimit());
  try {
    execTmuxFileSync(
      ["set-option", "-q", "-t", sessionName, "history-limit", boundedHistoryLimit],
      { stdio: "ignore" },
    );
  } catch (err) {
    logCliOperationFailure(err);
  }
  if (!leaderPaneId) return;
  try {
    execTmuxFileSync(
      ["set-option", "-pq", "-t", leaderPaneId, "history-limit", boundedHistoryLimit],
      { stdio: "ignore" },
    );
  } catch (err) {
    logCliOperationFailure(err);
  }
}

function clearDetachedTmuxSessionHistoryIfUnattached(
  sessionName: string,
  leaderPaneId: string,
): void {
  try {
    const attached = execTmuxFileSync(
      ["display-message", "-p", "-t", sessionName, "#{session_attached}"],
      {
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf-8",
      },
    ).trim();
    if (attached !== "0") return;
    execTmuxFileSync(["clear-history", "-t", leaderPaneId], {
      stdio: "ignore",
    });
  } catch (err) {
    logCliOperationFailure(err);
  }
}



function buildDetachedHistoryPruneHookCommand(leaderPaneId: string): string {
  // The leader pane can be gone by the time the hook fires (e.g. crashed
  // leader with a lingering session); suppress errors so tmux does not queue
  // "(null):0: can't find pane" for the next attaching client.
  return `if-shell -F '#{==:#{session_attached},0}' 'run-shell -b "tmux clear-history -t ${leaderPaneId} >/dev/null 2>&1 || true"'`;
}

function buildDetachedHistoryPruneHookSlot(sessionName: string, leaderPaneId: string): string {
  const key = `${sessionName}:${leaderPaneId}:omx-history-prune`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  }
  return `client-detached[${Math.abs(hash) % TMUX_HOOK_INDEX_MAX}]`;
}

function hasErrnoCode(error: unknown, code: string): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === code,
  );
}

function normalizeDetachedOmxSessionId(value: unknown): string | undefined {
  const id = normalizeSessionId(value);
  return id && /^omx-[A-Za-z0-9_-]{1,60}$/.test(id) ? id : undefined;
}

function normalizeDetachedNativeSessionId(value: unknown): string | undefined {
  const id = normalizeSessionId(value);
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : undefined;
}


function isMissingTmuxLaunchNoise(error: unknown): boolean {
  return error instanceof Error && /spawnSync tmux ENOENT/i.test(error.message);
}

async function reportSessionPointerLaunchAbortGuidance(
  error: unknown,
  cwd: string,
  options: { resumeLaunch: boolean; allowDistinctRootGuidance: boolean },
): Promise<void> {
  if (!isSessionPointerLaunchAbort(error)) return;
  let status = sessionPointerGuidanceStatusFromAbort(error);
  let ownerOmxSessionId: string | undefined;
  let nativeSessionId: string | undefined;
  let tmuxSessionName: string | undefined;
  if (error.code === "session_pointer_owner_conflict") {
    try {
      const pointer = await readSessionPointer(resolveSessionPointerContext(cwd));
      status = sessionPointerGuidanceStatusFromPointerStatus(pointer.status);
      if (pointer.status === "usable") {
        ownerOmxSessionId = normalizeDetachedOmxSessionId(pointer.state?.session_id);
        nativeSessionId = normalizeDetachedNativeSessionId(pointer.state?.native_session_id);
        tmuxSessionName = pointer.state?.tmux_session_name;
        if (tmuxSessionName) {
          try {
            const attached = execTmuxFileSync(
              ["display-message", "-p", "-t", tmuxSessionName, "#{session_attached}"],
              { stdio: ["ignore", "pipe", "ignore"], encoding: "utf-8" },
            ).trim();
            if (/^[1-9][0-9]*$/.test(attached)) status = "live-attached";
            else status = "live-unattached";
          } catch {
            status = "live-unattached";
          }
        } else {
          status = "live-unattached";
        }
      }
    } catch {
      status = "uncertain";
    }
  }
  reportSessionPointerNextSteps({
    status,
    cwd,
    resumeLaunch: options.resumeLaunch,
    allowDistinctRootGuidance: options.allowDistinctRootGuidance,
    ownerOmxSessionId,
    nativeSessionId,
    tmuxSessionName,
  });
}
/**
 * #3578: a detached leader's session-pointer abort previously died with the
 * leader pane. The validated abort code now reaches the outer launcher; print
 * the same bounded, status-aware next steps the ordinary launch path prints.
 * `cwd` selects the root that produced the conflict, mirroring the ordinary
 * path's cwd-default gating without weakening any ownership check.
 */
export async function reportDetachedSessionPointerGuidance(
  error: unknown,
  cwd: string = process.cwd(),
  resumeLaunch = false,
): Promise<void> {
  const candidate = findDetachedSessionPointerAbort(error);
  if (!candidate) return;
  let status = sessionPointerGuidanceStatusFromAbort({ code: candidate.code, pointerStatus: candidate.pointerStatus });
  let ownerOmxSessionId: string | undefined;
  let nativeSessionId: string | undefined;
  let tmuxSessionName: string | undefined;
  if (candidate.code === "session_pointer_owner_conflict") {
    try {
      const pointer = await readSessionPointer(resolveSessionPointerContext(cwd));
      const currentOwner = normalizeDetachedOmxSessionId(pointer.state?.session_id);
      const reportedOwner = normalizeDetachedOmxSessionId(candidate.ownerOmxSessionId);
      const currentNative = normalizeDetachedNativeSessionId(pointer.state?.native_session_id);
      const reportedNative = normalizeDetachedNativeSessionId(candidate.nativeSessionId);
      if (pointer.status === "absent") {
        // No pointer remains at this cwd; keep the bounded abort-derived status so
        // the carried owner-conflict guidance stays actionable.
      } else if (!currentOwner || !reportedOwner || currentOwner !== reportedOwner
        || (candidate.nativeSessionId !== undefined && (!reportedNative || currentNative !== reportedNative))) {
        status = pointer.status === "identity-indeterminate" ? "identity-indeterminate" : "uncertain";
      } else if (pointer.status === "stale-dead") {
        status = "stale-dead";
        ownerOmxSessionId = currentOwner;
        nativeSessionId = currentNative;
      } else if (pointer.status !== "usable") {
        status = pointer.status === "identity-indeterminate" ? "identity-indeterminate" : "uncertain";
      } else {
        status = "live-unattached";
        ownerOmxSessionId = currentOwner;
        nativeSessionId = currentNative;
        tmuxSessionName = pointer.state?.tmux_session_name;
        if (tmuxSessionName) {
          try {
            const attached = execTmuxFileSync(
              ["display-message", "-p", "-t", tmuxSessionName, "#{session_attached}"],
              { stdio: ["ignore", "pipe", "ignore"], encoding: "utf-8" },
            ).trim();
            if (/^[1-9][0-9]*$/.test(attached)) status = "live-attached";
          } catch {
            // Tmux state is unavailable; retain the safe doctor path.
          }
        }
      }
    } catch {
      status = "uncertain";
    }
  }
  reportSessionPointerNextSteps({
    status,
    cwd,
    resumeLaunch,
    allowDistinctRootGuidance: !resumeLaunch,
    ownerOmxSessionId,
    nativeSessionId,
    tmuxSessionName,
  });
}

function logCliOperationFailure(error: unknown): void {
  if (isMissingTmuxLaunchNoise(error)) return;
  process.stderr.write(`[cli/index] operation failed: ${error}
`);
}

function logEstablishmentCleanupEvidence(error: unknown): void {
  const cleanup = (error as { establishmentCleanup?: EstablishmentCleanupEvidence } | undefined)?.establishmentCleanup;
  if (!cleanup) return;
  process.stderr.write(`[omx] establishment cleanup evidence: ${JSON.stringify(cleanup)}\n`);
}

function tmuxFailureMessage(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const err = error as ExecFileSyncFailure & {
    stdout?: Buffer | string;
    stderr?: Buffer | string;
  };
  const stderr =
    typeof err.stderr === "string" ? err.stderr : err.stderr?.toString();
  const stdout =
    typeof err.stdout === "string" ? err.stdout : err.stdout?.toString();
  const detail = (stderr || stdout || err.message || String(error)).trim();
  return detail.replace(/\s+/g, " ");
}

function isUnsupportedTmuxExtendedKeysFailure(error: unknown): boolean {
  const message = tmuxFailureMessage(error).toLowerCase();
  return (
    message.includes("extended-keys") &&
    /(?:invalid|unknown|unsupported) (?:option|flag|argument)|no such option|unknown option/.test(
      message,
    )
  );
}

function probeDetachedTmuxTransport(): void {
  const { result } = spawnPlatformCommandSync("tmux", ["-V"], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error || result.status !== 0) {
    throw new DetachedTransportUnavailable();
  }
}



function resolveTmuxAwareLaunchPolicy(
  explicitLaunchPolicy: CodexLaunchPolicy | undefined,
  nativeWindows: boolean,
): {
  launchPolicy: CodexLaunchPolicy;
  effectiveExplicitLaunchPolicy: CodexLaunchPolicy | undefined;
} {
  const launchPolicy = resolveCodexLaunchPolicy(
    process.env,
    process.platform,
    Boolean(resolveTmuxBinaryForPlatform()),
    nativeWindows,
    undefined,
    undefined,
    explicitLaunchPolicy,
  );
  return { launchPolicy, effectiveExplicitLaunchPolicy: explicitLaunchPolicy };
}

export interface CodexExecFailureClassification {
  kind: "exit" | "launch-error";
  code?: string;
  message: string;
  exitCode?: number;
  signal?: NodeJS.Signals;
}

export function resolveSignalExitCode(
  signal: NodeJS.Signals | null | undefined,
): number {
  if (!signal) return 1;
  const signalNumber = osConstants.signals[signal];
  if (typeof signalNumber === "number" && Number.isFinite(signalNumber)) {
    return 128 + signalNumber;
  }
  return 1;
}

export function classifyCodexExecFailure(
  error: unknown,
): CodexExecFailureClassification {
  if (!error || typeof error !== "object") {
    return {
      kind: "launch-error",
      message: String(error),
    };
  }

  const err = error as ExecFileSyncFailure;
  const code = typeof err.code === "string" ? err.code : undefined;
  const message =
    typeof err.message === "string" && err.message.length > 0
      ? err.message
      : "unknown codex launch failure";
  const hasExitStatus = typeof err.status === "number";
  const hasSignal = typeof err.signal === "string" && err.signal.length > 0;

  if (hasExitStatus || hasSignal) {
    return {
      kind: "exit",
      code,
      message,
      exitCode: hasExitStatus
        ? (err.status as number)
        : resolveSignalExitCode(err.signal),
      signal: hasSignal ? (err.signal as NodeJS.Signals) : undefined,
    };
  }

  return {
    kind: "launch-error",
    code,
    message,
  };
}

/**
 * Detects JetBrains IDE terminals where trackpad scrolling may be translated
 * to arrow keys, causing the alternate screen mode issue.
 * Returns true if a diagnostic should be emitted.
 */
export function shouldEmitJetBrainsScrollDiagnostic(
  args: string[],
  env: NodeJS.ProcessEnv,
): boolean {
  // Only emit if --no-alt-screen is not already specified
  if (args.includes("--no-alt-screen")) return false;

  // Check for JetBrains terminal indicators
  const termProgram = env.TERM_PROGRAM || "";
  return (
    termProgram.includes("JetBrains") ||
    termProgram === "JediTerm" ||
    termProgram.includes("WebStorm") ||
    termProgram.includes("IntelliJ") ||
    termProgram.includes("PyCharm") ||
    termProgram.includes("CLion") ||
    termProgram.includes("GoLand") ||
    termProgram.includes("Rider") ||
    termProgram.includes("DataGrip") ||
    termProgram.includes("RubyMine") ||
    termProgram.includes("PhpStorm") ||
    env.TERMINAL_EMULATOR === "JetBrains-JediTerm"
  );
}

/**
 * Emits a diagnostic warning about trackpad scrolling in JetBrains terminals.
 */
function emitJetBrainsScrollDiagnostic(): void {
  console.warn(
    "[omx] warning: trackpad scrolling in this IDE's terminal may be translated to arrow keys, " +
      "causing prompt history navigation instead of output scrolling.\n" +
      "[omx] workaround: use 'omx --no-alt-screen' to disable alternate screen mode.\n" +
      "[omx] for more info, see: https://github.com/Yeachan-Heo/oh-my-codex/issues/3872",
  );
}

function runCodexBlocking(
  cwd: string,
  launchArgs: string[],
  codexEnv: NodeJS.ProcessEnv,
): void {
  const { result } = spawnPlatformCommandSync("codex", launchArgs, {
    cwd,
    stdio: "inherit",
    env: codexEnv,
    encoding: "utf-8",
  });

  if (result.error) {
    const errno = result.error as NodeJS.ErrnoException;
    const kind = classifySpawnError(errno);
    if (kind === "missing") {
      console.error(
        "[omx] failed to launch codex: executable not found in PATH",
      );
    } else if (kind === "blocked") {
      console.error(
        `[omx] failed to launch codex: executable is present but blocked in the current environment (${errno.code || "blocked"})`,
      );
    } else {
      console.error(`[omx] failed to launch codex: ${errno.message}`);
    }
    throw result.error;
  }

  if (result.status !== 0) {
    process.exitCode =
      typeof result.status === "number"
        ? result.status
        : resolveSignalExitCode(result.signal);
    if (result.signal) {
      console.error(`[omx] codex exited due to signal ${result.signal}`);
    } else if (typeof result.status === "number") {
      console.error(`[omx] codex exited with code ${result.status}`);
    }
  }
}

export function omxRuntimeCommandShimFileName(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === "win32" ? "omx.cmd" : "omx";
}

export function omxRuntimeCommandShimPath(
  cwd: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return join(omxRoot(cwd), "runtime", "bin", omxRuntimeCommandShimFileName(platform));
}

function ensureRuntimeShimDirectory(path: string): void {
  if (existsSync(path)) {
    const current = lstatSync(path);
    if (current.isSymbolicLink()) {
      throw new Error(`Refusing to create OMX runtime command shim through symlink directory: ${path}`);
    }
    if (!current.isDirectory()) {
      throw new Error(`Refusing to create OMX runtime command shim because path is not a directory: ${path}`);
    }
    return;
  }
  mkdirSync(path, { mode: 0o700, recursive: true });
}

function buildOmxRuntimeCommandShim(
  nodePath: string,
  omxBin: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    return [
      "@echo off",
      `"${nodePath}" "${omxBin}" %*`,
      "",
    ].join("\r\n");
  }
  return [
    "#!/bin/sh",
    `exec ${quoteShellArg(nodePath)} ${quoteShellArg(omxBin)} "$@"`,
    "",
  ].join("\n");
}

export function ensureOmxRuntimeCommandShim(
  cwd: string,
  omxBin: string,
  nodePath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
): string {
  const shimPath = omxRuntimeCommandShimPath(cwd, platform);
  const shimDir = dirname(shimPath);
  const rootDir = omxRoot(cwd);
  const runtimeDir = dirname(shimDir);
  ensureRuntimeShimDirectory(rootDir);
  ensureRuntimeShimDirectory(runtimeDir);
  ensureRuntimeShimDirectory(shimDir);
  if (existsSync(shimPath)) {
    const current = lstatSync(shimPath);
    if (current.isDirectory()) {
      throw new Error(`Refusing to replace OMX runtime command shim directory: ${shimPath}`);
    }
    if (current.isSymbolicLink()) {
      rmSync(shimPath, { force: true });
    }
  }
  writeFileSync(shimPath, buildOmxRuntimeCommandShim(nodePath, omxBin, platform), {
    encoding: "utf-8",
    mode: 0o700,
  });
  if (platform !== "win32") {
    chmodSync(shimPath, 0o700);
  }
  return shimDir;
}

export function prependOmxRuntimeCommandShimToEnv(
  cwd: string,
  env: NodeJS.ProcessEnv,
  omxBin: string,
  nodePath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const shimDir = ensureOmxRuntimeCommandShim(cwd, omxBin, nodePath, platform);
  const pathDelimiter = platform === "win32" ? win32.delimiter : posix.delimiter;
  const result: NodeJS.ProcessEnv = { ...env };

  if (platform === "win32") {
    // Windows env var names are case-insensitive; the inherited key is usually
    // `Path`, not `PATH`. Find every case variant, preserve the existing value,
    // prepend the shim directory, and collapse to a single key so the child does
    // not see an empty `PATH` shadowing the real `Path` (which drops System32,
    // WindowsPowerShell, etc.).
    const pathVariants = Object.keys(result).filter(
      (key) => key.toLowerCase() === "path",
    );
    let pathKey = "Path";
    let currentPath = "";
    for (const variant of pathVariants) {
      const value = result[variant];
      if (typeof value === "string" && value.length > 0) {
        pathKey = variant;
        currentPath = value;
        break;
      }
    }
    for (const variant of pathVariants) {
      delete result[variant];
    }
    result[pathKey] = currentPath
      ? `${shimDir}${pathDelimiter}${currentPath}`
      : shimDir;
  } else {
    const currentPath = typeof result.PATH === "string" ? result.PATH : "";
    result.PATH = currentPath ? `${shimDir}${pathDelimiter}${currentPath}` : shimDir;
  }

  result.OMX_ENTRY_PATH = omxBin;
  result.OMX_STARTUP_CWD =
    typeof result.OMX_STARTUP_CWD === "string" && result.OMX_STARTUP_CWD.trim()
      ? result.OMX_STARTUP_CWD
      : cwd;
  return result;
}

export interface DetachedSessionTmuxStep {
  name: string;
  args: string[];
}

export function buildHudPaneCleanupTargets(
  existingPaneIds: string[],
  createdPaneId: string | null,
  leaderPaneId?: string,
): string[] {
  const targets = new Set<string>(
    existingPaneIds.filter((id) => id.startsWith("%")),
  );
  if (createdPaneId && createdPaneId.startsWith("%")) {
    targets.add(createdPaneId);
  }
  // Guard: never kill the leader's own pane under any circumstances.
  if (leaderPaneId && leaderPaneId.startsWith("%")) {
    targets.delete(leaderPaneId);
  }
  return [...targets];
}

function isCrossPlatformAbsolutePath(raw: string): boolean {
  return posix.isAbsolute(raw) || win32.isAbsolute(raw);
}

export function resolveOmxRootForLaunch(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const raw = env.OMX_ROOT || env.OMX_STATE_ROOT;
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  return isCrossPlatformAbsolutePath(raw) ? raw : join(cwd, raw);
}
interface HudRuntimeRootForLaunch {
  omxRoot?: string;
  omxStateRoot?: string;
  omxTeamStateRoot?: string;
}

function resolveLaunchPath(cwd: string, raw: string): string {
  return isCrossPlatformAbsolutePath(raw) ? raw : join(cwd, raw);
}


export function resolveHudRuntimeRootForLaunch(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): HudRuntimeRootForLaunch {
  const omxTeamStateRoot = env.OMX_TEAM_STATE_ROOT?.trim();
  const omxRoot = env.OMX_ROOT?.trim();
  const omxStateRoot = env.OMX_STATE_ROOT?.trim();
  return {
    ...(omxTeamStateRoot ? { omxTeamStateRoot: resolveLaunchPath(cwd, omxTeamStateRoot) } : {}),
    ...(omxRoot ? { omxRoot: resolveLaunchPath(cwd, omxRoot) } : {}),
    ...(omxStateRoot ? { omxStateRoot: resolveLaunchPath(cwd, omxStateRoot) } : {}),
  };
}

function hasExplicitOmxRootEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return [env.OMX_ROOT, env.OMX_STATE_ROOT].some(
    (value) => typeof value === "string" && value.trim() !== "",
  );
}

function hasSessionScopedLaunchEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return [
    "OMX_SESSION_ID",
    "CODEX_SESSION_ID",
    "OMX_CODEX_LAUNCH_ID",
    "OMX_TEAM_WORKER",
    "OMX_TEAM_INTERNAL_WORKER",
    "OMX_TEAM_LEADER_CWD",
    "OMX_TEAM_STATE_ROOT",
    "OMXBOX_ACTIVE",
  ].some((key) => typeof env[key] === "string" && env[key]!.trim() !== "");
}

/**
 * Opt-in state isolation for ordinary interactive launches. A configured
 * `[omx.stateIsolation] parent` allocates a fresh child root for each new
 * conversation. Explicit roots, resume, nested/session-scoped launches, and
 * worktree launches keep their existing fail-closed routing.
 */
function applyConfiguredStateIsolationForLaunch(options: {
  launchCwd: string;
  env?: NodeJS.ProcessEnv;
  resumeLaunch: boolean;
  worktreeLaunch: boolean;
}): void {
  const env = options.env ?? process.env;
  if (options.resumeLaunch || options.worktreeLaunch) return;
  if (hasExplicitOmxRootEnv(env) || hasSessionScopedLaunchEnv(env)) return;

  const config = resolveStateIsolationConfig({ cwd: options.launchCwd });
  if (!config) return;

  let isolatedRoot: string;
  try {
    isolatedRoot = allocateIsolatedStateRoot(config.parent);
  } catch (error) {
    throw new Error(
      `[omx] state isolation: could not create isolated state root under ${config.parent} (configured in ${config.sourcePath}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  env.OMX_ROOT = isolatedRoot;
  process.stderr.write(
    `[omx] isolated state root: ${isolatedRoot} (configured in ${config.sourcePath}; state: ${join(isolatedRoot, ".omx", "state")}; remove this directory after the session exits)\n`,
  );
}

/**
 * A launch worktree is an isolated checkout, so it also gets an isolated OMX
 * state root: the worktree path itself. Sharing the source repo root made two
 * concurrent worktree lanes from one checkout fight over a single session
 * pointer (`session_pointer_owner_conflict`), which forced every caller to
 * invent its own per-lane OMX_ROOT. An explicit OMX_ROOT / OMX_STATE_ROOT still
 * wins and is never overridden here.
 */
export function resolveDisposableWorktreeOmxRootForLaunch(
  ensuredWorktree: { enabled: true; worktreePath: string } | { enabled: false } | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (!ensuredWorktree?.enabled) return undefined;
  if (hasExplicitOmxRootEnv(env)) return undefined;
  return ensuredWorktree.worktreePath;
}

interface MadmaxWorktreeRuntimeContext {
  omxRoot: string;
  omxStateRoot?: string;
  sourceCwd: string;
  worktreeCwd?: string;
  madmaxDetachedContext?: string;
  boxedActive?: true;
}

function buildMadmaxWorktreeRuntimeEnvOverlay(
  runtimeContext?: MadmaxWorktreeRuntimeContext,
): NodeJS.ProcessEnv {
  if (!runtimeContext) return {};
  return {
    OMX_ROOT: runtimeContext.omxRoot,
    ...(runtimeContext.omxStateRoot ? { OMX_STATE_ROOT: runtimeContext.omxStateRoot } : {}),
    ...(runtimeContext.boxedActive ? { OMXBOX_ACTIVE: "1" } : {}),
    OMX_SOURCE_CWD: runtimeContext.sourceCwd,
    ...(runtimeContext.madmaxDetachedContext
      ? { [OMX_MADMAX_DETACHED_CONTEXT_ENV]: runtimeContext.madmaxDetachedContext }
      : {}),
  };
}

export function captureMadmaxWorktreeRuntimeContext(options: {
  originalLaunchArgs: readonly string[];
  worktreeEnabled: boolean;
  sourceCwd: string;
  worktreeCwd?: string;
  env?: NodeJS.ProcessEnv;
}): MadmaxWorktreeRuntimeContext | undefined {
  const env = options.env ?? process.env;
  if (!options.worktreeEnabled) return undefined;
  if (!launchArgsRequestMadmaxIsolation(options.originalLaunchArgs)) return undefined;
  if (env.OMXBOX_ACTIVE !== "1") return undefined;

  const inheritedRoot = resolveInheritedMadmaxRoot(env);
  if (!inheritedRoot) return undefined;
  if (!madmaxInheritedContextMatchesLaunch(options.sourceCwd, options.originalLaunchArgs, env)) return undefined;

  const sourceCwd = env.OMX_SOURCE_CWD?.trim() || options.sourceCwd;
  const worktreeCwd = options.worktreeCwd?.trim();
  const omxStateRoot = env.OMX_STATE_ROOT?.trim();
  const madmaxDetachedContext = env[OMX_MADMAX_DETACHED_CONTEXT_ENV]?.trim();

  return {
    omxRoot: resolveLaunchPath(options.sourceCwd, inheritedRoot),
    ...(omxStateRoot ? { omxStateRoot: resolveLaunchPath(options.sourceCwd, omxStateRoot) } : {}),
    sourceCwd,
    ...(worktreeCwd && worktreeCwd !== sourceCwd ? { worktreeCwd } : {}),
    ...(madmaxDetachedContext ? { madmaxDetachedContext } : {}),
    boxedActive: true,
  };
}

function applyDisposableWorktreeOmxRootForLaunch(
  ensuredWorktree: { enabled: true; worktreePath: string } | { enabled: false } | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const omxRootOverride = resolveDisposableWorktreeOmxRootForLaunch(
    ensuredWorktree,
    env,
  );
  if (!omxRootOverride) return;
  env.OMX_ROOT = omxRootOverride;
  try {
    appendGitInfoExclude(omxRootOverride, ".omx/");
  } catch (error) {
    console.warn(`[omx] could not exclude .omx/ from git status in ${omxRootOverride}: ${error instanceof Error ? error.message : error}`);
  }
}

function applyWorktreeToolContextForLaunch(
  cwd: string,
  ensuredWorktree: { enabled: true; repoRoot: string; worktreePath: string } | { enabled: false } | undefined,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const context = resolveWorktreeToolContext({
    cwd,
    scope: "launch",
    repoRoot: ensuredWorktree?.enabled ? ensuredWorktree.repoRoot : undefined,
    worktreeRoot: ensuredWorktree?.enabled ? ensuredWorktree.worktreePath : cwd,
    env,
  });
  Object.assign(env, worktreeToolContextEnv(context));
}

function launchArgRequestsDisposableWorktree(arg: string): boolean {
  return arg === "--worktree" ||
    arg === "-w" ||
    arg.startsWith("--worktree=") ||
    // Covers both `-w=<name>` and `-w<name>`; an explicit `-w=` check would be a
    // strict subset of this clause, so it is omitted as redundant.
    (arg.startsWith("-w") && arg.length > 2);
}

function launchArgsRequestMadmaxIsolation(launchArgs: readonly string[]): boolean {
  for (const arg of launchArgs) {
    if (arg === "--") break;
    if (arg === MADMAX_FLAG || arg === MADMAX_SPARK_FLAG) return true;
  }
  return false;
}

function launchArgsRequestAuthHotswap(launchArgs: readonly string[]): boolean {
  for (const arg of launchArgs) {
    if (arg === "--") break;
    if (arg === "--hotswap") return true;
  }
  return false;
}

function launchArgsRequestDisposableWorktree(launchArgs: readonly string[]): boolean {
  for (const arg of launchArgs) {
    if (arg === "--") break;
    if (launchArgRequestsDisposableWorktree(arg)) return true;
  }
  return false;
}

function clearInheritedMadmaxRootForDisposableWorktreeLaunch(
  launchArgs: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!launchArgsRequestDisposableWorktree(launchArgs)) return;
  if (env.OMXBOX_ACTIVE !== "1") return;
  delete env.OMX_ROOT;
  delete env.OMX_STATE_ROOT;
  delete env.OMXBOX_ACTIVE;
  delete env.OMX_SOURCE_CWD;
  delete env[OMX_MADMAX_DETACHED_CONTEXT_ENV];
}

export function shouldAutoIsolateMadmaxLaunch(
  command: string,
  launchArgs: string[],
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): boolean {
  if (command !== "launch" && command !== "exec") return false;
  if (env.OMX_NO_BOX === "1") return false;
  if (!launchArgsRequestMadmaxIsolation(launchArgs)) return false;
  const inheritedContext = env[OMX_MADMAX_DETACHED_CONTEXT_ENV]?.trim();
  if (env.OMXBOX_ACTIVE === "1" && inheritedContext && !resolveInheritedMadmaxRoot(env)) {
    return false;
  }
  if (madmaxInheritedContextMatchesLaunch(cwd, launchArgs, env)) return false;
  return true;
}

function sanitizeRunIdSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

const MADMAX_DETACHED_ACTIVE_DIR = "active-detached";
const MADMAX_DETACHED_LOCK_STALE_MS = 30_000;
const MADMAX_DETACHED_LOCK_RETRY_MS = 50;
const MADMAX_DETACHED_LOCK_MAX_ATTEMPTS = 100;
const OMX_MADMAX_DETACHED_CONTEXT_ENV = "OMX_MADMAX_DETACHED_CONTEXT";

interface MadmaxDetachedLockRetryOptions {
  maxAttempts?: number;
  retryMs?: number;
}

interface MadmaxDetachedLockOwner {
  version: 1;
  pid: number;
  context_key: string;
  acquired_at: string;
}

interface MadmaxDetachedLockInspection {
  stale: boolean;
  diagnostic: string;
}

interface MadmaxDetachedActiveRecord {
  version: 1;
  context_key: string;
  created_at: string;
  source_cwd: string;
  worktree_cwd?: string;
  argv: string[];
  run_dir: string;
  tmux_session_name: string;
  session_id?: string;
  tmux_pane_id?: string;
  launch_nonce?: string;
  leader_pid?: number;
  base_state_root?: string;
  lifecycle_phase?: "ready" | "terminal";
  tmux_internal_session_id?: string;
  tmux_session_created?: string;
  tmux_pane_pid?: number;
}

function resolveMadmaxRunsRoot(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.OMX_RUNS_DIR || join(homedir(), ".omx-runs");
  // Canonicalize, because the detached active-record path is derived from this root and macOS reaches
  // the same directory as both `/var/...` and `/private/var/...`. Without this, a launch that recorded
  // its active detached session under one alias could not be found under the other, so the reuse guard
  // silently started a DUPLICATE detached launch instead of attaching to the live one.
  try {
    return realpathSync(configured);
  } catch {
    // Not created yet: the raw path is correct for the first launch, which creates it.
    return configured;
  }
}

function canonicalizeExistingPath(target: string): string {
  if (!target) return target;
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}

function canonicalizeLaunchCwd(cwd: string): string {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() || canonicalizeExistingPath(cwd);
  } catch {
    // Outside a git checkout realpath is the only canonical form available. Returning the raw value let
    // the macOS /var vs /private/var alias survive into the context key, so the same directory reached
    // by two aliases hashed to two different keys and a legitimate inherited context failed its own
    // verification.
    return canonicalizeExistingPath(cwd);
  }
}

function normalizeMadmaxDetachedLaunchArgv(argv: readonly string[]): string[] {
  const passthrough: string[] = [];
  const semanticFlags = new Set<string>();
  let reasoningFlag: string | null = null;
  let afterEndOfOptions = false;

  for (const arg of argv) {
    if (afterEndOfOptions) {
      passthrough.push(arg);
      continue;
    }
    if (arg === "--") {
      afterEndOfOptions = true;
      passthrough.push(arg);
      continue;
    }
    if (arg === "--tmux" || arg === "--direct") {
      continue;
    }
    if (
      arg === MADMAX_FLAG ||
      arg === MADMAX_SPARK_FLAG
    ) {
      semanticFlags.add(arg);
      continue;
    }
    if (arg === LOW_REASONING_FLAG || arg === MEDIUM_REASONING_FLAG || arg === HIGH_REASONING_FLAG || arg === XHIGH_REASONING_FLAG) {
      reasoningFlag = arg;
      continue;
    }
    passthrough.push(arg);
  }

  return [
    ...Array.from(semanticFlags).sort(),
    ...(reasoningFlag ? [reasoningFlag] : []),
    ...passthrough,
  ];
}

export function buildMadmaxDetachedLaunchContextKey(
  sourceCwd: string,
  argv: readonly string[],
  runIdentity = "",
): string {
  // The boxed run root is part of the lock identity for auto-isolated madmax
  // launches. That lets independent `omx --madmax --high` sessions share the
  // same source cwd/argv without contending on one active-detached lock, while
  // callers that intentionally reuse the same boxed context keep one key.
  const payload = JSON.stringify({
    source_cwd: canonicalizeLaunchCwd(sourceCwd),
    argv: normalizeMadmaxDetachedLaunchArgv(argv),
    run_identity: canonicalizeExistingPath(runIdentity),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 32);
}

function madmaxDetachedActiveRecordPath(
  runsRoot: string,
  contextKey: string,
): string {
  return join(runsRoot, MADMAX_DETACHED_ACTIVE_DIR, `${contextKey}.json`);
}

function readMadmaxDetachedActiveRecord(
  recordPath: string,
): MadmaxDetachedActiveRecord | null {
  if (!existsSync(recordPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(recordPath, "utf-8")) as Partial<MadmaxDetachedActiveRecord>;
    if (
      parsed.version !== 1 ||
      typeof parsed.context_key !== "string" ||
      typeof parsed.source_cwd !== "string" ||
      typeof parsed.run_dir !== "string" ||
      typeof parsed.tmux_session_name !== "string" ||
      !Array.isArray(parsed.argv) ||
      !parsed.argv.every((arg) => typeof arg === "string")
    ) {
      return null;
    }
    return {
      version: 1,
      context_key: parsed.context_key,
      created_at: typeof parsed.created_at === "string" ? parsed.created_at : "",
      source_cwd: parsed.source_cwd,
      argv: [...parsed.argv],
      run_dir: parsed.run_dir,
      tmux_session_name: parsed.tmux_session_name,
      ...(typeof parsed.session_id === "string" ? { session_id: parsed.session_id } : {}),
      ...(typeof parsed.tmux_pane_id === "string" ? { tmux_pane_id: parsed.tmux_pane_id } : {}),
      ...(typeof parsed.tmux_internal_session_id === "string" ? { tmux_internal_session_id: parsed.tmux_internal_session_id } : {}),
      ...(typeof parsed.tmux_session_created === "string" ? { tmux_session_created: parsed.tmux_session_created } : {}),
      ...(typeof parsed.tmux_pane_pid === "number" ? { tmux_pane_pid: parsed.tmux_pane_pid } : {}),

      ...(typeof parsed.worktree_cwd === "string" ? { worktree_cwd: parsed.worktree_cwd } : {}),
      ...(typeof parsed.launch_nonce === "string" ? { launch_nonce: parsed.launch_nonce } : {}),
      ...(typeof parsed.leader_pid === "number" && Number.isSafeInteger(parsed.leader_pid) && parsed.leader_pid > 0 ? { leader_pid: parsed.leader_pid } : {}),
      ...(typeof parsed.base_state_root === "string" ? { base_state_root: parsed.base_state_root } : {}),
      ...(parsed.lifecycle_phase === "ready" || parsed.lifecycle_phase === "terminal" ? { lifecycle_phase: parsed.lifecycle_phase } : {}),
    };
  } catch {
    return null;
  }
}


interface MadmaxDetachedRuntimeBinding {
  paneId: string;
  panePid: number;
  sessionName: string;
  internalSessionId: string;
  sessionCreated: string;
  omxInstanceId: string;
}

function queryMadmaxDetachedRuntimeBinding(record: MadmaxDetachedActiveRecord): MadmaxDetachedRuntimeBinding | null {
  if (!record.tmux_pane_id || !record.session_id) return null;
  try {
    const output = execTmuxFileSync([
      "list-panes", "-a", "-F",
      "#{pane_id}\t#{pane_dead}\t#{pane_pid}\t#{session_name}\t#{session_id}\t#{session_created}\t#{@omx_instance_id}",
    ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
    let binding: MadmaxDetachedRuntimeBinding | null = null;
    const seen = new Set<string>();
    for (const line of output.split("\n").filter(Boolean)) {
      const fields = line.split("\t");
      if (fields.length !== 7) return null;
      const [paneId, dead, panePidRaw, sessionName, internalSessionId, sessionCreated, omxInstanceId] = fields;
      const panePid = Number(panePidRaw);
      if (!/^%[0-9]+$/.test(paneId) || seen.has(paneId) || (dead !== "0" && dead !== "1")
        || !Number.isSafeInteger(panePid) || panePid <= 0 || !sessionName
        || !/^\$[0-9]+$/.test(internalSessionId) || !/^[0-9]+$/.test(sessionCreated)) return null;
      seen.add(paneId);
      if (paneId !== record.tmux_pane_id) continue;
      if (dead !== "0" || sessionName !== record.tmux_session_name || omxInstanceId !== record.session_id) return null;
      binding = { paneId, panePid, sessionName, internalSessionId, sessionCreated, omxInstanceId };
    }
    return binding;
  } catch {
    return null;
  }
}

function hasMatchingMadmaxDetachedRuntimeBinding(record: MadmaxDetachedActiveRecord): boolean {
  const binding = queryMadmaxDetachedRuntimeBinding(record);
  return Boolean(binding
    && binding.panePid === record.tmux_pane_pid
    && binding.internalSessionId === record.tmux_internal_session_id
    && binding.sessionCreated === record.tmux_session_created);
}

function isReusableMadmaxDetachedActiveRecord(record: MadmaxDetachedActiveRecord): boolean {
  if (record.lifecycle_phase !== "ready" || !record.leader_pid || !record.base_state_root || !record.launch_nonce) return false;
  try { process.kill(record.leader_pid, 0); } catch { return false; }
  try { if (realpathSync(record.base_state_root) !== record.base_state_root) return false; } catch { return false; }
  return hasMatchingMadmaxDetachedRuntimeBinding(record);
}


function readMadmaxDetachedLockOwner(lockPath: string): MadmaxDetachedLockOwner | null {
  try {
    const parsed = JSON.parse(readFileSync(join(lockPath, "owner.json"), "utf-8")) as Partial<MadmaxDetachedLockOwner>;
    if (
      parsed.version !== 1 ||
      typeof parsed.pid !== "number" ||
      !Number.isSafeInteger(parsed.pid) ||
      parsed.pid <= 0 ||
      typeof parsed.context_key !== "string" ||
      typeof parsed.acquired_at !== "string"
    ) {
      return null;
    }
    return {
      version: 1,
      pid: parsed.pid,
      context_key: parsed.context_key,
      acquired_at: parsed.acquired_at,
    };
  } catch {
    return null;
  }
}

function readMadmaxDetachedLockPid(lockPath: string): number | null {
  const owner = readMadmaxDetachedLockOwner(lockPath);
  if (owner) return owner.pid;
  try {
    const holderPid = Number.parseInt(readFileSync(join(lockPath, "pid"), "utf-8").trim(), 10);
    return Number.isSafeInteger(holderPid) && holderPid > 0 ? holderPid : null;
  } catch {
    return null;
  }
}

function inspectMadmaxDetachedContextLock(lockPath: string): MadmaxDetachedLockInspection {
  const lockStat = statSync(lockPath, { throwIfNoEntry: false });
  if (!lockStat) {
    return { stale: false, diagnostic: "lock disappeared while waiting" };
  }
  const ageMs = Math.max(0, Date.now() - lockStat.mtimeMs);
  const owner = readMadmaxDetachedLockOwner(lockPath);
  const holderPid = owner?.pid ?? readMadmaxDetachedLockPid(lockPath);
  if (holderPid) {
    if (!isProcessAlive(holderPid)) {
      return {
        stale: true,
        diagnostic: `stale holder pid ${holderPid} is not running; lock age ${Math.round(ageMs)}ms`,
      };
    }
    const ownerContext = owner ? `, owner context ${owner.context_key}` : ", legacy pid-only lock";
    const sameDirectoryGuidance =
      "Another madmax detached launch is active for this directory; close the existing madmax session or use --worktree for concurrent work. Multiple madmax sessions in one directory are unsafe";
    return {
      stale: false,
      diagnostic: `holder pid ${holderPid} is still running${ownerContext}; lock age ${Math.round(ageMs)}ms. ${sameDirectoryGuidance}`,
    };
  }
  if (ageMs > MADMAX_DETACHED_LOCK_STALE_MS) {
    return {
      stale: true,
      diagnostic: `legacy lock has no readable owner pid and is older than ${MADMAX_DETACHED_LOCK_STALE_MS}ms; lock age ${Math.round(ageMs)}ms`,
    };
  }
  return {
    stale: false,
    diagnostic: `lock has no readable owner pid yet; lock age ${Math.round(ageMs)}ms`,
  };
}

export async function withMadmaxDetachedContextLock<T>(
  runsRoot: string,
  contextKey: string,
  run: () => T | Promise<T>,
  options: MadmaxDetachedLockRetryOptions = {},
): Promise<T> {
  const lockPath = join(runsRoot, MADMAX_DETACHED_ACTIVE_DIR, `${contextKey}.lock`);
  const maxAttempts = options.maxAttempts ?? MADMAX_DETACHED_LOCK_MAX_ATTEMPTS;
  const retryMs = options.retryMs ?? MADMAX_DETACHED_LOCK_RETRY_MS;
  let lastDiagnostic = "lock was busy";
  mkdirSync(dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      mkdirSync(lockPath);
      try {
        const owner: MadmaxDetachedLockOwner = {
          version: 1,
          pid: process.pid,
          context_key: contextKey,
          acquired_at: new Date().toISOString(),
        };
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify(owner, null, 2)}\n`, { mode: 0o600 });
        writeFileSync(join(lockPath, "pid"), String(process.pid));
        return await run();
      } finally {
        rmSync(lockPath, { recursive: true, force: true });
      }
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as NodeJS.ErrnoException).code)
          : "";
      if (code !== "EEXIST") throw err;
      const inspection = inspectMadmaxDetachedContextLock(lockPath);
      lastDiagnostic = inspection.diagnostic;
      if (inspection.stale) {
        rmSync(lockPath, { recursive: true, force: true });
        continue;
      }
      blockMs(retryMs);
    }
  }
  throw new MadmaxDetachedGuardError(
    `timed out waiting for madmax detached launch context lock: ${lockPath} (${lastDiagnostic})`,
  );
}


function readMadmaxRunMetadata(
  runRoot: string,
): { cwd?: string; source_cwd?: string; detached_launch_context?: string } | null {
  try {
    const parsed = JSON.parse(readFileSync(join(runRoot, ".omxbox-run.json"), "utf-8")) as {
      cwd?: unknown;
      source_cwd?: unknown;
      detached_launch_context?: unknown;
    };
    return {
      ...(typeof parsed.cwd === "string" ? { cwd: parsed.cwd } : {}),
      ...(typeof parsed.source_cwd === "string" ? { source_cwd: parsed.source_cwd } : {}),
      ...(typeof parsed.detached_launch_context === "string"
        ? { detached_launch_context: parsed.detached_launch_context }
        : {}),
    };
  } catch {
    return null;
  }
}

function resolveInheritedMadmaxRoot(env: NodeJS.ProcessEnv): string | undefined {
  const root = env.OMX_ROOT?.trim() || env.OMX_STATE_ROOT?.trim();
  return root || undefined;
}

function madmaxInheritedContextMatchesLaunch(
  cwd: string,
  launchArgs: readonly string[],
  env: NodeJS.ProcessEnv,
): boolean {
  if (env.OMXBOX_ACTIVE !== "1") return false;
  const context = env[OMX_MADMAX_DETACHED_CONTEXT_ENV]?.trim();
  if (!context) return false;
  const inheritedRoot = resolveInheritedMadmaxRoot(env);
  if (!inheritedRoot) return false;
  const metadata = readMadmaxRunMetadata(inheritedRoot);
  if (!metadata) return false;
  if (metadata.cwd && metadata.cwd !== inheritedRoot) return false;
  const sourceCwd = env.OMX_SOURCE_CWD?.trim();
  if (!sourceCwd || !metadata.source_cwd || metadata.source_cwd !== sourceCwd) return false;
  if (metadata.detached_launch_context !== context) return false;
  const expectedContext = buildMadmaxDetachedLaunchContextKey(cwd, [...launchArgs], inheritedRoot);
  return expectedContext === context;
}


function resolveVerifiedMadmaxDetachedContext(
  cwd: string,
  launchArgs: readonly string[],
  env: NodeJS.ProcessEnv,
): VerifiedMadmaxDetachedContext | undefined {
  if (!madmaxInheritedContextMatchesLaunch(cwd, launchArgs, env)) return undefined;
  const inheritedRoot = resolveInheritedMadmaxRoot(env);
  const context = env[OMX_MADMAX_DETACHED_CONTEXT_ENV]?.trim();
  if (!inheritedRoot || !context) return undefined;
  return {
    root: resolveLaunchPath(cwd, inheritedRoot),
    sourceCwd: env.OMX_SOURCE_CWD?.trim() || cwd,
    context,
    runsRoot: resolveMadmaxRunsRoot(env),
  };
}

function cleanupCurrentMadmaxReuseRunRoot(env: NodeJS.ProcessEnv, runsRoot: string): void {
  const runRoot = env.OMX_ROOT;
  if (!runRoot || !env.OMXBOX_ACTIVE) return;
  const normalizedRunsRoot = runsRoot.endsWith("/") ? runsRoot : `${runsRoot}/`;
  if (runRoot !== runsRoot && !runRoot.startsWith(normalizedRunsRoot)) return;
  rmSync(runRoot, { recursive: true, force: true });
}

export interface DetachedActiveRecordOwnership {
  bytes: string;
  digest: string;
  nonce: string;
}

function writeMadmaxDetachedActiveRecord(
  recordPath: string,
  record: MadmaxDetachedActiveRecord,
): DetachedActiveRecordOwnership {
  const bytes = `${JSON.stringify(record, null, 2)}\n`;
  const tempPath = `${recordPath}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  mkdirSync(dirname(recordPath), { recursive: true, mode: 0o700 });
  try {
    fd = openSync(tempPath, "wx", 0o600);
    writeFileSync(fd, bytes, "utf-8");
    try { fsyncSync(fd); } catch (error) {
      if (!(process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM")) throw error;
    }
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, recordPath);
    const directoryFd = openSync(dirname(recordPath), "r");
    try {
      try { fsyncSync(directoryFd); } catch (error) {
        if (!(process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM")) throw error;
      }
    } finally {
      closeSync(directoryFd);
    }
    return {
      bytes,
      digest: createHash("sha256").update(bytes).digest("hex"),
      nonce: record.launch_nonce ?? "",
    };
  } finally {
    if (fd !== undefined) closeSync(fd);
    try { unlinkSync(tempPath); } catch {}
  }
}

export type DetachedRollbackStep =
  | "setup-finalization"
  | "rollback"
  | "lease-close"
  | "notify-watcher"
  | "derived-watcher"
  | "session-instructions"
  | "runtime-codex-home"
  | "parent-env"
  | "verified-record"
  | `session:${string}`;

export interface SafeFailure {
  step: DetachedRollbackStep;
  status: "failed";
  code: string;
}

export interface DetachedRollbackEvidence {
  attempted: DetachedRollbackStep[];
  failures: SafeFailure[];
}

export interface DetachedBootstrapReport {
  transitions: DetachedLaunchTransition[];
  rollback: DetachedRollbackEvidence;
  establishmentCleanup?: EstablishmentCleanupEvidence;
}

function detachedFailureCode(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
  return typeof code === "string" && /^(?:EACCES|EAGAIN|EBUSY|ECANCELED|ECONNREFUSED|EEXIST|EINTR|EINVAL|EIO|EISDIR|EMFILE|ENFILE|ENOENT|ENOSPC|ENOTDIR|EPERM|EPIPE|EROFS|ESRCH|ETIMEDOUT)$/.test(code) ? code : "unknown";
}


function sanitizeDetachedFailureText(text: string): string {
  // Drop terminal escape sequences (CSI/OSC), then every remaining C0/C1 control byte,
  // and collapse whitespace.
  const collapsed = text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-_]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  // Redact absolute paths: Unix /path/to/file and Windows C:\path\to\file
  const pathRedacted = collapsed.replace(/(?<![\w.])(?:\/[^\s:/]+)+\/?|[a-zA-Z]:\\[^\s]+/g, "[path]");
  // Redact secrets: bearer tokens, API keys, JWTs, and other common secret patterns
  const secretRedacted = pathRedacted.replace(
    /(digest\s+(?:[a-z0-9_-]+=(?:"(?:\\.|[^"\\])*"?|[^\s,"]+)(?:\s*,\s*)?)+|(?:bearer|basic|digest|token)\s+[^\s"'`]+|sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9]{8,}|github_pat_[a-z0-9_]{8,}|eyj[a-z0-9._-]{10,}|[a-f0-9]{32,})/gi,
    "[redacted]"
  )
    // Key-labelled credentials (`api_key=…`, `password: …`): keep the label, drop the value.
    .replace(
      /\b((?:[a-z0-9]+[_-])*(?:api[_-]?key|access[_-]?key|secret|token|password|passwd|pwd|credentials?|auth)["']?)(\s*[=:]\s*)(?!\[redacted\])(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?|[^\s"'`]+)/gi,
      "$1$2[redacted]",
    );
  return secretRedacted;
}

interface DetachedFailureSegment {
  stderr?: string;
  status?: number;
  signal?: string;
  code?: string;
}

// One segment per nested error (AggregateError children / cause chain, bounded depth) that
// carries stderr or exit metadata, so each process result stays attributed to its own error.
function collectDetachedFailureSegments(
  value: unknown,
  depth: number = 0,
  segments: DetachedFailureSegment[] = [],
): DetachedFailureSegment[] {
  if (depth > 4 || !value || typeof value !== "object") return segments;
  const err = value as { stderr?: unknown; status?: unknown; signal?: unknown; code?: unknown; cause?: unknown };
  const stderr = typeof err.stderr === "string" ? err.stderr : (err.stderr as { toString?: () => string } | undefined)?.toString?.();
  const segment: DetachedFailureSegment = {
    ...(stderr ? { stderr } : {}),
    ...(typeof err.status === "number" ? { status: err.status } : {}),
    // Only known identifiers are reported: OS signal names, OS errno names, or Node `ERR_*` codes.
    // Any other value is dropped, never echoed.
    ...(typeof err.signal === "string" && Object.hasOwn(osConstants.signals, err.signal) ? { signal: err.signal } : {}),
    ...(typeof err.code === "string" && (Object.hasOwn(osConstants.errno, err.code) || /^ERR_[A-Z0-9_]{1,60}$/.test(err.code))
      ? { code: err.code }
      : {}),
  };
  if (Object.keys(segment).length > 0) segments.push(segment);
  if (value instanceof AggregateError) {
    for (const child of value.errors) collectDetachedFailureSegments(child, depth + 1, segments);
  }
  if (err.cause) collectDetachedFailureSegments(err.cause, depth + 1, segments);
  return segments;
}

const DETACHED_FAILURE_MAX_CHARS = 1_024;
const DETACHED_FAILURE_STDERR_MAX_CHARS = 256;
const DETACHED_FAILURE_MESSAGE_RESERVE = 128;
const DETACHED_FAILURE_SEPARATOR = " | ";

// `execFileSync` messages are `Command failed: <argv joined by spaces>\n<stderr>`. Argument
// boundaries are lost, so no per-argument redaction is safe (`-e KEY=alpha beta`); keep only
// the executable and its subcommand. Stderr is reported separately.
function redactFailedCommandArgv(message: string): string {
  const match = /^Command failed: (\S+)(?: ([a-z][a-z-]*))?/.exec(message);
  if (!match) return message;
  return `Command failed: ${match[1]}${match[2] ? ` ${match[2]}` : ""} [argv redacted]`;
}

export function describeDetachedLeaderFailure(error: unknown): string {
  const segments = collectDetachedFailureSegments(error);
  const metadataOf = (segment: DetachedFailureSegment): string[] => [
    ...(segment.status !== undefined ? [`status=${segment.status}`] : []),
    ...(segment.signal !== undefined ? [`signal=${segment.signal}`] : []),
    ...(segment.code !== undefined ? [`code=${segment.code}`] : []),
  ];
  // Exit metadata and a message reserve are budgeted first; stderr shares only what remains,
  // so no amount of aggregated stderr can push exit metadata past the output cap.
  const metadataChars = segments
    .flatMap(metadataOf)
    .reduce((total, field) => total + field.length + DETACHED_FAILURE_SEPARATOR.length, 0);
  const stderrSegments = segments.filter((segment) => segment.stderr).length;
  const stderrBudget = Math.max(
    0,
    DETACHED_FAILURE_MAX_CHARS - DETACHED_FAILURE_MESSAGE_RESERVE - metadataChars
      - stderrSegments * DETACHED_FAILURE_SEPARATOR.length,
  );
  const stderrCap = stderrSegments > 0
    ? Math.min(DETACHED_FAILURE_STDERR_MAX_CHARS, Math.floor(stderrBudget / stderrSegments))
    : 0;
  const parts: string[] = [];
  for (const segment of segments) {
    if (segment.stderr) {
      const sanitized = sanitizeDetachedFailureText(segment.stderr);
      parts.push(sanitized.length > stderrCap ? `${sanitized.slice(0, Math.max(0, stderrCap - 1))}…` : sanitized);
    }
    parts.push(...metadataOf(segment));
  }

  // Describe the error message chain
  const describe = (value: unknown, depth: number): string => {
    if (depth > 4) return "nested failure";
    if (value instanceof AggregateError) {
      const errorParts = [value.message, ...[...value.errors].map((child) => describe(child, depth + 1))]
        .filter(Boolean);
      return errorParts.join(": ");
    }
    if (value instanceof Error) return redactFailedCommandArgv(value.message);
    return String(value);
  };
  
  const messagePart = describe(error, 0);
  if (messagePart) {
    parts.push(sanitizeDetachedFailureText(messagePart));
  }
  
  // Join all parts and bound to 1024 characters
  return parts.filter(Boolean).join(DETACHED_FAILURE_SEPARATOR).slice(0, DETACHED_FAILURE_MAX_CHARS);
}

export class DetachedLaunchSafetyError extends Error {
  readonly name = "DetachedLaunchSafetyError";
  /**
   * The exact bootstrap step that failed, when the failure came from a named
   * detached tmux step (#3578). `phase` stays the coarse D-state group; `step`
   * disambiguates `tag-session`, its follow-on mutations, the HUD split, and
   * every finalize step that previously collapsed into `pane-id`.
   */
  readonly step?: string;
  constructor(
    readonly phase: "establishment" | "completion" | "inert-session" | "pane-id" | "name-metadata" | "pane-metadata" | "active-record" | "lease-close" | "barrier-release" | "post-release-attach",
    readonly cause: unknown,
    readonly report: DetachedBootstrapReport,
    step?: string,
  ) {
    super(`detached launch safety failure during ${phase}${step && step !== phase ? ` (${step})` : ""}${cause instanceof Error ? `: ${describeDetachedLeaderFailure(cause)}` : ""}`);
    if (step) this.step = step;
  }
}

export type DetachedLaunchTransition = "D0" | "D1" | "D2" | "D3" | "D4" | "D5" | "D6" | "D7" | "D9" | "D10";


export type DetachedLaunchTerminal =
  | { kind: "attached" | "returned"; released: true; report: DetachedBootstrapReport };

export interface DetachedReleaseFailureResolution {
  /** True only after the leader authenticated and completed terminal finalization. */
  acknowledged: boolean;
  /** True when pre-report tmux pane/session authority independently proves rollback scope. */
  rollbackAuthorized?: boolean;
  nonce?: string;
  sessionId?: string;
  sessionName?: string;
  leaderPid?: number;
  kind?: "failed" | "terminal";
}

export interface DetachedFinalizationAuthority {
  readonly nonce: string;
  readonly sessionId: string;
  readonly sessionName: string;
  readonly leaderPid: number;
  readonly kind: "failed" | "terminal";
}

export function isExactDetachedFinalization(
  finalization: DetachedFinalizationAuthority | undefined,
  expected: {
    nonce: string;
    sessionId: string;
    sessionName: string;
    leaderPid: number | null;
  },
): boolean {
  return finalization !== undefined && (finalization.kind === "failed" || finalization.kind === "terminal") &&
    finalization.nonce === expected.nonce &&
    finalization.sessionId === expected.sessionId && finalization.sessionName === expected.sessionName &&
    finalization.leaderPid === expected.leaderPid;
}

function authenticatedDetachedFinalization(
  resolution: DetachedReleaseFailureResolution | undefined,
): DetachedFinalizationAuthority | undefined {
  if (resolution?.acknowledged !== true || !resolution.nonce || !resolution.sessionId || !resolution.sessionName ||
    typeof resolution.leaderPid !== "number" || !Number.isSafeInteger(resolution.leaderPid) ||
    (resolution.kind !== "failed" && resolution.kind !== "terminal")) return undefined;
  return {
    nonce: resolution.nonce,
    sessionId: resolution.sessionId,
    sessionName: resolution.sessionName,
    leaderPid: resolution.leaderPid,
    kind: resolution.kind,
  };
}


export class DetachedTransportUnavailable extends Error {
  readonly name = "DetachedTransportUnavailable";
  readonly noSideEffects = true;

  constructor(readonly reason?: string) {
    super("detached transport is unavailable before launch side effects");
  }
}

export interface DetachedPreflightAvailable {
  readonly kind: "available";
  readonly shouldAttach: boolean;
  readonly report: DetachedBootstrapReport;
}



export interface DetachedLaunchStateMachineInput {
  preflight: DetachedPreflightAvailable;
}

export interface DetachedLaunchDependencies<Binding = unknown, InertSession = unknown, Pane = string> {
  establish(): Promise<Binding>;
  complete(binding: Binding): Promise<CompletionResult>;
  createInertSession(): Promise<InertSession>;
  capturePane(session: InertSession): Promise<Pane>;
  updateNameMetadata(binding: Binding, session: InertSession): Promise<"committed-released">;
  updatePaneMetadata(binding: Binding, pane: Pane): Promise<"committed-released">;
  publishActiveRecord(session: InertSession, pane: Pane): Promise<DetachedActiveRecordOwnership>;
  // The long-lived leader retains this authority until terminal finalization.
  finalizeSetupFailure(binding: Binding): Promise<void>;
  releaseBarrier(): Promise<void>;
  /**
   * D9 failure is special: once the leader exists, only it may consume pointer
   * authority. The outer process requests an authenticated abort and must not
   * clean or kill the session unless finalization is acknowledged.
   */
  abortAndAwaitFinalization?(error: unknown): Promise<DetachedReleaseFailureResolution>;
  attachOrReturn(session: InertSession, shouldAttach: boolean): Promise<void>;
  rollback(
    ownedRecord: DetachedActiveRecordOwnership | undefined,
    report: DetachedBootstrapReport,
    finalization: DetachedFinalizationAuthority | undefined,
  ): Promise<void>;
  diagnostic?(error: unknown): void;

}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export async function executeDetachedLaunchStateMachine<Binding, InertSession, Pane>(
  input: DetachedLaunchStateMachineInput,
  deps: DetachedLaunchDependencies<Binding, InertSession, Pane>,
): Promise<DetachedLaunchTerminal> {
  const report = input.preflight.report;
  const transition = (name: DetachedLaunchTransition): void => { report.transitions.push(name); };

  let binding: Binding | undefined;
  let ownedRecord: DetachedActiveRecordOwnership | undefined;
  let released = false;
  let retainedAuthority = false;
  let rollbackAuthorized = false;
  let finalization: DetachedFinalizationAuthority | undefined;
  try {
    transition("D1");
    binding = await deps.establish();
    retainedAuthority = true;
    transition("D2");
    const completion = await deps.complete(binding);
    if (completion.kind === "failure") {
      const failures: unknown[] = [completion.error];
      try {
        report.rollback.attempted.push("setup-finalization");
        await deps.finalizeSetupFailure(binding);
      } catch (finalizationError) {
        report.rollback.failures.push({ step: "setup-finalization", status: "failed", code: detachedFailureCode(finalizationError) });
        failures.push(finalizationError);
      }
      throw new DetachedLaunchSafetyError(
        "completion",
        new AggregateError(failures, `preLaunch ${completion.operation} failed: ${describeDetachedLeaderFailure(completion.error)}`),
        report,
      );
    }
    transition("D3");
    const inertSession = await deps.createInertSession();
    transition("D4");
    const pane = await deps.capturePane(inertSession);
    transition("D5");
    if (await deps.updateNameMetadata(binding, inertSession) !== "committed-released") {
      throw new DetachedLaunchSafetyError("name-metadata", new Error("detached name metadata did not release"), report);
    }
    transition("D6");
    if (await deps.updatePaneMetadata(binding, pane) !== "committed-released") {
      throw new DetachedLaunchSafetyError("pane-metadata", new Error("detached pane metadata did not release"), report);
    }
    transition("D7");
    ownedRecord = await deps.publishActiveRecord(inertSession, pane);
    transition("D9");
    try {
      await deps.releaseBarrier();
      released = true;
    } catch (releaseError) {
      // A failed publication must not let the outer launcher destroy the
      // leader's finalization capability. Request a nonce-bound abort and
      // preserve all artifacts on timeout, malformed, or foreign reports.
      let resolution: DetachedReleaseFailureResolution | undefined;
      try {
        resolution = await deps.abortAndAwaitFinalization?.(releaseError);
      } catch (abortError) {
        released = true;
        throw new AggregateError([releaseError, abortError], "detached release and abort publication both failed");
      }
      finalization = authenticatedDetachedFinalization(resolution);
      rollbackAuthorized = finalization !== undefined;
      if (!rollbackAuthorized) released = true;
      throw releaseError;
    }
    transition("D10");
    await deps.attachOrReturn(inertSession, input.preflight.shouldAttach);
    return { kind: input.preflight.shouldAttach ? "attached" : "returned", released: true, report };
  } catch (error) {
    deps.diagnostic?.(error);
    if (retainedAuthority && !rollbackAuthorized && !released) {
      try {
        const resolution = await deps.abortAndAwaitFinalization?.(error);
        finalization = authenticatedDetachedFinalization(resolution);
        rollbackAuthorized = resolution?.rollbackAuthorized === true || finalization !== undefined;
        if (!rollbackAuthorized) released = true;
      } catch (abortError) {
        released = true;
        deps.diagnostic?.(abortError);
      }
    }
    if (!released) {
      try {
        report.rollback.attempted.push("rollback");
        await deps.rollback(ownedRecord, report, finalization);
      } catch (rollbackError) {
        report.rollback.failures.push({ step: "rollback", status: "failed", code: detachedFailureCode(rollbackError) });
        deps.diagnostic?.(rollbackError);
      }
    }
    if (error instanceof DetachedLaunchSafetyError) {
      throw new DetachedLaunchSafetyError(error.phase, error.cause, report, error.step);
    }
    const phase = report.transitions.at(-1);
    const phaseName = phase === "D1" ? "establishment"
      : phase === "D2" ? "completion"
      : phase === "D3" ? "inert-session"
      : phase === "D4" ? "pane-id"
      : phase === "D5" ? "name-metadata"
      : phase === "D6" ? "pane-metadata"
      : phase === "D7" ? "active-record"
      : phase === "D9" ? "barrier-release"
      : "post-release-attach";
    throw new DetachedLaunchSafetyError(phaseName, error, report);
  }
}


class MadmaxDetachedGuardError extends Error {
  readonly failClosed = true;
}

function preflightDetachedLaunch(): DetachedPreflightAvailable {
  // D0 must remain transport-only: `tmux -V` neither connects to nor creates a server.
  probeDetachedTmuxTransport();
  const report: DetachedBootstrapReport = { transitions: ["D0"], rollback: { attempted: [], failures: [] } };
  return Object.freeze({
    kind: "available",
    shouldAttach: shouldAttachDetachedTmuxSession(process.env),
    report,
  });
}


function handleMadmaxDetachedReuse(
  runtimeContext: MadmaxWorktreeRuntimeContext | undefined,
  preflight: DetachedPreflightAvailable,
): boolean {
  const contextKey = runtimeContext?.madmaxDetachedContext ?? process.env[OMX_MADMAX_DETACHED_CONTEXT_ENV]?.trim();
  const activeRecordPath = contextKey ? madmaxDetachedActiveRecordPath(resolveMadmaxRunsRoot(process.env), contextKey) : null;
  const activeRecord = activeRecordPath ? readMadmaxDetachedActiveRecord(activeRecordPath) : null;
  if (!activeRecord || activeRecord.context_key !== contextKey || !isReusableMadmaxDetachedActiveRecord(activeRecord)) return false;
  cleanupCurrentMadmaxReuseRunRoot(process.env, resolveMadmaxRunsRoot(process.env));
  setDetachedTmuxSessionHistoryLimit(activeRecord.tmux_session_name, activeRecord.tmux_pane_id!);
  if (!preflight.shouldAttach) {
    clearDetachedTmuxSessionHistoryIfUnattached(activeRecord.tmux_session_name, activeRecord.tmux_pane_id!);
    return true;
  }
  process.stderr.write(`[omx] madmax detached launch already active for this context; attaching ${activeRecord.tmux_session_name} instead of starting a duplicate.\n`);
  try {
    execTmuxFileSync(["attach-session", "-t", activeRecord.tmux_session_name], { stdio: "inherit" });
  } catch (error) {
    throw new DetachedLaunchSafetyError("post-release-attach", error, preflight.report);
  }
  return true;
}

export function createMadmaxIsolatedRoot(
  sourceCwd: string,
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): string {
  let runsRoot = resolveMadmaxRunsRoot(env);
  mkdirSync(runsRoot, { recursive: true });
  // Re-resolve after creating it: on a first launch the directory does not exist yet, so the realpath
  // inside resolveMadmaxRunsRoot falls back to the raw value and the macOS /var vs /private/var alias
  // survives into the run directory and the active-record path.
  runsRoot = resolveMadmaxRunsRoot(env);
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const suffix = Math.random().toString(16).slice(2, 6);
  const runDir = join(runsRoot, sanitizeRunIdSegment(`run-${stamp}-${suffix}`));
  mkdirSync(runDir, { recursive: false });
  const detachedLaunchContext = buildMadmaxDetachedLaunchContextKey(sourceCwd, argv, runDir);

  const metadata = {
    launcher: "omx --madmax",
    created_at: new Date().toISOString(),
    cwd: runDir,
    source_cwd: sourceCwd,
    argv,
    detached_launch_context: detachedLaunchContext,
  };
  writeFileSync(join(runDir, ".omxbox-run.json"), `${JSON.stringify(metadata, null, 2)}\n`);
  writeFileSync(join(runsRoot, "registry.jsonl"), `${JSON.stringify(metadata)}\n`, { flag: "a" });
  env[OMX_MADMAX_DETACHED_CONTEXT_ENV] = detachedLaunchContext;
  return runDir;
}

function activateMadmaxIsolationIfNeeded(
  command: string,
  launchArgs: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!shouldAutoIsolateMadmaxLaunch(command, launchArgs, env, cwd)) return;
  const runDir = createMadmaxIsolatedRoot(cwd, launchArgs, env);
  env.OMX_ROOT = runDir;
  env.OMXBOX_ACTIVE = "1";
  env.OMX_SOURCE_CWD = cwd;
  process.stderr.write(`[omx] madmax isolated state: ${runDir} (source: ${cwd})\n`);
}

function renderDetachedLaunchSafetyReport(error: DetachedLaunchSafetyError): string {
  const establishmentCleanup = error.report.establishmentCleanup?.capability.map((entry) => ({
    role: entry.role,
    phase: entry.phase,
    status: entry.status,
    ...(entry.error ? { failureCode: detachedFailureCode(entry.error) } : {}),
  }));
  return JSON.stringify({
    phase: error.phase,
    ...(error.step ? { step: error.step } : {}),
    failure: describeDetachedLeaderFailure(error.cause),
    transitions: error.report.transitions,
    ...(establishmentCleanup ? { establishmentCleanup } : {}),
    rollback: {
      attempted: error.report.rollback.attempted,
      failures: error.report.rollback.failures.map(({ step, status, code }) => ({ step, status, code })),
    },
  });
}

export async function main(args: string[]): Promise<void> {
  // Inspection must bypass launch argument processing and isolation setup.
  if (args[0] === "guidance") {
    const { guidanceCommand } = await import("./guidance.js");
    return guidanceCommand(args.slice(1));
  }
  if (args[0] === "state" && args[1] === "locks") {
    return stateCommand(args.slice(1));
  }
  const knownCommands = new Set([
    "launch",
    "exec",
    "mission",
    "imagegen",
    "capabilities",
    "setup",
    "__detached-session-leader",
    "update",
    "native-runtime",
    "list",
    "agents",
    "agents-init",
    "deepinit",
    "uninstall",
    "doctor",
    "cleanup",
    "auth",
    "ask",
    "question",
    "autoresearch",
  "autoresearch-goal",
    "explore",
    "api",
    "sparkshell",
    "supervision",
    "team",
    "autopilot",
    "ralph",
    "ralplan",
    "ultragoal",
    "performance-goal",
    "session",
    "subagents",
    "resume",
    "version",
    "tmux-hook",
    "hooks",
    "hud",
    "sidecar",
    "state",
    "mcp-serve",
    "status",
    "cancel",
    "help",
    "--help",
    "-h",
  ]);
  const firstArg = args[0];
  const { command, launchArgs } = resolveCliInvocation(args);
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  const flags = new Set(omxArgs.filter((arg) => arg.startsWith("--")));
  const options = {
    force: flags.has("--force"),
    mergeAgents: undefined,
    dryRun: flags.has("--dry-run"),
    verbose: flags.has("--verbose"),
    team: flags.has("--team"),
    repairState: flags.has("--repair-state"),
  };

  if (flags.has("--help") && !commandOwnsLocalHelp(command)) {
    console.log(HELP);
    return;
  }

if (command !== "launch" && command !== "resume") {
  activateMadmaxIsolationIfNeeded(command, launchArgs, process.cwd(), process.env);
}
  try {
    if (command === "session") {
      await sessionCommand(args.slice(1));
      return;
    }

    if (command === "resume" && launchArgs.some((arg) => arg === "--help" || arg === "-h")) {
      console.log(RESUME_HELP);
      return;
    }


    switch (command) {
      case "__detached-session-leader": {
        const payload = decodeDetachedLeaderPayload(launchArgs[0]);
        await runDetachedSessionLeader(payload);
        process.exit(typeof process.exitCode === "number" ? process.exitCode : 0);
        break;
      }
      case "launch":
        if (launchArgsRequestAuthHotswap(launchArgs)) {
          await launchWithAuthHotswap(launchArgs);
        } else {
          await launchWithHud(launchArgs);
        }
        break;
      case "resume":
        await launchWithHud(["resume", ...launchArgs]);
        break;
      case "setup":
        await setup({
          disableHooks: flags.has("--disable-hooks"),
          force: options.force,
          repairPluginCache: resolveSetupRepairPluginCacheArg(args.slice(1)),
          mergeAgents: options.mergeAgents,
          mergeAgentsPolicy: resolveSetupAgentsMergePolicyArg(args.slice(1)),
          dryRun: options.dryRun,
          verbose: options.verbose,
          scope: resolveSetupScopeArg(args.slice(1)),
          installMode: resolveSetupInstallModeArg(args.slice(1)),
          mcpMode: resolveSetupMcpModeArg(args.slice(1)),
          teamMode: resolveSetupTeamModeArg(args.slice(1)),
        });
        break;
      case "update": {
        const updateArgs = resolveUpdateArgs(args.slice(1));
        const result = await runImmediateUpdate(process.cwd(), {}, {
          channel: updateArgs.channel,
          codex: updateArgs.codex,
        });
        if (result.status === "failed" || result.codex?.ok === false) process.exitCode = 1;
        break;
      }
      case "native-runtime":
        await nativeRuntimeCommand(args.slice(1));
        break;
      case "list":
        await listCommand(args.slice(1));
        break;
      case "agents":
        await agentsCommand(args.slice(1));
        break;
      case "agents-init":
        await agentsInitCommand(args.slice(1));
        break;
      case "deepinit":
        await agentsInitCommand(args.slice(1));
        break;
      case "uninstall":
        await uninstall({
          dryRun: options.dryRun,
          keepConfig: flags.has("--keep-config"),
          verbose: options.verbose,
          purge: flags.has("--purge"),
          scope: resolveSetupScopeArg(args.slice(1)),
        });
        break;
      case "doctor": {
        const { doctor } = await import("./doctor.js");
        await doctor(options);
        break;
      }
      case "ask":
        await askCommand(args.slice(1));
        break;
      case "question":
        await questionCommand(args.slice(1));
        break;
      case "adapt":
        await adaptCommand(args.slice(1));
        break;
      case "cleanup":
        await cleanupCommand(args.slice(1));
        break;
      case "auth":
        await authCommand(args.slice(1));
        break;
      case "autoresearch":
        await autoresearchCommand(args.slice(1));
        break;
      case "autoresearch-goal":
        await autoresearchGoalCommand(args.slice(1));
        break;
      case "explore":
        await exploreCommand(args.slice(1));
        break;
      case "api":
        await apiCommand(args.slice(1));
        break;
      case "capabilities":
        await capabilitiesCommand(args.slice(1));
        break;
      case "exec":
        if (launchArgs[0] === "inject") {
          await execInjectCommand(launchArgs);
        } else if (hasHelpArgBeforeEndOfOptions(launchArgs)) {
          // Informational help (#3731): no session, launch preparation, config repair, or state writes.
          runCodexBlocking(process.cwd(), ["exec", ...launchArgs], process.env);
        } else {
          await execWithOverlay(launchArgs);
        }
        break;
      case "mission":
        await missionCommand(args.slice(1), {
          runTask: async (prompt, codexArgs) => {
            const priorExitCode = process.exitCode;
            process.exitCode = undefined;
            await execWithOverlay([...codexArgs, prompt]);
            const exitCode = typeof process.exitCode === "number" ? process.exitCode : 0;
            process.exitCode = priorExitCode;
            return exitCode;
          },
        });
        break;
      case "imagegen":
        await imagegenCommand(args.slice(1));
        break;
      case "sparkshell":
        await sparkshellCommand(args.slice(1));
        break;
      case "supervision":
        await supervisionCommand(args.slice(1));
        break;
      case "team":
        await teamCommand(args.slice(1), options);
        break;
      case "subagents":
        await subagentsCommand(args.slice(1));
        break;
      case "autopilot":
        await autopilotCommand(args.slice(1));
        break;
      case "url":
        await urlCommand(args.slice(1));
        break;
      case "ralph":
        await ralphCommand(args.slice(1));
        break;
      case "ralplan":
        await ralplanCommand(args.slice(1));
        break;
      case "quality-gates": {
        const output = qualityGatesCommand(args.slice(1), undefined, process.cwd());
        console.log(output);
        try {
          const result = JSON.parse(output);
          if ('error' in result) {
            process.exitCode = 1;
          }
        } catch {
          process.exitCode = 1;
        }
        break;
      }
      case "ultragoal":
        await ultragoalCommand(args.slice(1));
        break;
      case "performance-goal":
        await performanceGoalCommand(args.slice(1));
        break;
      case "version":
        version();
        break;
      case "hud":
        await hudCommand(args.slice(1));
        break;
      case "sidecar":
        await sidecarCommand(args.slice(1));
        break;
      case "state":
        await stateCommand(args.slice(1));
        break;
      case "notepad":
        await mcpParityCommand("notepad", args.slice(1));
        break;
      case "project-memory":
        await mcpParityCommand("project-memory", args.slice(1));
        break;
      case "trace":
        await mcpParityCommand("trace", args.slice(1));
        break;
      case "code-intel":
        await mcpParityCommand("code-intel", args.slice(1));
        break;
      case "wiki":
        await mcpParityCommand("wiki", args.slice(1));
        break;
      case "mcp-serve":
        await mcpServeCommand(args.slice(1));
        break;
      case "tmux-hook":
        await tmuxHookCommand(args.slice(1));
        break;
      case "hooks":
        await hooksCommand(args.slice(1));
        break;
      case "status":
        await showStatus();
        break;
      case "cancel":
        await cancelModes(args.slice(1));
        break;
      case "reasoning":
        await reasoningCommand(args.slice(1));
        break;
      case "codex-native-hook": {
        const { runCodexNativeHookCli } = await import("../scripts/codex-native-hook.js");
        await runCodexNativeHookCli();
        break;
      }
      case "help":
      case "--help":
      case "-h":
        console.log(HELP);
        break;
      default:
        if (
          firstArg &&
          firstArg.startsWith("-") &&
          !knownCommands.has(firstArg)
        ) {
          await launchWithHud(args);
          break;
        }
        console.error(`Unknown command: ${command}`);
        console.log(HELP);
        process.exit(1);
    }


} catch (err) {
    if (err instanceof DetachedLaunchSafetyError) {
      console.error(`Error: ${err.message}`);
      console.error(`[omx] detached launch safety report: ${renderDetachedLaunchSafetyReport(err)}`);
      const carriedAbort = findDetachedSessionPointerAbort(err.cause);
      if (carriedAbort) console.error(`[omx] session pointer launch aborted: ${carriedAbort.code}`);
      await reportDetachedSessionPointerGuidance(err.cause, process.cwd(), findResumeCodexSubcommandIndex(args) >= 0);
    } else {
      console.error(`Error: ${err instanceof Error ? err.message : err}`);
    }
    process.exit(1);
  }
}

type StaleCurrentAutopilotStatus = {
  phase: string;
};

function sanitizedStatusString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

async function readStaleCurrentAutopilotStatus(cwd: string): Promise<StaleCurrentAutopilotStatus | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(join(getBaseStateDir(cwd), "current-autopilot.json"), "utf-8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const state = parsed as Record<string, unknown>;
  if (state.active !== true) return null;
  const phase = sanitizedStatusString(state.current_phase) ?? sanitizedStatusString(state.currentPhase);
  const sessionId = sanitizedStatusString(state.session_id) ?? sanitizedStatusString(state.sessionId);
  const tmuxPaneId = sanitizedStatusString(state.tmux_pane_id) ?? sanitizedStatusString(state.tmuxPaneId);
  if (!phase && !sessionId && !tmuxPaneId) return null;
  return { phase: phase ?? "active" };
}

function formatDurableUltragoalStatusForCli(status: string): string {
  return status === "failed"
    ? "ultragoal: FAILED (phase: failed)"
    : `ultragoal: ACTIVE (phase: ${status})`;
}

async function showStatus(): Promise<void> {
  const { readFile } = await import("fs/promises");
  const cwd = process.cwd();
  try {
    let refs = await listModeStateFilesWithScopePreference(cwd);
    // Reconcile with hook-visible run-dir state when the worktree-scoped state
    // list reports no active workflow mode (parity with `omx cancel`). This
    // surfaces detached/madmax sessions whose state lives under the run dir.
    const hasActiveWorkflowMode = async (candidate: ModeStateFileRef[]): Promise<boolean> => {
      for (const ref of candidate) {
        const mode = basename(ref.path).replace("-state.json", "");
        if (mode === SKILL_ACTIVE_STATE_MODE) continue;
        try {
          const parsed = JSON.parse(await readFile(ref.path, "utf-8")) as Record<string, unknown>;
          if (parsed.active === true) return true;
        } catch {
          continue;
        }
      }
      return false;
    };
    let hasAuthoritativeActiveMode = await hasActiveWorkflowMode(refs);
    if (!hasAuthoritativeActiveMode) {
      const runDirRefs = await listHookVisibleRunDirStateRefs(cwd);
      if (await hasActiveWorkflowMode(runDirRefs)) {
        refs = runDirRefs;
        hasAuthoritativeActiveMode = true;
      }
    }
    const states = refs.map((ref) => ref.path);
    const ultragoalState = await readUltragoalState(cwd).catch(() => null);
    if (states.length === 0) {
      if (ultragoalState?.active) {
        console.log(formatDurableUltragoalStatusForCli(ultragoalState.status ?? "active"));
        return;
      }
      const staleAutopilot = await readStaleCurrentAutopilotStatus(cwd);
      if (staleAutopilot) {
        console.log(`autopilot: STALE (phase: ${staleAutopilot.phase})`);
        return;
      }
      console.log("No active modes.");
      return;
    }
    let hasAuthoritativeActiveUltragoalMode = false;
    for (const path of states) {
      const content = await readFile(path, "utf-8");
      let state: Record<string, unknown>;
      try {
        state = JSON.parse(content) as Record<string, unknown>;
      } catch (err) {
        logCliOperationFailure(err);
        continue;
      }
      const file = basename(path);
      const mode = file.replace("-state.json", "");
      if (mode === "ultragoal" && state.active === true) {
        hasAuthoritativeActiveUltragoalMode = true;
      }
      if (mode === "ultragoal" && ultragoalState?.active && state.active !== true) continue;
      console.log(
        `${mode}: ${state.active === true ? "ACTIVE" : "inactive"} (phase: ${String(state.current_phase || "n/a")})`,
      );
    }
    if (ultragoalState?.active && !hasAuthoritativeActiveUltragoalMode) {
      console.log(formatDurableUltragoalStatusForCli(ultragoalState.status ?? "active"));
    }
    if (!hasAuthoritativeActiveMode && !ultragoalState?.active) {
      const staleAutopilot = await readStaleCurrentAutopilotStatus(cwd);
      if (staleAutopilot) {
        console.log(`autopilot: STALE (phase: ${staleAutopilot.phase})`);
      }
    }
  } catch (err) {
    logCliOperationFailure(err);
    console.log("No active modes.");
  }
}

async function reasoningCommand(args: string[]): Promise<void> {
  const mode = args[0];
  const configPath = codexConfigPath();

  if (!mode) {
    if (!existsSync(configPath)) {
      console.log(
        `model_reasoning_effort is not set (${configPath} does not exist).`,
      );
      console.log(REASONING_USAGE);
      return;
    }

    const { readFile } = await import("fs/promises");
    const content = await readFile(configPath, "utf-8");
    const current = readTopLevelTomlString(content, REASONING_KEY);
    if (current) {
      console.log(`Current ${REASONING_KEY}: ${current}`);
      return;
    }

    console.log(`${REASONING_KEY} is not set in ${configPath}.`);
    console.log(REASONING_USAGE);
    return;
  }

  if (!REASONING_MODE_SET.has(mode)) {
    const unsupportedMode = isUnsupportedRootReasoningEffort(mode)
      ? normalizeUnsupportedRootReasoningEffort(mode)
      : undefined;
    const guidance = unsupportedMode === "max"
      ? `Reasoning mode "${mode}" is not supported by "omx reasoning".\nPer-agent "max" is configured with agentReasoning; direct -c model_reasoning_effort=... is passed to Codex and remains capability-dependent.\n`
      : unsupportedMode === "ultra"
        ? `Reasoning mode "${mode}" is not supported by OMX root or per-agent reasoning and is not an alias for "max".\nDirect -c model_reasoning_effort=... remains opaque Codex passthrough.\n`
        : "";
    throw new Error(
      `${guidance}Invalid reasoning mode "${mode}". Expected one of: ${REASONING_MODES.join(", ")}.\n${REASONING_USAGE}`,
    );
  }

  await mkdir(dirname(configPath), { recursive: true });
  await updateCodexConfig(configPath, (existing) =>
    upsertTopLevelTomlString(existing ?? "", REASONING_KEY, mode),
  );
  console.log(`Set ${REASONING_KEY}="${mode}" in ${configPath}`);
}

async function repairLaunchConfig(cwd: string): Promise<void> {
  const configPath = resolveCodexConfigPathForLaunch(cwd);
  try {
    if (await repairConfigIfNeeded(configPath, getPackageRoot())) {
      console.log("[omx] Repaired managed config.toml compatibility issue.");
    }
  } catch (error) {
    console.warn(`[omx] Skipped config.toml compatibility repair: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function launchWithAuthHotswap(args: string[]): Promise<void> {
  const launchCwd = process.cwd();
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const parsedWorktree = parseWorktreeMode(omxArgs);
  const hotswapArgs = [...parsedWorktree.remainingArgs, ...suffix];

  let cwd = launchCwd;
  let worktreeDirty = false;
  let ensuredLaunchWorktree: ReturnType<typeof ensureWorktree> | undefined;

  if (parsedWorktree.mode.enabled) {
    const planned = planWorktreeTarget({
      cwd: launchCwd,
      scope: "launch",
      mode: parsedWorktree.mode,
    });
    const ensured = ensureWorktree(planned, { allowDirtyReuse: true });
    ensuredLaunchWorktree = ensured;
    if (ensured.enabled) {
      cwd = ensured.worktreePath;
      worktreeDirty = Boolean(ensured.dirty);
      if (ensured.dirty) {
        process.stderr.write(
          `[omx] Caution: worktree at ${cwd} has uncommitted changes.\n` +
          `  The hotswap session will launch as-is.\n`,
        );
      }
      const depBootstrap = ensureReusableNodeModules(cwd);
      if (depBootstrap.strategy === "symlink") {
        console.log(`[omx] Reusing node_modules from ${depBootstrap.sourceNodeModulesPath}`);
      } else if (depBootstrap.strategy === "missing" && depBootstrap.warning) {
        console.warn(`[omx] ${depBootstrap.warning}`);
      }
    }
  }
  clearInheritedMadmaxRootForDisposableWorktreeLaunch(parsedWorktree.remainingArgs);
  applyDisposableWorktreeOmxRootForLaunch(ensuredLaunchWorktree);
  applyWorktreeToolContextForLaunch(cwd, ensuredLaunchWorktree);
  applyConfiguredStateIsolationForLaunch({
    launchCwd,
    env: process.env,
    resumeLaunch: isResumeCodexLaunch(hotswapArgs),
    worktreeLaunch: parsedWorktree.mode.enabled,
  });

  try {
    await maybeCheckAndPromptUpdate(cwd);
  } catch (err) {
    logCliOperationFailure(err);
  }
  try {
    await maybePromptGithubStar();
  } catch (err) {
    logCliOperationFailure(err);
  }
  await repairLaunchConfig(launchCwd);
  if (!isCodexVersionRequest(hotswapArgs)) {
    await warnIfNativeSessionContextHooksUnavailable(cwd, process.env);
  }

  const status = await runAuthHotswap({
    cwd,
    argv: hotswapArgs,
    lifecycle: {
      prepareCodexHomeForLaunch,
      preLaunch: (launchPath, sessionId, notifyTempContract, codexHomeOverride, enableAuthority) =>
        preLaunch(launchPath, sessionId, notifyTempContract as NotifyTempContract, codexHomeOverride, enableAuthority, worktreeDirty),
      postLaunch,
      cleanupRuntimeCodexHome,
      normalizeCodexLaunchArgs,
      resolveOmxRootForLaunch,
      resolveNotifyTempContract,
    },
  });
  process.exitCode = status;
}

export async function launchWithHud(args: string[]): Promise<void> {


  const launchCwd = process.cwd();
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const parsedWorktree = parseWorktreeMode(omxArgs);
  const notifyTempResult = resolveNotifyTempContract(
    parsedWorktree.remainingArgs,
    process.env,
  );
  const passthroughArgs = [...notifyTempResult.passthroughArgs, ...suffix];
  const explicitLaunchPolicy = resolveEffectiveLeaderLaunchPolicyOverride(
    passthroughArgs,
    process.env,
  );
  let { launchPolicy } = resolveTmuxAwareLaunchPolicy(explicitLaunchPolicy, isNativeWindows());
  let detachedPreflight: DetachedPreflightAvailable | undefined;
  if (launchPolicy === "detached-tmux") {
    try {
      detachedPreflight = preflightDetachedLaunch();
    } catch (error) {
      if (!(error instanceof DetachedTransportUnavailable)) throw error;
      console.warn("[omx] warning: detached tmux transport is unavailable. Falling back to direct Codex launch.");
      launchPolicy = "direct";
    }
  }
  const enableNotifyFallbackAuthority = launchPolicy === "direct";
  activateMadmaxIsolationIfNeeded("launch", args, launchCwd, process.env);
  const madmaxStateDirForResumeBlock = process.env.OMXBOX_ACTIVE === "1" && launchArgsRequestMadmaxIsolation(args)
    ? process.env.OMX_ROOT
    : undefined;
  const verifiedMadmaxLaunchContext = resolveVerifiedMadmaxDetachedContext(launchCwd, args, process.env);
  const persistentCodexHomeForLaunch = resolveCodexHomeForLaunch(launchCwd, process.env);
  const workerSparkModel = resolveWorkerSparkModel(
    passthroughArgs,
    persistentCodexHomeForLaunch,
  );
  let normalizedArgs = normalizeCodexLaunchArgs(passthroughArgs);
  let cwd = launchCwd;
  let worktreeDirty = false;
  let ensuredLaunchWorktree: ReturnType<typeof ensureWorktree> | undefined;
  if (parsedWorktree.mode.enabled) {
    const planned = planWorktreeTarget({
      cwd: launchCwd,
      scope: "launch",
      mode: parsedWorktree.mode,
    });
    const ensured = ensureWorktree(planned, { allowDirtyReuse: true });
    ensuredLaunchWorktree = ensured;
    if (ensured.enabled) {
      cwd = ensured.worktreePath;
      if (ensured.dirty) {
        worktreeDirty = true;
        process.stderr.write(
          `[omx] Caution: worktree at ${cwd} has uncommitted changes.\n` +
          `  The session will launch as-is. Resolve the dirty state with OMX after launch, then proceed with your task.\n`,
        );
      }
      const depBootstrap = ensureReusableNodeModules(cwd);
      if (depBootstrap.strategy === "symlink") {
        console.log(`[omx] Reusing node_modules from ${depBootstrap.sourceNodeModulesPath}`);
      } else if (depBootstrap.strategy === "missing" && depBootstrap.warning) {
        console.warn(`[omx] ${depBootstrap.warning}`);
      }
    }
  }
  const madmaxWorktreeRuntimeContext = captureMadmaxWorktreeRuntimeContext({
    originalLaunchArgs: omxArgs,
    worktreeEnabled: Boolean(parsedWorktree.mode.enabled && ensuredLaunchWorktree?.enabled),
    sourceCwd: launchCwd,
    worktreeCwd: ensuredLaunchWorktree?.enabled ? ensuredLaunchWorktree.worktreePath : undefined,
    env: process.env,
  });
  clearInheritedMadmaxRootForDisposableWorktreeLaunch(parsedWorktree.remainingArgs);
  applyDisposableWorktreeOmxRootForLaunch(ensuredLaunchWorktree);
  applyWorktreeToolContextForLaunch(cwd, ensuredLaunchWorktree);
  if (launchPolicy === "detached-tmux" && detachedPreflight && handleMadmaxDetachedReuse(madmaxWorktreeRuntimeContext, detachedPreflight)) return;

  // Resume guard, step 1 (read-only): refuse any occupied or uncertain pointer
  // before anything is mutated. A verified-dead pointer passes through here and
  // is recovered only after the resume preconditions below have succeeded.
  if (isResumeCodexLaunch(normalizedArgs)) {
    const selected = await readSessionPointer(resolveSessionPointerContext(cwd));
    if (selected.status === "usable" || selected.status === "identity-indeterminate") {
      reportSessionPointerNextSteps({
        status: sessionPointerGuidanceStatusFromPointerStatus(selected.status),
        cwd,
        resumeLaunch: true,
        allowDistinctRootGuidance: false,
      });
      throw new Error(`[omx] session_pointer_owner_conflict: resume cannot start a second OMX runtime under the occupied state root (${selected.status}). Finish that runtime before resuming. The pointer and its owner were preserved.`);
    }
    if (!["absent", "non-runtime-owner", "stale-dead"].includes(selected.status)) {
      reportSessionPointerNextSteps({
        status: sessionPointerGuidanceStatusFromPointerStatus(selected.status),
        cwd,
        resumeLaunch: true,
        allowDistinctRootGuidance: false,
      });
      throw new Error(`[omx] resume refused because the selected session pointer is ${selected.status}. No new OMX runtime was started and the pointer was preserved. Inspect recoverability with omx session pointer recover --json; never delete an uncertain owner's pointer.`);
    }
  }

  applyConfiguredStateIsolationForLaunch({
    launchCwd,
    env: process.env,
    resumeLaunch: isResumeCodexLaunch(normalizedArgs),
    worktreeLaunch: parsedWorktree.mode.enabled,
  });

  const sessionId = `omx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await maybeCheckAndPromptUpdate(cwd);
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal: update checks must never block launch
  }

  try {
    await maybePromptGithubStar();
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal: star prompt must never block launch
  }

  // ── Phase 0.5: config repair ────────────────────────────────────────────
  // After an omx version upgrade the OLD setup code (still in memory) may
  // have written a config.toml with duplicate [tui] sections.  Codex CLI's
  // TOML parser rejects duplicates, so we repair before spawning the CLI.
  await repairLaunchConfig(launchCwd);
  if (!isCodexVersionRequest(normalizedArgs)) {
    const resumeCodexHomeOverride = isResumeCodexLaunch(normalizedArgs)
      ? parseResumeCodexHomeSelection(normalizedArgs).explicitCodexHome
      : undefined;
    await warnIfNativeSessionContextHooksUnavailable(
      cwd,
      process.env,
      resumeCodexHomeOverride ? { codexHomeDir: resolve(resumeCodexHomeOverride) } : undefined,
    );
  }

  // Validate user-supplied OMX selectors before resume preparation can create
  // a temporary project runtime home that would need cleanup on failure.
  const explicitOmxResumeSessionId = extractExplicitOmxResumeSessionId(normalizedArgs);
  const resumePrepared = isResumeCodexLaunch(normalizedArgs)
    ? await prepareResumeCodexHomeForLaunch(launchCwd, sessionId, normalizedArgs, process.env)
    : null;
  if (resumePrepared) {
    normalizedArgs = resumePrepared.args;
  }
  const preparedCodexHome = resumePrepared?.prepared ?? await prepareCodexHomeForLaunch(launchCwd, sessionId, process.env, {
    includeHistoryArtifacts: isResumeCodexLaunch(normalizedArgs),
  });
  const codexHomeOverride = preparedCodexHome.codexHomeOverride;
  const sqliteHomeOverride = preparedCodexHome.sqliteHomeOverride;
  const projectLocalCodexHomeForCleanup = preparedCodexHome.projectLocalCodexHomeForCleanup;
  const resumeCodexHomeDirs = [codexHomeOverride ?? codexHome()];
  let explicitOmxResumeMapping: OmxResumeMapping | undefined;
  let latestOmxResumeMapping: OmxResumeMapping | undefined;
  if (explicitOmxResumeSessionId) {
    try {
      const pointerContext = resolveSessionPointerContext(cwd);
      explicitOmxResumeMapping = await resolveOmxResumeSession(explicitOmxResumeSessionId, {
        lifecycleLogDirectory: join(dirname(pointerContext.baseStateDir), "logs"),
        codexHomeDirs: resumeCodexHomeDirs,
      });
      normalizedArgs = replaceExplicitOmxResumeSessionId(
        normalizedArgs,
        explicitOmxResumeSessionId,
        explicitOmxResumeMapping.nativeSessionId,
      );
    } catch (error) {
      await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
      throw error;
    }
  }
  if (resumePrepared && resumeRequestsLast(normalizedArgs)) {
    if (explicitOmxResumeSessionId) {
      await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
      throw new Error('omx resume: --last cannot be combined with an explicit OMX session ID.');
    }
    try {
      const pointerContext = resolveSessionPointerContext(cwd);
      latestOmxResumeMapping = await resolveLatestOmxResumeSession({
        lifecycleLogDirectory: join(dirname(pointerContext.baseStateDir), 'logs'),
        codexHomeDirs: resumeCodexHomeDirs,
      });
      normalizedArgs = replaceResumeLastSelector(normalizedArgs, latestOmxResumeMapping.nativeSessionId);
    } catch (error) {
      await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
      throw error;
    }
  }
  const resolvedResumeMapping = explicitOmxResumeMapping ?? latestOmxResumeMapping;
  if (resolvedResumeMapping) {
    try {
      const pointerContext = resolveSessionPointerContext(cwd);
      await revalidateOmxResumeSession(resolvedResumeMapping, {
        lifecycleLogDirectory: join(dirname(pointerContext.baseStateDir), "logs"),
        codexHomeDirs: resumeCodexHomeDirs,
      });
    } catch (error) {
      await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
      throw error;
    }
  }
  // Resume guard, step 2: recover a verified-dead pointer only once resume is
  // otherwise going to proceed (covers detached and non-detached launches).
  // Re-read rather than trusting the earlier read.
  if (isResumeCodexLaunch(normalizedArgs)) {
    const current = await readSessionPointer(resolveSessionPointerContext(cwd));
    if (current.status === "stale-dead") {
      const recovery = await recoverDeadSessionPointer(cwd);
      if (!recovery.recovered) {
        await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
        reportSessionPointerNextSteps({
          status: sessionPointerGuidanceStatusFromPointerStatus(current.status),
          cwd,
          resumeLaunch: true,
          allowDistinctRootGuidance: false,
        });
        throw new Error(`[omx] resume cannot recover verified-dead session pointer: ${recovery.reason}`);
      }
      console.error(`[omx] recovered verified-dead session pointer before resume; forensic state preserved at ${recovery.quarantinePath}`);
    } else if (current.status !== "absent" && current.status !== "non-runtime-owner") {
      await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
      reportSessionPointerNextSteps({
        status: sessionPointerGuidanceStatusFromPointerStatus(current.status),
        cwd,
        resumeLaunch: true,
        allowDistinctRootGuidance: false,
      });
      throw new Error(`[omx] resume refused because the session pointer changed to ${current.status} during launch preparation. The pointer was preserved.`);
    }
  }
  let insideTmuxControlPlane: DetachedLaunchControlPlane | undefined;
  if (launchPolicy === "inside-tmux") {
    let verifiedTeamContext: VerifiedDetachedTeamContext | undefined;
    try {
      verifiedTeamContext = await resolveVerifiedDetachedTeamContext(cwd, process.env);
    } catch {
      verifiedTeamContext = undefined;
    }
    insideTmuxControlPlane = buildDetachedLaunchControlPlane({
      cwd,
      sessionId,
      env: process.env,
      omxRootOverride: resolveOmxRootForLaunch(cwd, process.env),
      runtimeContext: madmaxWorktreeRuntimeContext,
      verifiedMadmaxContext: verifiedMadmaxLaunchContext,
      leaderPaneId: process.env.TMUX_PANE,
      verifiedTeamContext,
    });
  }
  const restoreInsideTmuxControlPlane = insideTmuxControlPlane
    ? applyLaunchOwnedControlPlane(insideTmuxControlPlane)
    : undefined;
  let launch: PreLaunchResult | undefined;
  if (launchPolicy !== "detached-tmux") {
    try {
      launch = await preLaunch(cwd, sessionId, notifyTempResult.contract, codexHomeOverride, enableNotifyFallbackAuthority, worktreeDirty);
    } catch (err) {
      logEstablishmentCleanupEvidence(err);
      if (isSessionPointerLaunchAbort(err)) {
        console.error(`[omx] session pointer launch aborted: ${err.code}`);
        await reportSessionPointerLaunchAbortGuidance(err, cwd, {
          resumeLaunch: isResumeCodexLaunch(normalizedArgs),
          allowDistinctRootGuidance: cwd === launchCwd && !parsedWorktree.mode.enabled && !isResumeCodexLaunch(normalizedArgs),
        });
      }
      restoreInsideTmuxControlPlane?.();
      await cleanupRuntimeCodexHome(
        preparedCodexHome.runtimeCodexHomeForCleanup,
        projectLocalCodexHomeForCleanup,
      ).catch((cleanupErr) => {
        console.error(
          `[omx] preLaunch abort cleanup warning: ${cleanupErr instanceof Error ? cleanupErr.message : cleanupErr}`,
        );
      });
      throw err;
    }
  }

  let postLaunchHandledExternally = false;
  let detachedPointerAbortSeen = false;
  const resumeBlockStartedAtMs = Date.now() - 1000;
  const isResumeLaunch = isResumeCodexLaunch(normalizedArgs);
  // Use the effective cwd that was actually passed to runCodex
  // (worktree path if enabled, else -C/--cd override if present, else launchCwd)
  const codexDirOverride = extractCodexDirectoryOverride(normalizedArgs);
  const effectiveCwdForSession = resolveEffectiveSessionCwd(
    launchCwd,
    ensuredLaunchWorktree?.enabled === true,
    ensuredLaunchWorktree?.enabled === true ? ensuredLaunchWorktree.worktreePath : undefined,
    codexDirOverride,
  );
  const printExitResumeBlock = async (): Promise<void> => {
    if (detachedPointerAbortSeen) return;
    if (launchPolicy === "detached-tmux" && !detachedPreflight?.shouldAttach) return;
    try {
      // Search both runtime home and project's durable home (for detached cleanup case)
      const searchHomes = [codexHomeOverride ?? codexHome()];
      if (projectLocalCodexHomeForCleanup) {
        searchHomes.push(projectLocalCodexHomeForCleanup);
      }
      const explicitResumeSessionId = isResumeLaunch
        ? extractExplicitResumeSessionId(normalizedArgs)
        : undefined;
      const latest = explicitResumeSessionId
        ? undefined
        : await findLatestSession({
          codexHomeDirs: searchHomes,
          modifiedSinceMs: resumeBlockStartedAtMs,
          cwdFilter: effectiveCwdForSession,
        });
      const capturedSessionId = explicitResumeSessionId ?? latest?.session_id ?? null;
      let resumeSessionTarget: { leaderSessionId: string | null; isSideChat: boolean } = {
        leaderSessionId: null,
        isSideChat: false,
      };
      if (capturedSessionId) {
        try {
          resumeSessionTarget = await resolveResumeSessionTarget({
            sessionId: capturedSessionId,
            codexHomeDirs: searchHomes,
            cwd,
          });
        } catch {
          // Resolution is best-effort; fall back to the captured id.
        }
      }
      // Determine if we should add --project flag: when using a worktree with a project-local home,
      // we need to preserve the home by adding --project so the resume command works from the worktree.
      const shouldAddProjectFlag = !!(ensuredLaunchWorktree?.enabled && projectLocalCodexHomeForCleanup);
      
      // Read full session state to check if owner is still alive and has tmux session
      let ownerInfo: { pid: number; platform: NodeJS.Platform; tmuxSessionName?: string; state?: SessionState } | undefined;
      try {
        const sessionState = await readSessionState(cwd);
        if (sessionState?.pid && sessionState?.platform && Number.isInteger(sessionState.pid) && sessionState.pid > 0) {
          ownerInfo = {
            pid: sessionState.pid,
            platform: sessionState.platform,
            tmuxSessionName: sessionState.tmux_session_name,
            state: sessionState,
          };
        }
      } catch {
        // If we can't read session state, continue without owner info
      }
      
      process.stderr.write(formatResumeBlock({
        sessionId: capturedSessionId,
        omxSessionId: sessionId,
        launchArgs: omxArgs,
        launchCwd,
        madmaxStateDir: madmaxStateDirForResumeBlock,
        worktree: ensuredLaunchWorktree?.enabled
          ? { path: ensuredLaunchWorktree.worktreePath, name: parsedWorktree.mode.enabled ? parsedWorktree.mode.name : null }
          : undefined,
        projectLocalHome: shouldAddProjectFlag,
        ownerInfo,
        resolvedLeaderSessionId: resumeSessionTarget.leaderSessionId,
        isSideChatThread: resumeSessionTarget.leaderSessionId ? false : resumeSessionTarget.isSideChat,
      }));
    } catch (err) {
      logCliOperationFailure(err);
    }
  };
  // Ctrl-C reaches the whole foreground group; keep omx alive (Codex decides
  // how to exit) so the resume block below still prints.
  const swallowSigint = (): void => {};
  process.on("SIGINT", swallowSigint);
  try {
    const notifyTempContractRaw = notifyTempResult.contract.active
      ? serializeNotifyTempContract(notifyTempResult.contract)
      : null;
    const launchResult = await runCodex(
      cwd,
      normalizedArgs,
      sessionId,
      workerSparkModel,
      codexHomeOverride,
      sqliteHomeOverride,
      notifyTempContractRaw,
      {
        notifyTempContract: notifyTempResult.contract,
        enableNotifyFallbackAuthority,
        worktreeDirty,
      },
      launchPolicy,
      detachedPreflight,
      projectLocalCodexHomeForCleanup,
      preparedCodexHome.runtimeCodexHomeForCleanup,
      madmaxWorktreeRuntimeContext,
      verifiedMadmaxLaunchContext,
      insideTmuxControlPlane,
    );
    postLaunchHandledExternally = launchResult.postLaunchHandledExternally;
  } catch (error) {
    detachedPointerAbortSeen = findDetachedSessionPointerAbort(error) !== undefined
      || (error instanceof DetachedLaunchSafetyError && findDetachedSessionPointerAbort(error.cause) !== undefined);
    if (error instanceof DetachedLaunchSafetyError) postLaunchHandledExternally = true;
    throw error;
  } finally {
    // Capture the session id before cleanup removes the runtime Codex home.
    process.off("SIGINT", swallowSigint);
    await printExitResumeBlock();
    if (!postLaunchHandledExternally && launch) {
      try {
        await postLaunch(cwd, sessionId, launch.binding, codexHomeOverride, enableNotifyFallbackAuthority, projectLocalCodexHomeForCleanup);
      } finally {
        restoreInsideTmuxControlPlane?.();
      }
      await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
    } else {
      restoreInsideTmuxControlPlane?.();
    }
  }
}

function hasHelpArgBeforeEndOfOptions(args: string[]): boolean {
  const endOfOptionsIndex = args.indexOf("--");
  const argsBeforeEndOfOptions = endOfOptionsIndex === -1 ? args : args.slice(0, endOfOptionsIndex);
  return argsBeforeEndOfOptions.some((arg) => arg === "--help" || arg === "-h");
}

export async function execWithOverlay(args: string[]): Promise<void> {
  const launchCwd = process.cwd();
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const parsedWorktree = parseWorktreeMode(omxArgs);
  const notifyTempResult = resolveNotifyTempContract(
    parsedWorktree.remainingArgs,
    process.env,
  );
  const passthroughArgs = [...notifyTempResult.passthroughArgs, ...suffix];
  const normalizedArgs = normalizeCodexLaunchArgs(passthroughArgs, { localInteractive: false });
  let cwd = launchCwd;
  let worktreeDirty = false;
  let ensuredLaunchWorktree: ReturnType<typeof ensureWorktree> | undefined;

  if (parsedWorktree.mode.enabled) {
    const planned = planWorktreeTarget({
      cwd: launchCwd,
      scope: "launch",
      mode: parsedWorktree.mode,
    });
    const ensured = ensureWorktree(planned, { allowDirtyReuse: true });
    ensuredLaunchWorktree = ensured;
    if (ensured.enabled) {
      cwd = ensured.worktreePath;
      if (ensured.dirty) {
        worktreeDirty = true;
        process.stderr.write(
          `[omx] Caution: worktree at ${cwd} has uncommitted changes.\n` +
          `  The session will launch as-is. Resolve the dirty state with OMX after launch, then proceed with your task.\n`,
        );
      }
      const depBootstrap = ensureReusableNodeModules(cwd);
      if (depBootstrap.strategy === "symlink") {
        console.log(`[omx] Reusing node_modules from ${depBootstrap.sourceNodeModulesPath}`);
      } else if (depBootstrap.strategy === "missing" && depBootstrap.warning) {
        console.warn(`[omx] ${depBootstrap.warning}`);
      }
    }
  }

  clearInheritedMadmaxRootForDisposableWorktreeLaunch(parsedWorktree.remainingArgs);
  applyDisposableWorktreeOmxRootForLaunch(ensuredLaunchWorktree);
  applyWorktreeToolContextForLaunch(cwd, ensuredLaunchWorktree);

  const sessionId = `omx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    await maybeCheckAndPromptUpdate(cwd);
  } catch (err) {
    logCliOperationFailure(err);
  }

  try {
    await maybePromptGithubStar();
  } catch (err) {
    logCliOperationFailure(err);
  }

  await repairLaunchConfig(launchCwd);
  if (!isCodexVersionRequest(normalizedArgs)) {
    await warnIfNativeSessionContextHooksUnavailable(cwd, process.env);
  }

  const preparedCodexHome = await prepareCodexHomeForLaunch(launchCwd, sessionId, process.env);
  const codexHomeOverride = preparedCodexHome.codexHomeOverride;
  const sqliteHomeOverride = preparedCodexHome.sqliteHomeOverride;
  const projectLocalCodexHomeForCleanup = preparedCodexHome.projectLocalCodexHomeForCleanup;
  let launch: PreLaunchResult;

  try {
    launch = await preLaunch(cwd, sessionId, notifyTempResult.contract, codexHomeOverride, true, worktreeDirty);
  } catch (err) {
    logEstablishmentCleanupEvidence(err);
    if (isSessionPointerLaunchAbort(err)) {
      console.error(`[omx] session pointer launch aborted: ${err.code}`);
      await reportSessionPointerLaunchAbortGuidance(err, cwd, {
        resumeLaunch: isResumeCodexLaunch(normalizedArgs),
        allowDistinctRootGuidance: cwd === launchCwd && !parsedWorktree.mode.enabled && !isResumeCodexLaunch(normalizedArgs),
      });
    }
    await cleanupRuntimeCodexHome(
      preparedCodexHome.runtimeCodexHomeForCleanup,
      projectLocalCodexHomeForCleanup,
    ).catch((cleanupErr) => {
      console.error(
        `[omx] preLaunch abort cleanup warning: ${cleanupErr instanceof Error ? cleanupErr.message : cleanupErr}`,
      );
    });
    throw err;
  }

  try {
    const notifyTempContractRaw = notifyTempResult.contract.active
      ? serializeNotifyTempContract(notifyTempResult.contract)
      : null;
    const codexArgs = ["exec", ...normalizedArgs];
    const omxRootOverride = resolveOmxRootForLaunch(cwd, process.env);
    const omxBin = resolveOmxCliEntryPath({ argv1: process.argv[1], cwd, env: process.env });
    if (!omxBin) throw new Error("Unable to resolve OMX launcher path for exec");
    const hudRuntimeRoot = resolveHudRuntimeRootForLaunch(cwd, process.env);
    const codexEnvBase = prependOmxRuntimeCommandShimToEnv(
      cwd,
      {
        ...stripHermesMcpBridgeEnv(process.env),
        ...(codexHomeOverride ? { CODEX_HOME: codexHomeOverride } : {}),
        ...(sqliteHomeOverride ? { [CODEX_SQLITE_HOME_ENV]: sqliteHomeOverride } : {}),
        ...(omxRootOverride ? { OMX_ROOT: omxRootOverride } : {}),
      },
      omxBin,
    );
    // Correlates plugin hook routing only; it is not an authority token.
    const pluginHookRoutingLaunchId = randomUUID();
    const codexEnv = {
      ...codexEnvBase,
      OMX_CODEX_LAUNCH_ID: pluginHookRoutingLaunchId,
      ...buildHudRuntimeEnv({ sessionId, ...hudRuntimeRoot }, "leader").env,
      ...(notifyTempContractRaw ? { [OMX_NOTIFY_TEMP_CONTRACT_ENV]: notifyTempContractRaw } : {}),
    };
    runCodexBlocking(cwd, codexArgs, codexEnv);
  } finally {
    await postLaunch(cwd, sessionId, launch.binding, codexHomeOverride, true, projectLocalCodexHomeForCleanup);
    await cleanupRuntimeCodexHome(preparedCodexHome.runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup).catch(logCliOperationFailure);
  }
}

export const LOCAL_INTERACTIVE_CODEX_NO_DAEMON_FLAG = "--no-daemon";

const CODEX_NON_INTERACTIVE_SUBCOMMANDS = new Set([
  "exec",
  "e",
  "exec-server",
  "review",
  "app-server",
  "mcp",
  "mcp-server",
  "plugin",
  "remote-control",
  "login",
  "git-credential",
  "logout",
  "update",
  "doctor",
  "apply",
  "proto",
  "debug",
  "execpolicy",
  "features",
  "completion",
  "sandbox",
  "queue",
  "archive",
  "delete",
  "migrate-rollouts",
  "migrate-nfs-db",
  "unarchive",
  "responses-api-proxy",
  "tcp-tunnel",
  "app",
]);

function codexLaunchRequestsHelpOrVersion(args: readonly string[]): boolean {
  const { omxArgs } = splitOmxArgsAtEndOfOptions([...args]);
  return omxArgs.some((arg) => arg === "--help" || arg === "-h" || arg === "--version" || arg === "-v");
}

function codexLaunchRequestsRemoteOrServerSemantics(args: readonly string[]): boolean {
  const { omxArgs } = splitOmxArgsAtEndOfOptions([...args]);
  let firstPositional: string | undefined;
  for (let index = 0; index < omxArgs.length; index += 1) {
    const arg = omxArgs[index]!;
    if (
      arg === "--remote"
      || arg.startsWith("--remote=")
      || arg === "--remote-auth-token-env"
      || arg.startsWith("--remote-auth-token-env=")
    ) {
      return true;
    }
    const optionValue = resolveCodexGlobalOptionValue(arg);
    if (optionValue) {
      if (optionValue.attached) continue;
      if (optionValue.valueArity === "variadic") {
        while (index + 1 < omxArgs.length && !omxArgs[index + 1]!.startsWith("-")) index += 1;
      } else {
        index += 1;
      }
      continue;
    }
    if (arg.startsWith("-")) continue;
    if (firstPositional === undefined) firstPositional = arg;
  }
  return firstPositional !== undefined && CODEX_NON_INTERACTIVE_SUBCOMMANDS.has(firstPositional);
}

export function normalizeCodexLaunchArgs(
  args: string[],
  options: { localInteractive?: boolean } = {},
): string[] {
  const { omxArgs, suffix } = splitOmxArgsAtEndOfOptions(args);
  const parsed = parseWorktreeMode(omxArgs);
  const launchPolicyParsed = splitLeaderLaunchPolicyArgs(parsed.remainingArgs);
  const normalized: string[] = [];
  let wantsBypass = false;
  let hasBypass = false;
  let reasoningMode: ReasoningMode | null = null;

  for (const arg of launchPolicyParsed.remainingArgs) {
    if (arg === MADMAX_FLAG) {
      wantsBypass = true;
      continue;
    }

    if (arg === CODEX_BYPASS_FLAG) {
      wantsBypass = true;
      if (!hasBypass) {
        normalized.push(arg);
        hasBypass = true;
      }
      continue;
    }

    if (arg === LOW_REASONING_FLAG) {
      reasoningMode = "low";
      continue;
    }

    if (arg === MEDIUM_REASONING_FLAG) {
      reasoningMode = "medium";
      continue;
    }

    if (arg === HIGH_REASONING_FLAG) {
      reasoningMode = "high";
      continue;
    }

    if (arg === XHIGH_REASONING_FLAG) {
      reasoningMode = "xhigh";
      continue;
    }

    if (arg === "--max" || arg === "--ultra") {
      throw unsupportedLaunchShorthandError(arg);
    }

    if (arg === SPARK_FLAG) {
      // Spark model is injected into worker env only (not the leader). Consume flag.
      continue;
    }

    if (arg === MADMAX_SPARK_FLAG) {
      // Bypass applies to leader; spark model goes to workers only. Consume flag.
      wantsBypass = true;
      continue;
    }

    normalized.push(arg);
  }

  if (wantsBypass && !hasBypass) {
    normalized.push(CODEX_BYPASS_FLAG);
  }

  if (reasoningMode) {
    normalized.push(CONFIG_FLAG, `${REASONING_KEY}="${reasoningMode}"`);
  }

  if (
    options.localInteractive !== false
    && !codexLaunchRequestsHelpOrVersion(launchPolicyParsed.remainingArgs)
    && !codexLaunchRequestsRemoteOrServerSemantics(launchPolicyParsed.remainingArgs)
    && !normalized.includes(LOCAL_INTERACTIVE_CODEX_NO_DAEMON_FLAG)
  ) {
    normalized.push(LOCAL_INTERACTIVE_CODEX_NO_DAEMON_FLAG);
  }

  return [...normalized, ...suffix];
}

/**
 * Returns the spark model string if --spark or --madmax-spark appears in the
 * raw (pre-normalize) args, or undefined if neither flag is present.
 * Used to route the spark model to team workers without affecting the leader.
 */
export function resolveWorkerSparkModel(
  args: string[],
  codexHomeOverride?: string,
): string | undefined {
  for (const arg of args) {
    if (arg === "--") break;
    if (arg === SPARK_FLAG || arg === MADMAX_SPARK_FLAG) {
      return resolveTeamLowComplexityDefaultModel(codexHomeOverride);
    }
  }
  return undefined;
}

function tryReadGitValue(cwd: string, args: string[]): string | undefined {
  try {
    const value = execFileSync("git", args, {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
    return value || undefined;
  } catch {
    return undefined;
  }
}

function extractIssueNumber(text: string): number | undefined {
  const explicit = text.match(/\bissue\s*#(\d+)\b/i);
  if (explicit) return Number.parseInt(explicit[1], 10);
  const generic = text.match(/(^|[^\w/])#(\d+)\b/);
  return generic ? Number.parseInt(generic[2], 10) : undefined;
}

export function resolveNativeSessionName(
  cwd: string,
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.TMUX) {
    try {
      const tmuxPaneTarget = env.TMUX_PANE?.trim();
      const displayArgs = tmuxPaneTarget
        ? ["display-message", "-p", "-t", tmuxPaneTarget, "#S"]
        : ["display-message", "-p", "#S"];
      const tmuxSession = execTmuxFileSync(
        displayArgs,
        {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 2000,
        },
      ).trim();
      if (tmuxSession) return tmuxSession;
    } catch {
      // best effort only
    }
  }
  return buildTmuxSessionName(cwd, sessionId);
}

async function resolvePreLaunchSessionPointerOptions(): Promise<{
  ownerAliasVerified?: true;
  tmuxSessionName?: string;
  tmuxPaneId?: string;
}> {
  const ownerCandidate = normalizeSessionId(process.env.OMX_SESSION_ID);
  if (!ownerCandidate) return {};

  const evidence = await probeActualTmuxInstanceEvidence(process.env.TMUX_PANE);
  if (!tmuxEvidenceBindsCandidate(evidence, ownerCandidate)) return {};

  return {
    ownerAliasVerified: true,
    ...(evidence.sessionName ? { tmuxSessionName: evidence.sessionName } : {}),
    ...(evidence.paneTarget ? { tmuxPaneId: evidence.paneTarget } : {}),
  };
}

function tagTmuxSessionWithInstance(sessionName: string, sessionId: string, paneId?: string): void {
  const target = sessionName.trim();
  const instanceId = sessionId.trim();
  if (!target || !instanceId) return;
  const args = ["set-option", "-t", target, OMX_INSTANCE_OPTION, instanceId];
  // Refresh Team's pane-level tag in the same command queue before the next Codex starts.
  if (paneId) args.push(";", "set-option", "-p", "-t", paneId, "@omx_pane_instance_id", instanceId);
  execFileSync("tmux", args, {
    stdio: ["ignore", "ignore", "ignore"],
    timeout: 2000,
  });
}

function tagCurrentTmuxSessionWithInstance(sessionId: string): void {
  if (!process.env.TMUX) return;
  try {
    const tmuxPaneTarget = process.env.TMUX_PANE;
    const displayArgs = tmuxPaneTarget
      ? ["display-message", "-p", "-t", tmuxPaneTarget, "#S"]
      : ["display-message", "-p", "#S"];
    const sessionName = execFileSync("tmux", displayArgs, {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
    if (sessionName) tagTmuxSessionWithInstance(sessionName, sessionId, tmuxPaneTarget);
  } catch {
    // Best effort only: launch should not fail just because tmux tagging failed.
  }
}

function buildNativeHookBaseContext(
  cwd: string,
  sessionId: string,
  normalizedEvent:
    | "started"
    | "blocked"
    | "run.heartbeat"
    | "run.blocked_on_user"
    | "run.blocked_on_system"
    | "finished"
    | "failed",
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const repoPath =
    tryReadGitValue(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
  const branch = tryReadGitValue(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const issueNumber = extractIssueNumber(
    [branch, basename(cwd)].filter(Boolean).join(" "),
  );

  return {
    normalized_event: normalizedEvent,
    session_name: resolveNativeSessionName(cwd, sessionId),
    repo_path: repoPath,
    repo_name: basename(repoPath),
    worktree_path: cwd,
    ...(branch ? { branch } : {}),
    ...(issueNumber !== undefined ? { issue_number: issueNumber } : {}),
    ...extra,
  };
}

export function collectInheritableTeamWorkerArgs(
  codexArgs: string[],
): string[] {
  return collectInheritableTeamWorkerArgsShared(codexArgs);
}

export function resolveTeamWorkerLaunchArgsEnv(
  existingRaw: string | undefined,
  codexArgs: string[],
  inheritLeaderFlags = true,
  defaultModel?: string,
): string | null {
  const inheritedArgs = inheritLeaderFlags
    ? collectInheritableTeamWorkerArgs(codexArgs)
    : [];
  const normalized = resolveTeamWorkerLaunchArgs({
    existingRaw,
    inheritedArgs,
    fallbackModel: defaultModel,
  });
  if (normalized.length === 0) return null;
  return serializeTeamWorkerLaunchArgs(normalized);
}

export { readTopLevelTomlString, upsertTopLevelTomlString } from "../utils/toml.js";

function sanitizeTmuxToken(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "unknown";
}

export function buildTmuxSessionName(cwd: string, sessionId: string): string {
  const parentPath = dirname(cwd);
  const parentDir = basename(parentPath);
  const dirName = basename(cwd);
  const grandparentPath = dirname(parentPath);
  const grandparentDir = basename(grandparentPath);
  const repoDir = parentDir.endsWith(".omx-worktrees")
    ? parentDir.slice(0, -".omx-worktrees".length)
    : parentDir === "worktrees" && grandparentDir === ".omx"
      ? basename(dirname(grandparentPath))
      : null;
  const dirToken = repoDir
    ? sanitizeTmuxToken(`${repoDir}-${dirName}`)
    : sanitizeTmuxToken(dirName);
  let branchToken = "detached";
  const branch = tryReadGitValue(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch) branchToken = sanitizeTmuxToken(branch);
  const sessionToken = sanitizeTmuxToken(sessionId.replace(/^omx-/, ""));
  const prefix = `omx-${dirToken}-${branchToken}`;
  const name = `${prefix}-${sessionToken}`;
  if (name.length <= 120) return name;
  const prefixBudget = Math.max(4, 120 - sessionToken.length - 1);
  const trimmedPrefix = prefix.slice(0, prefixBudget).replace(/-+$/g, "");
  return `${trimmedPrefix}-${sessionToken}`.slice(0, 120);
}

export function buildDetachedTmuxSessionName(
  cwd: string,
  sessionId: string,
): string {
  return buildTmuxSessionName(cwd, sessionId);
}

function parseWindowIndexFromTmuxOutput(rawOutput: string): string | null {
  const windowIndex = rawOutput.split("\n")[0]?.trim() || "";
  return /^[0-9]+$/.test(windowIndex) ? windowIndex : null;
}

export function detectDetachedSessionWindowIndex(sessionName: string): string | null {
  try {
    const output = execTmuxFileSync(
      ["display-message", "-p", "-t", sessionName, "#{window_index}"],
      { encoding: "utf-8" },
    );
    return parseWindowIndexFromTmuxOutput(output);
  } catch (err) {
    logCliOperationFailure(err);
    return null;
  }
}


interface TmuxExtendedKeysLeaseHolderRecord {
  id: string;
  pid: number;
  platform?: NodeJS.Platform;
  linuxStartTicks?: number;
}

type TmuxExtendedKeysLeaseHolder = string | TmuxExtendedKeysLeaseHolderRecord;

interface TmuxExtendedKeysLeaseState {
  originalMode: string;
  holders: TmuxExtendedKeysLeaseHolder[];
}

function sanitizeTmuxLeaseKey(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "default";
}

function blockMs(ms: number): void {
  const delay = Math.max(1, Math.floor(ms));
  const shared = new SharedArrayBuffer(4);
  const view = new Int32Array(shared);
  Atomics.wait(view, 0, 0, delay);
}

function tmuxExtendedKeysLeaseRoot(cwd: string): string {
  return join(omxRoot(cwd), "state", TMUX_EXTENDED_KEYS_LEASE_DIR);
}

function resolveTmuxSocketPath(
  execFileSyncImpl: TmuxExecSync = (file, tmuxArgs) =>
    execFileSync(file, tmuxArgs, {
      encoding: "utf-8",
    }) as string,
): string {
  return (
    execTmuxSync(["display-message", "-p", "#{socket_path}"], execFileSyncImpl) ||
    "default"
  );
}

function tmuxExtendedKeysLeasePath(cwd: string, socketPath: string): string {
  return join(
    tmuxExtendedKeysLeaseRoot(cwd),
    `${sanitizeTmuxLeaseKey(socketPath)}.json`,
  );
}

function isTmuxExtendedKeysLeaseHolderRecord(
  holder: unknown,
): holder is TmuxExtendedKeysLeaseHolderRecord {
  if (!holder || typeof holder !== "object") return false;
  const record = holder as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id.trim()) return false;
  if (!Number.isSafeInteger(record.pid) || Number(record.pid) <= 0) return false;
  if (record.platform !== undefined && typeof record.platform !== "string") return false;
  if (
    record.linuxStartTicks !== undefined &&
    !Number.isSafeInteger(record.linuxStartTicks)
  ) return false;
  return true;
}

function isTmuxExtendedKeysLeaseHolder(
  holder: unknown,
): holder is TmuxExtendedKeysLeaseHolder {
  return typeof holder === "string" || isTmuxExtendedKeysLeaseHolderRecord(holder);
}

function readTmuxExtendedKeysLeaseState(
  leasePath: string,
): TmuxExtendedKeysLeaseState | null {
  if (!existsSync(leasePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(leasePath, "utf-8")) as {
      originalMode?: unknown;
      holders?: unknown;
    };
    if (
      typeof parsed.originalMode !== "string" ||
      !Array.isArray(parsed.holders) ||
      !parsed.holders.every(isTmuxExtendedKeysLeaseHolder)
    ) {
      return null;
    }
    return {
      originalMode: parsed.originalMode,
      holders: [...parsed.holders],
    };
  } catch {
    return null;
  }
}

function writeTmuxExtendedKeysLeaseState(
  leasePath: string,
  state: TmuxExtendedKeysLeaseState,
): void {
  mkdirSync(dirname(leasePath), { recursive: true });
  writeFileSync(leasePath, JSON.stringify(state, null, 2));
}

function parseTmuxExtendedKeysLeaseHolderPid(holder: string): number | null {
  const match = /^([1-9]\d*)-/.exec(holder);
  if (!match) return null;
  const pid = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

function getTmuxExtendedKeysLeaseHolderId(holder: TmuxExtendedKeysLeaseHolder): string {
  return typeof holder === "string" ? holder : holder.id;
}

function getTmuxExtendedKeysLeaseHolderPid(holder: TmuxExtendedKeysLeaseHolder): number | null {
  if (typeof holder === "string") return parseTmuxExtendedKeysLeaseHolderPid(holder);
  return Number.isSafeInteger(holder.pid) && holder.pid > 0 ? holder.pid : null;
}

function parseLinuxProcStartTicks(statContent: string): number | null {
  const commandEnd = statContent.lastIndexOf(")");
  if (commandEnd === -1) return null;

  const remainder = statContent.slice(commandEnd + 1).trim();
  const fields = remainder.split(/\s+/);
  if (fields.length <= 19) return null;

  const startTicks = Number(fields[19]);
  return Number.isSafeInteger(startTicks) ? startTicks : null;
}

function readLinuxProcessStartTicks(pid: number): number | null {
  try {
    return parseLinuxProcStartTicks(readFileSync(`/proc/${pid}/stat`, "utf-8"));
  } catch {
    return null;
  }
}

function createTmuxExtendedKeysLeaseHolder(
  id: string,
  pid: number,
): TmuxExtendedKeysLeaseHolderRecord {
  const linuxStartTicks = process.platform === "linux"
    ? readLinuxProcessStartTicks(pid) ?? undefined
    : undefined;
  return {
    id,
    pid,
    platform: process.platform,
    ...(linuxStartTicks !== undefined ? { linuxStartTicks } : {}),
  };
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as NodeJS.ErrnoException).code)
        : "";
    return code === "EPERM";
  }
}

function isTmuxExtendedKeysLeaseHolderAlive(
  holder: TmuxExtendedKeysLeaseHolder,
): boolean {
  const pid = getTmuxExtendedKeysLeaseHolderPid(holder);
  if (pid === null || !isProcessAlive(pid)) return false;

  if (typeof holder === "string") return true;
  if (holder.platform !== "linux" || process.platform !== "linux") return true;
  if (holder.linuxStartTicks === undefined) return true;

  return readLinuxProcessStartTicks(pid) === holder.linuxStartTicks;
}

function reapDeadTmuxExtendedKeysLeaseHolders(
  state: TmuxExtendedKeysLeaseState,
): TmuxExtendedKeysLeaseState {
  return {
    originalMode: state.originalMode,
    holders: state.holders.filter(isTmuxExtendedKeysLeaseHolderAlive),
  };
}

function withTmuxExtendedKeysLeaseLock<T>(
  cwd: string,
  socketPath: string,
  run: () => T,
): T {
  const leaseRoot = tmuxExtendedKeysLeaseRoot(cwd);
  mkdirSync(leaseRoot, { recursive: true });
  const lockPath = join(
    leaseRoot,
    `${sanitizeTmuxLeaseKey(socketPath)}.lock`,
  );
  for (let attempt = 0; attempt < TMUX_EXTENDED_KEYS_LOCK_MAX_ATTEMPTS; attempt++) {
    try {
      mkdirSync(lockPath);
      try {
        writeFileSync(join(lockPath, "pid"), String(process.pid));
        return run();
      } finally {
        rmSync(lockPath, { recursive: true, force: true });
      }
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as NodeJS.ErrnoException).code)
          : "";
      if (code !== "EEXIST") throw err;
      const lockStat = statSync(lockPath, { throwIfNoEntry: false });
      if (lockStat && Date.now() - lockStat.mtimeMs > TMUX_EXTENDED_KEYS_LOCK_STALE_MS) {
        let holderAlive = false;
        try {
          const holderPid = Number.parseInt(readFileSync(join(lockPath, "pid"), "utf-8").trim(), 10);
          if (Number.isFinite(holderPid) && holderPid > 0) {
            process.kill(holderPid, 0);
            holderAlive = true;
          }
        } catch {
          // PID file missing/unreadable or process dead (ESRCH) — treat as stale
        }
        if (!holderAlive) {
          rmSync(lockPath, { recursive: true, force: true });
          continue;
        }
      }
      blockMs(TMUX_EXTENDED_KEYS_LOCK_RETRY_MS);
    }
  }
  throw new Error(`timed out waiting for tmux extended-keys lease lock: ${lockPath}`);
}

interface DetachedLeaderPreLaunchOptions {
  notifyTempContract?: NotifyTempContract;
  enableNotifyFallbackAuthority: boolean;
  worktreeDirty: boolean;
  shouldAttach?: boolean;
}

function buildDetachedSessionLeaderCommand(
  cwd: string,
  sessionName: string,
  codexCmd: string,
  sessionId: string | undefined,
  codexHomeOverride: string | undefined,
  projectLocalCodexHomeForCleanup: string | undefined,
  runtimeCodexHomeForCleanup: string | undefined,
  parentEnvFilePath: string | undefined,
  readyPath: string | undefined,
  preLaunchOptions: DetachedLeaderPreLaunchOptions,
  omxBin = process.argv[1],
): string {
  const payload = Buffer.from(JSON.stringify({
    cwd, sessionName, sessionId, codexCmd, codexHomeOverride,
    projectLocalCodexHomeForCleanup, runtimeCodexHomeForCleanup, parentEnvFilePath,
    readyPath, preLaunchOptions,
  })).toString("base64url");
  return `/bin/sh -c ${quoteShellArg(`${parentEnvFilePath ? `if [ -r ${quoteShellArg(parentEnvFilePath)} ]; then . ${quoteShellArg(parentEnvFilePath)}; rm -f ${quoteShellArg(parentEnvFilePath)}; fi; ` : ""}exec ${quoteShellArg(process.execPath)} ${quoteShellArg(omxBin)} __detached-session-leader ${quoteShellArg(payload)}`)}`;
}

function buildDetachedWindowsLeaderCommand(
  cwd: string,
  sessionName: string,
  codexCmd: string,
  sessionId: string | undefined,
  codexHomeOverride: string | undefined,
  projectLocalCodexHomeForCleanup: string | undefined,
  runtimeCodexHomeForCleanup: string | undefined,
  parentEnv: NodeJS.ProcessEnv | undefined,
  readyPath: string | undefined,
  preLaunchOptions: DetachedLeaderPreLaunchOptions,
  omxBin = process.argv[1],
): string {
  const payload = Buffer.from(JSON.stringify({
    cwd, sessionName, sessionId, codexCmd, codexHomeOverride,
    projectLocalCodexHomeForCleanup, runtimeCodexHomeForCleanup,
    ...(parentEnv ? { parentEnv: detachedSessionParentEnvironment(parentEnv, true) } : {}),
    readyPath, preLaunchOptions,
  })).toString("base64url");
  const invocation = `& ${quotePowerShellArg(process.execPath)} ${quotePowerShellArg(omxBin)} __detached-session-leader ${quotePowerShellArg(payload)}`;
  return `powershell.exe -NoLogo -NoProfile -NonInteractive -Command ${quotePowerShellArg(invocation)}`;
}

interface DetachedLeaderReport {
  version: 1;
  kind: "ready" | "failed" | "terminal" | "release" | "abort";

  nonce: string;
  sessionId: string;
  sessionName: string;
  paneId?: string;
  leaderPid?: number;
  error?: string;
  /** Session-pointer abort code carried from a leader-side SessionPointerLaunchAbort (#3578). */
  abortCode?: string;
  /** Bounded pointer classification carried beside the abort code. */
  pointerStatus?: string;
  ownerOmxSessionId?: string;
  nativeSessionId?: string;
  finalized?: boolean;
  exitStatus?: number;
  hud?: DetachedHudAuthority;
}

/**
 * #3578: forward only the bounded machine-readable abort evidence of a leader-side
 * session-pointer abort into the failed report. The human reason travels in
 * `error`; nothing else from the nested error object is copied, so arbitrary
 * nested errors are never dumped into the report.
 */
function detachedSessionPointerAbortFields(
  failure: unknown,
): { abortCode?: string; pointerStatus?: string; ownerOmxSessionId?: string; nativeSessionId?: string } {
  const abort = isSessionPointerLaunchAbort(failure)
    ? failure
    : failure instanceof AggregateError
      ? failure.errors.find(isSessionPointerLaunchAbort)
      : undefined;
  if (!abort) return {};
  const pointerStatus = (abort as { pointerStatus?: unknown }).pointerStatus;
  const ownerOmxSessionId = normalizeDetachedOmxSessionId((abort as { canonicalSessionId?: unknown }).canonicalSessionId);
  const nativeSessionId = normalizeDetachedNativeSessionId((abort as { nativeSessionId?: unknown }).nativeSessionId);
  return {
    abortCode: abort.code,
    ...(isSessionPointerAbortPointerStatus(pointerStatus) ? { pointerStatus } : {}),
    ...(ownerOmxSessionId ? { ownerOmxSessionId } : {}),
    ...(nativeSessionId ? { nativeSessionId } : {}),
  };
}
/**
 * #3578: rebuild a leader-side session-pointer abort (code + reason only) from
 * a validated failed report so the outer launcher can present the same
 * actionable guidance the ordinary launch path prints. Non-abort failures keep
 * a plain Error carrying the leader's bounded reason.
 */
function detachedLeaderFailureError(report: DetachedLeaderReport): Error {
  const reason = report.error || "detached leader setup failed";
  if (!report.abortCode) return new Error(reason);
  const error = new Error(reason) as Error & {
    code?: string;
    abortedSessionPointer?: true;
    pointerStatus?: string;
    ownerOmxSessionId?: string;
    nativeSessionId?: string;
  };
  error.code = report.abortCode;
  error.abortedSessionPointer = true;
  if (isSessionPointerAbortPointerStatus(report.pointerStatus)) {
    error.pointerStatus = report.pointerStatus;
  }
  const ownerOmxSessionId = normalizeDetachedOmxSessionId(report.ownerOmxSessionId);
  const nativeSessionId = normalizeDetachedNativeSessionId(report.nativeSessionId);
  if (ownerOmxSessionId) error.ownerOmxSessionId = ownerOmxSessionId;
  if (nativeSessionId) error.nativeSessionId = nativeSessionId;
  return error;
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function detachedLeaderFailureErrorForTest(report: {
  error?: string;
  abortCode?: string;
  pointerStatus?: string;
  ownerOmxSessionId?: string;
  nativeSessionId?: string;
}): Error {
  return detachedLeaderFailureError({
    version: 1, kind: "failed", nonce: "test", sessionId: "test-session", sessionName: "test-name",
    ...report,
  });
}
/**
 * #3578: recognize the bounded abort marker set by {@link detachedLeaderFailureError}
 * directly on an error or on the launch-side member of a wrapping AggregateError.
 * The D2 completion path wraps the leader's error in an AggregateError before the
 * outer launcher sees it; without this unwrap the actionable abort code would be
 * invisible to the guidance printer.
 */
function findDetachedSessionPointerAbort(
  error: unknown,
): { code: string; pointerStatus?: string; ownerOmxSessionId?: string; nativeSessionId?: string } | undefined {
  const candidates: unknown[] = [error];
  if (error instanceof AggregateError) candidates.push(...error.errors);
  for (const candidate of candidates) {
    const marker = candidate as {
      code?: unknown;
      abortedSessionPointer?: unknown;
      pointerStatus?: unknown;
      ownerOmxSessionId?: unknown;
      nativeSessionId?: unknown;
    } | undefined;
    if (marker && marker.abortedSessionPointer === true && typeof marker.code === "string") {
      return {
        code: marker.code,
        ...(isSessionPointerAbortPointerStatus(marker.pointerStatus)
          ? { pointerStatus: marker.pointerStatus }
          : {}),
        ...(normalizeDetachedOmxSessionId(marker.ownerOmxSessionId) ? { ownerOmxSessionId: normalizeDetachedOmxSessionId(marker.ownerOmxSessionId) } : {}),
        ...(normalizeDetachedNativeSessionId(marker.nativeSessionId) ? { nativeSessionId: normalizeDetachedNativeSessionId(marker.nativeSessionId) } : {}),
      };
    }
  }
  return undefined;
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function isDetachedSessionPointerAbortCarried(error: unknown): boolean {
  return findDetachedSessionPointerAbort(error) !== undefined;
}

export function isDetachedReadyReportAuthorized(
  report: DetachedLeaderReport | null | undefined,
  expected: {
    nonce: string;
    sessionId: string;
    sessionName: string;
    shouldAttach: boolean;
    leaderPaneId: string | null;
    leaderPanePid: number | null;
  },
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (report?.kind !== "ready" || report.nonce !== expected.nonce
    || report.sessionId !== expected.sessionId || report.sessionName !== expected.sessionName
    || typeof report.leaderPid !== "number" || report.leaderPid <= 0) return false;
  if (platform === "win32") return report.paneId === expected.leaderPaneId;
  if (expected.shouldAttach && expected.leaderPanePid !== null) {
    return report.leaderPid === expected.leaderPanePid;
  }
  return report.paneId === expected.leaderPaneId;
}

function isDetachedTerminalReportAuthorized(
  report: DetachedLeaderReport | null | undefined,
  expected: {
    nonce: string;
    sessionId: string;
    sessionName: string;
    shouldAttach: boolean;
    leaderPaneId: string | null;
    leaderPanePid: number | null;
  },
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (report?.kind !== "terminal" || report.finalized !== true) return false;
  return isDetachedReadyReportAuthorized({ ...report, kind: "ready" }, expected, platform);
}

function isDetachedFailedReportAuthorized(
  report: DetachedLeaderReport | null | undefined,
  expected: {
    nonce: string;
    sessionId: string;
    sessionName: string;
    leaderPaneId: string | null;
    leaderPanePid: number | null;
  },
  platform: NodeJS.Platform = process.platform,
): boolean {
  return report?.kind === "failed" && report.nonce === expected.nonce
    && report.sessionId === expected.sessionId && report.sessionName === expected.sessionName
    && report.paneId === expected.leaderPaneId
    && typeof report.leaderPid === "number" && report.leaderPid > 0
    && (platform === "win32" || expected.leaderPanePid === null || report.leaderPid === expected.leaderPanePid);
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function isDetachedFailedReportAuthorizedForTest(
  report: DetachedLeaderReport | null | undefined,
  expected: {
    nonce: string;
    sessionId: string;
    sessionName: string;
    leaderPaneId: string | null;
    leaderPanePid: number | null;
  },
  platform: NodeJS.Platform,
): boolean {
  return isDetachedFailedReportAuthorized(report, expected, platform);
}

function writeDetachedLeaderReport(path: string, report: DetachedLeaderReport): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  try {
    fd = openSync(tempPath, "wx", 0o600);
    writeFileSync(fd, `${JSON.stringify(report)}\n`, "utf-8");
    try { fsyncSync(fd); } catch (error) {
      if (!(process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM")) throw error;
    }
    closeSync(fd);
    fd = undefined;
    renameSync(tempPath, path);
    const directoryFd = openSync(dirname(path), "r");
    try {
      try { fsyncSync(directoryFd); } catch (error) {
        if (!(process.platform === "win32" && (error as NodeJS.ErrnoException).code === "EPERM")) throw error;
      }
    } finally {
      closeSync(directoryFd);
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
    try { unlinkSync(tempPath); } catch {}
  }
}

function readDetachedLeaderReport(path: string): DetachedLeaderReport | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!value || typeof value !== "object") return undefined;
    const report = value as Record<string, unknown>;
    if (report.version !== 1 || !["ready", "failed", "terminal", "release", "abort"].includes(String(report.kind)) ||

      typeof report.nonce !== "string" || typeof report.sessionId !== "string" || typeof report.sessionName !== "string") return undefined;
    if (report.paneId !== undefined && typeof report.paneId !== "string") return undefined;
    if (report.leaderPid !== undefined && (!Number.isSafeInteger(report.leaderPid) || Number(report.leaderPid) <= 0)) return undefined;
    if (report.exitStatus !== undefined && (!Number.isSafeInteger(report.exitStatus) || Number(report.exitStatus) < 0 || Number(report.exitStatus) > 255)) return undefined;
    if (report.abortCode !== undefined && (typeof report.abortCode !== "string" || report.abortCode.length > 128 || !/^[a-z_]+$/.test(report.abortCode))) return undefined;
    if (report.pointerStatus !== undefined && !isSessionPointerAbortPointerStatus(report.pointerStatus)) return undefined;
    if (report.ownerOmxSessionId !== undefined && normalizeDetachedOmxSessionId(report.ownerOmxSessionId) !== report.ownerOmxSessionId) return undefined;
    if (report.nativeSessionId !== undefined && normalizeDetachedNativeSessionId(report.nativeSessionId) !== report.nativeSessionId) return undefined;
    return report as unknown as DetachedLeaderReport;
  } catch { return undefined; }
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function publishDetachedReleaseMarker(
  releaseMarkerPath: string,
  nonce: string,
  sessionId: string,
  sessionName: string,
  leaderPid: number,
  hud?: DetachedHudAuthority,
): void {
  writeDetachedLeaderReport(`${releaseMarkerPath}.release`, {
    version: 1, kind: "release", nonce, sessionId, sessionName, leaderPid, ...(hud ? { hud } : {}),
  });
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function applyDetachedTerminalExitStatus(
  releaseMarkerPath: string,
  expected: { nonce: string; sessionId: string; sessionName: string; leaderPid: number },
): boolean {
  const report = readDetachedLeaderReport(releaseMarkerPath);
  if (!report || report.kind !== "terminal" || report.finalized !== true) return false;
  if (report.nonce !== expected.nonce || report.sessionId !== expected.sessionId ||
      report.sessionName !== expected.sessionName || report.leaderPid !== expected.leaderPid) return false;
  if (typeof report.exitStatus !== "number") return false;
  process.exitCode = report.exitStatus;
  return true;
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function probeExactDetachedSessionExists(authority: DetachedLeaderAuthority | null): boolean | undefined {
  if (!authority) return undefined;
  try {
    // A retained dead pane (remain-on-exit) keeps its pid/topology, so prove
    // liveness first: a dead leader with no valid terminal report is a failure,
    // never a manual detach.
    const paneDead = execTmuxFileSync(
      ["display-message", "-p", "-t", authority.paneId, "#{pane_dead}"],
      { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (paneDead === "1") return false;
    if (paneDead !== "0") return undefined;
    // Re-capture the exact leader-pane topology the bootstrap authority recorded.
    // A matching recapture proves the owned session and its leader survive (manual
    // detach); a destroyed session, recycled pane id, or tmux error fails closed.
    const current = captureDetachedLeaderAuthority(authority.paneId, authority.sessionName, authority.ownerId);
    return current.panePid === authority.panePid && current.sessionId === authority.sessionId
      && current.sessionCreated === authority.sessionCreated && current.windowId === authority.windowId
      && current.windowIndex === authority.windowIndex;
  } catch {
    return undefined;
  }
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function resolveDetachedAttachExitStatus(
  releaseMarkerPath: string,
  expected: { nonce: string; sessionId: string; sessionName: string; leaderPid: number },
  probe: { exactSessionExists: () => boolean | undefined },
): "applied" | "manual-detach" | "protocol-failure" {
  if (applyDetachedTerminalExitStatus(releaseMarkerPath, expected)) return "applied";
  return probe.exactSessionExists() === true ? "manual-detach" : "protocol-failure";
}

function publishDetachedAbortMarker(releaseMarkerPath: string, nonce: string, sessionId: string, sessionName: string, leaderPid: number): void {
  writeDetachedLeaderReport(`${releaseMarkerPath}.abort`, { version: 1, kind: "abort", nonce, sessionId, sessionName, leaderPid });
}

type TmuxExecSync = (file: string, args: readonly string[]) => string;

function execTmuxSync(
  args: readonly string[],
  execFileSyncImpl: TmuxExecSync = (file, tmuxArgs) =>
    execFileSync(file, tmuxArgs, {
      encoding: "utf-8",
      ...(process.platform === "win32" ? { windowsHide: true } : {}),
    }) as string,
): string {
  return execFileSyncImpl(resolveTmuxExecutableForLaunch(), [...args]).trim();
}

export function acquireTmuxExtendedKeysLease(
  cwd: string,
  execFileSyncImpl: TmuxExecSync = (file, tmuxArgs) =>
    execFileSync(file, tmuxArgs, {
      encoding: "utf-8",
      ...(process.platform === "win32" ? { windowsHide: true } : {}),
    }) as string,
  ownerPid = process.pid,
): string | null {
  try {
    const socketPath = resolveTmuxSocketPath(execFileSyncImpl);
    const leasePath = tmuxExtendedKeysLeasePath(cwd, socketPath);
    const holderPid =
      Number.isSafeInteger(ownerPid) && ownerPid > 0 ? ownerPid : process.pid;
    const leaseId = `${holderPid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    withTmuxExtendedKeysLeaseLock(cwd, socketPath, () => {
      const stateRaw = readTmuxExtendedKeysLeaseState(leasePath);
      const state = stateRaw ? reapDeadTmuxExtendedKeysLeaseHolders(stateRaw) : null;
      if (stateRaw && state?.holders.length === 0) {
        execTmuxSync(
          ["set-option", "-sq", "extended-keys", state.originalMode],
          execFileSyncImpl,
        );
        rmSync(leasePath, { force: true });
      }
      if (!state || state.holders.length === 0) {
        const previousMode =
          execTmuxSync(["show-options", "-sv", "extended-keys"], execFileSyncImpl) ||
          TMUX_EXTENDED_KEYS_FALLBACK_MODE;
        execTmuxSync(
          ["set-option", "-sq", "extended-keys", TMUX_EXTENDED_KEYS_MODE],
          execFileSyncImpl,
        );
        writeTmuxExtendedKeysLeaseState(leasePath, {
          originalMode: previousMode,
          holders: [createTmuxExtendedKeysLeaseHolder(leaseId, holderPid)],
        });
        return;
      }

      state.holders.push(createTmuxExtendedKeysLeaseHolder(leaseId, holderPid));
      writeTmuxExtendedKeysLeaseState(leasePath, state);
    });
    return `${socketPath}\t${leaseId}`;
  } catch (err) {
    if (!isUnsupportedTmuxExtendedKeysFailure(err)) {
      logCliOperationFailure(err);
    }
    return null;
  }
}

export function releaseTmuxExtendedKeysLease(
  cwd: string,
  leaseHandle: string,
  execFileSyncImpl: TmuxExecSync = (file, tmuxArgs) =>
    execFileSync(file, tmuxArgs, {
      encoding: "utf-8",
      ...(process.platform === "win32" ? { windowsHide: true } : {}),
    }) as string,
): void {
  if (!leaseHandle.trim()) return;
  const [socketPathRaw = "", leaseId = ""] = leaseHandle.split("\t");
  const socketPath = socketPathRaw.trim() || "default";
  if (!leaseId) return;

  try {
    const leasePath = tmuxExtendedKeysLeasePath(cwd, socketPath);
    withTmuxExtendedKeysLeaseLock(cwd, socketPath, () => {
      const stateRaw = readTmuxExtendedKeysLeaseState(leasePath);
      const state = stateRaw ? reapDeadTmuxExtendedKeysLeaseHolders(stateRaw) : null;
      if (!state || state.holders.length === 0) {
        if (stateRaw) {
          execTmuxSync(
            ["set-option", "-sq", "extended-keys", stateRaw.originalMode],
            execFileSyncImpl,
          );
        }
        rmSync(leasePath, { force: true });
        return;
      }

      const holders = state.holders.filter(
        (holder) => getTmuxExtendedKeysLeaseHolderId(holder) !== leaseId,
      );
      if (holders.length > 0) {
        writeTmuxExtendedKeysLeaseState(leasePath, {
          originalMode: state.originalMode,
          holders,
        });
        return;
      }

      execTmuxSync(
        ["set-option", "-sq", "extended-keys", state.originalMode],
        execFileSyncImpl,
      );
      rmSync(leasePath, { force: true });
    });
  } catch (err) {
    if (!isUnsupportedTmuxExtendedKeysFailure(err)) {
      logCliOperationFailure(err);
    }
  }
}



export const DETACHED_LAUNCH_CONTROL_PLANE_KEYS = [
  "OMX_SESSION_ID",
  "CODEX_SESSION_ID",
  "SESSION_ID",
  "OMX_TMUX_HUD_OWNER",
  "OMX_TMUX_HUD_LEADER_PANE",
  "OMX_ROOT",
  "OMX_STATE_ROOT",
  "OMX_TEAM_STATE_ROOT",
  "OMXBOX_ACTIVE",
  "OMX_SOURCE_CWD",
  "OMX_MADMAX_DETACHED_CONTEXT",
  "OMX_RUNS_DIR",
  "OMX_TEAM_LEADER_CWD",
  "OMX_TEAM_WORKER",
  "OMX_TEAM_INTERNAL_WORKER",
] as const;

export type DetachedLaunchControlPlaneKey = (typeof DETACHED_LAUNCH_CONTROL_PLANE_KEYS)[number];
export type DetachedLaunchControlPlaneValues = Record<DetachedLaunchControlPlaneKey, string>;

export interface DetachedLaunchControlPlane {
  readonly values: Readonly<DetachedLaunchControlPlaneValues>;
  readonly keys: readonly DetachedLaunchControlPlaneKey[];
}

const DETACHED_LAUNCH_CONTROL_PLANE_KEY_SET = new Set<string>(DETACHED_LAUNCH_CONTROL_PLANE_KEYS);

function isDetachedLaunchControlPlaneKey(key: string, caseInsensitive = false): key is DetachedLaunchControlPlaneKey {
  return caseInsensitive
    ? DETACHED_LAUNCH_CONTROL_PLANE_KEY_SET.has(key.toUpperCase())
    : DETACHED_LAUNCH_CONTROL_PLANE_KEY_SET.has(key);
}

function emptyDetachedLaunchControlPlaneValues(): DetachedLaunchControlPlaneValues {
  return Object.fromEntries(
    DETACHED_LAUNCH_CONTROL_PLANE_KEYS.map((key) => [key, ""]),
  ) as DetachedLaunchControlPlaneValues;
}

function resolveDetachedRootValue(cwd: string, raw: string): string {
  return isCrossPlatformAbsolutePath(raw) ? raw : resolve(cwd, raw);
}

interface VerifiedMadmaxDetachedContext {
  readonly root: string;
  readonly sourceCwd: string;
  readonly context: string;
  readonly runsRoot: string;
}

export function buildDetachedLaunchControlPlane(options: {
  cwd: string;
  sessionId: string;
  env?: NodeJS.ProcessEnv;
  omxRootOverride?: string;
  runtimeContext?: MadmaxWorktreeRuntimeContext;
  leaderPaneId?: string;
  verifiedTeamContext?: VerifiedDetachedTeamContext;
  verifiedMadmaxContext?: VerifiedMadmaxDetachedContext;
}): DetachedLaunchControlPlane {
  const env = options.env ?? process.env;
  const values = emptyDetachedLaunchControlPlaneValues();
  values.OMX_SESSION_ID = options.sessionId;
  values.OMX_TMUX_HUD_OWNER = "1";
  values.OMX_TMUX_HUD_LEADER_PANE = options.leaderPaneId ?? "";

  const runtimeContext = options.runtimeContext;
  const verifiedMadmaxContext = options.verifiedMadmaxContext;
  if (runtimeContext && verifiedMadmaxContext) {
    values.OMX_ROOT = verifiedMadmaxContext.root;
    values.OMXBOX_ACTIVE = "1";
    values.OMX_SOURCE_CWD = verifiedMadmaxContext.sourceCwd;
    values.OMX_MADMAX_DETACHED_CONTEXT = verifiedMadmaxContext.context;
    values.OMX_RUNS_DIR = verifiedMadmaxContext.runsRoot;
  } else {
    const madmaxGuardPresent = env.OMXBOX_ACTIVE === "1";
    const teamRoot = env.OMX_TEAM_STATE_ROOT?.trim();
    const root = env.OMX_ROOT?.trim();
    const stateRoot = env.OMX_STATE_ROOT?.trim();
    const resolvedStateRoot = stateRoot ? resolveDetachedRootValue(options.cwd, stateRoot) : undefined;
    const explicitOverrideWins = Boolean(
      options.omxRootOverride?.trim()
      && !teamRoot
      && !root
      && (!resolvedStateRoot || resolveDetachedRootValue(options.cwd, options.omxRootOverride!.trim()) !== resolvedStateRoot),
    );
    if (teamRoot) values.OMX_TEAM_STATE_ROOT = resolveDetachedRootValue(options.cwd, teamRoot);
    if (!madmaxGuardPresent) {
      if (explicitOverrideWins) values.OMX_ROOT = resolveDetachedRootValue(options.cwd, options.omxRootOverride!.trim());
      else if (!teamRoot && root) values.OMX_ROOT = resolveDetachedRootValue(options.cwd, root);
      else if (!teamRoot && stateRoot) values.OMX_STATE_ROOT = resolvedStateRoot!;
      else if (!teamRoot && options.omxRootOverride?.trim()) values.OMX_ROOT = resolveDetachedRootValue(options.cwd, options.omxRootOverride.trim());
    }

    if (verifiedMadmaxContext) {
      values.OMX_ROOT = verifiedMadmaxContext.root;
      values.OMX_STATE_ROOT = "";
      values.OMX_TEAM_STATE_ROOT = "";
      values.OMXBOX_ACTIVE = "1";
      values.OMX_SOURCE_CWD = verifiedMadmaxContext.sourceCwd;
      values.OMX_MADMAX_DETACHED_CONTEXT = verifiedMadmaxContext.context;
      values.OMX_RUNS_DIR = verifiedMadmaxContext.runsRoot;
    }
  }

  const verifiedTeam = options.verifiedTeamContext;
  if (verifiedTeam && !verifiedMadmaxContext) {
    values.OMX_ROOT = "";
    values.OMX_STATE_ROOT = "";
    values.OMXBOX_ACTIVE = "";
    values.OMX_SOURCE_CWD = "";
    values.OMX_MADMAX_DETACHED_CONTEXT = "";
    values.OMX_RUNS_DIR = "";
    values.OMX_TEAM_STATE_ROOT = verifiedTeam.stateRoot;
    values.OMX_TEAM_LEADER_CWD = verifiedTeam.leaderCwd;
    values.OMX_TEAM_WORKER = verifiedTeam.worker;
    values.OMX_TEAM_INTERNAL_WORKER = verifiedTeam.internalWorker;
  }

  return Object.freeze({
    values: Object.freeze(values),
    keys: DETACHED_LAUNCH_CONTROL_PLANE_KEYS,
  });
}

export const resolveDetachedLaunchControlPlane = buildDetachedLaunchControlPlane;

function detachedLaunchControlPlaneEnv(controlPlane: DetachedLaunchControlPlane): Record<string, string> {
  return Object.fromEntries(
    DETACHED_LAUNCH_CONTROL_PLANE_KEYS.map((key) => [key, controlPlane.values[key]]),
  );
}

function applyLaunchOwnedControlPlane(controlPlane: DetachedLaunchControlPlane): () => void {
  const previous = new Map<DetachedLaunchControlPlaneKey, string | undefined>();
  for (const key of DETACHED_LAUNCH_CONTROL_PLANE_KEYS) {
    previous.set(key, process.env[key]);
    const value = controlPlane.values[key];
    if (value === "") delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const key of DETACHED_LAUNCH_CONTROL_PLANE_KEYS) {
      const value = previous.get(key);
      if (typeof value === "string") process.env[key] = value;
      else delete process.env[key];
    }
  };
}

const SHELL_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DETACHED_SESSION_PANE_ENV_KEYS = new Set([
  "TERM",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TMUX",
  "TMUX_PANE",
  "COLUMNS",
  "LINES",
]);

function detachedSessionParentEnvironment(
  env: NodeJS.ProcessEnv,
  caseInsensitive = false,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of Object.keys(env).sort()) {
    if (
      !SHELL_ENV_NAME_PATTERN.test(key)
      || DETACHED_SESSION_PANE_ENV_KEYS.has(key)
      || isDetachedLaunchControlPlaneKey(key, caseInsensitive)
    ) continue;
    const value = env[key];
    if (typeof value === "string" && !value.includes("\0")) values[key] = value;
  }
  return values;
}

export function serializeDetachedSessionParentEnv(
  env: NodeJS.ProcessEnv,
): string {
  return `${Object.entries(detachedSessionParentEnvironment(env))
    .map(([key, value]) => `export ${key}=${quoteShellArg(value)}`)
    .join("\n")}\n`;
}

export function detachedSessionParentEnvFilePath(
  cwd: string,
  sessionId: string,
): string {
  const safeSessionId = sessionId.replace(/[^A-Za-z0-9_.-]/g, "_");
  return join(omxRoot(cwd), "runtime", "tmux-env", `${safeSessionId}.env`);
}

export function writeDetachedSessionParentEnvFile(
  cwd: string,
  sessionId: string,
  env: NodeJS.ProcessEnv,
): string {
  const filePath = detachedSessionParentEnvFilePath(cwd, sessionId);
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  writeFileSync(filePath, serializeDetachedSessionParentEnv(env), {
    encoding: "utf-8",
    mode: 0o600,
  });
  return filePath;
}

export function withTmuxExtendedKeys<T>(
  cwd: string,
  run: () => T,
  execFileSyncImpl: TmuxExecSync = (file, tmuxArgs) =>
    execFileSync(file, tmuxArgs, {
      encoding: "utf-8",
      ...(process.platform === "win32" ? { windowsHide: true } : {}),
    }) as string,
): T {
  const leaseHandle = acquireTmuxExtendedKeysLease(cwd, execFileSyncImpl);
  try {
    return run();
  } finally {
    if (leaseHandle) releaseTmuxExtendedKeysLease(cwd, leaseHandle, execFileSyncImpl);
  }
}

export function buildDetachedSessionBootstrapSteps(
  sessionName: string,
  cwd: string,
  codexCmd: string,
  hudCmd: string,
  workerLaunchArgs: string | null,
  codexHomeOverride?: string,
  notifyTempContractRaw?: string | null,
  nativeWindows = false,
  sessionId?: string,
  projectLocalCodexHomeForCleanup?: string,
  runtimeCodexHomeForCleanup?: string,
  omxRootOverride?: string,
  env: NodeJS.ProcessEnv = process.env,
  sqliteHomeOverride?: string,
  parentEnvFilePath?: string,
  inheritedWorkerModel?: string | null,
  releaseMarkerPath?: string,
  omxBin = process.argv[1],
  preLaunchOptions: DetachedLeaderPreLaunchOptions = {
    enableNotifyFallbackAuthority: false,
    worktreeDirty: false,
    shouldAttach: true,
  },
  controlPlane?: DetachedLaunchControlPlane,
  hudHeightLines: number = HUD_TMUX_HEIGHT_LINES,
): DetachedSessionTmuxStep[] {
  const hudHeight = Number.isFinite(hudHeightLines) && hudHeightLines > 0
    ? Math.floor(hudHeightLines)
    : HUD_TMUX_HEIGHT_LINES;
  const detachedLeaderCmd = nativeWindows
    ? buildDetachedWindowsLeaderCommand(
        cwd, sessionName, codexCmd, sessionId, codexHomeOverride,
        projectLocalCodexHomeForCleanup, runtimeCodexHomeForCleanup, env, releaseMarkerPath,
        preLaunchOptions, omxBin,
      )
    : buildDetachedSessionLeaderCommand(
        cwd, sessionName, codexCmd, sessionId, codexHomeOverride,
        projectLocalCodexHomeForCleanup, runtimeCodexHomeForCleanup, parentEnvFilePath,
        releaseMarkerPath, preLaunchOptions, omxBin,
      );
  const launchControlPlane = controlPlane ?? buildDetachedLaunchControlPlane({
    cwd,
    sessionId: sessionId ?? "",
    env,
    omxRootOverride,
  });
  const controlPlaneEnv = detachedLaunchControlPlaneEnv(launchControlPlane);
  const newSessionArgs: string[] = [
    "new-session",
    "-d",
    "-P",
    "-F",
    "#{pane_id}",
    "-s",
    sessionName,
    "-c",
    cwd,
    ...DETACHED_LAUNCH_CONTROL_PLANE_KEYS.flatMap((key) => ["-e", `${key}=${controlPlaneEnv[key]}`]),
    ...(workerLaunchArgs ? ["-e", `${TEAM_WORKER_LAUNCH_ARGS_ENV}=${workerLaunchArgs}`] : []),
    ...(codexHomeOverride ? ["-e", `CODEX_HOME=${codexHomeOverride}`] : []),
    ...(sqliteHomeOverride ? ["-e", `${CODEX_SQLITE_HOME_ENV}=${sqliteHomeOverride}`] : []),
    ...(notifyTempContractRaw
      ? ["-e", `${OMX_NOTIFY_TEMP_CONTRACT_ENV}=${notifyTempContractRaw}`]
      : []),
    ...(inheritedWorkerModel ? ["-e", `${TEAM_WORKER_INHERITED_MODEL_ENV}=${inheritedWorkerModel}`] : []),
    detachedLeaderCmd,
  ];
  const splitCaptureArgs: string[] = [
    "split-window",
    "-v",
    "-l",
    String(hudHeight),
    "-d",
    "-t",
    sessionName,
    "-c",
    cwd,
    "-P",
    "-F",
    "#{pane_id}",
    hudCmd,
  ];
  return [
    { name: "new-session", args: newSessionArgs },
    ...(sessionId
      ? [
          {
            name: "tag-session",
            args: ["set-option", "-t", sessionName, OMX_INSTANCE_OPTION, sessionId],
          },
        ]
      : []),
    { name: "split-and-capture-hud-pane", args: splitCaptureArgs },
  ];
}

async function readLaunchAppendInstructions(): Promise<string> {
  const appendixCandidates = [
    process.env[OMX_RALPH_APPEND_INSTRUCTIONS_FILE_ENV]?.trim(),
    process.env[OMX_AUTORESEARCH_APPEND_INSTRUCTIONS_FILE_ENV]?.trim(),
  ].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  if (appendixCandidates.length === 0) return "";
  const appendixPath = appendixCandidates[0];
  if (!existsSync(appendixPath)) {
    throw new Error(`launch instructions file not found: ${appendixPath}`);
  }
  const { readFile } = await import("fs/promises");
  return (await readFile(appendixPath, "utf-8")).trim();
}

export function shouldAttachDetachedTmuxSession(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.OMX_HERMES_MCP_BRIDGE !== "1";
}

function stripHermesMcpBridgeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { OMX_HERMES_MCP_BRIDGE: _bridge, ...rest } = env;
  return rest;
}

export function buildDetachedSessionFinalizeSteps(
  sessionName: string,
  hudPaneId: string | null,
  hookWindowIndex: string | null,
  enableMouse: boolean,
  nativeWindows = false,
  attachSession = true,
  leaderPaneId: string | null = null,
  hudHeightLines: number = HUD_TMUX_HEIGHT_LINES,
): DetachedSessionTmuxStep[] {
  const hudHeight = Number.isFinite(hudHeightLines) && hudHeightLines > 0
    ? Math.floor(hudHeightLines)
    : HUD_TMUX_HEIGHT_LINES;
  const steps: DetachedSessionTmuxStep[] = [];
  if (!nativeWindows && leaderPaneId) {
    steps.push({
      name: "register-detached-history-prune-hook",
      args: [
        "set-hook",
        "-t",
        sessionName,
        buildDetachedHistoryPruneHookSlot(sessionName, leaderPaneId),
        buildDetachedHistoryPruneHookCommand(leaderPaneId),
      ],
    });
  }

  if (!nativeWindows && hudPaneId && hookWindowIndex) {
    const hookTarget = buildResizeHookTarget(sessionName, hookWindowIndex);
    const hookName = buildResizeHookName(
      "launch",
      sessionName,
      hookWindowIndex,
      hudPaneId,
    );
    const clientAttachedHookName = buildClientAttachedReconcileHookName(
      "launch",
      sessionName,
      hookWindowIndex,
      hudPaneId,
    );
    steps.push({
      name: "register-resize-hook",
      args: buildRegisterResizeHookArgs(
        hookTarget,
        hookName,
        hudPaneId,
        hudHeight,
      ),
    });
    steps.push({
      name: "register-client-attached-reconcile",
      args: buildRegisterClientAttachedReconcileArgs(
        hookTarget,
        clientAttachedHookName,
        hudPaneId,
        hudHeight,
      ),
    });
    steps.push({
      name: "schedule-delayed-resize",
      args: buildScheduleDelayedHudResizeArgs(
        hudPaneId,
        undefined,
        hudHeight,
      ),
    });
    steps.push({
      name: "reconcile-hud-resize",
      args: buildReconcileHudResizeArgs(hudPaneId, hudHeight),
    });
  }

  if (enableMouse) {
    steps.push({
      name: "set-mouse",
      args: ["set-option", "-t", sessionName, "mouse", "on"],
    });
    steps.push({
      name: "sanitize-copy-mode-style",
      args: [],
    });
  }
  if (attachSession) {
    steps.push({
      name: "attach-session",
      args: ["attach-session", "-t", sessionName],
    });
  }
  return steps;
}

export function buildDetachedSessionRollbackSteps(
  sessionName: string,
  hookTarget: string | null,
  hookName: string | null,
  clientAttachedHookName: string | null,
): DetachedSessionTmuxStep[] {
  const steps: DetachedSessionTmuxStep[] = [];
  if (hookTarget && clientAttachedHookName) {
    steps.push({
      name: "unregister-client-attached-reconcile",
      args: buildUnregisterClientAttachedReconcileArgs(
        hookTarget,
        clientAttachedHookName,
      ),
    });
  }
  if (hookTarget && hookName) {
    steps.push({
      name: "unregister-resize-hook",
      args: buildUnregisterResizeHookArgs(hookTarget, hookName),
    });
  }
  steps.push({
    name: "kill-session",
    args: ["kill-session", "-t", sessionName],
  });
  return steps;
}

export function buildNotifyTempStartupMessages(
  contract: NotifyTempContract,
  hasValidProviders: boolean,
): { infoLines: string[]; warningLines: string[] } {
  const providers =
    contract.canonicalSelectors.length > 0
      ? contract.canonicalSelectors.join(",")
      : "none";
  const infoLines = [
    `notify temp: active | providers=${providers} | persistent-routing=bypassed`,
  ];
  const warningLines = [...contract.warnings];
  if (!hasValidProviders) {
    warningLines.push(
      "notify temp: no valid providers resolved; notifications skipped",
    );
  }
  return { infoLines, warningLines };
}

export function buildNotifyFallbackWatcherEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: {
    codexHomeOverride?: string;
    omxRootOverride?: string;
    enableAuthority?: boolean;
    sessionId?: string;
  } = {},
): NodeJS.ProcessEnv {
  const nextEnv = { ...env };
  delete nextEnv.TMUX;
  delete nextEnv.TMUX_PANE;
  return {
    ...nextEnv,
    ...(options.codexHomeOverride ? { CODEX_HOME: options.codexHomeOverride } : {}),
    ...(options.omxRootOverride ? { OMX_ROOT: options.omxRootOverride } : {}),
    ...(options.sessionId ? { OMX_SESSION_ID: options.sessionId } : {}),
    OMX_HUD_AUTHORITY: options.enableAuthority ? "1" : "0",
  };
}

export function shouldEnableNotifyFallbackWatcher(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const toggle = String(env.OMX_NOTIFY_FALLBACK ?? "").trim();
  if (platform === "win32") {
    return toggle === "1";
  }
  return toggle !== "0";
}

export async function cleanupLaunchOrphanedMcpProcesses(
  dependencies: CleanupDependencies = {},
): Promise<CleanupResult> {
  return cleanupOmxMcpProcesses([], {
    ...dependencies,
    selectCandidates: dependencies.selectCandidates ?? findLaunchSafeCleanupCandidates,
    writeLine: dependencies.writeLine ?? (() => {}),
  });
}

interface PostLaunchCleanupDependencies {
  cleanup?: () => Promise<CleanupResult>;
  writeInfo?: (line: string) => void;
  writeWarn?: (line: string) => void;
  writeError?: (line: string) => void;
}

interface PostLaunchModeCleanupDependencies {
  readdir?: typeof import("fs/promises").readdir;
  readFile?: typeof import("fs/promises").readFile;
  writeFile?: typeof import("fs/promises").writeFile;
  sleep?: (ms: number) => Promise<void>;
  writeRootState?: (
    stateDir: string,
    update: (currentRoot: SkillActiveStateLike | null) => SkillActiveStateLike | null,
  ) => Promise<void>;
  writeWarn?: (line: string) => void;
  now?: () => Date;
}

type PostLaunchModeStateReadResult =
  | { kind: "ok"; state: Record<string, unknown> }
  | { kind: "missing" | "recoverable" }
  | { kind: "malformed"; message: string };

const POST_LAUNCH_MODE_STATE_RETRY_DELAY_MS = 10;
const POST_LAUNCH_MODE_STATE_MAX_READ_ATTEMPTS = 2;

function isLikelyTransientModeStateParseFailure(raw: string, err: unknown): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;
  if (!(err instanceof SyntaxError)) return false;
  if (!trimmed.startsWith("{") || trimmed.endsWith("}")) return false;
  return (
    /Unexpected end of JSON input/.test(err.message) ||
    /Unterminated string in JSON/.test(err.message) ||
    /Expected double-quoted property name in JSON/.test(err.message) ||
    /Expected property name or '}' in JSON/.test(err.message) ||
    /Expected ':' after property name in JSON/.test(err.message) ||
    /Expected ',' or '}' after property value in JSON/.test(err.message)
  );
}

async function readPostLaunchModeStateFile(
  path: string,
  dependencies: Pick<PostLaunchModeCleanupDependencies, "readFile" | "sleep"> = {},
): Promise<PostLaunchModeStateReadResult> {
  const readFile =
    dependencies.readFile ?? (await import("fs/promises")).readFile;
  const sleep =
    dependencies.sleep
    ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 1; attempt <= POST_LAUNCH_MODE_STATE_MAX_READ_ATTEMPTS; attempt += 1) {
    try {
      const raw = await readFile(path, "utf-8");
      const trimmed = raw.trim();
      if (trimmed.length === 0) {
        if (attempt < POST_LAUNCH_MODE_STATE_MAX_READ_ATTEMPTS) {
          await sleep(POST_LAUNCH_MODE_STATE_RETRY_DELAY_MS);
          continue;
        }
        return { kind: "recoverable" };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch (err) {
        if (isLikelyTransientModeStateParseFailure(raw, err)) {
          if (attempt < POST_LAUNCH_MODE_STATE_MAX_READ_ATTEMPTS) {
            await sleep(POST_LAUNCH_MODE_STATE_RETRY_DELAY_MS);
            continue;
          }
          return { kind: "recoverable" };
        }
        return {
          kind: "malformed",
          message: err instanceof Error ? err.message : String(err),
        };
      }

      if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
        return { kind: "malformed", message: "mode state must be a JSON object" };
      }
      return { kind: "ok", state: parsed as Record<string, unknown> };
    } catch (err) {
      const error = err as NodeJS.ErrnoException;
      if (error?.code === "ENOENT") return { kind: "missing" };
      return {
        kind: "malformed",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { kind: "recoverable" };
}

function cleanPostLaunchString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isAutopilotReviewPendingPostLaunchState(state: Record<string, unknown> | null): boolean {
  if (!state || state.active !== true) return false;
  const mode = cleanPostLaunchString(state.mode).toLowerCase();
  if (mode && mode !== "autopilot") return false;
  const phase = cleanPostLaunchString(state.current_phase ?? state.currentPhase)
    .toLowerCase()
    .replace(/_/g, "-");
  if (phase === "code-review" || phase === "review" || phase === "reviewing" || phase === "review-pending") {
    return true;
  }
  const nestedState = state.state && typeof state.state === "object"
    ? state.state as Record<string, unknown>
    : {};
  return state.review_pending === true
    || state.reviewPending === true
    || nestedState.review_pending === true
    || nestedState.reviewPending === true;
}

function postLaunchUniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

async function scrubPostLaunchRootSkillActiveForSession(
  stateDir: string,
  sessionId: string,
  nowIso: string,
  writeRootStateFn: (
    stateDir: string,
    update: (currentRoot: SkillActiveStateLike | null) => SkillActiveStateLike | null,
  ) => Promise<void>,
): Promise<void> {
  const normalizedSessionId = cleanPostLaunchString(sessionId);
  if (!normalizedSessionId) return;

  await writeRootStateFn(stateDir, (rootState) => {
    if (!rootState) return null;
    const rootSessionIds = postLaunchUniqueStrings([
      cleanPostLaunchString(rootState.session_id),
      cleanPostLaunchString(extractSessionIdFromInitializedStatePath(rootState.initialized_state_path)),
    ]);
    const rootBelongsToSession = rootSessionIds.includes(normalizedSessionId);
    const entries = listActiveSkills(rootState);
    const keptEntries = entries.filter((entry) => {
      const entrySessionId = cleanPostLaunchString(entry.session_id);
      if (entrySessionId) return entrySessionId !== normalizedSessionId;
      return !rootBelongsToSession;
    });

    if (keptEntries.length === entries.length && rootState.active !== true) return null;
    if (keptEntries.length === entries.length && !rootBelongsToSession) return null;

    return {
      ...rootState,
      active: keptEntries.length > 0,
      skill: keptEntries[0]?.skill ?? (keptEntries.length > 0 ? cleanPostLaunchString(rootState.skill) : ""),
      phase: keptEntries[0]?.phase ?? (keptEntries.length > 0 ? cleanPostLaunchString(rootState.phase) : "complete"),
      updated_at: nowIso,
      active_skills: keptEntries,
      post_launch_reconciled_at: nowIso,
      post_launch_reconciliation_reason: "terminal_session_cleanup",
    };
  });
}

function buildRecoveredPostLaunchModeState(
  mode: string,
  completedAt: string,
): Record<string, unknown> {
  return {
    active: false,
    mode,
    current_phase: "cancelled",
    completed_at: completedAt,
    last_turn_at: completedAt,
  };
}

function buildRecoveredPostLaunchSkillActiveState(
  completedAt: string,
): Record<string, unknown> {
  return {
    version: 1,
    active: false,
    skill: "",
    phase: "complete",
    updated_at: completedAt,
    active_skills: [],
  };
}

function markRalphCompletionAuditBlockedForPostLaunch(
  state: Record<string, unknown>,
  cwd: string,
  nowIso: string,
): boolean {
  if (!isRalphCompletePhase(state.current_phase ?? state.currentPhase)) return false;
  const audit = evaluateRalphCompletionAuditEvidence(state, cwd);
  if (audit.complete) return false;
  state.active = false;
  state.current_phase = "cancelled";
  state.completed_at = nowIso;
  state.last_turn_at = nowIso;
  state.interrupted_at = nowIso;
  state.stop_reason = `missing_completion_audit:${audit.reason}`;
  state.completion_audit_gate = "blocked";
  state.completion_audit_missing_reason = audit.reason;
  state.completion_audit_blocked_at = nowIso;
  return true;
}

export async function cleanupPostLaunchModeStateFiles(
  cwd: string,
  sessionId: string,
  dependencies: PostLaunchModeCleanupDependencies = {},
): Promise<void> {
  const readdir =
    dependencies.readdir ?? (await import("fs/promises")).readdir;
  const writeFile =
    dependencies.writeFile ?? (await import("fs/promises")).writeFile;
  const writeWarn = dependencies.writeWarn ?? console.warn;
  const now = dependencies.now ?? (() => new Date());
  const scopedDirs = sessionId
    ? [getStateDir(cwd, sessionId)]
    : [getBaseStateDir(cwd)];
  const rootStateDir = getBaseStateDir(cwd);
  const writeRootState = dependencies.writeRootState ?? ((stateDir: string, update: (currentRoot: SkillActiveStateLike | null) => SkillActiveStateLike | null) => (
    updateRootSkillActiveStateForStateDir(stateDir, update)
  ));
  const writeModeState = async (stateDir: string, mode: string, path: string, state: Record<string, unknown>): Promise<void> => {
    if (stateDir === rootStateDir && mode === SKILL_ACTIVE_STATE_MODE) {
      await writeRootState(stateDir, () => state);
      return;
    }
    await writeFile(path, JSON.stringify(state, null, 2));
  };
  let preserveSkillActiveForReviewPendingAutopilot = false;

  for (const stateDir of scopedDirs) {
    const files = await readdir(stateDir).catch(() => [] as string[]);
    const autopilotPath = join(stateDir, "autopilot-state.json");
    const autopilotPrecheck = files.includes("autopilot-state.json")
      ? await readPostLaunchModeStateFile(autopilotPath, dependencies)
      : null;
    const preserveReviewPendingAutopilot = autopilotPrecheck?.kind === "ok"
      && isAutopilotReviewPendingPostLaunchState(autopilotPrecheck.state);
    preserveSkillActiveForReviewPendingAutopilot ||= preserveReviewPendingAutopilot;

    for (const file of files) {
      if (!isModeStateFilename(file)) continue;
      const path = join(stateDir, file);
      const mode = file.slice(0, -"-state.json".length);
      const result = await readPostLaunchModeStateFile(path, dependencies);
      if (result.kind !== "ok") {
        if (result.kind === "recoverable") {
          try {
            const completedAt = now().toISOString();
            const recoveredState = mode === SKILL_ACTIVE_STATE_MODE
              ? buildRecoveredPostLaunchSkillActiveState(completedAt)
              : buildRecoveredPostLaunchModeState(mode, completedAt);
            await writeModeState(stateDir, mode, path, recoveredState);
            if (isTrackedWorkflowMode(mode)) {
              await syncCanonicalSkillStateForMode({
                cwd,
                baseStateDir: rootStateDir,
                mode,
                active: false,
                currentPhase: "cancelled",
                sessionId: stateDir === getStateDir(cwd, sessionId) ? sessionId : undefined,
                nowIso: completedAt,
                source: "postLaunchCleanup",
              });
            }
          } catch (err) {
            writeWarn(
              `[omx] postLaunch: failed to recover mode state ${path}: ${err instanceof Error ? err.message : err}`,
            );
          }
        } else if (result.kind === "malformed") {
          writeWarn(
            `[omx] postLaunch: skipped malformed mode state ${path}: ${result.message}`,
          );
        }
        continue;
      }
      const skillStateStillVisible = mode === SKILL_ACTIVE_STATE_MODE
        && Array.isArray(result.state.active_skills)
        && result.state.active_skills.length > 0;
      if (result.state.active !== true && !skillStateStillVisible) {
        const completedAt = now().toISOString();
        const normalized = mode === SKILL_ACTIVE_STATE_MODE
          ? { state: result.state, changed: false }
          : normalizeTerminalWorkflowState(result.state, { mode, nowIso: completedAt });
        if (normalized.changed) {
          result.state = normalized.state;
          await writeModeState(stateDir, mode, path, result.state);
        }
        if (mode === "ralph") {
          const completedAt = now().toISOString();
          if (markRalphCompletionAuditBlockedForPostLaunch(result.state, cwd, completedAt)) {
            await writeModeState(stateDir, mode, path, result.state);
            await syncCanonicalSkillStateForMode({
              cwd,
              baseStateDir: rootStateDir,
              mode,
              active: false,
              currentPhase: "cancelled",
              sessionId: stateDir === getStateDir(cwd, sessionId) ? sessionId : undefined,
              nowIso: completedAt,
              source: "postLaunchCleanup",
            });
          }
        }
        continue;
      }
      if (
        preserveReviewPendingAutopilot
        && (mode === "autopilot" || mode === SKILL_ACTIVE_STATE_MODE)
      ) {
        continue;
      }

      try {
        const completedAt = now().toISOString();
        if (mode === SKILL_ACTIVE_STATE_MODE) {
          result.state.active = false;
          result.state.phase = "complete";
          result.state.updated_at = completedAt;
          result.state.active_skills = [];
          await writeModeState(stateDir, mode, path, result.state);
          continue;
        }
        result.state.active = false;
        result.state.current_phase = "cancelled";
        result.state.completed_at = completedAt;
        result.state = normalizeTerminalWorkflowState(result.state, { mode, nowIso: completedAt }).state;
        if (mode === "ralph") {
          result.state.interrupted_at = completedAt;
          result.state.stop_reason = cleanPostLaunchString(result.state.stop_reason) || "session_exit";
        }
        await writeModeState(stateDir, mode, path, result.state);
        if (isTrackedWorkflowMode(mode)) {
          await syncCanonicalSkillStateForMode({
            cwd,
            baseStateDir: rootStateDir,
            mode,
            active: false,
            currentPhase: "cancelled",
            sessionId: stateDir === getStateDir(cwd, sessionId) ? sessionId : undefined,
            nowIso: completedAt,
            source: "postLaunchCleanup",
          });
        }
      } catch (err) {
        writeWarn(
          `[omx] postLaunch: failed to update mode state ${path}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }
  }

  if (sessionId) {
    try {
      if (!preserveSkillActiveForReviewPendingAutopilot) {
        await scrubPostLaunchRootSkillActiveForSession(
          rootStateDir,
          sessionId,
          now().toISOString(),
          writeRootState,
        );
      }
    } catch (err) {
      writeWarn(
        `[omx] postLaunch: failed to reconcile root skill-active state: ${err instanceof Error ? err.message : err}`,
      );
    }
  }
}

export async function reapPostLaunchOrphanedMcpProcesses(
  dependencies: PostLaunchCleanupDependencies = {},
): Promise<void> {
  const cleanup = dependencies.cleanup ?? cleanupLaunchOrphanedMcpProcesses;
  const writeInfo = dependencies.writeInfo ?? console.log;
  const writeWarn = dependencies.writeWarn ?? console.warn;
  const writeError =
    dependencies.writeError ?? ((line: string) => process.stderr.write(line));

  try {
    const result = await cleanup();
    if (result.terminatedCount > 0) {
      writeInfo(
        `[omx] postLaunch: reaped ${result.terminatedCount} orphaned OMX MCP process(es).`,
      );
    }
    if (result.failedPids.length > 0) {
      writeWarn(
        `[omx] postLaunch: failed to reap ${result.failedPids.length} orphaned OMX MCP process(es); continuing cleanup.`,
      );
    }
  } catch (err) {
    writeError(`[cli/index] postLaunch MCP cleanup failed: ${err}\n`);
  }
}

/**
 * preLaunch: Prepare environment before Codex starts.
 * 1. Best-effort launch-safe orphan cleanup for detached OMX MCP processes
 * 2. Establish the canonical session pointer
 * 3. Generate session-scoped launch artifacts and start best-effort helpers
 *
 * Automatic broad stale-session cleanup remains disabled here. Only detached
 * OMX MCP processes without a live Codex ancestor are reaped so new launches
 * do not accumulate stale processes from prior crashed/closed sessions.
 */

export type DegradedSetupOperation =
  | "orphan-reaping"
  | "notify-watcher"
  | "derived-watcher"
  | "notification"
  | "native-lifecycle-event";
export type MandatorySetupOperation = "launch-context" | "session-instructions" | "session-metrics";
export type CompletionResult =
  | { kind: "success"; establishmentCleanup?: EstablishmentCleanupEvidence }
  | { kind: "degraded-success"; operations: readonly DegradedSetupOperation[]; establishmentCleanup?: EstablishmentCleanupEvidence }
  | { kind: "failure"; operation: MandatorySetupOperation; error: unknown; establishmentCleanup?: EstablishmentCleanupEvidence };
export interface PreLaunchResult {
  readonly binding: LaunchSessionBinding;
  readonly completion: CompletionResult;
}

interface EstablishedPreLaunchBinding {
  readonly binding: LaunchSessionBinding;
  readonly cleanup: EstablishmentCleanupEvidence;
}

async function establishPreLaunchBinding(
  cwd: string,
  sessionId: string,
  metadata: { tmuxSessionName?: string; tmuxPaneId?: string } = {},
): Promise<EstablishedPreLaunchBinding> {
  const pointerOptions = await resolvePreLaunchSessionPointerOptions();
  const established = await establishLaunchSessionBinding(cwd, sessionId, { ...pointerOptions, ...metadata });
  if (established.kind === "committed-released") return { binding: established.binding, cleanup: established.cleanup };
  const error = established.kind === "precommit-aborted" ? established.abort : established.error;
  Object.assign(error, { establishmentCleanup: established.cleanup });
  throw error;
}

async function failPreLaunchSetup(binding: LaunchSessionBinding): Promise<void> {
  const failures: unknown[] = [];
  try {
    await finalizeBoundOnce(binding, "setup-failure");
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      const close = await closeLaunchSessionBindingOnce(binding);
      if (close.status === "failed") failures.push(close.error ?? new Error("bound session close failed"));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, "preLaunch setup finalization failed");
}

async function completePreLaunchSetup(
  cwd: string,
  sessionId: string,
  binding: LaunchSessionBinding,
  notifyTempContract: NotifyTempContract | undefined,
  codexHomeOverride: string | undefined,
  enableNotifyFallbackAuthority: boolean,
  worktreeDirty: boolean,
): Promise<CompletionResult> {
  const degraded: DegradedSetupOperation[] = [];
  try {
    const cleanup = await cleanupLaunchOrphanedMcpProcesses();
    if (cleanup.terminatedCount > 0) console.log(`[omx] Reaped ${cleanup.terminatedCount} orphaned OMX MCP process(es) before launch.`);
    if (cleanup.failedPids.length > 0) console.warn(`[omx] Failed to reap ${cleanup.failedPids.length} orphaned OMX MCP process(es); continuing launch.`);
  } catch (error) {
    degraded.push("orphan-reaping");
    logCliOperationFailure(error);
  }
  let launchAppendix: string;
  try {
    launchAppendix = await readLaunchAppendInstructions();
  } catch (error) {
    return { kind: "failure", operation: "launch-context", error };
  }
  try {
    await writeSessionLaunchContext(cwd, sessionId, {
      version: 1,
      ...(launchAppendix.trim() ? { launchAppendix } : {}),
      ...(worktreeDirty ? { dirtyWorktree: true } : {}),
    });
  } catch (error) {
    return { kind: "failure", operation: "launch-context", error };
  }
  try {
    await resetSessionMetrics(cwd, sessionId);
    tagCurrentTmuxSessionWithInstance(sessionId);
  } catch (error) {
    return { kind: "failure", operation: "session-metrics", error };
  }

  const watchers: LaunchWatchers = {};
  launchWatchers.set(binding, watchers);
  try {
    watchers.notify = await startNotifyFallbackWatcher(cwd, binding, {
      codexHomeOverride, enableAuthority: enableNotifyFallbackAuthority, sessionId,
    });
  }
  catch (error) { degraded.push("notify-watcher"); logCliOperationFailure(error); }
  try { watchers.derived = await startHookDerivedWatcher(cwd, binding); }
  catch (error) { degraded.push("derived-watcher"); logCliOperationFailure(error); }
  try {
    if (notifyTempContract?.active) {
      process.env[OMX_NOTIFY_TEMP_CONTRACT_ENV] = serializeNotifyTempContract(notifyTempContract);
      const { getNotificationConfig } = await import("../notifications/config.js");
      const startup = buildNotifyTempStartupMessages(notifyTempContract, Boolean(getNotificationConfig()?.enabled));
      for (const info of startup.infoLines) console.log(`[omx] ${info}`);
      for (const warning of startup.warningLines) console.warn(`[omx] ${warning}`);
    } else delete process.env[OMX_NOTIFY_TEMP_CONTRACT_ENV];
    const { notifyLifecycle } = await import("../notifications/index.js");
    await notifyLifecycle("session-start", { sessionId, projectPath: cwd, projectName: basename(cwd) });
  } catch (error) { degraded.push("notification"); logCliOperationFailure(error); }
  try {
    await emitNativeHookEvent(cwd, "session-start", { session_id: sessionId, context: buildNativeHookBaseContext(cwd, sessionId, "started", { project_path: cwd, project_name: basename(cwd), status: "started" }) });
  } catch (error) { degraded.push("native-lifecycle-event"); logCliOperationFailure(error); }
  return degraded.length === 0 ? { kind: "success" } : { kind: "degraded-success", operations: degraded };
}

export async function preLaunch(
  cwd: string,
  sessionId: string,
  notifyTempContract?: NotifyTempContract,
  codexHomeOverride?: string,
  enableNotifyFallbackAuthority: boolean = false,
  worktreeDirty: boolean = false,
): Promise<PreLaunchResult> {
  const established = await establishPreLaunchBinding(cwd, sessionId);
  const completion = {
    ...await completePreLaunchSetup(cwd, sessionId, established.binding, notifyTempContract, codexHomeOverride, enableNotifyFallbackAuthority, worktreeDirty),
    establishmentCleanup: established.cleanup,
  } satisfies CompletionResult;
  if (completion.kind === "failure") {
    try { await failPreLaunchSetup(established.binding); }
    catch (cleanupError) { throw new AggregateError([completion.error, cleanupError], `preLaunch ${completion.operation} failed`); }
    throw completion.error;
  }
  return { binding: established.binding, completion };
}

/**
 * runCodex: Launch Codex CLI (blocks until exit).
 * All 3 paths (new tmux, existing tmux, no tmux) block via execSync/execFileSync.
 */
async function runCodex(
  cwd: string,
  args: string[],
  sessionId: string,
  workerDefaultModel: string | undefined,
  codexHomeOverride: string | undefined,
  sqliteHomeOverride: string | undefined,
  notifyTempContractRaw: string | null,
  preLaunchOptions: {
    notifyTempContract: NotifyTempContract;
    enableNotifyFallbackAuthority: boolean;
    worktreeDirty: boolean;
  },
  launchPolicy: CodexLaunchPolicy = "direct",
  detachedPreflight?: DetachedPreflightAvailable,
  projectLocalCodexHomeForCleanup?: string,
  runtimeCodexHomeForCleanup?: string,
  runtimeContext?: MadmaxWorktreeRuntimeContext,
  verifiedMadmaxContext?: VerifiedMadmaxDetachedContext,
  launchControlPlane?: DetachedLaunchControlPlane,
): Promise<{ postLaunchHandledExternally: boolean }> {
  void preLaunchOptions;
  const launchArgs = args;
  const nativeWindows = isNativeWindows();
  const omxBin = resolveOmxCliEntryPath({ argv1: process.argv[1], cwd, env: process.env });
  if (!omxBin) {
    throw new Error("Unable to resolve OMX launcher path for tmux HUD bootstrap");
  }
  const runtimeEnvOverlay = buildMadmaxWorktreeRuntimeEnvOverlay(runtimeContext);
  let verifiedTeamContext: VerifiedDetachedTeamContext | undefined;
  if (launchPolicy === "detached-tmux") {
    try {
      verifiedTeamContext = await resolveVerifiedDetachedTeamContext(cwd, process.env);
    } catch {
      verifiedTeamContext = undefined;
    }
  }
  const verifiedMadmaxContextForLaunch = verifiedMadmaxContext ?? (
    runtimeContext?.madmaxDetachedContext
      ? {
          root: runtimeContext.omxRoot,
          sourceCwd: runtimeContext.sourceCwd,
          context: runtimeContext.madmaxDetachedContext,
          runsRoot: resolveMadmaxRunsRoot(process.env),
        }
      : resolveVerifiedMadmaxDetachedContext(cwd, launchArgs, process.env)
  );
  const detachedControlPlane = launchPolicy === "detached-tmux"
    ? buildDetachedLaunchControlPlane({
        cwd,
        sessionId,
        env: process.env,
        omxRootOverride: runtimeContext?.omxRoot ?? resolveOmxRootForLaunch(cwd, process.env),
        runtimeContext,
        verifiedMadmaxContext: verifiedMadmaxContextForLaunch,
        verifiedTeamContext,
      })
    : undefined;
  const launchOwnedControlPlane = detachedControlPlane ?? launchControlPlane;
  const launchOwnedControlPlaneEnv = launchOwnedControlPlane
    ? detachedLaunchControlPlaneEnv(launchOwnedControlPlane)
    : {};
  const detachedSelectedStateEnv = detachedControlPlane
    ? { ...process.env, ...detachedLaunchControlPlaneEnv(detachedControlPlane) }
    : undefined;
  const omxRootOverride = runtimeContext?.omxRoot ?? resolveOmxRootForLaunch(cwd, process.env);
  const selectedOmxRootOverride = launchOwnedControlPlane
    ? launchOwnedControlPlane.values.OMX_ROOT || undefined
    : omxRootOverride;
  const currentPaneId = process.env.TMUX_PANE;
  const hudRuntimeRoot: HudRuntimeRootForLaunch = runtimeContext
    ? { omxRoot: runtimeContext.omxRoot }
    : resolveHudRuntimeRootForLaunch(cwd, process.env);
  const hudRuntimeEnv = launchOwnedControlPlane
    ? Object.fromEntries(Object.entries(launchOwnedControlPlaneEnv))
    : {
        ...buildHudRuntimeEnv({
          sessionId,
          leaderPaneId: currentPaneId,
          ...hudRuntimeRoot,
        }).env,
        ...runtimeEnvOverlay,
      };
  const hudCmd = buildDetachedHudWatchCommand(hudRuntimeEnv, omxBin, undefined, nativeWindows);
  const inheritLeaderFlags = process.env[TEAM_INHERIT_LEADER_FLAGS_ENV] !== "0";
  const inheritedWorkerLaunchArgs = inheritLeaderFlags
    ? collectInheritableTeamWorkerArgsShared(launchArgs)
    : [];
  const inheritedWorkerModel = parseTeamWorkerLaunchArgs(inheritedWorkerLaunchArgs).modelOverride ?? undefined;
  const workerLaunchArgs = resolveTeamWorkerLaunchArgsEnv(
    process.env[TEAM_WORKER_LAUNCH_ARGS_ENV],
    launchArgs,
    inheritLeaderFlags,
    workerDefaultModel,
  );
  const codexBaseEnv = prependOmxRuntimeCommandShimToEnv(
    cwd,
    {
      ...stripHermesMcpBridgeEnv(process.env),
      ...(codexHomeOverride ? { CODEX_HOME: codexHomeOverride } : {}),
      ...(sqliteHomeOverride ? { [CODEX_SQLITE_HOME_ENV]: sqliteHomeOverride } : {}),
      ...(!launchOwnedControlPlane && omxRootOverride ? { OMX_ROOT: omxRootOverride } : {}),
      ...runtimeEnvOverlay,
      ...launchOwnedControlPlaneEnv,
      OMX_EFFECTIVE_CWD: resolve(
        cwd,
        extractCodexDirectoryOverride(launchArgs) ?? '.',
      ),
    },
    omxBin,
  );
  // Correlates plugin hook routing only; it is not an authority token.
  const pluginHookRoutingLaunchId = randomUUID();
  const codexEnvWithSession = {
    ...codexBaseEnv,
    OMX_CODEX_LAUNCH_ID: pluginHookRoutingLaunchId,
    ...buildHudRuntimeEnv({ sessionId }, "leader").env,
    ...launchOwnedControlPlaneEnv,
  };
  const codexEnv = workerLaunchArgs
    ? {
        ...codexEnvWithSession,
        [TEAM_WORKER_LAUNCH_ARGS_ENV]: workerLaunchArgs,
        ...(inheritedWorkerModel ? { [TEAM_WORKER_INHERITED_MODEL_ENV]: inheritedWorkerModel } : {}),
      }
    : codexEnvWithSession;
  const codexEnvWithNotify = notifyTempContractRaw
    ? { ...codexEnv, [OMX_NOTIFY_TEMP_CONTRACT_ENV]: notifyTempContractRaw }
    : codexEnv;
  const runtimeHookEnv = launchOwnedControlPlane
    ? { ...process.env, ...runtimeEnvOverlay, ...launchOwnedControlPlaneEnv }
    : { ...process.env, ...runtimeEnvOverlay };


  if (isCodexVersionRequest(launchArgs)) {
    runCodexBlocking(cwd, launchArgs, codexEnvWithNotify);
    return { postLaunchHandledExternally: false };
  }

  const resolveLaunchHudHeight = async (
    hudPane?: string | null,
    leaderPaneId: string | undefined = currentPaneId,
  ): Promise<number> => {
    const layout = await readHudLayoutProjection(cwd).catch(() => ({
      ultragoalActive: false,
      teamWorkerCount: 0,
      nativeAgentCount: 0,
    }));
    const requestedHeight = (layout.ultragoalActive ? HUD_TMUX_ULTRAGOAL_HEIGHT_LINES : HUD_TMUX_HEIGHT_LINES)
      + layout.teamWorkerCount
      + (layout.nativeAgentCount ?? 0);
    let panes = leaderPaneId ? listCurrentWindowPanes(undefined, leaderPaneId) : [];
    const observedLeader = leaderPaneId ? panes.find((pane) => pane.paneId === leaderPaneId) : undefined;
    // Detached launch resolves height before the session exists, then again from
    // the created leader pane. Fall back to a direct size probe when the pane
    // snapshot cannot provide geometry, so active rosters are not clamped to 3.
    if (leaderPaneId && (!observedLeader || observedLeader.windowHeight === undefined)) {
      const windowSize = readCurrentWindowSize(undefined, leaderPaneId);
      if (windowSize.height !== null) {
        const fallbackLeader = {
          ...(observedLeader ?? {}),
          paneId: leaderPaneId,
          currentCommand: observedLeader?.currentCommand ?? "",
          startCommand: observedLeader?.startCommand ?? "",
          windowHeight: windowSize.height,
        };
        panes = [...panes.filter((pane) => pane.paneId !== leaderPaneId), fallbackLeader];
      }
    }
    return boundHudHeight(requestedHeight, panes, leaderPaneId, hudPane ?? undefined);
  };

  if (launchPolicy === "inside-tmux") {
    // Already in tmux: launch codex in current pane, HUD in bottom split
    const currentWindowPanes = currentPaneId ? listCurrentWindowPanes(undefined, currentPaneId) : [];
    const killHudPane = (paneId: string): boolean => {
      try {
        return killSharedTmuxPane(paneId);
      } catch (err) {
        logCliOperationFailure(err);
        return false;
      }
    };
    const { reaped: reapedDeadHudPaneIds } = reapDeadHudPanes(currentWindowPanes, {
      killPane: killHudPane,
    });
    const liveWindowPanes = reapedDeadHudPaneIds.length > 0
      ? currentWindowPanes.filter((pane) => !reapedDeadHudPaneIds.includes(pane.paneId))
      : currentWindowPanes;
    if (currentPaneId) {
      reapStaleCurrentLeaderHudPanes(liveWindowPanes, {
        sessionIds: sessionId ? [sessionId] : [],
        currentPaneId,
        killPane: killHudPane,
      });
    }

    const staleHudPaneIds = currentPaneId
      ? listHudWatchPaneIdsInCurrentWindow(currentPaneId, { sessionId, leaderPaneId: currentPaneId })
      : [];

    let hudPaneId: string | null = null;
    const [keeperHudPaneId, ...duplicateHudPaneIds] = staleHudPaneIds;
    for (const paneId of duplicateHudPaneIds) {
      killTmuxPane(paneId);
    }

    if (keeperHudPaneId) {
      hudPaneId = keeperHudPaneId;
      try {
        const desiredHeight = await resolveLaunchHudHeight(hudPaneId);
        resizeTmuxPane(hudPaneId, desiredHeight);
        registerInsideTmuxHudResizeHook({
          hudPaneId,
          currentPaneId,
          cwd,
          sessionId,
          omxRootOverride: selectedOmxRootOverride,
          baseEnv: runtimeHookEnv,
          heightLines: desiredHeight,
        });
      } catch (err) {
        logCliOperationFailure(err);
      }
    } else if (
      isExistingTmuxWindowTooCrampedForLaunchHud(
        readCurrentWindowSize(undefined, currentPaneId).height,
      )
    ) {
      // Existing tmux window is height-constrained: forcing a launch-time HUD
      // split here would steal rows from the Codex TUI and make the
      // transcript/input area unreadable. Skip the split at launch; the
      // prompt-submit reconcile path can add the HUD later when there is room.
      // (closes #2754)
      hudPaneId = null;
    } else {
      try {
        const desiredHeight = await resolveLaunchHudHeight();
        hudPaneId = createHudWatchPane(cwd, hudCmd, {
          heightLines: desiredHeight,
          targetPaneId: currentPaneId,
        });
        registerInsideTmuxHudResizeHook({
          hudPaneId,
          currentPaneId,
          cwd,
          sessionId,
          omxRootOverride: selectedOmxRootOverride,
          baseEnv: runtimeHookEnv,
          heightLines: desiredHeight,
        });
      } catch (err) {
        logCliOperationFailure(err);
        // HUD split failed, continue without it
      }
    }

    // Enable mouse scrolling at session start so scroll works before team
    // expansion. Previously this was only called from createTeamSession().
    // Opt-out: set OMX_MOUSE=0. (closes #128)
    if (process.env.OMX_MOUSE !== "0") {
      try {
        const tmuxPaneTarget = process.env.TMUX_PANE;
        const displayArgs = tmuxPaneTarget
          ? ["display-message", "-p", "-t", tmuxPaneTarget, "#S"]
          : ["display-message", "-p", "#S"];
        const tmuxSession = execTmuxFileSync(displayArgs, {
          encoding: "utf-8",
        }).trim();
        if (tmuxSession) enableMouseScrolling(tmuxSession);
      } catch (err) {
        logCliOperationFailure(err);
        // Non-fatal: mouse scrolling is a convenience feature
      }
    }

    const activePaneId = process.env.TMUX_PANE?.trim();
    if (activePaneId) {
      try {
        execTmuxFileSync(["display-message", "-p", "-t", activePaneId, "#S"], {
          encoding: "utf-8",
        });
      } catch {}
    }

    try {
      withTmuxExtendedKeys(cwd, () => {
        runCodexBlocking(cwd, launchArgs, codexEnvWithNotify);
      });
    } finally {
      if (currentPaneId) {
        unregisterHudResizeHook(currentPaneId);
      }
      const cleanupPaneIds = buildHudPaneCleanupTargets(
        listHudWatchPaneIdsInCurrentWindow(currentPaneId, { sessionId, leaderPaneId: currentPaneId }),
        hudPaneId,
        currentPaneId,
      );
      for (const paneId of cleanupPaneIds) {
        killTmuxPane(paneId);
      }
    }
    return { postLaunchHandledExternally: false };
  } else if (launchPolicy === "direct") {
    // Detached HUD sessions require tmux. Skip the bootstrap entirely when the
    // binary is unavailable so direct launches do not emit noisy ENOENT logs.
    if (shouldEmitJetBrainsScrollDiagnostic(launchArgs, process.env)) {
      emitJetBrainsScrollDiagnostic();
    }
    runCodexBlocking(cwd, launchArgs, codexEnvWithNotify);
    return { postLaunchHandledExternally: false };
  } else {
    if (!detachedPreflight) {
      throw new DetachedLaunchSafetyError("establishment", new Error("detached launch requires a frozen available preflight"), { transitions: ["D0"], rollback: { attempted: [], failures: [] } });
    }
    const codexCmd = buildTmuxPaneCommand("codex", launchArgs);
    const detachedWindowsCodexCmd = nativeWindows
      ? buildWindowsDetachedChildCommand("codex", launchArgs)
      : null;
    const sessionName = buildDetachedTmuxSessionName(cwd, sessionId);
    const contextKey = detachedControlPlane?.values.OMX_MADMAX_DETACHED_CONTEXT.trim() || undefined;
    const runsRoot = detachedControlPlane?.values.OMX_RUNS_DIR || resolveMadmaxRunsRoot(process.env);
    const detachedLaunchNonce = randomUUID();
    const releaseMarkerPath = join(
      omxRoot(cwd),
      "runtime",
      "detached-release",
      `${sessionId}.${detachedLaunchNonce}.release`,
    );
    let detachedParentEnvFilePath: string | undefined;
    let detachedLeaderPaneId: string | null = null;
    let detachedLeaderAuthority: DetachedLeaderAuthority | null = null;
    let detachedHudAuthority: DetachedHudAuthority | null = null;
    let detachedLeaderPid: number | null = null;
    let rollbackFromPreReportAuthority = false;
    let rollbackFromAuthenticatedFailure = false;

    let attachStep: DetachedSessionTmuxStep | null = null;

    const launchDetachedSession = async (): Promise<{ postLaunchHandledExternally: boolean }> => {
      let createdSession = false;
      let detachedLeaderOwnerTagInstalled = false;
      const bootstrapLeader = async (): Promise<void> => {
        if (!nativeWindows) detachedParentEnvFilePath = writeDetachedSessionParentEnvFile(cwd, sessionId, codexEnvWithNotify);
        let hudHeightLines = await resolveLaunchHudHeight();
        const bootstrapSteps = buildDetachedSessionBootstrapSteps(
          sessionName, cwd, nativeWindows && detachedWindowsCodexCmd ? detachedWindowsCodexCmd : codexCmd,
          hudCmd, workerLaunchArgs, codexHomeOverride, notifyTempContractRaw, nativeWindows, sessionId,
          projectLocalCodexHomeForCleanup, runtimeCodexHomeForCleanup, omxRootOverride, codexEnvWithNotify,
          sqliteHomeOverride, detachedParentEnvFilePath, inheritedWorkerModel, releaseMarkerPath,
          omxBin,
          {
            ...(preLaunchOptions.notifyTempContract.active ? { notifyTempContract: preLaunchOptions.notifyTempContract } : {}),
            enableNotifyFallbackAuthority: preLaunchOptions.enableNotifyFallbackAuthority,
            worktreeDirty: preLaunchOptions.worktreeDirty,
            shouldAttach: detachedPreflight.shouldAttach,
          },
          detachedControlPlane,
          hudHeightLines,
        );
        for (const step of bootstrapSteps) {
          try {
            if (step.name === "new-session") {
              const output = execTmuxFileSync(step.args, { stdio: "pipe", encoding: "utf-8" });
              createdSession = true;
              const leaderPaneId = parsePaneIdFromTmuxOutput(output || "");
              if (!leaderPaneId) throw new Error("detached session did not report a leader pane id");
              detachedLeaderPaneId = leaderPaneId;
              detachedLeaderAuthority = captureDetachedLeaderAuthority(leaderPaneId, sessionName, sessionId);
              continue;
            }
            const authority = detachedLeaderAuthority;
            if (!authority) throw new Error("detached leader authority missing before tmux mutation");
            if (step.name === "tag-session") {
              runDetachedLeaderTagMutation(authority, sessionId);
              detachedLeaderOwnerTagInstalled = true;
              // tmux can acknowledge the session tag before the first owner-format
              // evaluation sees it. Retrying this idempotent first owner-guarded
              // mutation once gives the server a command boundary without relaxing
              // any part of the captured session, window, pane, PID, or owner fence.
              runDetachedLeaderMutation(authority, ["set-option", "-q", "-t", authority.sessionName, "history-limit", String(resolveDetachedTmuxHistoryLimit())], true, true);
              runDetachedLeaderMutation(authority, ["set-option", "-pq", "-t", authority.paneId, "history-limit", String(resolveDetachedTmuxHistoryLimit())]);
              // #3266: the owned leader pane must close with its process so a normal
              // child exit destroys the session naturally even when the user's tmux
              // config inherits remain-on-exit=on/failed.
              runDetachedLeaderMutation(authority, ["set-option", "-pq", "-t", authority.paneId, "remain-on-exit", "off"]);
              continue;
            }
            if (step.name !== "split-and-capture-hud-pane") {
              throw new Error(`unexpected detached bootstrap mutation: ${step.name}`);
            }
            // The leader pane ID is now captured and available. Replace the hudCmd with
            // the proper one containing the actual leader pane ID.
            if (step.args.at(-1) !== hudCmd) {
              throw new Error("split-and-capture-hud-pane final arg must be the hudCmd");
            }
            if (!detachedLeaderPaneId) {
              throw new Error("detached leader pane ID must be captured before split-and-capture-hud-pane");
            }
            const updatedHudCmd = buildDetachedHudWatchCommand(
              hudRuntimeEnv, omxBin, detachedLeaderPaneId, nativeWindows,
            );
            hudHeightLines = await resolveLaunchHudHeight(undefined, detachedLeaderPaneId);
            const updatedSplitArgs = [...step.args.slice(0, -1), updatedHudCmd];
            updatedSplitArgs[3] = String(hudHeightLines);
            detachedHudAuthority = runDetachedLeaderSplit(authority, updatedSplitArgs);
            tagDetachedHudPane(authority, detachedHudAuthority, sessionId);
            for (const finalizeStep of buildDetachedSessionFinalizeSteps(
              authority.sessionName, detachedHudAuthority.paneId, authority.windowIndex, process.env.OMX_MOUSE !== "0",
              nativeWindows, detachedPreflight.shouldAttach, authority.paneId, hudHeightLines,
            )) {
              if (finalizeStep.name === "attach-session") { attachStep = finalizeStep; continue; }
              if (finalizeStep.name === "sanitize-copy-mode-style") continue;
              const targetsHudPane = new Set([
                "register-resize-hook",
                "register-client-attached-reconcile",
                "schedule-delayed-resize",
                "reconcile-hud-resize",
              ]).has(finalizeStep.name);
              if (targetsHudPane) runDetachedHudMutation(authority, detachedHudAuthority, guardDetachedHudDeferredMutation(authority, detachedHudAuthority, finalizeStep.args));
              else runDetachedLeaderMutation(authority, finalizeStep.args);
            }
          } catch (error) {
            throw new DetachedLaunchSafetyError(step.name === "new-session" ? "inert-session" : "pane-id", error, detachedPreflight.report, step.name);
          }
        }
        return undefined;
      };
      const launchTerminal = await executeDetachedLaunchStateMachine(
        { preflight: detachedPreflight },
        {
          establish: bootstrapLeader,
          complete: async () => {
            const readyDeadline = Date.now() + DETACHED_LEADER_READY_TIMEOUT_MS;
            while (true) {
              const report = readDetachedLeaderReport(releaseMarkerPath);
              if (isDetachedReadyReportAuthorized(report, {
                nonce: detachedLaunchNonce,
                sessionId,
                sessionName,
                shouldAttach: detachedPreflight.shouldAttach,
                leaderPaneId: detachedLeaderPaneId,
                leaderPanePid: detachedLeaderAuthority?.panePid ?? null,
              })) {
                detachedLeaderPid = report!.leaderPid!;
                return { kind: "success" };
              }
              if (report?.nonce === detachedLaunchNonce && report.sessionId === sessionId && report.sessionName === sessionName && report.leaderPid && report.kind === "failed") {
                if (!isDetachedFailedReportAuthorized(report, {
                  nonce: detachedLaunchNonce,
                  sessionId,
                  sessionName,
                  leaderPaneId: detachedLeaderPaneId,
                  leaderPanePid: detachedLeaderAuthority?.panePid ?? null,
                })) {
                  throw new Error("detached failed report is not authorized");
                }
                detachedLeaderPid = report.leaderPid;
                // #3578: a failed leader report is terminal evidence. A leader that
                // never reached readiness cannot hold pointer authority, so the
                // outer launcher owns the pre-report tmux topology it created and
                // may roll it back through the captured authority — never through
                // the wait-for-finalization path, which only a ready leader can
                // satisfy and would otherwise stall 30s and skip rollback.
                rollbackFromPreReportAuthority = detachedLeaderAuthority !== null;
                rollbackFromAuthenticatedFailure = rollbackFromPreReportAuthority;
                return { kind: "failure", operation: "session-instructions", error: detachedLeaderFailureError(report) };
              }
              if (Date.now() >= readyDeadline) {
                // A timeout still owns the created pre-report topology. Keep
                // the marker and authorize the asynchronous watcher so a
                // failed report published just after this boundary can trigger
                // cleanup after the leader exits without blocking completion.
                rollbackFromPreReportAuthority = detachedLeaderAuthority !== null;
                return { kind: "failure", operation: "session-instructions", error: new Error("detached leader readiness timed out") };
              }
              blockMs(20);
            }
          },
          createInertSession: async () => {
            const report = readDetachedLeaderReport(releaseMarkerPath);
            if (report?.kind !== "ready" || report.nonce !== detachedLaunchNonce || report.sessionId !== sessionId || report.sessionName !== sessionName || report.leaderPid !== detachedLeaderPid) {
              throw new Error("detached ready report does not bind the inert session");
            }
            return sessionName;
          },
          capturePane: async () => {
            const report = readDetachedLeaderReport(releaseMarkerPath);
            if (!detachedLeaderPaneId || report?.kind !== "ready" || report.paneId !== detachedLeaderPaneId || report.leaderPid !== detachedLeaderPid) {
              throw new Error("detached ready report does not bind the leader pane");
            }
            return detachedLeaderPaneId;
          },
          updateNameMetadata: async () => {
            const state = await readSessionState(cwd, detachedSelectedStateEnv);
            if (state?.session_id !== sessionId || state.tmux_session_name !== sessionName) {
              throw new Error("detached session-name metadata was not committed by the leader");
            }
            return "committed-released";
          },
          updatePaneMetadata: async (_binding, pane) => {
            const state = await readSessionState(cwd, detachedSelectedStateEnv);
            if (state?.session_id !== sessionId || state.tmux_pane_id !== pane) {
              throw new Error("detached pane metadata was not committed by the leader");
            }
            return "committed-released";
          },
          publishActiveRecord: async () => {
            const activeRecordPath = contextKey ? madmaxDetachedActiveRecordPath(runsRoot, contextKey) : join(omxRoot(cwd), "state", "detached-active-record.json");
            const record = readMadmaxDetachedActiveRecord(activeRecordPath);
            if (!record || record.launch_nonce !== detachedLaunchNonce || record.leader_pid !== detachedLeaderPid || record.session_id !== sessionId || record.tmux_session_name !== sessionName || record.tmux_pane_id !== detachedLeaderPaneId) throw new Error("detached active record does not bind the ready leader");
            const bytes = readFileSync(activeRecordPath, "utf-8");
            return { bytes, digest: createHash("sha256").update(bytes).digest("hex"), nonce: detachedLaunchNonce };
          },
          finalizeSetupFailure: async () => {},
          releaseBarrier: async () => {
            if (!detachedLeaderPid) throw new Error("detached leader PID missing before release");
            publishDetachedReleaseMarker(releaseMarkerPath, detachedLaunchNonce, sessionId, sessionName, detachedLeaderPid, detachedHudAuthority ?? undefined);
          },
          abortAndAwaitFinalization: async () => {
            // The leader has the retained binding. Publishing abort is the only
            // outer action permitted after a D9 write failure; a mismatched or
            // missing report leaves every artifact and the tmux session intact.
            if (!detachedLeaderPid || rollbackFromPreReportAuthority) {
              // #3578: either the leader was never observed (classic timeout /
              // bootstrap abort) or it already reported a terminal failure before
              // readiness — in both cases it never held pointer authority, so the
              // pre-report tmux topology the outer launcher created is its own to
              // roll back. Never wait for finalization here: only a leader that
              // reached readiness can acknowledge it.
              rollbackFromPreReportAuthority = detachedLeaderAuthority !== null;
              return { acknowledged: false, rollbackAuthorized: rollbackFromPreReportAuthority };
            }
            const current = readDetachedLeaderReport(releaseMarkerPath);
            if (current?.nonce === detachedLaunchNonce && current.sessionId === sessionId &&
              current.sessionName === sessionName && current.leaderPid === detachedLeaderPid &&
              current.finalized === true && (current.kind === "failed" || current.kind === "terminal")) return {
                acknowledged: true,
                nonce: current.nonce,
                sessionId: current.sessionId,
                sessionName: current.sessionName,
                leaderPid: current.leaderPid,
                kind: current.kind,
              };
            publishDetachedAbortMarker(releaseMarkerPath, detachedLaunchNonce, sessionId, sessionName, detachedLeaderPid);
            const deadline = Date.now() + 30_000;
            while (Date.now() < deadline) {
              const report = readDetachedLeaderReport(releaseMarkerPath);
              if (report?.nonce === detachedLaunchNonce && report.sessionId === sessionId &&
                report.sessionName === sessionName && report.leaderPid === detachedLeaderPid &&
                report.finalized === true && (report.kind === "failed" || report.kind === "terminal")) return {
                  acknowledged: true,
                  nonce: report.nonce,
                  sessionId: report.sessionId,
                  sessionName: report.sessionName,
                  leaderPid: report.leaderPid,
                  kind: report.kind,
                };
              blockMs(20);
            }
            return { acknowledged: false };
          },
          attachOrReturn: async () => { if (attachStep) execTmuxFileSync(attachStep.args, { stdio: "inherit" }); },
          rollback: async (_ownedRecord, report, finalization) => {
            const attempt = async (step: DetachedRollbackStep, operation: () => Promise<void> | void): Promise<void> => {
              report.rollback.attempted.push(step);
              try { await operation(); } catch (error) { report.rollback.failures.push({ step, status: "failed", code: detachedFailureCode(error) }); }
            };
            await attempt("parent-env", async () => { if (detachedParentEnvFilePath) await rm(detachedParentEnvFilePath, { force: true }); });
            await attempt("runtime-codex-home", () => cleanupRuntimeCodexHome(runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup));
            const removeReleaseMarkers = (): void => {
              rmSync(releaseMarkerPath, { force: true });
              rmSync(`${releaseMarkerPath}.release`, { force: true });
              rmSync(`${releaseMarkerPath}.abort`, { force: true });
            };
            let sessionCleanupCompleted = !rollbackFromPreReportAuthority;
            if (createdSession) {
              if (isExactDetachedFinalization(finalization, {
                nonce: detachedLaunchNonce,
                sessionId,
                sessionName,
                leaderPid: detachedLeaderPid,
              })) {
                if (detachedHudAuthority) {
                  await attempt("session:kill-bootstrap-hud", () => {
                    if (!cleanupFinalizedDetachedHud(detachedHudAuthority, sessionId)) {
                      throw new Error("detached bootstrap HUD authority changed before finalized cleanup");
                    }
                  });
                }
                await attempt("rollback", removeReleaseMarkers);
                return;
              }
              for (const step of buildDetachedSessionRollbackSteps(sessionName, null, null, null)) {
                await attempt(`session:${step.name}`, () => {
                  const leaderAuthority = detachedLeaderAuthority;
                  if (!leaderAuthority) throw new Error("detached leader authority missing before rollback");
                  if (rollbackFromPreReportAuthority && step.name === "kill-session") {
                    const cleanupResult = cleanupDetachedPreReportSession(
                      leaderAuthority,
                      !detachedLeaderOwnerTagInstalled,
                      () => {
                        const expected = {
                          nonce: detachedLaunchNonce,
                          sessionId,
                          sessionName,
                          shouldAttach: detachedPreflight.shouldAttach,
                          leaderPaneId: detachedLeaderPaneId,
                          leaderPanePid: leaderAuthority.panePid,
                        };
                        const report = readDetachedLeaderReport(releaseMarkerPath);
                        return isDetachedReadyReportAuthorized(report, expected) ||
                          isDetachedTerminalReportAuthorized(report, expected);
                      },
                      () => isDetachedFailedReportAuthorized(readDetachedLeaderReport(releaseMarkerPath), {
                        nonce: detachedLaunchNonce,
                        sessionId,
                        sessionName,
                        leaderPaneId: detachedLeaderPaneId,
                        leaderPanePid: leaderAuthority.panePid,
                      }),
                      rollbackFromAuthenticatedFailure,
                    );
                    sessionCleanupCompleted = cleanupResult === "cleaned";
                    return;
                  }
                  runDetachedLeaderMutation(leaderAuthority, step.args);
                });
              }
            }
            if (sessionCleanupCompleted) {
              await attempt("rollback", removeReleaseMarkers);
            }
          },
        },
      );
      if (launchTerminal.kind === "attached" && detachedLeaderPid) {
        // #3266: propagate the finalized detached child's exit status to the invoking shell.
        // A rejected status protocol is only benign when the exact owned session
        // provably survives (manual detach); a destroyed or ambiguous session with
        // no authenticated finalized status is a protocol failure, never silent success.
        const attachResolution = resolveDetachedAttachExitStatus(
          releaseMarkerPath,
          { nonce: detachedLaunchNonce, sessionId, sessionName, leaderPid: detachedLeaderPid },
          { exactSessionExists: () => probeExactDetachedSessionExists(detachedLeaderAuthority) },
        );
        if (attachResolution === "protocol-failure") {
          process.stderr.write("[omx] detached session ended without an authenticated finalized terminal status; treating the launch as failed.\n");
          if (!process.exitCode) process.exitCode = 1;
        }
      }
      return { postLaunchHandledExternally: true };
    };

    if (contextKey) {
      return await withMadmaxDetachedContextLock(runsRoot, contextKey, launchDetachedSession);
    }
    return await launchDetachedSession();
  }
}

function listHudWatchPaneIdsInCurrentWindow(
  currentPaneId?: string,
  owner: { sessionId?: string; leaderPaneId?: string } = {},
): string[] {
  try {
    return listCurrentWindowHudPaneIds(currentPaneId, undefined, owner);
  } catch (err) {
    logCliOperationFailure(err);
    return [];
  }
}

/**
 * Decide whether an existing tmux window is too short to spend rows on a
 * launch-time HUD split. When the window height is unknown (null), we keep the
 * default behavior and create the HUD. (closes #2754)
 */
export function isExistingTmuxWindowTooCrampedForLaunchHud(
  windowHeight: number | null | undefined,
  minWindowHeight: number = HUD_TMUX_MIN_LAUNCH_WINDOW_HEIGHT_LINES,
): boolean {
  return isTmuxWindowTooCrampedForHudSplit(windowHeight, minWindowHeight);
}

function createHudWatchPane(
  cwd: string,
  hudCmd: string,
  options: { heightLines?: number; targetPaneId?: string } = {},
): string | null {
  return createSharedHudWatchPane(cwd, hudCmd, {
    heightLines: options.heightLines ?? HUD_TMUX_HEIGHT_LINES,
    targetPaneId: options.targetPaneId,
  });
}

function killTmuxPane(paneId: string): void {
  if (!paneId.startsWith("%")) return;
  try {
    killSharedTmuxPane(paneId);
  } catch (err) {
    logCliOperationFailure(err);
    // Pane may already be gone; ignore.
  }
}

export function buildTmuxShellCommand(command: string, args: string[]): string {
  return [quoteShellArg(command), ...args.map(quoteShellArg)].join(" ");
}

function encodePowerShellCommand(commandText: string): string {
  return Buffer.from(commandText, "utf16le").toString("base64");
}

export function isCodexVersionRequest(args: string[]): boolean {
  const { omxArgs } = splitOmxArgsAtEndOfOptions(args);
  return omxArgs.some((arg) => CODEX_VERSION_FLAGS.has(arg));
}

export function buildWindowsPromptCommand(
  command: string,
  args: string[],
): string {
  const invocation = [
    "&",
    quotePowerShellArg(command),
    ...args.map(quotePowerShellArg),
  ].join(" ");
  return wrapWindowsInvocation(invocation, true);
}

function wrapWindowsInvocation(invocation: string, keepOpen: boolean): string {
  const wrappedCommand = [
    "$ErrorActionPreference = 'Stop'",
    `& { ${invocation} }`,
  ].join("; ");
  return `powershell.exe -NoLogo${keepOpen ? " -NoExit" : ""} -EncodedCommand ${encodePowerShellCommand(wrappedCommand)}`;
}

/**
 * Build a Windows child command for detached ownership. Unlike the interactive
 * prompt wrapper, this process exits as soon as Codex does so the outer barrier
 * can run its post-launch cleanup.
 */
export function buildWindowsDetachedChildCommand(
  command: string,
  args: string[],
): string {
  const invocation = [
    "&",
    quotePowerShellArg(command),
    ...args.map(quotePowerShellArg),
  ].join(" ");
  const wrappedCommand = [
    "$ErrorActionPreference = 'Stop'",
    invocation,
    "exit $LASTEXITCODE",
  ].join("; ");
  return `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encodePowerShellCommand(wrappedCommand)}`;
}

/**
 * Wrap a command for tmux pane execution while preserving the tmux pane cwd.
 * tmux already starts the pane at `-c <cwd>`; using a login shell here can
 * reset that cwd back to the shell's startup directory on some setups.
 *
 * Do not source user shell rc files by default. In issue #2282 the surviving
 * OOM signature was thousands of bash processes, not MCP node children;
 * non-interactive tmux panes sourcing ~/.bashrc can recursively trigger user
 * automation and fan out before Codex starts. Users who need legacy PATH setup
 * can opt in with OMX_TMUX_SOURCE_SHELL_RC=1.
 */
export function shouldSourceTmuxPaneShellRc(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return String(env.OMX_TMUX_SOURCE_SHELL_RC ?? "").trim() === "1";
}

export function buildDetachedHudWatchCommand(
  hudEnv: Record<string, string | undefined>,
  omxBin: string,
  leaderPaneId?: string,
  nativeWindows = false,
): string {
  // The leader can use its own TMUX_PANE, but a watcher cannot. Override
  // inherited ownership only in the split command, never in the leader env.
  const leader = parseCanonicalTmuxPaneId(leaderPaneId ?? hudEnv[OMX_TMUX_HUD_LEADER_PANE_ENV]);
  const ownership = {
    [OMX_TMUX_HUD_LEADER_PANE_ENV]: leader ?? "",
    [OMX_TMUX_HUD_OWNER_ENV]: leader ? hudEnv[OMX_TMUX_HUD_OWNER_ENV] ?? "" : "",
  };
  if (nativeWindows) {
    const runtimeEnv = Object.fromEntries(
      Object.entries({ ...hudEnv, ...ownership }).map(([key, value]) => [key, value ?? ""]),
    );
    const script = writeHudWatchCommand({
      platform: "win32",
      nodeCommand: "node",
      omxEntry: omxBin,
      runtimeEnv,
    });
    // A stopped watcher must not leave a prompt that still looks like a live HUD.
    return wrapWindowsInvocation(script, false);
  }
  const hudEnvArgs = Object.entries({ ...hudEnv, ...ownership }).map(([key, value]) => `${key}=${value ?? ""}`);
  return buildTmuxPaneCommand("env", [...hudEnvArgs, "node", omxBin, "hud", "--watch"]);
}

export function buildTmuxPaneCommand(
  command: string,
  args: string[],
  shellPath: string | undefined = process.env.SHELL,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const bareCmd = buildTmuxShellCommand(command, args);
  let rcSource = "";
  if (shouldSourceTmuxPaneShellRc(env)) {
    if (shellPath && /\/zsh$/i.test(shellPath)) {
      rcSource = "if [ -f ~/.zshrc ]; then source ~/.zshrc; fi; ";
    } else if (shellPath && /\/bash$/i.test(shellPath)) {
      rcSource = "if [ -f ~/.bashrc ]; then source ~/.bashrc; fi; ";
    }
  }
  const rawShell =
    shellPath && shellPath.trim() !== "" ? shellPath.trim() : "/bin/sh";
  const shellBin = ALLOWED_SHELLS.has(rawShell) ? rawShell : "/bin/sh";
  const inner = `${rcSource}exec ${bareCmd}`;
  return `${quoteShellArg(shellBin)} -c ${quoteShellArg(inner)}`;
}

function quoteShellArg(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function quotePowerShellArg(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}



interface DetachedLeaderPayload {
  cwd: string;
  sessionName: string;
  sessionId: string;
  codexCmd: string;
  codexHomeOverride?: string;
  projectLocalCodexHomeForCleanup?: string;
  runtimeCodexHomeForCleanup?: string;
  parentEnv?: Record<string, string>;
  readyPath?: string;
  preLaunchOptions: DetachedLeaderPreLaunchOptions;
}

export function decodeDetachedLeaderPayload(encoded: string | undefined): DetachedLeaderPayload {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error("invalid detached leader payload");
  let value: unknown;
  try { value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); } catch { throw new Error("invalid detached leader payload"); }
  if (!value || typeof value !== "object") throw new Error("invalid detached leader payload");
  const payload = value as Record<string, unknown>;
  const options = payload.preLaunchOptions;
  if (typeof payload.cwd !== "string" || typeof payload.sessionName !== "string" || typeof payload.sessionId !== "string" ||
    typeof payload.codexCmd !== "string" || !options || typeof options !== "object" ||
    typeof (options as Record<string, unknown>).enableNotifyFallbackAuthority !== "boolean" ||
    typeof (options as Record<string, unknown>).worktreeDirty !== "boolean" ||
    typeof (options as Record<string, unknown>).shouldAttach !== "boolean") throw new Error("invalid detached leader payload");
  const notifyTempContract = (options as Record<string, unknown>).notifyTempContract;
  if (notifyTempContract !== undefined && (!notifyTempContract || typeof notifyTempContract !== "object")) throw new Error("invalid detached leader payload");
  const parentEnv = payload.parentEnv;
  if (parentEnv !== undefined && (!parentEnv || typeof parentEnv !== "object" ||
    Object.entries(parentEnv).some(([key, value]) => !SHELL_ENV_NAME_PATTERN.test(key) || DETACHED_SESSION_PANE_ENV_KEYS.has(key) || typeof value !== "string" || value.includes("\0")))) {
    throw new Error("invalid detached leader parent environment");
  }
  return {
    cwd: payload.cwd, sessionName: payload.sessionName, sessionId: payload.sessionId, codexCmd: payload.codexCmd,
    ...(typeof payload.codexHomeOverride === "string" ? { codexHomeOverride: payload.codexHomeOverride } : {}),
    ...(typeof payload.projectLocalCodexHomeForCleanup === "string" ? { projectLocalCodexHomeForCleanup: payload.projectLocalCodexHomeForCleanup } : {}),
    ...(typeof payload.runtimeCodexHomeForCleanup === "string" ? { runtimeCodexHomeForCleanup: payload.runtimeCodexHomeForCleanup } : {}),
    ...(parentEnv ? { parentEnv: parentEnv as Record<string, string> } : {}),
    ...(typeof payload.readyPath === "string" ? { readyPath: payload.readyPath } : {}),
    preLaunchOptions: {
      ...(notifyTempContract ? { notifyTempContract: notifyTempContract as NotifyTempContract } : {}),
      enableNotifyFallbackAuthority: (options as DetachedLeaderPreLaunchOptions).enableNotifyFallbackAuthority,
      worktreeDirty: (options as DetachedLeaderPreLaunchOptions).worktreeDirty,
      shouldAttach: (options as DetachedLeaderPreLaunchOptions).shouldAttach,
    },
  };
}

function parseDetachedHudAuthorityProof(value: unknown): DetachedHudAuthority | undefined {
  if (!value || typeof value !== "object") return undefined;
  const proof = value as Record<string, unknown>;
  if (typeof proof.paneId !== "string" || !/^%[0-9]+$/.test(proof.paneId)) return undefined;
  if (typeof proof.panePid !== "number" || !Number.isSafeInteger(proof.panePid) || proof.panePid <= 0) return undefined;
  if (typeof proof.sessionName !== "string" || proof.sessionName.length === 0 || proof.sessionName.includes("\t")) return undefined;
  if (typeof proof.sessionId !== "string" || !/^\$[0-9]+$/.test(proof.sessionId)) return undefined;
  if (typeof proof.sessionCreated !== "string" || !/^\d+$/.test(proof.sessionCreated)) return undefined;
  if (typeof proof.windowId !== "string" || !/^@[0-9]+$/.test(proof.windowId)) return undefined;
  if (typeof proof.operationMarker !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(proof.operationMarker)) return undefined;
  return { paneId: proof.paneId, panePid: proof.panePid, sessionName: proof.sessionName, sessionId: proof.sessionId, sessionCreated: proof.sessionCreated, windowId: proof.windowId, operationMarker: proof.operationMarker };
}

function teardownDetachedOwnedHudPane(leaderPaneId: string, payload: DetachedLeaderPayload, hudProof: DetachedHudAuthority | undefined): void {
  // #3266: on a normal child exit, kill exactly the bootstrap-proven OMX HUD pane so
  // the leader pane becomes the last live pane and the owned session closes naturally,
  // returning the attached client to its shell. Fail-closed: any doubt means zero mutations.
  // Contract: only the proven HUD is removed. A pane the user added to the detached
  // session is deliberately preserved, which intentionally keeps that session (and any
  // attached client) alive; natural closure and shell return happen only when no other
  // panes remain. The leader pane is removed only after the proven HUD removal is
  // confirmed; a stale, missing, or changed HUD proof leaves the leader untouched too.
  if (!hudProof) return;
  try {
    if (!cleanupDetachedHudPane(hudProof, payload.sessionId)) return;
    execTmuxFileSync(["kill-pane", "-t", leaderPaneId], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    traceDetachedLeaderPhase(`hud-teardown-error:${describeDetachedLeaderFailure(error)}`);
    logCliOperationFailure(error);
  }
}

function cleanupDetachedLeaderSessionWithAuthority(
  authority: DetachedLeaderAuthority,
  ownerId: string,
  beforeSink?: () => void,
): void {
  try {
    const owner = `#{||:#{==:#{@omx_instance_id},${ownerId}},#{&&:#{==:#{@omx_instance_id},},#{!=:#{@omx_detached_owner_tag_attempted},1}}}`;
    const condition = [
      `#{==:#{session_name},${authority.sessionName}}`,
      `#{==:#{session_id},${authority.sessionId}}`,
      `#{==:#{session_created},${authority.sessionCreated}}`,
      owner,
    ].reduce((combined, item) => `#{&&:${combined},${item}}`);
    const receipt = detachedAuthorityReceipt();
    const success = `kill-session -t ${quoteShellArg(authority.sessionName)} ; display-message -p ${quoteShellArg(receipt)}`;
    beforeSink?.();
    const result = execTmuxFileSync([
      "if-shell", "-F", "-t", authority.sessionName, condition, success, "display-message -p ''",
    ], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (result !== receipt) throw new Error("detached failed leader session authority changed before cleanup");
  } catch {
    // The parent retains the report and its own identity-fenced cleanup marker.
    // A failed leader must never turn an uncertain session lookup into a kill.
  }
}

function cleanupDetachedLeaderSessionAfterFailure(paneId: string, payload: DetachedLeaderPayload): void {
  try {
    const authority = captureDetachedLeaderAuthority(paneId, payload.sessionName, payload.sessionId);
    cleanupDetachedLeaderSessionWithAuthority(authority, payload.sessionId);
  } catch {
    // The parent retains the report and its own identity-fenced cleanup marker.
    // A failed leader must never turn an uncertain session lookup into a kill.
  }
}

/** Internal detached-launch seam. Exported solely for deterministic CLI tests. */
export function cleanupDetachedLeaderSessionAfterFailureForTest(
  authority: DetachedLeaderAuthority,
  ownerId: string,
  beforeSink?: () => void,
): void {
  cleanupDetachedLeaderSessionWithAuthority(authority, ownerId, beforeSink);
}

function traceDetachedLeaderPhase(phase: string): void {
  if (process.env.OMX_TEST_DETACHED_TRACE !== "1") return;
  const line = `[omx-test-detached] ${phase}\n`;
  process.stderr.write(line);
  const tracePath = process.env.OMX_TEST_DETACHED_TRACE_PATH;
  if (tracePath) appendFileSync(tracePath, line);
}

async function runDetachedSessionLeader(payload: DetachedLeaderPayload): Promise<void> {
  for (const [key, value] of Object.entries(payload.parentEnv ?? {})) {
    if (isDetachedLaunchControlPlaneKey(key, process.platform === "win32")) continue;
    process.env[key] = value;
  }
  const nonce = payload.readyPath?.split(".").at(-2) || payload.sessionId;
  let pane: string;
  const inheritedPane = process.env.TMUX_PANE?.trim();
  if (process.platform !== "win32") {
    if (payload.preLaunchOptions.shouldAttach === false) {
      if (!inheritedPane || !/^%[0-9]+$/.test(inheritedPane)) throw new Error("detached Hermes leader has no tmux pane identity");
      pane = inheritedPane;
    } else {
      const paneSnapshot = execTmuxFileSync(
        ["list-panes", "-t", payload.sessionName, "-F", "#{pane_id}\t#{pane_dead}\t#{pane_pid}"],
        { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
      );
      pane = parseDetachedLeaderPaneIdByPid(paneSnapshot, process.pid);
    }
  } else {
    pane = resolveDetachedLeaderPaneIdentity(
      payload.sessionName,
      undefined,
      inheritedPane,
      process.platform,
      process.pid,
      payload.preLaunchOptions.shouldAttach === false,
      (paneId) => execTmuxFileSync(
        ["display-message", "-p", "-t", paneId, "#{session_name}\t#{session_id}\t#{pane_id}"],
        { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
      ).trim(),
      () => execTmuxFileSync(
        ["list-panes", "-t", payload.sessionName, "-F", "#{pane_id}\t#{pane_dead}\t#{pane_pid}"],
        { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
      ),
    );
  }
  process.env.TMUX_PANE = pane;
  // #3578: a pre-binding failure (notably session_pointer_owner_conflict) used to
  // die with the pane — remain-on-exit is off, so this leader's stderr vanished and
  // the outer launcher could only report a readiness failure. Record the same
  // bounded failure string the in-try path records so the parent can surface the
  // actionable abort instead of a generic detached phase. Keep pane resolution
  // outside the try so the exact clean-base identity path is preserved.
  let established: Awaited<ReturnType<typeof establishPreLaunchBinding>> | undefined;
  try {
    established = await establishPreLaunchBinding(payload.cwd, payload.sessionId, {
      tmuxSessionName: payload.sessionName,
      tmuxPaneId: pane,
    });
  } catch (error) {
    if (payload.readyPath) {
      writeDetachedLeaderReport(payload.readyPath, {
        version: 1, kind: "failed", nonce, sessionId: payload.sessionId, sessionName: payload.sessionName,
        paneId: pane,
        leaderPid: process.pid, error: describeDetachedLeaderFailure(error),
        ...detachedSessionPointerAbortFields(error),
      });
    }
    cleanupDetachedLeaderSessionAfterFailure(pane, payload);
    throw error;
  }
  const binding = established.binding;
  let ownedRecord: DetachedActiveRecordOwnership | undefined;
  let detachedHudProof: DetachedHudAuthority | undefined;
  const contextKey = process.env[OMX_MADMAX_DETACHED_CONTEXT_ENV]?.trim();
  let externalInterrupt: NodeJS.Signals | undefined;
  const activeRecordPath = contextKey
    ? madmaxDetachedActiveRecordPath(resolveMadmaxRunsRoot(process.env), contextKey)
    : join(omxRoot(payload.cwd), "state", "detached-active-record.json");
  let readyReportWritten = false;

  try {
    const completion = await completePreLaunchSetup(
      payload.cwd,
      payload.sessionId,
      binding,
      payload.preLaunchOptions.notifyTempContract,
      payload.codexHomeOverride,
      payload.preLaunchOptions.enableNotifyFallbackAuthority,
      payload.preLaunchOptions.worktreeDirty,
    );
    if (completion.kind === "failure") {
      const finalization = await finalizeBoundOnce(binding, "setup-failure", payload.cwd);
      if (!finalization.finalized) throw new Error(`bound setup finalization denied: ${finalization.cleanup.comparison?.reason ?? "unknown reason"}`);
      throw completion.error;
    }
    const record: MadmaxDetachedActiveRecord = {
      version: 1, context_key: contextKey ?? payload.sessionId!, created_at: new Date().toISOString(),
      source_cwd: payload.cwd, argv: [payload.codexCmd], run_dir: process.env.OMX_ROOT ?? payload.cwd,
      tmux_session_name: payload.sessionName, session_id: payload.sessionId, tmux_pane_id: pane,
      // Reuse requires the canonical directory identity captured by the binding,
      // including when OMX_ROOT uses an alias such as macOS /var.
      launch_nonce: nonce, leader_pid: process.pid, base_state_root: binding.canonicalRealpath,
      lifecycle_phase: "ready",
    };
    const runtimeBinding = queryMadmaxDetachedRuntimeBinding(record);
    ownedRecord = writeMadmaxDetachedActiveRecord(activeRecordPath, {
      ...record,
      ...(runtimeBinding ? {
        tmux_internal_session_id: runtimeBinding.internalSessionId,
        tmux_session_created: runtimeBinding.sessionCreated,
        tmux_pane_pid: runtimeBinding.panePid,
      } : {}),
    });
    if (payload.readyPath) {
      writeDetachedLeaderReport(payload.readyPath, { version: 1, kind: "ready", nonce, sessionId: payload.sessionId, sessionName: payload.sessionName, paneId: pane, leaderPid: process.pid });
      readyReportWritten = true;
      const releasePath = `${payload.readyPath}.release`;
      const abortPath = `${payload.readyPath}.abort`;
      const releaseDeadline = Date.now() + 30_000;
      let interrupted: NodeJS.Signals | undefined;
      const interrupt = (signal: NodeJS.Signals): void => { interrupted = signal; };
      process.once("SIGINT", () => interrupt("SIGINT"));
      process.once("SIGTERM", () => interrupt("SIGTERM"));
      process.once("SIGHUP", () => interrupt("SIGHUP"));
      while (true) {
        if (interrupted) throw new Error(`detached leader interrupted before release: ${interrupted}`);
        const release = readDetachedLeaderReport(releasePath);
        if (release?.kind === "release" && release.nonce === nonce && release.sessionId === payload.sessionId && release.sessionName === payload.sessionName && release.leaderPid === process.pid) {
          detachedHudProof = parseDetachedHudAuthorityProof(release.hud);
          break;
        }
        const abort = readDetachedLeaderReport(abortPath);
        if (abort?.kind === "abort" && abort.nonce === nonce && abort.sessionId === payload.sessionId && abort.sessionName === payload.sessionName && abort.leaderPid === process.pid) {
          throw new Error("detached launch aborted before release");
        }
        if (Date.now() >= releaseDeadline) throw new Error("detached leader release timed out");
        blockMs(20);
      }
      rmSync(releasePath, { force: true });
      rmSync(abortPath, { force: true });
    }
    const child = spawn(process.platform === "win32" ? "powershell.exe" : "/bin/sh", process.platform === "win32" ? ["-NoProfile", "-Command", payload.codexCmd] : ["-c", payload.codexCmd], {
      cwd: payload.cwd,
      stdio: "inherit",
      ...(process.platform === "win32" ? {} : { detached: true }),
    });
    let escalation: NodeJS.Timeout | undefined;
    const signalChildTree = (signal: NodeJS.Signals, force = false): void => {
      if (!child.pid) return;
      try {
        if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", ...(force ? ["/F"] : [])], { stdio: "ignore" });
        else process.kill(-child.pid, signal);
      } catch {}
    };
    const forward = (signal: NodeJS.Signals): void => {
      externalInterrupt ??= signal;
      signalChildTree(signal);
      if (!escalation) { escalation = setTimeout(() => signalChildTree("SIGKILL", true), 5_000); escalation.unref(); }
    };
    process.once("SIGINT", () => forward("SIGINT"));
    process.once("SIGTERM", () => forward("SIGTERM"));
    process.once("SIGHUP", () => forward("SIGHUP"));

    traceDetachedLeaderPhase("child-wait-start");
    const outcome = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveChild, rejectChild) => {
      child.once("error", rejectChild);
      child.once("exit", (code, signal) => resolveChild({ code, signal }));
    });
    traceDetachedLeaderPhase(`child-exit:${String(outcome.code)}:${String(outcome.signal)}`);
    if (escalation) clearTimeout(escalation);
    if (process.platform !== "win32" && child.pid) {
      const waitForGroupExit = async (deadline: number): Promise<boolean> => {
        while (Date.now() < deadline) {
          try {
            process.kill(-child.pid!, 0);
            await new Promise((resolveWait) => setTimeout(resolveWait, 20));
          } catch {
            return true;
          }
        }
        return false;
      };
      let groupGone = await waitForGroupExit(Date.now() + 5_000);
      if (!groupGone) {
        signalChildTree("SIGKILL", true);
        groupGone = await waitForGroupExit(Date.now() + 5_000);
      }
      if (!groupGone) throw new Error("detached child process group did not disappear after forced termination");
    }
    const signalExitCodes: Partial<Record<NodeJS.Signals, number>> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143, SIGKILL: 137 };
    process.exitCode = externalInterrupt
      ? signalExitCodes[externalInterrupt] ?? 1
      : outcome.code ?? (outcome.signal ? signalExitCodes[outcome.signal] ?? 1 : 1);
    traceDetachedLeaderPhase("post-launch-start");
    await postLaunch(
      payload.cwd,
      payload.sessionId,
      binding,
      payload.codexHomeOverride,
      payload.preLaunchOptions.enableNotifyFallbackAuthority,
      payload.projectLocalCodexHomeForCleanup,
      async () => {
        if (payload.readyPath) writeDetachedLeaderReport(payload.readyPath, {
          version: 1, kind: "terminal", nonce, sessionId: payload.sessionId, sessionName: payload.sessionName,
          paneId: pane, leaderPid: process.pid, finalized: true,
          ...(typeof process.exitCode === "number" ? { exitStatus: process.exitCode } : {}),
        });
        traceDetachedLeaderPhase("terminal-report-written");
        if (ownedRecord) {
          const bytes = readFileSync(activeRecordPath, "utf-8");
          const digest = createHash("sha256").update(bytes).digest("hex");
          if (bytes === ownedRecord.bytes && digest === ownedRecord.digest) rmSync(activeRecordPath, { force: true });
        }
        if (!externalInterrupt && outcome.code !== null) {
          traceDetachedLeaderPhase("hud-teardown-start");
          teardownDetachedOwnedHudPane(pane, payload, detachedHudProof);
          traceDetachedLeaderPhase("hud-teardown-done");
        }
      },
    );
    traceDetachedLeaderPhase("post-launch-done");
    await cleanupRuntimeCodexHome(payload.runtimeCodexHomeForCleanup, payload.projectLocalCodexHomeForCleanup);
    traceDetachedLeaderPhase("leader-return");
  } catch (error) {
    let failure: unknown = error;
    let finalized = false;
    try {
      await postLaunch(payload.cwd, payload.sessionId, binding, payload.codexHomeOverride, payload.preLaunchOptions.enableNotifyFallbackAuthority, payload.projectLocalCodexHomeForCleanup);
      finalized = true;
      await cleanupRuntimeCodexHome(payload.runtimeCodexHomeForCleanup, payload.projectLocalCodexHomeForCleanup);
    } catch (lifecycleError) {
      failure = new AggregateError(
        [error, lifecycleError],
        `detached leader failure finalization did not complete: launch=${describeDetachedLeaderFailure(error)}; lifecycle=${describeDetachedLeaderFailure(lifecycleError)}`,
      );
    }
    if (finalized && ownedRecord) {
      try {
        const bytes = readFileSync(activeRecordPath, "utf-8");
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (bytes === ownedRecord.bytes && digest === ownedRecord.digest) rmSync(activeRecordPath, { force: true });
      } catch {}
    }
    if (payload.readyPath) writeDetachedLeaderReport(payload.readyPath, {
      version: 1, kind: "failed", nonce, sessionId: payload.sessionId, sessionName: payload.sessionName,
      paneId: pane,
      leaderPid: process.pid, finalized, error: failure instanceof Error ? failure.message : String(failure),
      ...detachedSessionPointerAbortFields(failure),
    });
    if (!readyReportWritten) cleanupDetachedLeaderSessionAfterFailure(pane, payload);
    throw failure;
  } finally {
    await closeLaunchSessionBindingOnce(binding);
  }
}

/**
 * postLaunch: Clean up after Codex exits.
 * Each step is independently fault-tolerant (try/catch per step).
 */
export async function postLaunch(
  cwd: string,
  sessionId: string,
  binding: LaunchSessionBinding,
  codexHomeOverride?: string,
  enableNotifyFallbackAuthority: boolean = false,
  projectLocalCodexHomeForCleanup?: string,
  onFinalized?: () => void | Promise<void>,
): Promise<void> {
  const sessionStartedAt: string | undefined = binding.startedAt;
  const watchers = launchWatchers.get(binding);
  // Pointer authority is consumed before any terminal cleanup. A denied or
  // unproven binding must leave every cleanup target untouched.
  let terminalError: unknown;
  try {
    const finalization = await finalizeBoundOnce(binding, "post-launch", cwd);
    if (!finalization.finalized) terminalError = new Error(`bound session finalization denied: ${finalization.cleanup.comparison?.reason ?? "unknown reason"}`);
    const closeFailure = finalization.cleanup.capability.find((evidence) => evidence.status === "failed");
    if (closeFailure) terminalError = new Error(`bound session retained close failed: ${closeFailure.error?.message ?? "unknown error"}`);
  } catch (error) {
    terminalError = error;
  }
  if (terminalError) {
    // Denial diagnostics are complete; do not mutate ordinary lifecycle state.
    await closeLaunchSessionBindingOnce(binding);
    throw terminalError;
  }
  await onFinalized?.();



  // 0. Reap MCP orphans left behind by the session that just exited.
  await reapPostLaunchOrphanedMcpProcesses();

  // 0. Flush fallback watcher once to reduce race with fast codex exit.
  try {
    await flushNotifyFallbackOnce(cwd, {
      codexHomeOverride, enableAuthority: enableNotifyFallbackAuthority, sessionId, stateDir: binding.canonicalRealpath,
    });
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal
  }

  // 0. Stop notify fallback watcher first.
  try {
    await stopLaunchWatcher(watchers?.notify);
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal
  }

  // 0. Flush derived watcher once on shutdown (opt-in, best effort).
  try {
    await flushHookDerivedWatcherOnce(cwd, binding.canonicalRealpath);
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal
  }

  // 0.1 Stop derived watcher first (opt-in, best effort).
  try {
    await stopLaunchWatcher(watchers?.derived);
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal
  }

  // 0.5. Remove Codex transient TUI NUX counters from project-local config only.
  try {
    if (projectLocalCodexHomeForCleanup) {
      await cleanCodexModelAvailabilityNuxIfNeeded(
        join(projectLocalCodexHomeForCleanup, "config.toml"),
      );
    }
  } catch (err) {
    console.error(
      `[omx] postLaunch: project config transient NUX cleanup failed: ${err instanceof Error ? err.message : err}`,
    );
  }

  // 1. Remove session-scoped launch context artifact
  try {
    await removeSessionLaunchContext(cwd, sessionId);
  } catch (err) {
    console.error(
      `[omx] postLaunch: launch context cleanup failed: ${err instanceof Error ? err.message : err}`,
    );
  }


  // 2.5. Best-effort wiki session capture
  try {
    const { onSessionEnd } = await import("../wiki/lifecycle.js");
    onSessionEnd({ cwd, session_id: sessionId });
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal: wiki capture must never block session cleanup
  }

  // 3. Cancel any still-active modes
  try {
    await cleanupPostLaunchModeStateFiles(cwd, sessionId);
  } catch (err) {
    console.error(
      `[omx] postLaunch: mode cleanup failed: ${err instanceof Error ? err.message : err}`,
    );
  }

  // 4. Send session-end lifecycle notification (best effort)
  try {
    const { notifyLifecycle } = await import("../notifications/index.js");
    const durationMs = sessionStartedAt
      ? Date.now() - new Date(sessionStartedAt).getTime()
      : undefined;
    await notifyLifecycle("session-end", {
      sessionId,
      projectPath: cwd,
      projectName: basename(cwd),
      durationMs,
      reason: "session_exit",
    });
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal: notification failures must never block session cleanup
  }

  // 4.5. Persist team leader attention when an active leader session exits.
  try {
    const { markOwnedTeamsLeaderSessionStopped } = await import("../team/state.js");
    await markOwnedTeamsLeaderSessionStopped(cwd, sessionId);
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal
  }

  // 5. Dispatch native hook event (best effort)
  try {
    const durationMs = sessionStartedAt
      ? Date.now() - new Date(sessionStartedAt).getTime()
      : undefined;
    const normalizedEvent =
      process.exitCode && process.exitCode !== 0 ? "failed" : "finished";
    const errorSummary =
      normalizedEvent === "failed"
        ? `codex exited with code ${process.exitCode}`
        : undefined;
    await emitNativeHookEvent(cwd, "session-end", {
      session_id: sessionId,
      context: buildNativeHookBaseContext(cwd, sessionId, normalizedEvent, {
        project_path: cwd,
        project_name: basename(cwd),
        duration_ms: durationMs,
        reason: "session_exit",
        status: normalizedEvent === "failed" ? "failed" : "finished",
        ...(process.exitCode !== undefined
          ? { exit_code: process.exitCode }
          : {}),
        ...(errorSummary ? { error_summary: errorSummary } : {}),
      }),
    });
  } catch (err) {
    logCliOperationFailure(err);
    // Non-fatal
  }
  const closeEvidence = await closeLaunchSessionBindingOnce(binding);
  if (closeEvidence.status === "failed") {
    throw new Error(`bound session retained close failed: ${closeEvidence.error?.message ?? "unknown error"}`);
  }
}

export async function runDetachedSessionPostLaunch(
  cwd: string,
  sessionId: string,
  projectLocalCodexHomeForCleanup?: string,
  runtimeCodexHomeForCleanup?: string,
  releaseMarkerPath?: string,
): Promise<void> {
  // This child has no launch binding or handles for the parent's watchers.
  const failures: unknown[] = [];
  const strict = async (operation: () => Promise<unknown>): Promise<void> => {
    try { await operation(); } catch (error) { failures.push(error); }
  };

  await strict(() => reapPostLaunchOrphanedMcpProcesses());
  await strict(() => flushNotifyFallbackOnce(cwd, { sessionId }));
  await strict(() => flushHookDerivedWatcherOnce(cwd));
  if (projectLocalCodexHomeForCleanup) {
    await strict(() => cleanCodexModelAvailabilityNuxIfNeeded(join(projectLocalCodexHomeForCleanup, "config.toml")));
  }
  await strict(() => removeSessionLaunchContext(cwd, sessionId));
  await strict(async () => {
    const { onSessionEnd } = await import("../wiki/lifecycle.js");
    onSessionEnd({ cwd, session_id: sessionId });
  });
  await strict(() => cleanupPostLaunchModeStateFiles(cwd, sessionId));
  await strict(async () => {
    const { notifyLifecycle } = await import("../notifications/index.js");
    await notifyLifecycle("session-end", {
      sessionId, projectPath: cwd, projectName: basename(cwd), reason: "session_exit",
    });
  });
  await strict(async () => {
    const { markOwnedTeamsLeaderSessionStopped } = await import("../team/state.js");
    await markOwnedTeamsLeaderSessionStopped(cwd, sessionId);
  });
  await strict(() => emitNativeHookEvent(cwd, "session-end", {
    session_id: sessionId,
    context: buildNativeHookBaseContext(cwd, sessionId, "finished", {
      project_path: cwd, project_name: basename(cwd), reason: "session_exit", status: "finished",
    }),
  }));
  await strict(() => cleanupRuntimeCodexHome(runtimeCodexHomeForCleanup, projectLocalCodexHomeForCleanup));
  if (releaseMarkerPath) await strict(() => rm(releaseMarkerPath, { force: true }));
  if (failures.length > 0) throw new AggregateError(failures, "detached post-launch lifecycle cleanup failed");
}

async function emitNativeHookEvent(
  cwd: string,
  event: "session-start" | "session-end" | "session-idle" | "turn-complete",
  opts: {
    session_id?: string;
    thread_id?: string;
    turn_id?: string;
    mode?: string;
    context?: Record<string, unknown>;
  } = {},
): Promise<void> {
  const payload = buildHookEvent(event, {
    source: "native",
    context: opts.context || {},
    session_id: opts.session_id,
    thread_id: opts.thread_id,
    turn_id: opts.turn_id,
    mode: opts.mode,
  });
  await dispatchHookEvent(payload, {
    cwd,
    enabled: true,
  });
}

function notifyFallbackPidPath(binding: LaunchSessionBinding): string {
  return join(binding.canonicalRealpath, "notify-fallback.pid");
}

export function shouldDetachBackgroundHelper(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  // The long-running watcher/helper itself must stay detached so it can
  // survive parent loss. Windows Git Bash/MSYS uses a short hidden bootstrap
  // process so the detached helper is created without stealing focus.
  void env;
  void platform;
  return true;
}

export type BackgroundHelperLaunchMode =
  | "direct-detached"
  | "windows-msys-bootstrap";

export function resolveBackgroundHelperLaunchMode(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): BackgroundHelperLaunchMode {
  return platform === "win32" && isMsysOrGitBash(env, platform)
    ? "windows-msys-bootstrap"
    : "direct-detached";
}

export function buildWindowsMsysBackgroundHelperBootstrapScript(
  helperArgs: readonly string[],
  cwd: string,
): string {
  const helperArgsLiteral = JSON.stringify(helperArgs);
  const cwdLiteral = JSON.stringify(cwd);
  return [
    "const { spawn } = require('child_process');",
    `const child = spawn(process.execPath, ${helperArgsLiteral}, { cwd: ${cwdLiteral}, detached: true, stdio: 'ignore', windowsHide: true, env: process.env });`,
    "if (!child.pid) process.exit(1);",
    "process.stdout.write(String(child.pid));",
    "child.unref();",
  ].join("");
}

interface SpawnedWatcher {
  pid: number;
  startIdentity: string | null;
  child?: ChildProcess;
}

async function launchBackgroundHelper(
  helperArgs: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<SpawnedWatcher | undefined> {
  const launchMode = resolveBackgroundHelperLaunchMode(
    options.env,
    process.platform,
  );

  if (launchMode === "windows-msys-bootstrap") {
    const { spawnSync } = await import("child_process");
    const bootstrap = spawnSync(
      process.execPath,
      [
        "-e",
        buildWindowsMsysBackgroundHelperBootstrapScript(
          helperArgs,
          options.cwd,
        ),
      ],
      {
        cwd: options.cwd,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: options.env,
      },
    );

    if (bootstrap.error) {
      throw bootstrap.error;
    }

    if (bootstrap.status !== 0) {
      const detail = (bootstrap.stderr || bootstrap.stdout || "").trim();
      throw new Error(
        detail || `background helper bootstrap exited ${bootstrap.status}`,
      );
    }

    const helperPid = Number.parseInt((bootstrap.stdout || "").trim(), 10);
    if (!Number.isSafeInteger(helperPid) || helperPid <= 0) return;
    return { pid: helperPid, startIdentity: await readProcessStartIdentity(helperPid) };
  }

  const child = spawn(process.execPath, helperArgs, {
    cwd: options.cwd,
    detached: shouldDetachBackgroundHelper(options.env, process.platform),
    stdio: "ignore",
    windowsHide: true,
    env: options.env,
  });
  await once(child, "spawn");
  child.unref();
  if (!child.pid) return;
  const identity = await readProcessStartIdentity(child.pid);
  if (child.exitCode !== null || child.signalCode !== null) return;
  return { pid: child.pid, startIdentity: identity, child };
}

export type NotifyFallbackReapResult =
  | "missing"
  | "invalid"
  | "identity_mismatch"
  | "recent_active"
  | "reaped"
  | "failed";

const DEFAULT_NOTIFY_FALLBACK_REAP_GRACE_MS = 5000;

function resolveNotifyFallbackReapGraceMs(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number.parseInt(env.OMX_NOTIFY_FALLBACK_REAP_GRACE_MS || "", 10);
  if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  return DEFAULT_NOTIFY_FALLBACK_REAP_GRACE_MS;
}

function isWatcherRecordWithinReapGrace(
  record: WatcherPidRecord,
  nowMs = Date.now(),
  graceMs = resolveNotifyFallbackReapGraceMs(),
): boolean {
  if (graceMs <= 0 || !record.started_at) return false;
  const startedMs = Date.parse(record.started_at);
  if (!Number.isFinite(startedMs)) return false;
  const ageMs = nowMs - startedMs;
  return ageMs >= 0 && ageMs < graceMs;
}

function isLikelyOmxWatcherProcess(
  pid: number,
  execFileSyncFn: typeof execFileSync = execFileSync,
  platform: NodeJS.Platform = process.platform,
): boolean {
  // Native Windows uses the process birth identity for records that have it.
  if (platform === "win32") return false;
  try {
    const cmd = execFileSyncFn("ps", ["-p", String(pid), "-o", "command="], {
      encoding: "utf-8",
      timeout: 2000,
      windowsHide: true,
    }) as string;
    return cmd.includes("notify-fallback-watcher");
  } catch {
    return false;
  }
}

export async function reapStaleNotifyFallbackWatcher(
  pidPath: string,
  deps: {
    exists?: (path: string) => boolean;
    readFile?: (path: string, encoding: BufferEncoding) => Promise<string>;
    tryKillPid?: (pid: number, signal?: NodeJS.Signals) => boolean;
    hasErrnoCode?: (error: unknown, code: string) => boolean;
    warn?: (message?: unknown, ...optionalParams: unknown[]) => void;
    isWatcherProcess?: (pid: number) => boolean;
    readStartIdentity?: typeof readProcessStartIdentity;
    launchLineageToken?: string;
    nowMs?: () => number;
    reapGraceMs?: number;
  } = {},
): Promise<NotifyFallbackReapResult> {
  const exists = deps.exists ?? existsSync;
  if (!exists(pidPath)) return "missing";

  const { readFile } = await import("fs/promises");
  const readFileImpl = deps.readFile ?? readFile;
  const tryKillPidImpl = deps.tryKillPid ?? tryKillPid;
  const hasErrnoCodeImpl = deps.hasErrnoCode ?? hasErrnoCode;
  const warn = deps.warn ?? console.warn;
  const isWatcherProcessImpl = deps.isWatcherProcess ?? isLikelyOmxWatcherProcess;

  try {
    const record = parseWatcherPidRecord(await readFileImpl(pidPath, "utf-8"));
    if (!record) return "invalid";
    const matchesProcess = await watcherProcessMatches(record, deps.readStartIdentity);
    // A different bound token in this state root has already yielded the session pointer.
    const supersededLaunch = Boolean(
      deps.launchLineageToken && record.launch_lineage_token && record.launch_lineage_token !== deps.launchLineageToken,
    );
    const recent = !supersededLaunch && isWatcherRecordWithinReapGrace(
      record,
      deps.nowMs?.() ?? Date.now(),
      deps.reapGraceMs ?? resolveNotifyFallbackReapGraceMs(),
    );
    if (recent && (matchesProcess || (!record.process_start_identity && isWatcherProcessImpl(record.pid)))) {
      return "recent_active";
    }
    // A PID-only record can delay a duplicate launch during the grace window.
    // Signaling requires proof of the recorded process birth.
    if (!matchesProcess) return "identity_mismatch";
    tryKillPidImpl(record.pid, "SIGTERM");
    return "reaped";
  } catch (error: unknown) {
    if (!hasErrnoCodeImpl(error, "ESRCH")) {
      warn(
        "[omx] warning: failed to stop stale notify fallback watcher",
        {
          path: pidPath,
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
    return "failed";
  }
}

function tryKillPid(pid: number, signal: NodeJS.Signals = "SIGTERM"): boolean {
  try {
    process.kill(pid, signal);
    return true;
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    throw error;
  }
}

interface LaunchWatcherHandle {
  name: string;
  pidPath: string;
  watcher: SpawnedWatcher;
  recordBytes: string;
}

interface LaunchWatchers {
  notify?: LaunchWatcherHandle;
  derived?: LaunchWatcherHandle;
}

const launchWatchers = new WeakMap<LaunchSessionBinding, LaunchWatchers>();

async function launchOwnedWatcher(
  binding: LaunchSessionBinding,
  name: string,
  pidPath: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<LaunchWatcherHandle | undefined> {
  let watcher: SpawnedWatcher | undefined;
  try {
    await mkdir(dirname(pidPath), { recursive: true });
    watcher = await launchBackgroundHelper(args, options);
  } catch (error) {
    console.warn(`[omx] warning: failed to launch ${name}`, { path: pidPath, error });
    return;
  }
  if (!watcher) return;
  const recordBytes = JSON.stringify({
    pid: watcher.pid,
    process_start_identity: watcher.startIdentity,
    started_at: new Date().toISOString(),
    cwd: options.cwd,
    session_id: binding.canonicalSessionId,
    launch_lineage_token: binding.launchLineageToken,
  }, null, 2);
  try {
    publishWatcherPidFile(pidPath, recordBytes);
  } catch (error) {
    console.warn(`[omx] warning: failed to write ${name} pid file`, { path: pidPath, error });
  }
  return { name, pidPath, watcher, recordBytes };
}

async function startNotifyFallbackWatcher(
  cwd: string,
  binding: LaunchSessionBinding,
  options: { codexHomeOverride?: string; enableAuthority?: boolean; sessionId?: string },
): Promise<LaunchWatcherHandle | undefined> {
  const pidPath = notifyFallbackPidPath(binding);
  const reapResult = await reapStaleNotifyFallbackWatcher(pidPath, { launchLineageToken: binding.launchLineageToken });
  if (reapResult === "recent_active") return;

  if (!shouldEnableNotifyFallbackWatcher(process.env, process.platform)) return;

  const pkgRoot = getPackageRoot();
  const watcherScript = resolveNotifyFallbackWatcherScript(pkgRoot);
  const notifyScript = resolveNotifyHookScript(pkgRoot);
  if (!existsSync(watcherScript) || !existsSync(notifyScript)) return;

  const env = buildNotifyFallbackWatcherEnv({ ...process.env, OMX_TEAM_STATE_ROOT: binding.canonicalRealpath }, {
    codexHomeOverride: options.codexHomeOverride,
    omxRootOverride: resolveOmxRootForLaunch(cwd, process.env),
    enableAuthority: options.enableAuthority === true,
    sessionId: options.sessionId,
  });
  return launchOwnedWatcher(binding, "notify fallback watcher", pidPath, [
    watcherScript,
    "--cwd",
    cwd,
    "--notify-script",
    notifyScript,
    "--pid-file",
    pidPath,
    "--launcher-managed-pid-file",
    "--parent-pid",
    String(process.pid),
    ...(process.env.OMX_NOTIFY_FALLBACK_MAX_LIFETIME_MS
      ? ["--max-lifetime-ms", process.env.OMX_NOTIFY_FALLBACK_MAX_LIFETIME_MS]
      : []),
  ], { cwd, env });
}

async function startHookDerivedWatcher(cwd: string, binding: LaunchSessionBinding): Promise<LaunchWatcherHandle | undefined> {
  if (process.env.OMX_HOOK_DERIVED_SIGNALS !== "1") return;

  const pidPath = join(binding.canonicalRealpath, "hook-derived-watcher.pid");
  const watcherScript = resolveHookDerivedWatcherScript();
  if (!existsSync(watcherScript)) return;

  try {
    const previous = parseWatcherPidRecord(await readFile(pidPath, "utf-8"));
    if (previous && await watcherProcessMatches(previous)) tryKillPid(previous.pid, "SIGTERM");
  } catch (error) {
    if (!hasErrnoCode(error, "ENOENT")) {
      console.warn("[omx] warning: failed to stop stale hook-derived watcher", { path: pidPath, error });
    }
  }

  return launchOwnedWatcher(binding, "hook-derived watcher", pidPath, [watcherScript, "--cwd", cwd], {
    cwd,
    env: { ...process.env, OMX_TEAM_STATE_ROOT: binding.canonicalRealpath },
  });
}

async function stopLaunchWatcher(handle: LaunchWatcherHandle | undefined): Promise<void> {
  if (!handle) return;
  const { name, pidPath, watcher, recordBytes } = handle;
  try {
    const { pid, startIdentity, child } = watcher;
    const observedBirth = await readProcessStartIdentity(pid);
    const canCompareBirth = startIdentity !== null && observedBirth !== null;
    // A bootstrap PID has no local child handle to fall back on.
    if (!child && !canCompareBirth) return;
    if (!canCompareBirth || observedBirth === startIdentity) {
      if (child) child.kill("SIGTERM");
      else tryKillPid(pid, "SIGTERM");
    }
  } catch (error) {
    console.warn(`[omx] warning: failed to stop ${name} process`, { path: pidPath, error });
    return;
  }
  try {
    removeWatcherPidFileIfUnchanged(pidPath, recordBytes);
  } catch (error) {
    if (!hasErrnoCode(error, "ENOENT")) {
      console.warn(`[omx] warning: failed to remove ${name} pid file`, { path: pidPath, error });
    }
  }
}

async function flushNotifyFallbackOnce(
  cwd: string,
  options: { codexHomeOverride?: string; enableAuthority?: boolean; sessionId?: string; stateDir?: string } = {},
): Promise<void> {
  if (!shouldEnableNotifyFallbackWatcher(process.env, process.platform)) return;
  const { spawnSync } = await import("child_process");
  const pkgRoot = getPackageRoot();
  const watcherScript = resolveNotifyFallbackWatcherScript(pkgRoot);
  const notifyScript = resolveNotifyHookScript(pkgRoot);
  if (!existsSync(watcherScript) || !existsSync(notifyScript)) return;
  spawnSync(
    process.execPath,
    [watcherScript, "--once", "--cwd", cwd, "--notify-script", notifyScript],
    {
      cwd,
      stdio: "ignore",
      timeout: 45_000,
      windowsHide: true,
      env: buildNotifyFallbackWatcherEnv({
        ...process.env,
        ...(options.stateDir ? { OMX_TEAM_STATE_ROOT: options.stateDir } : {}),
      }, {
        codexHomeOverride: options.codexHomeOverride,
        enableAuthority: options.enableAuthority === true,
        sessionId: options.sessionId,
      }),
    },
  );
}

async function flushHookDerivedWatcherOnce(cwd: string, stateDir?: string): Promise<void> {
  if (process.env.OMX_HOOK_DERIVED_SIGNALS !== "1") return;
  const { spawnSync } = await import("child_process");
  const pkgRoot = getPackageRoot();
  const watcherScript = resolveHookDerivedWatcherScript(pkgRoot);
  if (!existsSync(watcherScript)) return;
  spawnSync(process.execPath, [watcherScript, "--once", "--cwd", cwd], {
    cwd,
    stdio: "ignore",
    timeout: 3000,
    windowsHide: true,
    env: {
      ...process.env,
      ...(stateDir ? { OMX_TEAM_STATE_ROOT: stateDir } : {}),
      OMX_HOOK_DERIVED_SIGNALS: "1",
    },
  });
}

// Canonicalize a path for comparing a registry `source_cwd` against the current
// working directory. `process.cwd()` resolves symlinks (e.g. macOS `/var` ->
// `/private/var`), so registry values must be canonicalized the same way or the
// run-dir fallback never matches. Falls back to `resolve` when the path is
// missing (realpathSync requires an existing target).
function canonicalizePathForRunDirMatch(p: string): string {
  try {
    return realpathSync(resolve(p));
  } catch {
    return resolve(p);
  }
}


async function listHookVisibleRunDirStateRefs(cwd: string): Promise<ModeStateFileRef[]> {
  const runsRoot = resolveMadmaxRunsRoot(process.env);
  const registryPath = join(runsRoot, "registry.jsonl");
  const runDirs = new Set<string>();
  const canonicalCwd = canonicalizePathForRunDirMatch(cwd);
  const canonicalRunsRoot = resolve(runsRoot);

  const addRecord = (raw: unknown): void => {
    if (!raw || typeof raw !== "object") return;
    const record = raw as Record<string, unknown>;
    const sourceCwd = typeof record.source_cwd === "string" ? record.source_cwd.trim() : "";
    const worktreeCwd = typeof record.worktree_cwd === "string" ? record.worktree_cwd.trim() : "";
    const runDir = typeof record.run_dir === "string"
      ? record.run_dir.trim()
      : typeof record.cwd === "string"
        ? record.cwd.trim()
        : "";
    if (!sourceCwd || !runDir) return;

    try {
      if (
        canonicalizePathForRunDirMatch(sourceCwd) !== canonicalCwd
        && (!worktreeCwd || canonicalizePathForRunDirMatch(worktreeCwd) !== canonicalCwd)
      ) return;
      const resolvedRunDir = resolve(runDir);
      if (
        resolvedRunDir !== canonicalRunsRoot
        && !resolvedRunDir.startsWith(`${canonicalRunsRoot}/`)
      ) return;
      runDirs.add(resolvedRunDir);
    } catch {
      return;
    }
  };

  try {
    const rawRegistry = await readFile(registryPath, "utf-8");
    for (const line of rawRegistry.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        addRecord(JSON.parse(trimmed));
      } catch {
        continue;
      }
    }
  } catch {}

  try {
    const activeDir = join(runsRoot, MADMAX_DETACHED_ACTIVE_DIR);
    const files = await readdir(activeDir).catch(() => [] as string[]);
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        addRecord(JSON.parse(await readFile(join(activeDir, file), "utf-8")));
      } catch {
        continue;
      }
    }
  } catch {}

  const refs: ModeStateFileRef[] = [];
  const seenPaths = new Set<string>();
  for (const runDir of runDirs) {
    const stateDir = join(runDir, ".omx", "state");
    let sessionId: string | undefined;
    try {
      const session = JSON.parse(await readFile(join(stateDir, "session.json"), "utf-8")) as Record<string, unknown>;
      if (typeof session.session_id === "string" && session.session_id.trim()) {
        sessionId = session.session_id.trim();
      }
    } catch {}

    const candidateDirs = sessionId ? [join(stateDir, "sessions", sessionId), stateDir] : [stateDir];
    for (const dir of candidateDirs) {
      const files = await readdir(dir).catch(() => [] as string[]);
      for (const file of files) {
        if (!isModeStateFilename(file)) continue;
        const path = join(dir, file);
        if (seenPaths.has(path)) continue;
        seenPaths.add(path);
        refs.push({
          mode: file.slice(0, -"-state.json".length),
          path,
          scope: dir === stateDir ? "root" : "session",
        });
      }
    }
  }

  return refs.sort((a, b) => a.mode.localeCompare(b.mode));
}

interface AuthorizedRunStateSelection {
  refs: ModeStateFileRef[];
  sessionId: string;
  sessionDir: string;
  runCwd: string;
  treeDirectories: Map<string, DetachedBigintIdentity>;
  protectedFiles: Map<string, DetachedPinnedFile>;
  advisoryGenerationDir?: string;
  advisoryGenerationEntries?: Set<string>;
  record: MadmaxDetachedActiveRecord;
}

interface DetachedBigintIdentity {
  dev: bigint;
  ino: bigint;
  mode: bigint;
  nlink: bigint;
  kind: "directory" | "file";
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

interface DetachedPinnedFile {
  identity: DetachedBigintIdentity;
  content: string;
}

function detachedIdentity(stat: BigIntStats): DetachedBigintIdentity {
  return {
    dev: stat.dev,
    ino: stat.ino,
    mode: stat.mode,
    nlink: stat.nlink,
    kind: stat.isDirectory() ? "directory" : "file",
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
  };
}

function detachedIdentityMatches(left: DetachedBigintIdentity, right: DetachedBigintIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.mode === right.mode
    && left.nlink === right.nlink && left.kind === right.kind && left.size === right.size
    && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

function detachedDirectoryIdentityMatches(left: DetachedBigintIdentity, right: DetachedBigintIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.mode === right.mode
    && left.nlink === right.nlink && left.kind === "directory" && right.kind === "directory";
}

async function captureDetachedDirectory(path: string): Promise<DetachedBigintIdentity> {
  const before = await lstat(path, { bigint: true });
  if (!before.isDirectory() || before.isSymbolicLink() || await realpath(path) !== path) {
    throw new Error(`detached authority directory is not canonical: ${path}`);
  }
  return detachedIdentity(before);
}

async function readDetachedPinnedFile(path: string): Promise<DetachedPinnedFile> {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink()) throw new Error(`detached authority file is not regular: ${path}`);
  const handle = await open(path, fsConstants.O_RDONLY | historyNoFollowFlag());
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || !detachedIdentityMatches(detachedIdentity(before), detachedIdentity(opened))) {
      throw new Error(`detached authority file changed before open: ${path}`);
    }
    const content = (await handle.readFile()).toString("utf8");
    const afterHandle = await handle.stat({ bigint: true });
    const afterPath = await lstat(path, { bigint: true });
    const frozen = detachedIdentity(before);
    if (!detachedIdentityMatches(frozen, detachedIdentity(afterHandle))
      || !detachedIdentityMatches(frozen, detachedIdentity(afterPath))) {
      throw new Error(`detached authority file changed during read: ${path}`);
    }
    return { identity: frozen, content };
  } finally {
    await handle.close();
  }
}

function isCanonicalPathWithin(parent: string, child: string, allowEqual = false): boolean {
  const rel = relative(parent, child);
  if (rel === "") return allowEqual;
  return rel !== ".." && !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(rel);
}

async function selectAuthorizedHookVisibleRunDirState(cwd: string): Promise<AuthorizedRunStateSelection | null> {
  const runsRoot = resolveMadmaxRunsRoot(process.env);
  const activeDir = join(runsRoot, MADMAX_DETACHED_ACTIVE_DIR);
  const canonicalCwd = canonicalizePathForRunDirMatch(cwd);
  let canonicalRunsRoot: string;
  try {
    canonicalRunsRoot = realpathSync(resolve(runsRoot));
  } catch {
    return null;
  }

  const candidates: AuthorizedRunStateSelection[] = [];

  const files = await readdir(activeDir).catch(() => [] as string[]);
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const record = readMadmaxDetachedActiveRecord(join(activeDir, file));
    if (!record || file !== `${record.context_key}.json`) continue;
    if (!record.session_id || normalizeSessionId(record.session_id) !== record.session_id) continue;
    if (!hasMatchingMadmaxDetachedRuntimeBinding(record)) continue;
    if (
      canonicalizePathForRunDirMatch(record.source_cwd) !== canonicalCwd
      && (!record.worktree_cwd || canonicalizePathForRunDirMatch(record.worktree_cwd) !== canonicalCwd)
    ) continue;

    try {
      const canonicalRunDir = realpathSync(resolve(record.run_dir));
      if (!isCanonicalPathWithin(canonicalRunsRoot, canonicalRunDir)) {
        throw new Error("run directory escapes the authorized runs root");
      }
      const omxDir = join(canonicalRunDir, ".omx");
      const stateDir = join(omxDir, "state");
      const sessionsDir = join(stateDir, "sessions");
      const treeDirectories = new Map<string, DetachedBigintIdentity>();
      for (const path of [canonicalRunDir, omxDir, stateDir, sessionsDir]) {
        treeDirectories.set(path, await captureDetachedDirectory(path));
      }
      if (!isCanonicalPathWithin(canonicalRunDir, stateDir)) {
        throw new Error("state directory escapes the authorized run directory");
      }
      const protectedFiles = new Map<string, DetachedPinnedFile>();
      const pointerPath = join(stateDir, "session.json");
      const pointer = await readDetachedPinnedFile(pointerPath);
      protectedFiles.set(pointerPath, pointer);
      const session = JSON.parse(pointer.content) as Record<string, unknown>;
      if (session.session_id !== record.session_id) throw new Error("run session pointer changed");
      const sessionDir = join(sessionsDir, record.session_id);
      treeDirectories.set(sessionDir, await captureDetachedDirectory(sessionDir));
      if (!isCanonicalPathWithin(stateDir, sessionDir)) {
        throw new Error("session directory escapes the authorized state directory");
      }
      const refs: ModeStateFileRef[] = [];
      const stateFiles = await readdir(sessionDir).catch(() => [] as string[]);
      for (const stateFile of stateFiles) {
        if (!isModeStateFilename(stateFile)) continue;
        const path = join(sessionDir, stateFile);
        const snapshot = await readDetachedPinnedFile(path);
        protectedFiles.set(path, snapshot);
        refs.push({ mode: stateFile.slice(0, -"-state.json".length), path, scope: "session" });
      }
      const advisoryRootPath = join(sessionDir, "ralplan-advisory");
      let advisoryGenerationDir: string | undefined;
      let advisoryGenerationEntries: Set<string> | undefined;
      try {
        treeDirectories.set(advisoryRootPath, await captureDetachedDirectory(advisoryRootPath));
        const currentPath = join(advisoryRootPath, "current.json");
        const current = await readDetachedPinnedFile(currentPath);
        protectedFiles.set(currentPath, current);
        const generationId = (JSON.parse(current.content) as Record<string, unknown>).generation_id;
        if (typeof generationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(generationId)) {
          throw new Error("detached Advisory current generation is invalid");
        }
        const generationPath = join(advisoryRootPath, generationId);
        advisoryGenerationDir = generationPath;
        treeDirectories.set(generationPath, await captureDetachedDirectory(generationPath));
        advisoryGenerationEntries = new Set(await readdir(generationPath));
        for (const name of ["fence.json", "closeout-journal.json"] as const) {
          const path = join(generationPath, name);
          try { protectedFiles.set(path, await readDetachedPinnedFile(path)); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      candidates.push({
        refs: refs.sort((a, b) => a.mode.localeCompare(b.mode)),
        sessionDir,
        sessionId: record.session_id,
        runCwd: canonicalRunDir,
        treeDirectories,
        protectedFiles,
        ...(advisoryGenerationDir ? { advisoryGenerationDir } : {}),
        ...(advisoryGenerationEntries ? { advisoryGenerationEntries } : {}),
        record,
      });
    } catch (err) {
      throw new Error(`Refusing cancellation because detached run authority is invalid: ${record.run_dir}.`, { cause: err });
    }
  }

  if (candidates.length > 1) throw new Error("Refusing cancellation because multiple detached run authorities match.");
  if (candidates.length === 0) return null;
  return candidates[0];
}

function assertCancellationAuthorityPath(baseStateDir: string, authorityRoot: string): string {
  const resolvedBase = resolve(baseStateDir);
  const resolvedAuthority = resolve(authorityRoot);
  const baseStat = lstatSync(resolvedBase);
  if (!baseStat.isDirectory() || baseStat.isSymbolicLink() || realpathSync(resolvedBase) !== resolvedBase) {
    throw new Error(`Refusing cancellation through symlinked state authority root: ${baseStateDir}.`);
  }
  if (!isCanonicalPathWithin(resolvedBase, resolvedAuthority, true)) {
    throw new Error(`Refusing cancellation outside base state authority: ${authorityRoot}.`);
  }
  let current = resolvedBase;
  const rel = relative(resolvedBase, resolvedAuthority);
  for (const component of rel ? rel.split(/[\\/]+/) : []) {
    current = join(current, component);
    const componentStat = lstatSync(current);
    if (!componentStat.isDirectory() || componentStat.isSymbolicLink() || realpathSync(current) !== current) {
      throw new Error(`Refusing cancellation through symlinked authority component: ${current}.`);
    }
  }
  return resolvedAuthority;
}

function collectCancellationOwnerIds(baseStateDir: string, sessionId?: string): Set<string> {
  const ownerIds = new Set<string>();
  if (sessionId) ownerIds.add(sessionId);
  try {
    const pointer = JSON.parse(readFileSync(join(baseStateDir, "session.json"), "utf-8")) as Record<string, unknown>;
    for (const field of [
      "session_id",
      "native_session_id",
      "codex_session_id",
      "owner_omx_session_id",
      "owner_codex_session_id",
    ]) {
      const normalized = normalizeSessionId(pointer[field]);
      if (normalized) ownerIds.add(normalized);
    }
  } catch {}
  return ownerIds;
}

function assertCancellationOwnerMetadata(
  value: Record<string, unknown>,
  ownerIds: Set<string>,
  path: string,
): void {
  if (Object.prototype.hasOwnProperty.call(value, "session_id")) {
    const sessionId = normalizeSessionId(value.session_id);
    if (!sessionId || !ownerIds.has(sessionId)) {
      throw new Error(`Refusing contradictory session_id in ${path}.`);
    }
  }
  for (const ownerField of ["owner_omx_session_id", "owner_codex_session_id"] as const) {
    if (!Object.prototype.hasOwnProperty.call(value, ownerField)) continue;
    const rawOwner = value[ownerField];
    const blankOwner = typeof rawOwner === "string" && rawOwner.trim() === "";
    const owner = normalizeSessionId(rawOwner);
    if (!blankOwner && (!owner || !ownerIds.has(owner))) {
      throw new Error(`Refusing contradictory ${ownerField} in ${path}.`);
    }
  }
}

interface ExactSessionCancellationAuthority {
  readonly sessionId: string;
  readonly nativeSessionId: string;
  readonly authorityCwd: string;
}

async function resolveExactSessionCancellationAuthority(
  cwd: string,
  baseStateDir: string,
  sessionId: string | undefined,
): Promise<ExactSessionCancellationAuthority | undefined> {
  if (!sessionId) return undefined;
  let pointer: Awaited<ReturnType<typeof readSessionPointer>>;
  let authorityCwd = cwd;
  try {
    const rawPointer = JSON.parse(await readFile(join(baseStateDir, "session.json"), "utf-8")) as Record<string, unknown>;
    if (typeof rawPointer.cwd === "string" && rawPointer.cwd.trim()) authorityCwd = rawPointer.cwd.trim();
    pointer = await readSessionPointer(resolveSessionPointerContext(authorityCwd));
  } catch {
    return undefined;
  }
  const nativeSessionId = normalizeSessionId(pointer.state?.native_session_id);
  if (pointer.status !== "usable" || pointer.state?.session_id !== sessionId || !nativeSessionId) return undefined;
  try {
    const ownerEvidence = await readNativeSessionOwnerEvidence(authorityCwd, nativeSessionId);
    if (ownerEvidence.status !== "usable") return undefined;
  } catch {
    return undefined;
  }
  return { sessionId, nativeSessionId, authorityCwd };
}

function assertExactSkillOwner(
  value: Record<string, unknown>,
  authority: ExactSessionCancellationAuthority,
  path: string,
  allowStaleTopCodexOwner: boolean = false,
): void {
  if (
    Object.prototype.hasOwnProperty.call(value, "session_id")
    && normalizeSessionId(value.session_id) !== authority.sessionId
  ) {
    throw new Error(`Refusing contradictory session_id in ${path}.`);
  }
  if (Object.prototype.hasOwnProperty.call(value, "owner_omx_session_id")) {
    const rawOwner = value.owner_omx_session_id;
    const blankOwner = typeof rawOwner === "string" && rawOwner.trim() === "";
    const owner = normalizeSessionId(rawOwner);
    if (!blankOwner && (!owner || owner !== authority.sessionId)) {
      throw new Error(`Refusing contradictory owner_omx_session_id in ${path}.`);
    }
  }
  if (Object.prototype.hasOwnProperty.call(value, "owner_codex_session_id")) {
    const rawOwner = value.owner_codex_session_id;
    const blankOwner = typeof rawOwner === "string" && rawOwner.trim() === "";
    const owner = normalizeSessionId(rawOwner);
    if (!blankOwner && (!owner || (!allowStaleTopCodexOwner && owner !== authority.nativeSessionId))) {
      throw new Error(`Refusing contradictory owner_codex_session_id in ${path}.`);
    }
  }
}


function assertCompatibleNestedSkillOwners(
  value: Record<string, unknown>,
  authority: ExactSessionCancellationAuthority,
  path: string,
): void {
  if (!Object.prototype.hasOwnProperty.call(value, "active_skills")) return;
  if (!Array.isArray(value.active_skills)) {
    throw new Error(`Refusing malformed active_skills in ${path}.`);
  }
  for (const [index, skill] of value.active_skills.entries()) {
    const entryPath = `${path} active_skills[${index}]`;
    if (!skill || typeof skill !== "object" || Array.isArray(skill)) {
      throw new Error(`Refusing malformed active_skills entry ${index} in ${path}.`);
    }
    const entry = skill as Record<string, unknown>;
    if (typeof entry.skill !== "string" || entry.skill.trim() === "") {
      throw new Error(`Refusing malformed skill in ${entryPath}.`);
    }
    for (const field of ["active"] as const) {
      if (Object.prototype.hasOwnProperty.call(entry, field) && typeof entry[field] !== "boolean") {
        throw new Error(`Refusing malformed ${field} in ${entryPath}.`);
      }
    }
    if (Object.prototype.hasOwnProperty.call(entry, "phase") && typeof entry.phase !== "string") {
      throw new Error(`Refusing malformed phase in ${entryPath}.`);
    }
    for (const [field, fieldValue] of Object.entries(entry)) {
      if (field.endsWith("_at") && typeof fieldValue !== "string") {
        throw new Error(`Refusing malformed ${field} in ${entryPath}.`);
      }
    }
    assertExactSkillOwner(entry, authority, entryPath);
  }
}

interface CancellationTestFaults {
  afterOpen?: () => Promise<void>;
  writeFailureMode?: string;
  rollbackFailureMode?: string;
}

interface CancellationFileIdentity {
  dev: number;
  ino: number;
}

export function cancellationFileIdentityMatches(
  frozen: CancellationFileIdentity,
  current: CancellationFileIdentity,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return sessionOwnerFileIdentityMatches(frozen, current, platform);
}

async function cancelModes(
  args: string[] = [],
  options: { cwd?: string; testFaults?: CancellationTestFaults } = {},
): Promise<void> {

  const cwd = options.cwd ?? process.cwd();
  const nowIso = new Date().toISOString();
  if (args.length > 1 || args.some((arg) => arg !== "--force")) {
    const unsupported = args.find((arg) => arg !== "--force") ?? args[1] ?? "";
    throw new Error(unsupported === "--all"
      ? "omx cancel --all is not supported; broad workspace cancellation requires a separate command."
      : `Unknown cancel argument: ${unsupported}`);
  }
  const force = args.length === 1;
  try {
    const writableScope = await resolveWritableStateScope(cwd);
    const baseStateDir = getBaseStateDir(cwd);
    const exactAuthority = writableScope.source === "session"
      ? await resolveExactSessionCancellationAuthority(cwd, baseStateDir, writableScope.sessionId)
      : undefined;
    const expectedOwnerIds = collectCancellationOwnerIds(baseStateDir, writableScope.sessionId);


    const loadStates = async (
      refs: ModeStateFileRef[],
      authorityRoot: string,
      ownerIds: Set<string> = expectedOwnerIds,
      pinnedFiles?: Map<string, DetachedPinnedFile>,
    ) => {
      const loaded = new Map<
        string,
        {
          path: string;
          scope: "root" | "session";
          state: Record<string, unknown>;
          originalContent: string;
          dev: number;
          ino: number;
        }
      >();
      if (refs.length === 0) return loaded;
      const canonicalAuthorityRoot = assertCancellationAuthorityPath(
        authorityRoot === writableScope.stateDir ? baseStateDir : authorityRoot,
        authorityRoot,
      );
      for (const ref of refs) {
        const pinned = pinnedFiles?.get(ref.path);
        const fileStat = pinned ? null : lstatSync(ref.path);
        if (fileStat && (!fileStat.isFile() || fileStat.isSymbolicLink())) {
          throw new Error(`Refusing cancellation through non-regular state target ${ref.path}.`);
        }
        const canonicalPath = pinned ? ref.path : realpathSync(ref.path);
        const canonicalParent = realpathSync(dirname(ref.path));
        if (!isCanonicalPathWithin(canonicalAuthorityRoot, canonicalParent, true)
          || !isCanonicalPathWithin(canonicalAuthorityRoot, canonicalPath)) {
          throw new Error(`Refusing cancellation outside authorized state root: ${ref.path}.`);
        }
        const content = pinned?.content ?? await readFile(canonicalPath, "utf-8");
        let parsedState: Record<string, unknown>;
        try {
          const parsed = JSON.parse(content) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("state must be a JSON object");
          }
          parsedState = parsed as Record<string, unknown>;
        } catch (err) {
          logCliOperationFailure(err);
          throw new Error(`Refusing partial cancellation because ${ref.path} is malformed.`, { cause: err });
        }
        if (typeof parsedState.mode === "string" && parsedState.mode !== ref.mode) {
          throw new Error(`Refusing contradictory mode state in ${ref.path}.`);
        }
        if (ref.mode === SKILL_ACTIVE_STATE_MODE && exactAuthority) {
          const hasTopCodexOwner = Object.prototype.hasOwnProperty.call(parsedState, "owner_codex_session_id");
          const displacedOwnerId = hasTopCodexOwner
            ? normalizeSessionId(parsedState.owner_codex_session_id)
            : undefined;
          const blankTopCodexOwner = typeof parsedState.owner_codex_session_id === "string"
            && parsedState.owner_codex_session_id.trim() === "";
          if (hasTopCodexOwner && !blankTopCodexOwner && !displacedOwnerId) {
            throw new Error(`Refusing contradictory owner_codex_session_id in ${ref.path}.`);
          }
          assertExactSkillOwner(parsedState, exactAuthority, ref.path, hasTopCodexOwner);
          assertCompatibleNestedSkillOwners(parsedState, exactAuthority, ref.path);
          if (displacedOwnerId && displacedOwnerId !== exactAuthority.nativeSessionId) {
            let displacedEvidence: Awaited<ReturnType<typeof readNativeSessionOwnerEvidence>>;
            try {
              displacedEvidence = await readNativeSessionOwnerEvidence(exactAuthority.authorityCwd, displacedOwnerId);
            } catch (error) {
              throw new Error(`Refusing ambiguous displaced owner evidence for ${ref.path}.`, { cause: error });
            }
            if (displacedEvidence.status !== "absent" && displacedEvidence.status !== "stale-dead") {
              throw new Error(`Refusing non-stale displaced owner evidence for ${ref.path}.`);
            }
            parsedState.owner_codex_session_id = exactAuthority.nativeSessionId;
          }
        } else {
          assertCancellationOwnerMetadata(parsedState, ownerIds, ref.path);
          if (Object.prototype.hasOwnProperty.call(parsedState, "active_skills")) {
            if (!Array.isArray(parsedState.active_skills)) {
              throw new Error(`Refusing malformed active_skills in ${ref.path}.`);
            }
            for (const [index, skill] of parsedState.active_skills.entries()) {
              if (!skill || typeof skill !== "object" || Array.isArray(skill)) {
                throw new Error(`Refusing malformed active_skills entry ${index} in ${ref.path}.`);
              }
              assertCancellationOwnerMetadata(skill as Record<string, unknown>, ownerIds, `${ref.path} active_skills[${index}]`);
            }
          }
        }
        loaded.set(ref.mode, {
          path: canonicalPath,
          scope: ref.scope,
          state: parsedState,
          originalContent: content,
          dev: pinned ? Number(pinned.identity.dev) : fileStat!.dev,
          ino: pinned ? Number(pinned.identity.ino) : fileStat!.ino,
        });
      }
      return loaded;
    };

    const preferredRefs: ModeStateFileRef[] = writableScope.source === "root"
      ? (await readdir(writableScope.stateDir).catch(() => [] as string[]))
        .filter((file) => isModeStateFilename(file))
        .map((file) => ({
          mode: file.slice(0, -"-state.json".length),
          path: join(writableScope.stateDir, file),
          scope: "root" as const,
        }))
      : await listModeStateFilesWithScopePreference(cwd, writableScope.sessionId);
    const hasPreferredSessionStateFiles = preferredRefs.some((ref) => ref.scope === "session");
    const targetRefs = writableScope.source === "session"
      ? preferredRefs.filter((ref) => ref.scope === "session")
      : preferredRefs;

    let runSelection: AuthorizedRunStateSelection | null = null;

    let states = await loadStates(targetRefs, writableScope.stateDir, expectedOwnerIds);


    const hasActiveWorkflowMode = (entries: typeof states): boolean =>
      [...entries.entries()].some(
        ([mode, entry]) => mode !== SKILL_ACTIVE_STATE_MODE && entry.state.active === true,
      );
    if (
      writableScope.source === "root"
      && !hasActiveWorkflowMode(states)
      && !hasPreferredSessionStateFiles
    ) {
      runSelection = await selectAuthorizedHookVisibleRunDirState(cwd);
      if (runSelection) {
        const runOwnerIds = new Set([runSelection.sessionId]);
        const runDirStates = await loadStates(
          runSelection.refs,
          runSelection.sessionDir,
          runOwnerIds,
          runSelection.protectedFiles,
        );
        if (hasActiveWorkflowMode(runDirStates)) states = runDirStates;
        else runSelection = null;
      }
    }

    const assertRunAuthority = (): void => {
      if (runSelection && !hasMatchingMadmaxDetachedRuntimeBinding(runSelection.record)) {
        throw new Error("Refusing cancellation because detached run authority changed.");
      }
    };

    const currentSessionId = writableScope.sessionId ?? runSelection?.sessionId ?? "";

    const activeAdvisory = states.get("ralplan");
    if (activeAdvisory?.state.active === true && activeAdvisory.state.workflow_variant === "advisory") {
      if (!currentSessionId) throw new Error("Refusing Advisory cancellation without an authoritative session scope.");
      const { cancelRalplanConsensus } = await import("../ralplan/runtime.js");
      const cancellationCwd = runSelection ? runSelection.runCwd : cwd;
      let expectedModeIdentity = runSelection?.protectedFiles.get(activeAdvisory.path)?.identity;
      let expectedModeContent = activeAdvisory.originalContent;
      const detachedSessionSkillBaseline = runSelection
        ? [...runSelection.protectedFiles.entries()].find(([path]) => basename(path) === "skill-active-state.json"
          && path.split(sep).includes("sessions") && path.split(sep).includes(currentSessionId))?.[1].content
        : undefined;
      const detachedRootSkillBaseline = runSelection
        ? runSelection.protectedFiles.get(join(dirname(dirname(runSelection.sessionDir)), "skill-active-state.json"))?.content
        : undefined;
      let sessionModeMutationPending = false;
      const pendingProtectedMutations = new Set<string>();
      const revalidateDetachedAdvisoryAuthority = runSelection
          ? async (checkpoint: string): Promise<void> => {
            if (checkpoint === "mirror_session_mode" || checkpoint === "cancel_mode_update"
              || checkpoint === "mode_update_complete"
              || checkpoint === "mode_commit_ralplan.session-state") {
              sessionModeMutationPending = true;
            }
            assertRunAuthority();
            const stateDir = dirname(dirname(runSelection!.sessionDir));
            for (const [path, frozen] of runSelection!.treeDirectories) {
              let current: DetachedBigintIdentity;
              try { current = await captureDetachedDirectory(path); }
              catch (error) {
                throw new Error(`Refusing cancellation because detached directory is no longer canonical: ${path}.`, { cause: error });
              }
              if (!detachedDirectoryIdentityMatches(frozen, current)) {
                const isGeneration = path === runSelection!.advisoryGenerationDir;
                const stableObject = frozen.dev === current.dev && frozen.ino === current.ino
                  && frozen.mode === current.mode && frozen.kind === current.kind;
                if (isGeneration && stableObject && runSelection!.advisoryGenerationEntries) {
                  const entries = new Set(await readdir(path));
                  const allowed = [...entries].every((entry) => runSelection!.advisoryGenerationEntries!.has(entry)
                    || entry === "generation.lock" || entry === "fence.json" || entry === "closeout-journal.json"
                    || entry === "admin-event-0001.json"
                    || /^fence-event-[0-9]{4}\.json$/.test(entry));
                  if (allowed) {
                    runSelection!.advisoryGenerationEntries = entries;
                    runSelection!.treeDirectories.set(path, current);
                    continue;
                  }
                }
                if (stableObject) {
                  runSelection!.treeDirectories.set(path, current);
                  continue;
                }
                throw new Error(`Refusing cancellation because detached directory identity changed at ${checkpoint}: ${path}.`);
              }
            }
            const pointerPath = join(stateDir, "session.json");
            const pointerSnapshot = await readDetachedPinnedFile(pointerPath);
            const frozenPointer = runSelection!.protectedFiles.get(pointerPath);
            if (!frozenPointer || !detachedIdentityMatches(frozenPointer.identity, pointerSnapshot.identity)
              || frozenPointer.content !== pointerSnapshot.content) {
              throw new Error("Refusing cancellation because detached session pointer changed.");
            }
            const pointer = JSON.parse(pointerSnapshot.content) as Record<string, unknown>;
            if (pointer.session_id !== currentSessionId) {
              throw new Error("Refusing cancellation because detached session authority changed.");
            }
            for (const [path, frozen] of [...runSelection!.protectedFiles]) {
              if (path === pointerPath || path === activeAdvisory.path) continue;
              const snapshot = await readDetachedPinnedFile(path);
              if (!detachedIdentityMatches(frozen.identity, snapshot.identity) || frozen.content !== snapshot.content) {
                const isPendingSessionSkill = pendingProtectedMutations.has(path)
                  && basename(path) === "skill-active-state.json"
                  && path.split(sep).includes("sessions")
                  && path.split(sep).includes(currentSessionId);
                if (isPendingSessionSkill && checkpoint !== "journal_step_session_skill") continue;
                if (!pendingProtectedMutations.delete(path)) {
                  throw new Error(`Refusing cancellation because detached protected state changed at ${checkpoint}: ${path}.`);
                }
                if (basename(path) === "skill-active-state.json"
                  && path.split(sep).includes("sessions")
                  && path.split(sep).includes(currentSessionId)) {
                  const journalPath = runSelection!.advisoryGenerationDir
                    ? join(runSelection!.advisoryGenerationDir, "closeout-journal.json") : "";
                  const journalSnapshot = journalPath ? runSelection!.protectedFiles.get(journalPath) : undefined;
                  const journal = journalSnapshot
                    ? JSON.parse(journalSnapshot.content) as Record<string, unknown> : null;
                  const terminalSkillUpdates = journal && typeof journal.terminal_skill_updates === "object"
                    && journal.terminal_skill_updates !== null
                    ? journal.terminal_skill_updates as Record<string, unknown> : null;
                  const expectedTerminalState = terminalSkillUpdates?.session_skill;
                  const terminalModeState = journal?.terminal_mode_updates;
                  const terminalTimestamp = journal?.terminal_timestamp;
                  if (!expectedTerminalState || typeof expectedTerminalState !== "object" || Array.isArray(expectedTerminalState)) {
                    throw new Error("Refusing cancellation without a canonical detached Advisory session skill payload.");
                  }
                  if (!terminalModeState || typeof terminalModeState !== "object" || Array.isArray(terminalModeState)
                    || typeof terminalTimestamp !== "string" || terminalTimestamp.length === 0) {
                    throw new Error("Refusing cancellation without canonical detached Advisory terminal metadata.");
                  }
                  validateDetachedAdvisorySessionSkillTransition({
                    baseline: JSON.parse(detachedSessionSkillBaseline ?? frozen.content) as Record<string, unknown>,
                    rootBaseline: detachedRootSkillBaseline
                      ? JSON.parse(detachedRootSkillBaseline) as Record<string, unknown>
                      : null,
                    current: JSON.parse(snapshot.content) as Record<string, unknown>,
                    journalProjection: expectedTerminalState as Record<string, unknown>,
                    terminalModeState: {
                      ...activeAdvisory.state,
                      ...terminalModeState as Record<string, unknown>,
                    },
                    terminalTimestamp,
                    sessionId: currentSessionId,
                  });
                }
                runSelection!.protectedFiles.set(path, snapshot);
              }
            }
            if (checkpoint === "mode_commit_ralplan.session-skill-write"
              || checkpoint === "mirror_session_skill") {
              for (const path of runSelection!.protectedFiles.keys()) {
                if (basename(path) === "skill-active-state.json"
                  && path.split(sep).includes("sessions")
                  && path.split(sep).includes(currentSessionId)) {
                  pendingProtectedMutations.add(path);
                }
              }
            }
            if (runSelection!.advisoryGenerationDir) {
              for (const name of ["fence.json", "closeout-journal.json"] as const) {
                const path = join(runSelection!.advisoryGenerationDir, name);
                if (runSelection!.protectedFiles.has(path) || !pendingProtectedMutations.has(path)) continue;
                try {
                  runSelection!.protectedFiles.set(path, await readDetachedPinnedFile(path));
                  pendingProtectedMutations.delete(path);
                } catch (error) {
                  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
                }
              }
            }
            const modeSnapshot = await readDetachedPinnedFile(activeAdvisory.path);
            const content = modeSnapshot.content;
            if (!expectedModeIdentity) throw new Error("Refusing cancellation without a pinned detached Ralplan state.");
            if (sessionModeMutationPending) {
              const stillOriginal = detachedIdentityMatches(modeSnapshot.identity, expectedModeIdentity)
                && content === expectedModeContent;
              if (!stillOriginal) {
                const parsed = JSON.parse(content) as Record<string, unknown>;
                if (parsed.mode !== "ralplan" || parsed.workflow_variant !== "advisory"
                  || parsed.advisory_generation_id !== activeAdvisory.state.advisory_generation_id
                  || parsed.session_id !== currentSessionId || parsed.active !== false) {
                  throw new Error("Refusing cancellation because detached Advisory mode mutation was not canonical.");
                }
                expectedModeIdentity = modeSnapshot.identity;
                expectedModeContent = content;
                sessionModeMutationPending = false;
              }
            } else if (!detachedIdentityMatches(modeSnapshot.identity, expectedModeIdentity) || content !== expectedModeContent) {
              throw new Error(`Refusing cancellation because detached Ralplan state changed at ${checkpoint}.`);
            }
            if (runSelection!.advisoryGenerationDir) {
              const fencePath = join(runSelection!.advisoryGenerationDir, "fence.json");
              const journalPath = join(runSelection!.advisoryGenerationDir, "closeout-journal.json");
              if (["fence_create", "fence_recovery_required", "fence_terminal", "admin_fence_event"].includes(checkpoint)) {
                pendingProtectedMutations.add(fencePath);
              }
              if (checkpoint === "journal_prepare" || checkpoint.startsWith("journal_step_")
                || checkpoint === "journal_commit" || checkpoint === "journal_fence_terminal") {
                pendingProtectedMutations.add(journalPath);
              }
            }
          }
        : undefined;
      const cancelled = await cancelRalplanConsensus(cancellationCwd, currentSessionId, {
        revalidateAuthority: revalidateDetachedAdvisoryAuthority,
      });
      if (!cancelled) throw new Error("Refusing false Advisory cancellation success: the selected generation was not terminalized.");
      console.log("Cancelled: ralplan");
      return;
    }

    const changed = new Set<string>();
    const reported = new Set<string>();

    const cancelMode = (
      mode: string,
      phase: string = "cancelled",
      reportIfWasActive: boolean = true,
    ): void => {
      const entry = states.get(mode);
      if (!entry) return;
      const wasActive = entry.state.active === true;
      const needsChange =
        entry.state.active !== false ||
        entry.state.current_phase !== phase ||
        typeof entry.state.completed_at !== "string" ||
        String(entry.state.completed_at).trim() === "";
      if (!needsChange) return;
      entry.state.active = false;
      entry.state.current_phase = phase;
      entry.state.completed_at = nowIso;
      entry.state.last_turn_at = nowIso;
      if (phase === "cancelled" && mode === "autopilot") {
        entry.state.run_outcome = "cancelled";
        entry.state.lifecycle_outcome = terminalLifecycleOutcomeFromRunOutcome("cancelled");
        delete entry.state.terminal_outcome;
      }
      if (mode === SKILL_ACTIVE_STATE_MODE) {
        entry.state.phase = phase;
        const activeSkills = Array.isArray(entry.state.active_skills)
          ? entry.state.active_skills
          : [];
        entry.state.active_skills = activeSkills.map((skill) => (
          skill && typeof skill === "object"
            ? { ...(skill as Record<string, unknown>), active: false, phase }
            : skill
        ));
      }
      changed.add(mode);
      if (reportIfWasActive && wasActive && mode !== SKILL_ACTIVE_STATE_MODE) reported.add(mode);
    };

    const linkedRalphMode = (state: Record<string, unknown>): "ultrawork" | "ecomode" | undefined => {
      if (state.linked_ultrawork === true || state.linked_mode === "ultrawork") return "ultrawork";
      if (state.linked_ecomode === true || state.linked_mode === "ecomode") return "ecomode";
      return undefined;
    };

    const cancelRalphSkillEntries = (linkedMode: "ultrawork" | "ecomode" | undefined): void => {
      const entry = states.get(SKILL_ACTIVE_STATE_MODE);
      if (!entry) return;
      const matchingSkills = new Set(["ralph", ...(linkedMode ? [linkedMode] : [])]);
      const activeSkills = Array.isArray(entry.state.active_skills)
        ? entry.state.active_skills
        : [];
      let changedSkillEntries = false;
      const nextSkills = activeSkills.map((skill) => {
        if (!skill || typeof skill !== "object" || Array.isArray(skill)) return skill;
        const skillEntry = skill as Record<string, unknown>;
        if (skillEntry.active === false || typeof skillEntry.skill !== "string" || !matchingSkills.has(skillEntry.skill)) {
          return skill;
        }
        changedSkillEntries = true;
        return { ...skillEntry, active: false, phase: "cancelled" };
      });
      const remainingActiveSkills = nextSkills.filter((skill): skill is Record<string, unknown> => (
        !!skill && typeof skill === "object" && !Array.isArray(skill)
          && (skill as Record<string, unknown>).active !== false
      ));
      if (!changedSkillEntries) {
        if (entry.state.active !== true) return;
        if (typeof entry.state.skill !== "string" || !matchingSkills.has(entry.state.skill)) return;
      }
      entry.state.active_skills = nextSkills;
      entry.state.updated_at = nowIso;
      entry.state.last_turn_at = nowIso;
      if (remainingActiveSkills.length > 0) {
        const primary = remainingActiveSkills[0];
        entry.state.active = true;
        entry.state.skill = primary.skill;
        if (typeof primary.phase === "string") {
          entry.state.phase = primary.phase;
          entry.state.current_phase = primary.phase;
        } else {
          delete entry.state.phase;
          delete entry.state.current_phase;
        }
        delete entry.state.completed_at;
      } else {
        entry.state.active = false;
        entry.state.skill = "";
        entry.state.phase = "cancelled";
        entry.state.current_phase = "cancelled";
        entry.state.completed_at = nowIso;
      }
      changed.add(SKILL_ACTIVE_STATE_MODE);
    };

    const ralph = states.get("ralph");
    const hadActiveRalph = !!(ralph && ralph.state.active === true);
    if (ralph && ralph.state.active === true) {
      const linkedMode = linkedRalphMode(ralph.state);
      if (linkedMode) cancelMode(linkedMode, "cancelled", true);
      cancelMode("ralph", "cancelled", true);
      cancelRalphSkillEntries(linkedMode);
    }

    if (!hadActiveRalph) {
      for (const [mode, entry] of states.entries()) {
        if (entry.state.active === true) cancelMode(mode, "cancelled", true);
      }
    }

    if (force && currentSessionId) {
      const stopStateEntries = [...states.entries()].filter(([mode]) => mode === "native-stop");
      for (const [, entry] of stopStateEntries) {
        const sessions = entry.state.sessions && typeof entry.state.sessions === "object" && !Array.isArray(entry.state.sessions)
          ? { ...(entry.state.sessions as Record<string, unknown>) }
          : null;
        if (!sessions || !Object.prototype.hasOwnProperty.call(sessions, currentSessionId)) continue;
        delete sessions[currentSessionId];
        entry.state.sessions = sessions;
        changed.add("native-stop");
      }
    }

    const commitCancellation = async () => {
      const orderedChanges = [...changed]
        .sort((left, right) => {
          if (left === "ralph") return 1;
          if (right === "ralph") return -1;
          return left.localeCompare(right);
        })
        .map((mode) => {
          const entry = states.get(mode);
          if (!entry) throw new Error(`Missing frozen cancellation entry for ${mode}.`);
          return { mode, entry, nextContent: JSON.stringify(entry.state, null, 2) };
        });
      const opened: Array<{ mode: string; entry: (typeof states extends Map<string, infer T> ? T : never); nextContent: string; handle: Awaited<ReturnType<typeof open>> }> = [];
      try {
        for (const change of orderedChanges) {
          assertRunAuthority();
          const handle = await open(change.entry.path, fsConstants.O_RDWR | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
          const currentStat = await handle.stat();
          if (
            !currentStat.isFile() || currentStat.nlink !== 1
            || !cancellationFileIdentityMatches(change.entry, currentStat)
          ) {
            await handle.close();
            throw new Error(`Refusing cancellation because state identity changed: ${change.entry.path}.`);
          }
          const currentContent = await handle.readFile({ encoding: "utf-8" });
          if (currentContent !== change.entry.originalContent) {
            await handle.close();
            throw new Error(`Refusing cancellation because state content changed: ${change.entry.path}.`);
          }
          opened.push({ ...change, handle });
        }

        await options.testFaults?.afterOpen?.();
        const assertVisible = (change: (typeof opened)[number]) => {
          const visible = lstatSync(change.entry.path);
          if (!visible.isFile() || visible.nlink !== 1
            || !cancellationFileIdentityMatches(change.entry, visible)) {
            throw new Error("Cancellation target replaced while open: " + change.entry.path);
          }
        };
        const committed: typeof opened = [];
        const cancellationTestWriteFailureMode = options.testFaults?.writeFailureMode;
        const cancellationTestRollbackFailureMode = options.testFaults?.rollbackFailureMode;
        try {
          for (const openedEntry of opened) {
            assertRunAuthority();
            assertVisible(openedEntry);
            committed.push(openedEntry);
            if (cancellationTestWriteFailureMode === openedEntry.mode) {
              throw new Error(`Injected cancellation write failure for ${openedEntry.mode}.`);
            }
            await openedEntry.handle.truncate(0);
            await openedEntry.handle.write(openedEntry.nextContent, 0, "utf-8");
            await openedEntry.handle.sync();
          }
          for (const change of opened) assertVisible(change);
        } catch (writeError) {
          let rollbackFailureCount = 0;
          const rollbackFailureSample: string[] = [];
          for (const committedEntry of committed.reverse()) {
            try {
              // Never restore through a descriptor that no longer belongs
              // to the frozen name or that has gained another link.
              assertVisible(committedEntry);
              if ((await committedEntry.handle.stat()).nlink !== 1) {
                throw new Error("Refusing rollback through a linked cancellation target.");
              }
              if (cancellationTestRollbackFailureMode === committedEntry.mode) {
                throw new Error(`Injected cancellation rollback failure for ${committedEntry.mode}.`);
              }
              await committedEntry.handle.truncate(0);
              await committedEntry.handle.write(committedEntry.entry.originalContent, 0, "utf-8");
              await committedEntry.handle.sync();
            } catch {
              rollbackFailureCount += 1;
              if (rollbackFailureSample.length < 3) {
                rollbackFailureSample.push(committedEntry.mode.replace(/[^A-Za-z0-9_-]/g, "_"));
              }
            }
          }
          if (rollbackFailureCount > 0) {
            const primaryMessage = writeError instanceof Error ? writeError.message : String(writeError);
            const sample = rollbackFailureSample.length > 0 ? `:${rollbackFailureSample.join(",")}` : "";
            throw new Error(`${primaryMessage} (cancellation_rollback_failed:${rollbackFailureCount}${sample}).`, { cause: writeError });
          }
          throw writeError;
        }
      } finally {
        await Promise.all(opened.map(({ handle }) => handle.close().catch(() => undefined)));
      }
    };

    // A summary is a derived record, never an active cancellation target.
    // Preserve the existing primary/skill rollback even if the summary is
    // unreadable. Detached sessions have a separate frozen authority set.
    const supervisor = changed.has("autopilot") && !runSelection ? states.get("autopilot") : undefined;
    if (supervisor) {
      await withModeBindingOwnerTransaction(supervisor.path, async () => {
        const revalidate = () => assertWritableStateScopeUnchanged(cwd, undefined, writableScope, baseStateDir);
        await revalidate();
        await commitCancellation();
        try {
          await refreshAutopilotRunState(dirname(supervisor.path), supervisor.state, writableScope.sessionId, revalidate);
        } catch (error) {
          throw new Error("Autopilot cancellation committed but the run summary could not be refreshed", { cause: error });
        }
      }, baseStateDir);
    } else {
      await commitCancellation();
    }

    for (const mode of reported) {
      console.log(`Cancelled: ${mode}`);
    }

    if (reported.size === 0) {
      console.log("No active modes to cancel.");
    }
  } catch (err) {
    logCliOperationFailure(err);
    process.exitCode = 1;
  }
}

/** Test-only entrypoint for deterministic transaction fault injection without runtime environment controls. */
export async function cancelModesForTest(
  cwd: string,
  args: string[],
  testFaults: CancellationTestFaults,
): Promise<void> {
  await cancelModes(args, { cwd, testFaults });
}

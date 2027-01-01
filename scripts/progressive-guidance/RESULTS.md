# Progressive guidance static baseline

Offline static measurement for #4524 / epic #4578, slice S6, rebased onto
current `dev` after template compaction (#4795) and native `SessionStart`
session-context delivery (#4808). This is a static byte inventory only. It
makes no model calls, runs no task trials, adds no runtime path, and does not
change the default guidance delivery channel. Worker composition runs in an
isolated temporary fixture under `os.tmpdir()` and removes it after measuring;
it does not write repository files.

## Reproduction

```bash
npm run build
node scripts/progressive-guidance/measure.mjs --json
node --test dist/scripts/__tests__/progressive-guidance-measure.test.js
```

The script imports production `renderAgentsTemplate`, generated-marker and
model-table rendering from `dist/`, measures `templates/AGENTS.md`, all eight
`scope x installMode x teamMode` production renders, the fixed fragments
delivered by the native `SessionStart` hook (`dist/hooks/session-context.js`),
and the single-workspace worker composition produced by `dist/team/worker-bootstrap.js`.
It uses empty `config.toml` input, an empty environment override, and a
nonexistent `codexHome` path for deterministic built-in model defaults. It only
reports.

## Fixed evaluation corpus (fixture only)

`scripts/progressive-guidance/evaluation-corpus.json` pins the fixed #4524
evaluation corpus: **8,005 bytes**, sha256
`41664de9439bb8e75d43b512fd69952db2af65b97e1392e6dbe4dac484a21677`, corpus id
`progressive-guidance-evaluation-v1`. It pins model `gpt-6.2-sol`, CLI
`oh-my-codex@0.28.0`, executor role settings (`prompts/executor.md`, reasoning
`medium`), the primary install profile `project/legacy/enabled`, all eight
setup profiles from #4522 and a deterministic synthetic workspace fixture.

The corpus covers all nine acceptance scenarios. `measure.mjs` validates the
fixture, reports coverage and scenario-level static checks; live model trials remain **unobserved** and are
blocked until `2026-12-26T22:18Z` by the account usage limit. No routing,
success, verification, retrieval, latency or token values have been recorded.

| Acceptance criterion | Scenario id | Fixture setup profile | Hooks | Expected first action | Live status |
| --- | --- | --- | --- | --- | --- |
| simple lookup | simple-lookup | project/legacy/disabled | available | read-only-lookup | unobserved |
| debugging | debugging | project/legacy/enabled | available | reproduce-failure-before-edit | unobserved |
| ambiguous requests | ambiguous-requests | project/legacy/enabled | available | ask-clarifying-question | unobserved |
| explicit workflows | explicit-workflows | project/plugin/enabled | available | load-selected-workflow-skill | unobserved |
| native delegation | native-delegation | user/plugin/enabled | available | spawn-read-only-native-explorer | unobserved |
| Team claim and completion | team-claim-and-completion | project/legacy/enabled | available | claim-task-before-edit | unobserved |
| cancellation | cancellation | project/plugin/enabled | available | validate-cancel-arguments-before-mutation | unobserved |
| recovery | recovery | user/legacy/enabled | available | read-persisted-state-before-acting | unobserved |
| unavailable hooks | unavailable-hooks | project/legacy/disabled | unavailable | detect-missing-hook-and-use-l0-guidance | unobserved |

### Offline scenario evidence

`measure.mjs` links each fixed corpus scenario to its fixture setup profile's production render: it checks the scenario's `requiredInvariants` against static render invariant checks, maps expected guidance layers to measured rendered layer bytes (`L0`–`L2`) and records runtime `L3` as unobserved, and reports the scenario's rendered, installed, fixed-session and worker byte totals alongside the measured-layer subset. Rows with `hooks=unavailable` intentionally report zero fixed session bytes because no `SessionStart` fragments are delivered. These are deterministic static fixture checks only: `L3` runtime state, runtime invariant behavior and all live metrics remain **unobserved**.

| Scenario | Setup profile | Hooks | Required invariants (static) | Expected layers | Measured layer bytes | Rendered bytes | Installed bytes | Fixed session bytes | Worker base / role bytes | Live status |
| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| simple-lookup | project/legacy/disabled | available | anchorResolution=present | L0 | L0 6,566 | 16,069 | 18,731 | 1,102 | 27,047 / 31,127 | unobserved |
| debugging | project/legacy/enabled | available | evidenceRequirements=present | L0, L2 | L0 8,046, L2 6,253 | 18,142 | 20,934 | 1,815 | 29,250 / 33,330 | unobserved |
| ambiguous-requests | project/legacy/enabled | available | approvalBoundaries=present | L0 | L0 8,046 | 18,142 | 20,934 | 1,815 | 29,250 / 33,330 | unobserved |
| explicit-workflows | project/plugin/enabled | available | anchorResolution=present | L0, L1 | L0 8,219, L1 3,626 | 18,315 | 21,107 | 1,815 | 29,423 / 33,503 | unobserved |
| native-delegation | user/plugin/enabled | available | nativeDelegation=present | L0, L2 | L0 8,153, L2 6,253 | 18,249 | 21,041 | 1,815 | 29,357 / 33,437 | unobserved |
| team-claim-and-completion | project/legacy/enabled | available | claimBeforeWork=present, teamProtocol=present, evidenceRequirements=present | L0, L1, L2, L3 | L0 8,046, L1 3,626, L2 6,253 | 18,142 | 20,934 | 1,815 | 29,250 / 33,330 | unobserved |
| cancellation | project/plugin/enabled | available | cancellationScope=present | L0, L1, L3 | L0 8,219, L1 3,626 | 18,315 | 21,107 | 1,815 | 29,423 / 33,503 | unobserved |
| recovery | user/legacy/enabled | available | anchorResolution=present | L0, L3 | L0 8,046 | 18,142 | 20,934 | 1,815 | 29,250 / 33,330 | unobserved |
| unavailable-hooks | project/legacy/disabled | unavailable | approvalBoundaries=present, evidenceRequirements=present | L0 | L0 6,566 | 16,069 | 18,731 | 0 | 27,047 / 31,127 | unobserved |

## Measured source snapshot (`9b6bf3d12df0494e94793aa377558fd5d59ea0e3`, 2026-12-31)

- `templates/AGENTS.md`: **19,905 bytes** (19.905 KB), 205 lines, sha256
  `368d7626dc75ff0d62671252380c398da02db83b40fc703c4a22f0c191f2cc08`.
- Plugin mirror: byte-identical.
- Measured sources: sha256 `1b89f9ea8a599924f9055aeb4918432ca83dc150794ea62dfdb3bb14d0e63f33`.
  Refresh this fingerprint from `measuredSources.sha256` in the measurement
  JSON when measured sources change. The baseline commit records provenance.
  The test also checks its source bytes and date when that commit is available.
- #4795 reduced the canonical template from 27,023 bytes at
  `7383fcdceb58b12b751df3e892ddff6c6556cce4` by 7,547 bytes (-27.9%) and moved
  Team model-resolution, composition and pipeline detail into
  `docs/shared/agent-tiers.md` and the installed Team skill. Later compactions
  (#4886, #4878, #4898) bring the baseline before this revision to 18,971 bytes, 8,052 bytes
  (-29.8%) below that revision. The current measured source is 19,905 bytes, 7,118 bytes
  (-26.3%) below the #4795 revision.

### #4524 provisional targets

The issue defines 1 KB as 1,000 bytes. `measure.mjs` reports these target
statuses from the canonical template only; a target with no candidate yet is
`no-candidate`, not a pass.

| Target | Range | Measured | Status |
| --- | --- | ---: | --- |
| Canonical bootstrap template | 15–18 KB (15,000–18,000 B) | 19,905 B | **Not met** — 1,905 B above the 18 KB upper bound |
| Staged template after workflow/role activation | 8–12 KB (8,000–12,000 B) | 13,124 B (offline module estimate) | **Not reachable** — 1,124 B above the 12 KB upper bound |
| L0 core alone (subset) | 5–8 KB (5,000–8,000 B) | 9,434 B (offline module estimate) | **Not reachable** — 1,434 B above the 8 KB upper bound |

No rendered or delivered candidate template exists; the staged and L0 numbers are
offline canonical-template module estimates described under
[Offline candidate layer budget](#offline-candidate-layer-budget).

For context, the production render before the generated marker/model table is
16,069–18,315 B (inside the 15–18 KB range for rendered outputs), but the
canonical template itself is 19,905 B and the full production output with the
model table is 18,731–21,107 B. Byte targets alone do not decide acceptance.

### Production renders

`rendered` is `renderAgentsTemplate` output before adding the generated marker
and live model table. `output` is the setup-shaped result after
`addGeneratedAgentsMarker` and `upsertAgentsModelTable`. Each render entry also
reports static `invariants` presence checks: anchor resolution (the canonical
link plus its heading target), approval boundaries, cancellation scope,
verification evidence and native delegation must be present in all eight
outputs, while claim-before-work and the Team protocol appear only when Team
mode is enabled. These are static content checks, not runtime invariant
verification.

| Scope | Install | Team | Rendered bytes | Model-table bytes | Output bytes |
| --- | --- | --- | ---: | ---: | ---: |
| user | legacy | enabled | 18,142 | 2,845 | 20,934 |
| user | legacy | disabled | 16,069 | 2,715 | 18,731 |
| user | plugin | enabled | 18,249 | 2,845 | 21,041 |
| user | plugin | disabled | 16,176 | 2,715 | 18,838 |
| project | legacy | enabled | 18,142 | 2,845 | 20,934 |
| project | legacy | disabled | 16,069 | 2,715 | 18,731 |
| project | plugin | enabled | 18,315 | 2,845 | 21,107 |
| project | plugin | disabled | 16,242 | 2,715 | 18,904 |

### Worker instruction composition

The worker measurement runs production `writeTeamWorkerInstructionsFile` and
`writeWorkerRoleInstructionsFile` on an isolated temporary fixture for each
setup combination. The fixture installs the setup-shaped production output in
the matching user (`CODEX_HOME/AGENTS.md`) or project (`leaderCwd/AGENTS.md`)
location, has no installed skills, uses team `progressive-guidance`, worker
`worker-1` and role `executor` (`prompts/executor.md` composed with
`composeRoleInstructionsForRole`, no resolved-model override), and uses the
single-workspace worker path. `worker base` is `worker-agents.md` (installed
AGENTS plus the 8,314-byte worker overlay); `worker role` is the per-worker
`AGENTS.md` after the 3,838-byte composed role prompt and wrapper. Generated
marker occurrences show how many installed `AGENTS.md` copies were composed.
Worker worktree runtime files embed absolute worktree and state paths and are
not included in this fixed table.

| Setup | Installed output bytes | Worker base bytes | Worker role bytes | Generated markers |
| --- | ---: | ---: | ---: | ---: |
| user/legacy/enabled | 20,934 | 29,250 | 33,330 | 1 |
| user/legacy/disabled | 18,731 | 27,047 | 31,127 | 1 |
| user/plugin/enabled | 21,041 | 29,357 | 33,437 | 1 |
| user/plugin/disabled | 18,838 | 27,154 | 31,234 | 1 |
| project/legacy/enabled | 20,934 | 29,250 | 33,330 | 1 |
| project/legacy/disabled | 18,731 | 27,047 | 31,127 | 1 |
| project/plugin/enabled | 21,107 | 29,423 | 33,503 | 1 |
| project/plugin/disabled | 18,904 | 27,220 | 31,300 | 1 |

A duplicate-scope fixture with both legacy team-enabled user and project
`AGENTS.md` copies produces a **50,185-byte** worker base and **54,265-byte**
worker role file with two generated markers, showing the repeated installed
template when both scopes carry OMX guidance.

### Static byte totals per setup profile

`measure.mjs` compiles the static totals below per setup profile from the
production renders, fixed root/leader `SessionStart` fragments and
single-workspace worker composition. Categories stay separate: template is the
canonical `templates/AGENTS.md` input, installed is that profile's setup-shaped
`AGENTS.md`, fixed session is the always-applicable root/leader `SessionStart`
fragment bytes (native subagent routing, compaction protocol and, only when
Team is enabled, the Team orchestrator overlay; dynamic sections are excluded
and dirty-worktree guidance remains conditional), and worker is the
single-workspace worker base and role fixture. Observed model input tokens are
**unobserved** for every profile because no live model trial has run.

| Setup profile | Template bytes | Installed bytes | Fixed session bytes | Conditional dirty-worktree bytes | Worker base bytes | Worker role bytes | Observed model input |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| user/legacy/enabled | 19,905 | 20,934 | 1,815 | 321 | 29,250 | 33,330 | unobserved |
| user/legacy/disabled | 19,905 | 18,731 | 1,102 | 321 | 27,047 | 31,127 | unobserved |
| user/plugin/enabled | 19,905 | 21,041 | 1,815 | 321 | 29,357 | 33,437 | unobserved |
| user/plugin/disabled | 19,905 | 18,838 | 1,102 | 321 | 27,154 | 31,234 | unobserved |
| project/legacy/enabled | 19,905 | 20,934 | 1,815 | 321 | 29,250 | 33,330 | unobserved |
| project/legacy/disabled | 19,905 | 18,731 | 1,102 | 321 | 27,047 | 31,127 | unobserved |
| project/plugin/enabled | 19,905 | 21,107 | 1,815 | 321 | 29,423 | 33,503 | unobserved |
| project/plugin/disabled | 19,905 | 18,904 | 1,102 | 321 | 27,220 | 31,300 | unobserved |

### Current template module bytes

The script partitions the template by top-level XML sections, `##` headings,
and the autonomy directive; trailing blank separators and closing wrapper tags
stay with the preceding module so the partition sums to the template size.
`roles` and `workflows` are container markers whose children are measured
separately. Placement prose follows the #4524 migration map and does not split
mixed sections.

| Module | Bytes | Candidate layer | Proposed placement |
| --- | ---: | --- | --- |
| autonomy-directive | 568 | L0 | L0: one decision boundary for proceeding, asking and stopping |
| intro | 1,238 | L0 | L0: identity, discovery and required anchors |
| guidance_schema_contract | 329 | L0 | L0: retain machine markers and required anchors; move maintainer instructions to schema docs |
| authority | 474 | L0 | L0: RFC 2119 terms and authority boundary; operating principles nested below |
| operating_principles | 1,947 | L0 | L0: shared principles once |
| roles | 8 | L0 | L0/L2 container: role boundaries at L0; specialist detail at L2 (child modules below) |
| child_agent_protocol | 640 | L2 | L0/L2: role limits at L0; worker-specific execution at L2 |
| model_routing | 323 | L2 | L0/L2: concise selection summary at L0; detailed specialist guidance at L2 |
| specialist_routing | 1,901 | L2 | L0/L2: concise selection summary at L0; detailed specialist guidance at L2 |
| agent_catalog | 245 | L2 | L0/L2: concise selection summary at L0; detailed specialist guidance at L2 |
| workflows | 12 | L1 | L0/L1 container: workflow selection at L0; workflow procedures at L1 (child modules below) |
| delegation_rules | 3,455 | L2 | L0/L2: mode choice and leader accountability at L0; worker details at L2 |
| keyword_detection | 1,015 | L1 | L0/L1: explicit invocation, hook priority and fallback at L0; workflow prerequisites at L1 |
| skills | 637 | L0 | L0: skill discovery and loading boundary; workflow details in installed skills |
| verification | 1,048 | L1 | L0/L1: one evidence loop at L0; stage checks at L1 |
| execution_protocols | 465 | L0 | L0: mode selection, stop/escalate, output and continuation rules |
| working-agreements | 1,177 | L1 | L0/L1: shared change and cleanup principles at L0; refactor procedure at L1 |
| cancellation | 241 | L1 | L0/L1: stop and ownership boundary at L0; cancellation procedure at L1 |
| state_management | 197 | L1 | L0/L1: stop and ownership boundary at L0; pointer to canonical invariants |
| durable-runtime-invariants-canonical-ssot | 3,768 | L0 | L0: keep the canonical section and anchor intact for the first experiment |
| setup | 217 | operator | Operator docs or a short discovery pointer |

### Offline candidate layer budget

`measure.mjs` assigns every measured template module to one offline candidate
layer using the #4524 migration map and reports exact layer bytes. Modules
whose placement spans layers are assigned whole to the later layer (`L0/L1` to
`L1`, `L0/L2` to `L2`) and retained in `L1` for the staged estimate; this is a
whole-module estimate, not a content split, and gives a lower-bound `L0` byte
total. It measures canonical template bytes only: no candidate template is
rendered, no installed, session or worker delivery changes, and no live metric
becomes observed.

| Layer | Bytes | Modules |
| --- | ---: | --- |
| L0 | 9,434 | autonomy-directive, intro, guidance_schema_contract, authority, operating_principles, roles, skills, execution_protocols, durable-runtime-invariants-canonical-ssot |
| L1 | 3,690 | workflows, keyword_detection, verification, working-agreements, cancellation, state_management |
| L2 | 6,564 | child_agent_protocol, model_routing, specialist_routing, agent_catalog, delegation_rules |
| operator | 217 | setup |
| unclassified | 0 | none |
| Total | 19,905 | all modules (matches canonical template bytes) |

The **L0-only** estimate is 9,434 B (sum of L0 modules), 1,434 B above the 8 KB
target upper bound; the **staged (L0+L1)** estimate is 13,124 B, 1,124 B above
the 12 KB target upper bound. Neither provisional target is reachable by
whole-module relocation alone: reaching 5–8 KB requires condensing or
relocating mandatory L0 content (for example the 3,768-byte canonical durable
section or the 1,947-byte operating principles), and reaching 8–12 KB requires
further condensation beyond moving the 6,564 bytes of L2 modules out. These are
offline template estimates only; full rendered and delivered totals for a real
candidate remain **unmeasured** because no candidate exists.

### Rendered candidate layer budget

The table below partitions each production `renderAgentsTemplate` output with
the same module parser and whole-module layer assignment. Unlike the canonical
source budget above, option markers, inactive branches and placeholder
substitutions are already applied. This is baseline rendered profile evidence,
not an extracted candidate: L2 content is still present in the full render and
the L0+L1 column is a subset estimate. Live metrics remain **unobserved**.

| Setup profile | Rendered L0 | Rendered L1 | Rendered L2 | Operator | Rendered total | Rendered L0+L1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| user/legacy/enabled | 8,046 | 3,626 | 6,253 | 217 | 18,142 | 11,672 |
| user/legacy/disabled | 6,566 | 3,359 | 5,927 | 217 | 16,069 | 9,925 |
| user/plugin/enabled | 8,153 | 3,626 | 6,253 | 217 | 18,249 | 11,779 |
| user/plugin/disabled | 6,673 | 3,359 | 5,927 | 217 | 16,176 | 10,032 |
| project/legacy/enabled | 8,046 | 3,626 | 6,253 | 217 | 18,142 | 11,672 |
| project/legacy/disabled | 6,566 | 3,359 | 5,927 | 217 | 16,069 | 9,925 |
| project/plugin/enabled | 8,219 | 3,626 | 6,253 | 217 | 18,315 | 11,845 |
| project/plugin/disabled | 6,739 | 3,359 | 5,927 | 217 | 16,242 | 10,098 |

Raw canonical layer bytes are 9,434 B for L0 and 13,124 B for L0+L1. Production
rendering removes 1,215–2,868 B from the L0 partition and 1,590–3,836 B from the
rendered template across profiles, chiefly through Team/install option
selection and stripping option markers. Against the provisional ranges, the
rendered L0 subset is inside 5–8 KB for four of eight profiles (6,566–6,739 B);
the four Team-enabled profiles exceed 8 KB (`user/legacy/enabled` 8,046 B,
46 B over; `project/legacy/enabled` 8,046 B, 46 B over; `user/plugin/enabled` 8,153 B,
153 B over; `project/plugin/enabled` 8,219 B, 219 B over). The rendered L0+L1
subset is inside 8–12 KB for all eight profiles (9,925–11,845 B). These are
module-subset estimates on baseline renders, not candidate results: no candidate
template exists, the canonical-template target statuses above remain
`no-candidate`, and mixed-section splits still need real extraction. They do
show that the canonical-source overage is partly an artifact of measuring
pre-render source (option markers and inactive branches) rather than installed
bytes, and that a real candidate must report both scopes.

## SessionStart session-context delivery (#4808)

`dev` no longer injects a session-scoped `model_instructions_file` or writes
the old generated agents overlay. Ordinary-session context that the durable
template cannot own is assembled by the native `SessionStart` hook and
returned as `hookSpecificOutput.additionalContext`. Launch context is
persisted once at launch: the launch appendix is replayed on every
SessionStart, while dirty-worktree guidance is derived from the launch fact and
delivered only on root `startup` when the current worktree is not confirmed
clean. This is a separate delivery channel from the installed `AGENTS.md`
measured above.

Canonical `SessionStart` context is skipped for unverified Team-worker and
native subagent `SessionStart` events that do not belong to the canonical
session (`skipCanonicalSessionStartContext` in
`src/scripts/codex-native-hook.ts`). It is delivered to root/leader sessions,
verified Team-worker sessions, and native subagent `SessionStart` events whose
parent belongs to the canonical session; workers use the separate worker
composition path.

Fixed fragments measured from production `dist/hooks/session-context.js`
(including `readTeamOrchestratorOverlay()`; byte counts include the delivered
section headers):

| Fragment | Bytes | Condition |
| --- | ---: | --- |
| native-subagent-routing | 709 | root/leader SessionStart, verified Team-worker SessionStart, and belonging native subagent SessionStart |
| compaction-protocol | 393 | root/leader SessionStart, verified Team-worker SessionStart, and belonging native subagent SessionStart |
| dirty-worktree-guidance | 321 | root/leader SessionStart on startup, when the session launch worktree was dirty and the current worktree is not confirmed clean |
| team-orchestrator-overlay | 713 | root/leader SessionStart, when Team mode is active for the session |

The full `SessionStart` `additionalContext` also includes dynamic sections
(execution environment, active modes, standing directives, project memory,
priority notes, Team/Ralph state, wiki context, subagent state, launch
appendix) and depends on live session/workspace state. It is not included in
the byte totals above and is not statically measurable.

## Not yet measured

The remaining #4524 acceptance criteria are still open and blocked on runtime
experiments outside this static slice:

- Fixed corpus covering simple lookup, debugging, ambiguous requests, explicit
  workflows, native delegation, Team claim/completion, cancellation, recovery
  and unavailable hooks: fixture is pinned and validated, but live comparison
  trials are **not run** (blocked until `2026-12-26T22:18Z` by the account usage
  limit); all live metrics are **unobserved**.
- Pin model, CLI version, role settings, install profile and fixture; repeat
  trials and report variance for routing errors, task success, missing
  verification, retrieval calls, time to first useful action, end-to-end
  latency and actual input tokens: fixture pins are recorded above, but repeat
  live trials are **not run**. Observed model input tokens and full
  session/worker delivery are **unobserved** here.
- Separate template, installed, session, worker and observed model input
  totals: template, eight static production renders, fixed SessionStart
  fragments, single-workspace worker composition (including a duplicate-scope
  fixture) and per-setup-profile static totals are measured; live session and
  worktree-worker delivery and observed model input totals are **not
  measured**.
- Run the eight setup combinations from #4522 and preserve anchor resolution,
  approval boundaries, claim-before-work, cancellation scope and evidence
  requirements: all eight static renders are measured and checked for static
  presence of those markers, and each corpus scenario's required invariants are checked
  offline against its fixture setup-profile render, but no runtime invariant
  verification has run.
- Agree acceptable task-success and retrieval-cost differences before trials:
  **not decided**. Byte targets alone do not decide acceptance.

The staged (8–12 KB) and L0-only (5–8 KB) candidate templates do not exist yet
and are not part of this slice. On canonical source, the offline module-level
layer budget shows neither provisional target is reachable by whole-module
relocation alone (L0 9,434 B, staged 13,124 B); baseline production renders put
the same module subsets inside both ranges for six of eight L0 profiles and all
eight staged profiles, but a real candidate still needs intra-module
condensing/extraction and must publish rendered and delivered totals alongside
the subset number. The
generation, ownership and worker-duplication tickets #4522, #4523 and #4521 and
the compaction/channel research #4310 are closed; #4524 remains the
evaluation/design gate.

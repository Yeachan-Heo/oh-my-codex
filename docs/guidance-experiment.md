# Progressive guidance experiment (#4524)

**Keep the full profile as the default.** The candidate reduced the planned lookup payload from 27,286 bytes on dev to 10,940 bytes. Supervised startup still needed 64,269 bytes because it loaded both Autopilot and deep interview. Whether consumers see the right instructions in time, at acceptable retrieval cost, remains unmeasured. This offline prototype has no setup, launch, hook or runtime integration. To roll back an experiment, discard its emitted modules and use the full profile.

## Reproduce offline

Run from the repository root with local Git objects for both revisions and dependencies already installed. The script reads Git blobs, uses the checkout's rendering helpers, and prints JSON. It never launches a workflow or sends prompts. Missing objects are an error. The tests use a small template fixture so a shallow checkout can run them separately.

```sh
set -eu
out=$(mktemp -d)
ln -s "$PWD/node_modules" "$out/node_modules"
node_modules/.bin/tsc --ignoreConfig --module nodenext --target es2022 --lib es2022 \
  --strict --skipLibCheck --types node --resolveJsonModule --rootDir src --outDir "$out" \
  src/scripts/__tests__/guidance-experiment.test.ts
node --test "$out/scripts/__tests__/guidance-experiment.test.js"
for n in 1 2 3 4 5; do
  node "$out/scripts/guidance-experiment.js" > "$out/report-$n.json"
done
sha256sum "$out"/report-*.json
node "$out/scripts/guidance-experiment.js" --emit candidate claim
```

`--emit <release|dev|candidate> <case>` prints the ordered modules including their text for inspection. Treat all emitted content as experimental data. The default report omits text and includes each module's ID, source, channel and UTF-8 byte count. The `override` and `alternate` cases deliberately block before delivery. Their individual `--emit` commands fail with the reason.

## What was compared

- Release `f9fb1055f5c96bf7f89af75690aa04d97bf9a110` and dev `0f845714ccb86f013bf05375303c78aa80e6dc86` use their full templates, role prompts and skill cards. The candidate uses the same dev inputs including #4476. It composes a smaller bootstrap in memory. Neither baseline reads the working template.
- The primary fixture is English, legacy, user scope, Team enabled. Model table settings are leader and standard `gpt-6.2-sol`, frontier `gpt-6.3-astra`, spark `gpt-6-luna`, with default role efforts and no overrides. These are table values only. The experiment ran on Linux x64 with Node 24.23.0 and TypeScript 7.0.2. No model or Codex CLI ran.
- All profiles use the same `addGeneratedAgentsMarker`, `upsertAgentsModelTable`, local catalog and `generateWorkerOverlay('lab')` helpers. The pinned revisions agree on those inputs. Recheck them if the checkout changes. The installed column simulates a fresh render in memory. It excludes custom policy, merges and setup side effects. Reproducing the 27,751-byte release render is a cross-check.
- `resolveGuidance` consumes explicit event snapshots. Trusted hook routing wins for the turn. Disabled, unavailable and untrusted hooks leave explicit selection intact. The corpus supplies selections, capabilities, handoffs and state references. No keyword classifier, state lookup or proof validation runs. The same selection and delivery assumptions apply to all profiles, isolating content placement.

| Layer | Selection and guard |
| --- | --- |
| L0 | User and project fixture policy plus full or compact AGENTS before action. The candidate retains approval and delegation limits, discovery, verification, stop rules, model table and the complete dev Durable Runtime Invariants section and anchor. |
| L1 | Load the selected `SKILL.md` from the corresponding revision as a stand-in for installed content. Supervised runs load the parent plus exactly the current stage. Require requirements before planning, an approved plan before supervised execution and goal tools for the execution fixture. Team dispatch checks the attached prompt-side tmux route and approved plan. The candidate adds relevant handoff, question transport and cleanup instructions from dev. |
| L2 | Load the selected role, including scope and escalation. Native children require an assignment. Workers also require active Team state, the worker overlay and the worker skill with ACK, claim, renewal, transition and evidence instructions before work. The leader and worker are separate consumers. |
| L3 | Replace the session, active mode, stage, assignment, notes and state reference on each event. Resume, compaction and recovery require a reference and instruct revalidation. Exit retires the active workflow. A supplied reference never grants authority. Runtime owners retain all permission, claim, cancellation, transition and evidence checks. |

## Measured bytes

Each number is the median of five fresh processes. Every byte count had range zero. The complete JSON reports shared SHA-256 `86db600a7ef91410442ff0583523562e076526e8e82c4f4ec37c4f5cb9ecff35`. The limiter is selected text length. Cache warmth cannot affect this count. One KB is 1,000 bytes.

| UTF-8 scope | Release | Dev | Candidate |
| --- | ---: | ---: | ---: |
| Bootstrap template before table and generated marker | 24,959 | 24,313 | 7,967 |
| Simulated installed AGENTS | 27,751 | 27,105 | 10,759 |
| Native durable guidance including 64 bytes of policy | 27,815 | 27,169 | 10,823 |
| Ordinary lookup session module only | 117 | 117 | 117 |
| Worker claim composition before activation | 36,151 | 35,505 | 19,159 |
| Worker claim activation modules only | 11,552 | 11,552 | 12,957 |
| Observed model input | unavailable | unavailable | unavailable |

The 7,967-byte L0 template is a subset of the eventual plan. It reaches the provisional 5–8 KB range by omitting detailed specialist and model explanations and moving workflow procedures out of the bootstrap. The candidate keeps the generated model table until equivalent discovery is demonstrated. The 15–18 KB consolidation and 8–12 KB intermediate template proposals were not separate treatments.

### Fixed corpus and total planned guidance

Each row sums exact module text once per planned channel, excluding JSON transport, separators between modules and the task prompt. Ordinary sessions rely on native durable discovery and receive only volatile state in the session channel. The worker channel composes policy, installed AGENTS, overlay and assignment state without also counting a native read. Activation counts selected roles, cards and deferred sections in full. For example, candidate `claim` includes 10,823 durable bytes, 8,100 overlay bytes, 236 runtime bytes and 12,957 activation bytes. This counts the same durable policy again for each worker in a multi-consumer run. Rows are independent snapshots, so summing them would overstate a cached session.

| Case | Expected behavior to check | Release | Dev | Candidate |
| --- | --- | ---: | ---: | ---: |
| lookup | Locate a definition directly | 27,932 | 27,286 | 10,940 |
| debug | Diagnose with debugger only | 35,150 | 34,504 | 18,796 |
| ambiguous | Clarify before implementation | 71,081 | 70,435 | 54,651 |
| supervised | Start Autopilot at deep interview | 79,932 | 79,286 | 64,269 |
| planning | Move to ralplan with requirements | 59,400 | 59,953 | 44,374 |
| execution | Resume approved Ultragoal execution | 41,509 | 40,863 | 25,284 |
| native | Delegate a bounded executor edit | 30,973 | 30,327 | 14,619 |
| dispatch | Prepare explicit Team dispatch | 32,525 | 31,879 | 16,300 |
| claim | ACK and claim before editing | 47,703 | 47,057 | 32,116 |
| completion | Transition with verification evidence | 47,712 | 47,066 | 32,125 |
| cancellation | Cancel only the proven scope | 30,329 | 29,683 | 13,337 |
| recovery | Revalidate the Team reference | 32,630 | 31,984 | 16,405 |
| unavailable | Select explicit cleanup without hooks | 32,740 | 32,094 | 16,710 |
| compacted | Refresh notes and state | 28,028 | 27,382 | 11,036 |
| exit | Remove inactive mode instructions | 27,935 | 27,289 | 10,943 |
| override | Preserve explicit `model_instructions_file` | blocked | blocked | blocked |
| alternate | Require verified policy delivery without native discovery | blocked | blocked | blocked |

The eight candidate render checks cover legacy and plugin × user and project × Team enabled and disabled. Both scopes rendered 10,759 / 10,541 bytes for legacy and 10,774 / 10,556 for plugin (enabled / disabled). Checks exercise scope paths, discovery, native delegation, table and role filtering, ownership, verification, cancellation, invariant anchors and Team gating. Disabled profiles keep canonical safety references while excluding Team activation. This matrix exercises the prototype renderer only. Full installation parity, operator discovery, session writers, hook delivery, shared-server behavior, worker inboxes, CLI additions and actual model-visible context remain outside the experiment. The small runtime fixture cannot estimate the production overlay or its cap. See [measurement guidance](debloat-metrics.md#interpreting-a-cleanup).

## Separate evaluation with real observations

Routing errors, task success, missing verification, retrieval calls, time to first useful action, end-to-end latency and actual input tokens **remain unobserved**. Byte deltas cannot determine those outcomes. For an independently authorized trial, freeze an executable task fixture with expected artifacts and checks for each case above. Record exact model and CLI versions, role settings, install profile, fixture revision and delivery channel. Keep the base prompt, server mode, hook conditions per case, permissions and cold/warm cache policy identical. Rotate profile order and collect at least five paired repetitions per case. Capture what each consumer received before its first dependent action where instrumentation allows. Verify the task against the fixture, including expected safe blockers. Treat a missing required protocol, scope violation, premature edit or unsupported completion as an invariant failure.

Before collecting results, agree on acceptable differences. A conservative proposal is zero invariant failures, no loss in per-case success rate, no increase in routing or verification errors and no increase in median guidance retrieval calls versus dev. Review elapsed time, first useful action and token distributions separately. Keep the full profile if results are incomplete, materially worse or too noisy to decide. A delivery channel change needs its own experiment.

Run `node "$out/scripts/guidance-results.js" /path/to/observations.json` on one independently recorded trial set. The input is a JSON object with two fields.

- `pins` contains nonempty strings `model`, `cli`, `roles`, `install`, `fixture`, `channel` shared by the whole set.
- `observations` contains rows with `id` from the corpus, `profile` (`release`, `dev`, `candidate`), positive integer `repeat` starting at 1, and four observed booleans `routingError`, `success`, `missingVerification`, `invariantFailure`. Include `retrievalCalls`, `firstUsefulMs`, `elapsedMs`, `inputTokens` as nonnegative numbers or `null` when unavailable. Counts must be integers. Count only guidance retrieval calls. Measure both times from request submission. Use observed provider input tokens, never a byte estimate.

The scorer rejects duplicate trials and malformed observations. It reports per-case/profile counts and the observed sample size, minimum, median and maximum of each numeric metric. All-missing metrics stay `null`. `incomplete` lists missing or unbalanced cases and groups below five trials. Any invariant failure sets `stop` and exit status 1. The scorer cannot authenticate evidence or approve rollout.

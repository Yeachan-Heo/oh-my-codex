import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function readProjectAgents(startDir: string): string {
	let currentDir = startDir;

	while (true) {
		const candidate = join(currentDir, "AGENTS.md");
		if (existsSync(candidate)) {
			const content = readFileSync(candidate, "utf-8");
			if (!/Team Worker Runtime Instructions/i.test(content)) {
				return content;
			}
		}

		const parentDir = dirname(currentDir);
		if (parentDir === currentDir) {
			break;
		}
		currentDir = parentDir;
	}

	return readFileSync(join(startDir, "AGENTS.md"), "utf-8");
}

const deepInterviewSkill = readFileSync(
	join(__dirname, "../../../skills/deep-interview/SKILL.md"),
	"utf-8",
);
const pluginDeepInterviewSkill = readFileSync(
	join(__dirname, "../../../plugins/oh-my-codex/skills/deep-interview/SKILL.md"),
	"utf-8",
);
const autopilotSkill = readFileSync(
	join(__dirname, "../../../skills/autopilot/SKILL.md"),
	"utf-8",
);
const templateAgents = readFileSync(
	join(__dirname, "../../../templates/AGENTS.md"),
	"utf-8",
);
const pluginTemplateAgents = readFileSync(
	join(__dirname, "../../../plugins/oh-my-codex/templates/AGENTS.md"),
	"utf-8",
);
const questionCoordinatorBridgeDoc = readFileSync(
	join(__dirname, "../../../docs/question-coordinator-bridge.md"),
	"utf-8",
);
const rootAgentsPath = join(__dirname, "../../../AGENTS.md");
const rootAgents = existsSync(rootAgentsPath)
	? readProjectAgents(join(__dirname, "../../.."))
	: null;

describe("deep-interview Ouroboros contract", () => {
	it("includes ambiguity gate math and intent-first scoring", () => {
		assert.match(deepInterviewSkill, /ambiguity/i);
		assert.match(deepInterviewSkill, /threshold/i);
		assert.match(deepInterviewSkill, /Greenfield: `ambiguity =/);
		assert.match(deepInterviewSkill, /Brownfield: `ambiguity =/);
		assert.match(deepInterviewSkill, /intent × 0\.30/i);
		assert.match(deepInterviewSkill, /Decision Boundaries/i);
	});

	it("adds intent-first concepts and readiness gates", () => {
		assert.match(deepInterviewSkill, /Intent \(why the user wants this\)/i);
		assert.match(deepInterviewSkill, /Desired Outcome/i);
		assert.match(deepInterviewSkill, /Out-of-Scope \/ Non-goals/i);
		assert.match(deepInterviewSkill, /Decision Boundaries/i);
		assert.match(deepInterviewSkill, /Reduce user effort/i);
		assert.match(deepInterviewSkill, /must be explicit/i);
		assert.match(deepInterviewSkill, /pressure pass/i);
	});

	it("prioritizes intent-boundary questioning before implementation detail", () => {
		const intentFirstIndex = deepInterviewSkill.indexOf(
			"Ask about intent and boundaries before implementation detail",
		);
		const weakDimIndex = deepInterviewSkill.indexOf(
			"Target the lowest-scoring dimension, but respect stage priority",
		);
		const artifactIndex = deepInterviewSkill.indexOf("Spec should include:");

		assert.notEqual(intentFirstIndex, -1);
		assert.notEqual(weakDimIndex, -1);
		assert.notEqual(artifactIndex, -1);
		assert.ok(intentFirstIndex < artifactIndex);
		assert.ok(weakDimIndex < artifactIndex);
	});
	it("includes challenge mode structure", () => {
		assert.match(deepInterviewSkill, /Contrarian/i);
		assert.match(deepInterviewSkill, /Simplifier/i);
		assert.match(deepInterviewSkill, /Ontologist/i);
	});

	it("strengthens questioning pressure on all four analysis axes", () => {
		assert.match(
			deepInterviewSkill,
			/Treat every answer as a claim to pressure-test before moving on/i,
		);
		assert.match(
			deepInterviewSkill,
			/demand evidence or examples, expose a hidden assumption, force a tradeoff or boundary, or reframe root cause vs symptom/i,
		);
		assert.match(
			deepInterviewSkill,
			/Do not rotate to a new clarity dimension just for coverage/i,
		);
		assert.match(
			deepInterviewSkill,
			/Prefer staying on the same thread for multiple rounds when it has the highest leverage/i,
		);
		assert.match(
			deepInterviewSkill,
			/Do not offer early exit before the first explicit assumption probe and one persistent follow-up have happened/i,
		);
		assert.match(
			deepInterviewSkill,
			/Round 4\+: allow explicit early exit with risk warning/i,
		);
	});

	it("routes facts before judgment without changing the deep-interview question source", () => {
		assert.match(deepInterviewSkill, /Route facts before judgment/i);
		assert.match(deepInterviewSkill, /\[from-code\]\[auto-confirmed\]/i);
		assert.match(deepInterviewSkill, /\[from-code\]/i);
		assert.match(deepInterviewSkill, /\[from-research\]/i);
		assert.match(deepInterviewSkill, /\[from-user\]/i);
		assert.match(deepInterviewSkill, /transcript\/spec labels only/i);
		assert.match(deepInterviewSkill, /never use them as `omx question` `source` values/i);
		assert.match(deepInterviewSkill, /runtime `source: "deep-interview"` contract/i);
		assert.match(deepInterviewSkill, /not interview rounds/i);
		assert.match(deepInterviewSkill, /do not call `omx question`/i);
		assert.match(deepInterviewSkill, /do not create a pending deep-interview question obligation/i);
		assert.match(deepInterviewSkill, /Auto-confirm only descriptive facts/i);
		assert.match(deepInterviewSkill, /decision-bearing question to the user as `\[from-user\]`/i);
	});

	it("prevents continuing ordinary questions after ambiguity falls below threshold", () => {
		assert.match(deepInterviewSkill, /Profile `max rounds` is a hard cap, not a target/i);
		assert.match(deepInterviewSkill, /Do not continue only to reach a numbered round count/i);
		assert.match(deepInterviewSkill, /Extra Socratic rigor does not override the active threshold/i);
		assert.match(deepInterviewSkill, /stop ordinary questioning/i);
		assert.match(deepInterviewSkill, /crystallize\/handoff when readiness gates pass/i);
		assert.match(deepInterviewSkill, /<= 0\.10.*final closure question/i);
	});

	it("adds Ouroboros-style rhythm, breadth, and practical closure guards", () => {
		assert.match(deepInterviewSkill, /Breadth Ledger/i);
		assert.match(deepInterviewSkill, /scope, constraints, outputs, verification, brownfield integration/i);
		assert.match(deepInterviewSkill, /guard, not a mandatory rotation rule/i);
		assert.match(deepInterviewSkill, /zoom out only when another material track remains unresolved/i);
		assert.match(deepInterviewSkill, /practical closure audit/i);
		assert.match(deepInterviewSkill, /another question would change execution materially/i);
		assert.match(deepInterviewSkill, /not merely polish wording or chase a narrow edge case/i);
		assert.match(deepInterviewSkill, /low ambiguity score as permission to audit closure/i);
		assert.match(deepInterviewSkill, /Dialectic Rhythm Guard/i);
		assert.match(deepInterviewSkill, /After 3 consecutive non-user or confirmation answers/i);
		assert.match(deepInterviewSkill, /must solicit direct human judgment/i);
	});

	it("grounds brownfield interviews in repo docs, terminology, and scenarios", () => {
		assert.match(
			deepInterviewSkill,
			/doc\/context grounding before user-facing questions/i,
		);
		assert.match(deepInterviewSkill, /applicable `AGENTS\.md` files/i);
		assert.match(deepInterviewSkill, /README\/getting-started docs/i);
		assert.match(deepInterviewSkill, /docs\/.*contracts\/plans\/ADRs/i);
		assert.match(deepInterviewSkill, /`CONTEXT\.md` or `CONTEXT-MAP\.md`/i);
		assert.match(deepInterviewSkill, /Docs\/Terminology Ledger/i);
		assert.match(deepInterviewSkill, /canonical terms already used by the repo/i);
		assert.match(deepInterviewSkill, /user terms that conflict with docs or current code behavior/i);
		assert.match(
			deepInterviewSkill,
			/Cross-check user claims about current behavior against code or documented contracts/i,
		);
		assert.match(
			deepInterviewSkill,
			/If docs and code disagree, ask a confirmation question that names both sources/i,
		);
		assert.match(deepInterviewSkill, /Terminologist/i);
		assert.match(
			deepInterviewSkill,
			/Stress-test the boundary with one concrete scenario or edge case/i,
		);
	});

	it("keeps durable documentation updates opt-in and preserves grounding for ultragoal handoff", () => {
		assert.match(
			deepInterviewSkill,
			/Durable docs, glossary, ADR, or memory updates are opt-in and public-safe only/i,
		);
		assert.match(
			deepInterviewSkill,
			/must not automatically create or dump public docs from interview transcripts/i,
		);
		assert.match(
			deepInterviewSkill,
			/Optional durable documentation recommendations, explicitly marked opt-in and public-safe/i,
		);
		assert.match(
			deepInterviewSkill,
			/Read applicable repo docs\/rules\/context during preflight; write durable docs, glossary, ADR, or memory updates only when the user explicitly opts in/i,
		);
		assert.match(
			deepInterviewSkill,
			/preserve intent, non-goals, decision boundaries, acceptance criteria, docs\/terminology grounding/i,
		);
		assert.match(
			deepInterviewSkill,
			/Do not score ambiguity, do not run readiness gates, and do not hand off to `\$ultragoal`, `\$ralplan`, `\$autopilot`, or `\$team` until that summary answer is captured/i,
		);
		assert.match(
			deepInterviewSkill,
			/Durable docs\/ADR\/memory updates, if any, were explicitly opted into and public-safe/i,
		);
	});

	it("moves challenge modes and preserved evidence discipline earlier", () => {
		assert.match(
			deepInterviewSkill,
			/Contrarian.*round 2\+.*untested assumption/i,
		);
		assert.match(
			deepInterviewSkill,
			/Simplifier.*round 4\+.*scope expands faster than outcome clarity/i,
		);
		assert.match(
			deepInterviewSkill,
			/Ontologist.*round 5\+.*ambiguity > 0\.25.*describing symptoms/i,
		);
		assert.match(
			deepInterviewSkill,
			/Brownfield evidence vs inference notes/i,
		);
	});

	it("includes contract-style execution bridge and no-direct-implementation guard", () => {
		assert.match(deepInterviewSkill, /Execution Bridge/i);
		assert.match(deepInterviewSkill, /\$ultragoal/i);
		assert.match(deepInterviewSkill, /\$ralplan/i);
		assert.match(deepInterviewSkill, /\$autopilot/i);
		assert.match(deepInterviewSkill, /\$team/i);
		assert.match(deepInterviewSkill, /Input Artifact/i);
		assert.match(deepInterviewSkill, /Invocation/i);
		assert.match(deepInterviewSkill, /Consumer Behavior/i);
		assert.match(deepInterviewSkill, /Skipped \/ Already-Satisfied Stages/i);
		assert.match(deepInterviewSkill, /Expected Output/i);
		assert.match(deepInterviewSkill, /Best When/i);
		assert.match(deepInterviewSkill, /Next Recommended Step/i);
		assert.match(deepInterviewSkill, /Residual-Risk Rule/i);
		assert.match(deepInterviewSkill, /Do NOT implement directly/i);
	});

	it("documents optional execution contract foundation for Autopilot stride handoff", () => {
		assert.match(deepInterviewSkill, /Optional execution contract foundation/i);
		assert.match(deepInterviewSkill, /execution_contract_required/i);
		assert.match(deepInterviewSkill, /execution_contract/i);
		assert.match(deepInterviewSkill, /execution_stride/i);
		assert.match(deepInterviewSkill, /task.*deliverable.*milestone/s);
		assert.match(deepInterviewSkill, /allow_task_shrink/i);
		assert.match(deepInterviewSkill, /completion_unit/i);
		assert.match(deepInterviewSkill, /stop_condition/i);
		assert.match(deepInterviewSkill, /acceptance_coverage_scope/i);
		assert.match(deepInterviewSkill, /shrink_policy/i);
		assert.match(deepInterviewSkill, /do not infer stride from task length, phase labels, snapshots, or freeform wording/i);
		assert.match(deepInterviewSkill, /New artifacts must write the canonical snake_case schema/i);
		assert.match(deepInterviewSkill, /runtime readers may accept legacy camelCase field\/marker aliases and direct\/nested `execution_contract` locations only as compatibility input/i);
		assert.match(pluginDeepInterviewSkill, /Optional execution contract foundation/i);
	});

	it("documents surface-aware omx question handling and fallback boundaries", () => {
		assert.match(deepInterviewSkill, /omx question/i);
		assert.match(
			deepInterviewSkill,
			/required structured-question equivalent/i,
		);
		assert.match(
			deepInterviewSkill,
			/attached-tmux Codex CLI, deep-interview uses `omx question`/i,
		);
		assert.match(
			deepInterviewSkill,
			/verified session-owned pane/i,
		);
		assert.match(
			deepInterviewSkill,
			/never pass an unverified inherited `\$TMUX_PANE`/i,
		);
		assert.doesNotMatch(
			deepInterviewSkill,
			/OMX_QUESTION_RETURN_PANE=\$TMUX_PANE/i,
		);
		assert.match(
			deepInterviewSkill,
			/outside tmux and cannot render `omx question`, use (the )?native structured (question tool|input) when available/i,
		);
		assert.match(
			deepInterviewSkill,
			/ask exactly one concise plain-text question and wait for the answer/i,
		);
		assert.doesNotMatch(
			deepInterviewSkill,
			/else, use `request_user_input` to present concise multiple-choice options/i,
		);
		assert.match(
			deepInterviewSkill,
			/wait for that background terminal to finish and read its JSON answer before scoring ambiguity, asking another round, or handing off/i,
		);
	});

	it("requires a user-facing answer receipt after successful omx question results", () => {
		assert.match(deepInterviewSkill, /### 2c\) Acknowledge and explain the answer/i);
		assert.match(
			deepInterviewSkill,
			/After every successful `omx question` structured result \(`ok: true` with `answers\[\]`\), before asking another round or advancing the workflow, give the user a short, proportional receipt/i,
		);
		assert.match(
			deepInterviewSkill,
			/Confirms what was received: the selected option label\(s\) for a single-choice or multi-choice answer/i,
		);
		assert.match(
			deepInterviewSkill,
			/faithful concise rendering of free-text\/`other` input/i,
		);
		assert.match(deepInterviewSkill, /States your interpretation of the answer/i);
		assert.match(
			deepInterviewSkill,
			/Names the project\/workflow decision made from it, or explicitly says \*\*no decision was made\*\* when the answer is descriptive, insufficient, or otherwise not decision-bearing/i,
		);
		assert.match(
			deepInterviewSkill,
			/Says what changes in the plan, scope, or next step as a result/i,
		);
		assert.match(
			deepInterviewSkill,
			/Surfaces any unresolved ambiguity, contradiction, or conflict/i,
		);
		assert.match(
			deepInterviewSkill,
			/`single-answerable` \(`kind: "option"`\): confirm the chosen label\/value before continuing/i,
		);
		assert.match(
			deepInterviewSkill,
			/`multi-answerable` \(`kind: "multi"`\): confirm every chosen label\/value from `selected_values`/i,
		);
		assert.match(
			deepInterviewSkill,
			/Free-text\/`other` \(`kind: "other"` or freeform other input\): faithfully quote or summarize the text/i,
		);
		assert.match(
			deepInterviewSkill,
			/Descriptive, ambiguous, contradictory, or insufficient answers: report what was said and make the unresolved point or conflict visible; do not invent a decision/i,
		);
		assert.match(
			deepInterviewSkill,
			/Missing, cancelled \(`aborted`\/`superseded`\), errored, or malformed results \(`ok: false`, missing `answers\[\]`, or invalid answer payload\): not a successful answer/i,
		);
		assert.match(
			deepInterviewSkill,
			/Do not acknowledge receipt, claim a decision, or treat it as answered; follow the existing recovery\/re-prompt path and keep `answers\[\]` as the source of truth/i,
		);
		assert.match(
			deepInterviewSkill,
			/Never type answer text or Enter into the return pane\/composer as a delivery mechanism/i,
		);
		assert.match(deepInterviewSkill, /one-question-per-round cadence/i);
	});

	it("routes the shared main-leader receipt contract through the owning skill and keeps coordinator docs aligned", () => {
		assert.equal(pluginTemplateAgents, templateAgents);
		assert.match(
			templateAgents,
			/questioning and answer-receipt rules live in the `\$deep-interview` skill/i,
		);
		assert.match(
			deepInterviewSkill,
			/After every successful `omx question` structured result \(`ok: true` with `answers\[\]`\), before asking another round or advancing the workflow, give the user a short, proportional receipt/i,
		);
		assert.match(deepInterviewSkill, /Confirms what was received/i);
		assert.match(deepInterviewSkill, /States your interpretation of the answer/i);
		assert.match(
			deepInterviewSkill,
			/Names the project\/workflow decision made from it, or explicitly says \*\*no decision was made\*\*/i,
		);
		assert.match(
			deepInterviewSkill,
			/Says what changes in the plan, scope, or next step as a result/i,
		);
		assert.match(
			deepInterviewSkill,
			/Surfaces any unresolved ambiguity, contradiction, or conflict/i,
		);
		assert.match(
			deepInterviewSkill,
			/`single-answerable` \(`kind: "option"`\): confirm the chosen label\/value/i,
		);
		assert.match(
			deepInterviewSkill,
			/`multi-answerable` \(`kind: "multi"`\): confirm every chosen label\/value/i,
		);
		assert.match(
			deepInterviewSkill,
			/Free-text\/`other` \(`kind: "other"` or freeform other input\): faithfully quote or summarize/i,
		);
		assert.match(
			deepInterviewSkill,
			/Missing, cancelled \(`aborted`\/`superseded`\), errored, or malformed results.*not a successful answer/i,
		);
		assert.match(deepInterviewSkill, /keep `answers\[\]` as the source of truth/i);
		assert.match(
			deepInterviewSkill,
			/Never type answer text or Enter into the return pane\/composer/i,
		);
		assert.match(questionCoordinatorBridgeDoc, /## Leader acknowledgement/i);
		assert.match(
			questionCoordinatorBridgeDoc,
			/After a successful structured answer \(`answers\[\]`\), the main leader must give the\s+user a short, proportional receipt/i,
		);
		assert.match(
			questionCoordinatorBridgeDoc,
			/Missing, cancelled, aborted, errored, or\s+malformed results are not successful answers/i,
		);
		assert.match(questionCoordinatorBridgeDoc, /Keep\s+`answers\[\]` as the source of truth/i);
	});

	it("teaches canonical single-choice vs multi-answerable omx question payloads", () => {
		assert.match(
			deepInterviewSkill,
			/Use canonical `type` values instead of authoring raw `multi_select` flags by hand/i,
		);
		assert.match(deepInterviewSkill, /type: "single-answerable"/i);
		assert.match(deepInterviewSkill, /type: "multi-answerable"/i);
		assert.match(
			deepInterviewSkill,
			/Use `single-answerable` when exactly one answer should drive the next branch/i,
		);
		assert.match(
			deepInterviewSkill,
			/Use `multi-answerable` when multiple options may all be true at once/i,
		);
		assert.match(
			deepInterviewSkill,
			/If one selected option would immediately require a follow-up question to disambiguate the others, prefer a `single-answerable` round now/i,
		);
		assert.match(
			deepInterviewSkill,
			/Keep interview options bounded and concrete\./i,
		);
		assert.match(
			deepInterviewSkill,
			/Canonical bounded single-choice payload:/i,
		);
		assert.match(
			deepInterviewSkill,
			/Which execution lane should own this once the interview is complete\?/i,
		);
		assert.match(deepInterviewSkill, /"value": "ralplan"/i);
		assert.match(deepInterviewSkill, /"value": "autopilot"/i);
		assert.match(deepInterviewSkill, /"value": "refine"/i);
		assert.match(
			deepInterviewSkill,
			/Canonical bounded multi-select payload:/i,
		);
		assert.match(
			deepInterviewSkill,
			/Which non-goals must stay out of scope for the first pass\?/i,
		);
		assert.match(deepInterviewSkill, /"value": "no-ui-redesign"/i);
		assert.match(deepInterviewSkill, /"value": "no-new-dependencies"/i);
		assert.match(deepInterviewSkill, /"value": "no-api-contract-changes"/i);
	});

	it("locks canonical omx question answer shapes for single and multi rounds", () => {
		assert.match(deepInterviewSkill, /Canonical answer-shape reminders:/i);
		assert.match(deepInterviewSkill, /"kind": "option"/i);
		assert.match(deepInterviewSkill, /"value": "ralplan"/i);
		assert.match(deepInterviewSkill, /"selected_values": \["ralplan"\]/i);
		assert.match(deepInterviewSkill, /"kind": "multi"/i);
		assert.match(
			deepInterviewSkill,
			/"value": \["no-new-dependencies", "no-api-contract-changes"\]/i,
		);
		assert.match(
			deepInterviewSkill,
			/"selected_values": \["no-new-dependencies", "no-api-contract-changes"\]/i,
		);
		assert.match(
			deepInterviewSkill,
			/For `multi-answerable`, treat the selected-values field inside `answers\[0\]\.answer` as the source of truth/i,
		);
	});

	it("preserves clarified intent and boundary constraints across execution handoff", () => {
		assert.match(
			deepInterviewSkill,
			/preserve intent, non-goals, decision boundaries, acceptance criteria/i,
		);
		assert.match(deepInterviewSkill, /binding context/i);
		assert.match(deepInterviewSkill, /team verification path/i);
	});

	it("suggests Ultragoal as the default durable follow-up with supported Team and research lanes", () => {
		assert.match(deepInterviewSkill, /Goal-mode follow-ups/i);
		assert.match(deepInterviewSkill, /\$ultragoal[\s\S]*general goal-oriented follow-up/i);
		assert.match(deepInterviewSkill, /\$autoresearch[\s\S]*research project/i);
		assert.match(deepInterviewSkill, /\$performance-goal[\s\S]*(optimization|performance) project/i);
		assert.match(deepInterviewSkill, /Recommend `\$ultragoal`[\s\S]*default durable goal-mode follow-up/i);
		assert.doesNotMatch(deepInterviewSkill, /\$ralph\b/i);
		assert.match(deepInterviewSkill, /supersedes Ralph for goal tracking/i);
		assert.match(deepInterviewSkill, /`\$ultragoal` \(Default durable execution follow-up\)/i);
		assert.match(
			deepInterviewSkill,
			/Invocation:[\s\S]*`\$ultragoal create-goals --brief-file <spec-path>`[\s\S]*`\$ultragoal complete-goals`/i,
		);
		assert.match(
			deepInterviewSkill,
			/Expected Output:[\s\S]*\.omx\/ultragoal\/brief\.md[\s\S]*\.omx\/ultragoal\/goals\.json[\s\S]*\.omx\/ultragoal\/ledger\.jsonl/i,
		);
		assert.match(
			deepInterviewSkill,
			/Skipped \/ Already-Satisfied Stages:[\s\S]*doc\/context preflight/i,
		);
		assert.match(
			deepInterviewSkill,
			/Handoff options provided \(`\$ultragoal`, `\$ralplan`, `\$autopilot`, `\$team`\)/i,
		);
	});

	it("uses OMX-native output paths", () => {
		assert.match(deepInterviewSkill, /\.omx\/interviews\//);
		assert.match(deepInterviewSkill, /\.omx\/specs\//);
	});

	it("requires prompt-safe summary gating for oversized initial context", () => {
		assert.match(deepInterviewSkill, /prompt-safe initial-context summary/i);
		assert.match(deepInterviewSkill, /oversized initial context/i);
		assert.match(deepInterviewSkill, /do not paste or forward the raw payload/i);
		assert.match(deepInterviewSkill, /wait for the concise summary before ambiguity scoring, crystallizing artifacts, or any downstream execution handoff/i);
		assert.match(deepInterviewSkill, /The oversized initial-context summary gate is blocking/i);
		assert.match(deepInterviewSkill, /Do not score ambiguity, do not run readiness gates, and do not hand off to `\$ultragoal`, `\$ralplan`, `\$autopilot`, or `\$team` until that summary answer is captured/i);
		assert.match(deepInterviewSkill, /goals, constraints, success criteria, non-goals, decision boundaries/i);
	});

	it("documents total prompt-budget hardening for retained context", () => {
		assert.match(deepInterviewSkill, /Keep total prompt payloads within a safe budget/i);
		assert.match(deepInterviewSkill, /summarizing or trimming retained history/i);
		assert.match(deepInterviewSkill, /preserve newest\/highest-signal answers/i);
		assert.match(deepInterviewSkill, /Prompt-safe initial-context summary when oversized context was provided/i);
		assert.match(deepInterviewSkill, /summary gate is not needed, pending, or satisfied/i);
		assert.match(deepInterviewSkill, /before any scoring or handoff step/i);
	});

	it("requires preflight context intake before interview rounds", () => {
		assert.match(deepInterviewSkill, /Phase 0: Preflight Context Intake/i);
		assert.match(
			deepInterviewSkill,
			/preflight context intake before the first interview question/i,
		);
		assert.match(
			deepInterviewSkill,
			/\.omx\/context\/\{slug\}-\{timestamp\}\.md/,
		);
		assert.match(deepInterviewSkill, /context_snapshot_path/i);
	});

	it("documents the autoresearch specialization contract", () => {
		assert.match(deepInterviewSkill, /Autoresearch specialization/i);
		assert.match(deepInterviewSkill, /Accepted seed inputs/i);
		assert.match(deepInterviewSkill, /topic/i);
		assert.match(deepInterviewSkill, /evaluator/i);
		assert.match(deepInterviewSkill, /keep-policy/i);
		assert.match(deepInterviewSkill, /slug/i);
		assert.match(deepInterviewSkill, /mission clarity/i);
		assert.match(deepInterviewSkill, /evaluator readiness/i);
		assert.match(
			deepInterviewSkill,
			/\.omx\/specs\/deep-interview-autoresearch-\{slug\}\.md/i,
		);
		assert.match(deepInterviewSkill, /Mission Draft/i);
		assert.match(deepInterviewSkill, /Evaluator Draft/i);
		assert.match(deepInterviewSkill, /Launch Readiness/i);
		assert.match(deepInterviewSkill, /Seed Inputs/i);
		assert.match(deepInterviewSkill, /Confirmation Bridge/i);
		assert.match(deepInterviewSkill, /refine further/i);
		assert.match(deepInterviewSkill, /launch/i);
		assert.match(
			deepInterviewSkill,
			/do not run direct CLI launch or detached\/split tmux launch, and only hand off to `\$autoresearch` after explicit confirmation/i,
		);
		assert.match(deepInterviewSkill, /<\.\.\.>/i);
		assert.match(deepInterviewSkill, /TODO/i);
		assert.match(deepInterviewSkill, /TBD/i);
		assert.match(deepInterviewSkill, /REPLACE_ME/i);
		assert.match(deepInterviewSkill, /CHANGEME/i);
		assert.match(deepInterviewSkill, /your-command-here/i);
	});
});

describe("cross-skill and AGENTS coherence for deep-interview", () => {
	it("autopilot references deep-interview handoff", () => {
		assert.match(autopilotSkill, /deep-interview/i);
		assert.match(deepInterviewSkill, /autopilot -> deep-interview -> ralplan -> ultragoal/i);
	});

	it("plugin mirror keeps the deep-interview skill aligned", () => {
		assert.equal(pluginDeepInterviewSkill, deepInterviewSkill);
	});

	it("tracked AGENTS surfaces include ouroboros keyword and updated description", () => {
		if (rootAgents != null) {
			assert.match(rootAgents, /ouroboros/i);
			assert.match(rootAgents, /Socratic deep interview/i);
		}
		assert.match(templateAgents, /ouroboros/i);
		assert.match(templateAgents, /Socratic deep interview/i);
	});

	it("keeps deep-interview skill explicit about surface-aware questioning and AGENTS pointer", () => {
		assert.match(templateAgents, /questioning and answer-receipt rules live in the `\$deep-interview` skill/i);
		assert.match(deepInterviewSkill, /In attached-tmux Codex CLI, deep-interview uses `omx question` as the required OMX-owned structured questioning path/i);
		assert.match(deepInterviewSkill, /If you launch `omx question` in a background terminal, immediately wait for that background terminal to finish and read its JSON answer before scoring ambiguity, asking another round, or handing off/i);
		assert.match(deepInterviewSkill, /verified session-owned pane/i);
		assert.match(deepInterviewSkill, /never use an unverified inherited `\$TMUX_PANE`/i);
		assert.doesNotMatch(deepInterviewSkill, /OMX_QUESTION_RETURN_PANE=\$TMUX_PANE/i);
		assert.match(deepInterviewSkill, /If the current runtime is outside tmux and cannot render `omx question`, use the native structured question tool when available; otherwise ask exactly one concise plain-text question and wait for the answer/i);
		assert.match(deepInterviewSkill, /ask exactly one concise plain-text question and wait for the answer/i);
	});
});

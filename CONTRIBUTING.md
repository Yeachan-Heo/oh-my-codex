# Contributing to oh-my-codex

Thanks for contributing.

## Development setup

- Node.js >= 20
- npm
- Stable Rust with `cargo` on `PATH` so `npm test` can build `omx-runtime`

```bash
npm install
npm run lint
npm run build
npm test
```

The Node test runner starts each test file with an empty temporary `HOME` and
`USERPROFILE`, then removes that home when the file finishes. This prevents
installed plugins and personal model overrides from changing test defaults.
`PATH`, `TMPDIR`, and explicit runtime-binary overrides retain their existing
behavior; tests can still select their own home fixtures. For a deliberate
personal-home diagnostic, use `OMX_NODE_TEST_PRESERVE_HOME=1`. This is separate
from `OMX_NODE_TEST_PRESERVE_RUNTIME_ENV=1` and is not needed for normal checks.

For local CLI testing:

```bash
npm link
omx setup
omx doctor
```

If `omx doctor` reports a missing Codex config after a fresh install, record the resolved Codex home
and whether `config.toml` exists before changing code. Setup fixes should create or update files in
that resolved home instead of writing to a hard-coded path, and the PR should include the nearest
focused test or documentation evidence for the path rule.

### Team/state coverage gate (issue #454)

CI enforces minimum coverage for critical team orchestration modules:

```bash
npm run coverage:team-critical
```

This command checks coverage for `dist/team/**` and `dist/state/**` and writes reports to `coverage/team/`.

### Release-readiness local verification

When validating team/state changes, run this sequence locally:

```bash
npm run build
node --test dist/team/__tests__/state.test.js dist/hooks/__tests__/notify-hook-cross-worktree-heartbeat.test.js
npm test
```

If you were recently in a team worker session, clear team env vars first so tests do not inherit worker-specific state roots:

```bash
unset OMX_TEAM_WORKER OMX_TEAM_STATE_ROOT OMX_TEAM_LEADER_CWD OMX_TEAM_WORKER_CLI OMX_TEAM_WORKER_CLI_MAP OMX_TEAM_WORKER_LAUNCH_ARGS
```

### Local pre-deploy verification

For a clean local pre-deploy pass, run the checks in this order from the repository root:

```bash
npm ci
npm run lint
npm run check:no-unused
npx tsc --noEmit
```

- `npm ci` gives you a clean dependency tree first.
- `npm run lint` fails fast on formatting and syntax issues.
- `npm run check:no-unused` checks source files for unused locals/parameters.
- `npx tsc --noEmit` runs the broader TypeScript typecheck, including tests.

If `node_modules` is already fresh and you are iterating locally, you can skip `npm ci`; for an actual pre-deploy run, keep it first.

## Project structure

- `src/` -- TypeScript source (CLI, config, agents, MCP servers, hooks, modes, team, verification)
- `prompts/` -- canonical role guidance and setup prompt assets; setup normally generates installable native TOMLs in both modes; `--disable-hooks` performs hook teardown and returns before normal asset installation and configuration in either mode. Legacy setup also installs prompt copies
- `skills/` -- canonical skill directories; plugin mode discovers their generated plugin mirror, while legacy mode installs scoped skill copies
- `templates/` -- `AGENTS.md` orchestration brain template

### Adding a new agent prompt

1. Create `prompts/my-agent.md` with the agent's system prompt.
2. For an installable native role, add its definition/catalog entry and follow [Native agent SSOT](docs/plugin-bundle-ssot.md#native-agent-ssot), including `npm run verify:native-agents`.
3. Test scoped setup in an isolated Codex home, preserving custom assets. Plugin mode installs native TOMLs, not `/prompts:` copies; use the exposed native role routing on the target Codex surface. Legacy mode also installs scoped prompt copies.

### Prompt guidance contract

Before changing `AGENTS.md`, `templates/AGENTS.md`, `prompts/*.md`, or the generated `developer_instructions` text in `src/config/generator.ts`, read [`docs/prompt-guidance-contract.md`](./docs/prompt-guidance-contract.md).

That document defines the GPT-5.6 behavior contract contributors should preserve across prompt surfaces and explains how it differs from posture-aware routing metadata.

### Adding a new skill

1. Create `skills/my-skill/SKILL.md` with the skill workflow.
2. Update both catalog manifests, then follow [Adding or changing a skill](docs/plugin-bundle-ssot.md#adding-or-changing-a-skill) to build, sync, and verify the plugin mirror.
3. Test the selected setup/discovery mode in an isolated Codex home, then use `$my-skill` through that surface. Do not use `--force` against a personal installation merely to test a new skill.


### Document refresh warnings

OMX has an agent-only document-refresh warning MVP for spec-driven changes. It
warns Codex/OMX agents when mapped product or test-contract code changes appear
without a rule-scoped planning-spec or product-doc refresh. This is warning-only:
it does not add a generic CI failure, does not install a pre-commit framework,
and must not hard-block `git commit` for document-refresh reasons.

Current mapped refresh examples:

- Native hook behavior (`src/scripts/codex-native-hook.ts`,
  `src/scripts/codex-native-pre-post.ts`, `src/config/codex-hooks.ts`, and
  related native-hook tests) should refresh `docs/codex-native-hooks.md` or a
  native-hook-scoped planning/spec file.
- Document-refresh enforcer behavior (`src/document-refresh/**`) should refresh
  `docs/codex-native-hooks.md` or a document-refresh-scoped planning/spec file.
- CLI/operator behavior (`src/cli/**`) should refresh `README.md`,
  `docs/getting-started.html`, or a relevant planning/spec file.
- Prompt-guidance behavior (`src/hooks/**` rule-owned guidance surfaces) should
  refresh `docs/prompt-guidance-contract.md` or a relevant planning/spec file.

Commit-path warnings are Bash `git commit` scoped and read only the staged diff.
Because `.omx/` is gitignored, `.omx/plans/**` and `.omx/specs/**` count for
commit-path suppression only when tracked or force-staged and rule-owned.
Final-handoff warnings run only on terminal-looking handoff attempts, read staged
plus unstaged changes, and can count fresh local rule-owned `.omx` planning/spec
files. That mtime-based local freshness is heuristic evidence, not proof of a
semantic refresh.

If no document refresh is needed, include an explicit acknowledgement with a
reason in the commit message or final handoff:

```text
Document-refresh: not-needed | <reason>
```

## KISS rules

Smallest diff that meets the linked issue's acceptance; prefer
deletion; no new hard gates, locks, state surfaces, ledgers, or retry
machinery unless the issue requires them (keep the one authoritative workflow
state; do not add a second); fail with a clear warning instead of an
unverifiable gate; no new config; no speculative edge-case hardening beyond
the issue; no release/tag/publish mixed into a fix. User-facing renames still
carry #3491's bounded migration/deprecation message. Over-engineered open PRs
may be rewritten from scratch to this standard.

Do not delete an existing safeguard until its replacement is in place. Name the
invariant it protects, extract its intent and guarantees, and re-implement them
in a simple, robust form.

See epic #3491 "simplify OMX into a lightweight Gajae-Code-style workflow"

## Workflow

1. Create a branch from `dev` for normal contributions.
2. Make focused changes.
3. Run lint, build, and tests locally.
4. Open a pull request targeting `dev` using the provided template. Use `main` only for maintainer-directed exceptions.

## Commit style

Use concise, intent-first commit messages. Existing history uses prefixes like:

- `feat:`
- `fix:`
- `docs:`
- `chore:`

Example:

```text
docs: clarify setup steps for Codex CLI users
```

## Pull request checklist

- [ ] Scope is focused and clearly described
- [ ] `npm run build` passes
- [ ] `npm test` passes
- [ ] `npm run lint` passes
- [ ] Documentation updated when behavior changed
- [ ] No unrelated formatting/refactor churn

## Reporting issues

Use the GitHub issue templates for bug reports and feature requests, including reproduction steps and expected behavior.

# Progressive guidance static baseline

Read-only offline measurement for #4524 / epic #4578, slice S6. This is a
static byte inventory only. It makes no model calls, runs no task trials, adds
no runtime path, and does not change the default guidance delivery channel.

## Reproduction

```bash
npm run build
node scripts/progressive-guidance/measure.mjs --json
```

The script imports production `renderAgentsTemplate`, generated-marker and
model-table rendering from `dist/`, then measures `templates/AGENTS.md` and
all eight `scope x installMode x teamMode` production renders. It uses empty
`config.toml` input, an empty environment override, and a nonexistent
`codexHome` path for deterministic built-in model defaults. It only reads files.

## Baseline (`dev` `c57a42666e7365be28c42ef46eb9d62bcf7d7546`, 2026-12-19)

- `templates/AGENTS.md`: **26,192 bytes**, 268 lines, sha256
  `5da497bf18a83f09d44f3ce575c606fd16febd7d2c39faf9869cafe2a6699870`.
- Plugin mirror: byte-identical.
- Provisional #4524 targets: 15–18 KB canonical bootstrap template, 8–12 KB
  staged template, and 5–8 KB L0 only as a separately verified risk case.
  The current canonical template is above the 18 KB upper target.

### Production renders

`rendered` is `renderAgentsTemplate` output before adding the generated marker
and live model table. `output` is the setup-shaped result after
`addGeneratedAgentsMarker` and `upsertAgentsModelTable`.

| Scope | Install | Team | Rendered bytes | Model-table bytes | Output bytes |
| --- | --- | --- | ---: | ---: | ---: |
| user | legacy | enabled | 24,313 | 2,845 | 27,105 |
| user | legacy | disabled | 20,390 | 2,715 | 23,052 |
| user | plugin | enabled | 24,341 | 2,845 | 27,133 |
| user | plugin | disabled | 20,418 | 2,715 | 23,080 |
| project | legacy | enabled | 24,313 | 2,845 | 27,105 |
| project | legacy | disabled | 20,390 | 2,715 | 23,052 |
| project | plugin | enabled | 24,407 | 2,845 | 27,199 |
| project | plugin | disabled | 20,484 | 2,715 | 23,146 |

### Current template module bytes

The script partitions the template by top-level XML sections, `##` headings,
and the autonomy directive; trailing blank separators stay with the preceding
module so the partition sums to the template size. Placement prose follows the
#4524 migration map and does not split mixed sections.

| Module | Bytes | Proposed placement |
| --- | ---: | --- |
| autonomy-directive | 566 | L0: one decision boundary |
| intro | 1,317 | L0: identity, discovery and required anchors |
| guidance_schema_contract | 431 | L0 markers/anchors; maintainer prose to schema docs |
| operating_principles | 3,346 | L0: shared principles once |
| working-agreements | 828 | L0/L1: shared principles; refactor procedure at L1 |
| delegation_rules | 2,844 | L0/L2: mode choice and leader accountability; worker detail at L2 |
| child_agent_protocol | 641 | L0/L2: role limits; worker execution at L2 |
| invocation_conventions | 203 | L0/L1: invocation; interview transport/prerequisites at L1 |
| model_routing | 413 | L0/L2: concise selection summary; detail at L2 |
| specialist_routing | 2,212 | L0/L2: concise selection summary; detail at L2 |
| agent_catalog | 236 | L0/L2: concise selection summary; detail at L2 |
| keyword_detection | 2,387 | L0/L1: invocation/hook/fallback; workflow prerequisites at L1 |
| skills | 280 | L0: skill discovery and loading boundary |
| team_compositions | 213 | L1: Team skill |
| team_pipeline | 221 | L1: Team skill |
| team_model_resolution | 1,572 | Operator docs or on-demand model inspection |
| verification | 1,082 | L0/L1: evidence loop; stage checks at L1 |
| execution_protocols | 3,092 | L0/L1: stop/escalate/output; cleanup and tmux handoff at L1 |
| cancellation | 241 | L0/L1: stop and ownership boundary; procedure at L1 |
| state_management | 197 | L0/L1: ownership boundary; canonical-invariants pointer |
| durable-runtime-invariants-canonical-ssot | 3,768 | L0: keep canonical section and anchor intact for the first experiment |
| setup | 102 | Operator docs or a short discovery pointer |

## Not yet measured

A design decision still needs a fixed corpus, pinned model/CLI version/role
settings/install profile/fixture, repeated trial variance, routing errors, task
success, missing verification, retrieval calls, time to first useful action,
end-to-end latency, and observed input tokens. Run the eight setup combinations
from #4522 and preserve anchor resolution, approval boundaries, claim-before-work,
cancellation scope, and evidence requirements. Agree acceptable task-success and
retrieval-cost differences before any trial; byte targets alone do not decide
acceptance. The delivery-channel question remains in #4310.

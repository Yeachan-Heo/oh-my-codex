# Release readiness: v0.22.68

## Compare range

- Previous tag: `v0.22.67` (`0234a554`), verified ancestor of `dev` after back-merge #4468 (`git merge-base --is-ancestor v0.22.67 origin/dev`).
- Candidate: `release/0.22.68` from `dev` `c1609f82`, including release prep and review fixes in #4469.
- Range: `v0.22.67..release/0.22.68`.

## PR inventory

- #4463, #4465 (fixes #4462): mission HTML comment handling
- #4466: run-state `lifecycle_outcome` leak
- #4467: URL reader `final_url` and redirect hops
- #4402: code-review skill history tracking (docs)
- #4468: v0.22.67 back-merge (internal)
- Excluded: draft #4323

## Local gates

- `npm run build`: passed
- `npm run lint`: passed
- `npm run verify:plugin-bundle`: passed
- Historical: mission, run-state and URL reader suites before review fixes (59 tests): passed
- Reviewed head `7de9131224c1e5b98d0d5e3a7d21657e85922ebf`: mission, run-state, URL reader and code-review skill contract suites passed (83/83).
- `generate-release-body.js` validated in a scratch clone with local tag `v0.22.68`: `## Contributors` present, correct `Full Changelog` line, all inventory PRs present

## CI run IDs

- #4468 head `11946908` CI: run 49060780080, success. `PR Check` (`pull_request_target`, not a required check; only `CI Status` is required on `dev`) ended `startup_failure`.
- `dev` push CI on `c1609f82`: run 49062901241, success
- Release PR #4469 CI on prep head `6062d7e3`: run 49063032744, success
- Release PR #4469 CI before review fixes on `3c2ba7a0`: run 49064556360, success
- Release PR #4469 CI after review fixes on `cb7175b23e29988c5d6428007c293fbb565dbf70`: [run 49068716486](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49068716486), success
- Release PR #4469 CI on reviewed head `7de9131224c1e5b98d0d5e3a7d21657e85922ebf`: [run 49184763718](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49184763718), success
- Release PR #4469 on `70460beebf862c420d5d5a9b11739ff62c6fe40d`: [run 49211867960](https://github.com/Yeachan-Heo/oh-my-codex/actions/runs/49211867960) failed. The Node 20 `cli-core-rest` artifact check detected stale code-review skill digests; `CI Status` reported that failure.
- Before promotion, verify CI on the current PR head. Earlier runs do not validate later commits. Record the final SHA and run link on the PR so recording that evidence does not change the head.

## Known gaps

The capabilities lock was regenerated after the skill edits. Promotion requires green checks and fresh independent approval of the corrected head, with all review objections resolved. Record tag, GitHub release and npm version after publication.

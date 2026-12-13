# Release readiness: v0.22.68

## Compare range

- Previous tag: `v0.22.67` (`0234a554`), verified ancestor of `dev` after back-merge #4468 (`git merge-base --is-ancestor v0.22.67 origin/dev`).
- Candidate: `release/0.22.68` = `dev` `c1609f82` plus release prep `6062d7e3`.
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
- Mission, run-state and url-reader suites (59 tests): passed
- `generate-release-body.js` validated in a scratch clone with local tag `v0.22.68`: `## Contributors` present, correct `Full Changelog` line, all inventory PRs present

## CI run IDs

- #4468 head `11946908` CI: run 49060780080, success. `PR Check` (`pull_request_target`, not a required check; only `CI Status` is required on `dev`) ended `startup_failure`.
- `dev` push CI on `c1609f82`: run 49062901241, success
- Release PR #4469 CI on prep head `6062d7e3`: run 49063032744, success
- CI on the final release head (this docs commit) and tag/publish runs: recorded in the release PR and release notices.

## Known gaps

None known. Publication proof (tag, GitHub release, npm version) is recorded after publication.

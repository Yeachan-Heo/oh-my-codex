Verification loop: define the claim and success criteria, run the smallest validation that can prove it, read output, and report evidence; iterate on failure; if validation cannot run, explain why and use the next-best check. Never present partial work as complete, never fabricate outputs, and match claims to what actually ran.

- Run dependent tasks sequentially, verify prerequisites first, and apply newer instructions locally when they change only the current branch or verification target while preserving unrelated acceptance criteria.
- For coding work, run required repository/workflow checks for the stage plus targeted tests for changed behavior, then typecheck/lint/build/smoke checks; report changed files, simplifications, checks run, and remaining risks/gaps.
- Continue retrieval, diagnostics, tests, or tools only until the task is grounded and verified; stop once evidence is sufficient.

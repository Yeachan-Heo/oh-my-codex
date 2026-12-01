import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createAuthStderrRedactor, redactAuthSecrets } from "../redact.js";

describe("auth secret redaction", () => {
  it("does not release a multiline token value after overflowing its field prefix", () => {
    const prefix = '{"access_token":\n' + " ".repeat(65 * 1024);
    const record = prefix + '\n"synthetic-secret"}\n';
    for (const split of [0, 16, 64 * 1024, prefix.length, record.length]) {
      let output = "";
      const redactor = createAuthStderrRedactor((text) => { output += text; });
      redactor.write(Buffer.from(record.slice(0, split)));
      redactor.write(Buffer.from(record.slice(split)));
      redactor.end();
      assert.doesNotMatch(output, /synthetic-secret/);
    }
  });

  it("redacts every byte split of token records, including multiline fields and UTF-8", () => {
    for (const record of [
      '{"access_token":"synthetic-secret"}\n',
      '{"refresh_token":\n "synthetic-secret"}\n',
      '{"id_token"\n :\n "synthetic-secret"}\n',
      "Bearer synthetic-secret\n",
      'árvíz {"access_token":"synthetic-secret"}',
    ]) {
      const bytes = Buffer.from(record);
      for (let split = 0; split <= bytes.length; split++) {
        let output = "";
        const redactor = createAuthStderrRedactor((text) => { output += text; });
        redactor.write(bytes.subarray(0, split));
        redactor.write(bytes.subarray(split));
        redactor.end();
        assert.equal(output, redactAuthSecrets(record), `split ${split}: ${record}`);
        assert.doesNotMatch(output, /synthetic-secret/);
      }
    }
  });

  it("suppresses an oversized record but resumes at the next safe boundary", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from("safe line\n"));
    assert.equal(output, "safe line\n");
    redactor.write(Buffer.from('{"access_token":"' + "x".repeat(65 * 1024)));
    redactor.write(Buffer.from('synthetic-secret"}\nquota exceeded\n'));
    redactor.end();
    assert.doesNotMatch(output, /synthetic-secret|xxx/);
    assert.match(output, /oversized stderr record suppressed\nquota exceeded\n$/);
  });

  it("preserves a quota line when the oversized record and next line share one write", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from(`${"x".repeat(70_000)}\nerror: 429 quota exceeded\n`));
    redactor.end();
    assert.equal(output, "[omx auth] oversized stderr record suppressed\nerror: 429 quota exceeded\n");
  });

  it("preserves a quota line when the oversized record terminator arrives separately", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from("x".repeat(70_000)));
    redactor.write(Buffer.from("\n"));
    redactor.write(Buffer.from("error: 429 quota exceeded\n"));
    redactor.end();
    assert.equal(output, "[omx auth] oversized stderr record suppressed\nerror: 429 quota exceeded\n");
  });

  it("resumes when an overflowing chunk contains the record terminator and next record start", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from(`${"x".repeat(70_000)}\nerror: 429`));
    redactor.write(Buffer.from(" quota exceeded\n"));
    redactor.end();
    assert.equal(output, "[omx auth] oversized stderr record suppressed\nerror: 429 quota exceeded\n");
  });

  it("redacts credentials on a line after an oversized record", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from(`${"x".repeat(70_000)}\n{"access_token":"next-secret"}\n`));
    redactor.end();
    assert.equal(output, '[omx auth] oversized stderr record suppressed\n{"access_token":"[REDACTED]"}\n');
  });

  it("redacts multiline token fields that arrive after suppression resumes", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from("x".repeat(65 * 1024)));
    redactor.write(Buffer.from('padding\n{"refresh_token":\n'));
    redactor.write(Buffer.from('"synthetic-secret"}\nquota exceeded\n'));
    redactor.end();
    assert.doesNotMatch(output, /synthetic-secret|xxx/);
    assert.match(output, /"refresh_token":\n"\[REDACTED\]"\}\nquota exceeded\n$/);
  });

  it("never resumes on a blank tail long enough to evict the token field prefix", () => {
    let output = "";
    const redactor = createAuthStderrRedactor((text) => { output += text; });
    redactor.write(Buffer.from('{"access_token":' + " ".repeat(65 * 1024)));
    // A blank run far longer than the boundary window must not look safe.
    redactor.write(Buffer.from(`${" ".repeat(8 * 1024)}\n"synthetic-secret"}\n`));
    redactor.end();
    assert.doesNotMatch(output, /synthetic-secret/);
  });

  it("redacts JSON quoted OAuth token fields while preserving key names", () => {
    const redacted = redactAuthSecrets(
      '{"access_token":"sentinel-secret","refresh_token":"refresh-secret","id_token":"id-secret","safe":"visible"}',
    );

    assert.doesNotMatch(redacted, /sentinel-secret|refresh-secret|id-secret/);
    assert.match(redacted, /"access_token"\s*:\s*"\[REDACTED\]"/);
    assert.match(redacted, /"refresh_token"\s*:\s*"\[REDACTED\]"/);
    assert.match(redacted, /"id_token"\s*:\s*"\[REDACTED\]"/);
    assert.match(redacted, /"safe":"visible"/);
  });

  it("redacts JSON OAuth token fields with whitespace and escaped content", () => {
    const redacted = redactAuthSecrets(
      '{ "access_token" : "sentinel-\\"secret", "refresh_token" : "refresh-secret" }',
    );

    assert.doesNotMatch(redacted, /sentinel|refresh-secret/);
    assert.match(redacted, /"access_token"\s*:\s*"\[REDACTED\]"/);
    assert.match(redacted, /"refresh_token"\s*:\s*"\[REDACTED\]"/);
  });

  it("redacts GitHub tokens (ghp_, gho_, ghu_, ghs_, ghr_)", () => {
    const body = "abc123def456ghi789jkl012mno345pqr678";
    const redacted = redactAuthSecrets(
      ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'].map((p) => `${p}${body}`).join(' '),
    );

    assert.doesNotMatch(redacted, /abc123def456/);
    for (const p of ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_']) {
      assert.match(redacted, new RegExp(`${p}\\[REDACTED\\]`));
    }
  });

  it("redacts GitHub fine-grained PAT tokens (github_pat_)", () => {
    const redacted = redactAuthSecrets(
      'secret: github_pat_11_abcdefghijklmnopqrst123456789abcdefgh',
    );

    assert.doesNotMatch(redacted, /abcdefghijklmnopqrst123456789abcdefgh/);
    assert.match(redacted, /github_pat_\[REDACTED\]/);
  });

  it("redacts AWS Access Key IDs (AKIA...)", () => {
    const redacted = redactAuthSecrets(
      'AWS key: AKIA1234567890ABCDEF and another AKIAJ7XQ7LQXH5TESTKS',
    );

    assert.doesNotMatch(redacted, /1234567890ABCDEF|J7XQ7LQXH5TESTKS/);
    assert.match(redacted, /AKIA\[REDACTED\]/g);
  });
});

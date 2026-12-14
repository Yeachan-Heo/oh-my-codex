import { describe, it } from "node:test";
import assert from "node:assert/strict";
import TOML from "@iarna/toml";
import { readTopLevelTomlString, upsertTopLevelTomlString, escapeTomlString } from "../toml.js";

describe("quoted TOML string values", () => {
  for (const quote of ['"', "'"]) {
    for (const comment of ["", ' # "ignored" # comment']) {
      it(`preserves hash characters with ${quote} quotes and comment ${JSON.stringify(comment)}`, () => {
        const source = `model = ${quote}provider#model${quote}${comment}\n`;
        assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
      });
    }
  }
});

describe("quoted TOML table boundaries", () => {
  for (const delimiter of ["'''", '\"\"\"']) {
    for (const existing of [true, false]) {
      it(`preserves multiline instructions (${delimiter}, existing=${existing})`, () => {
        const instructions = `developer_instructions = ${delimiter}\nmodel_reasoning_effort = "low"\n[example]\n${delimiter}\n`;
        const source = instructions + (existing ? 'model_reasoning_effort = "medium"\n' : "") + '[features]\nfoo = true\n';
        assert.equal(readTopLevelTomlString(source, "model_reasoning_effort"), existing ? "medium" : null);
        const updated = upsertTopLevelTomlString(source, "model_reasoning_effort", "high");
        const parsed = TOML.parse(updated);
        assert.equal(parsed.developer_instructions, TOML.parse(source).developer_instructions);
        assert.equal(parsed.model_reasoning_effort, "high");
        assert.deepEqual(parsed.features, { foo: true });
      });
    }
  }

  for (const header of [
    '[projects."/tmp/demo[1]"]',
    "[projects.'/tmp/demo[1]']",
    '[[entries."name[1]"]] # array of tables',
  ]) {
    it(`preserves the nested value and inserts at top level before ${header}`, () => {
      const source = `${header}\r\nmodel_reasoning_effort = "low"\r\n`;
      assert.equal(readTopLevelTomlString(source, "model_reasoning_effort"), null);
      const updated = upsertTopLevelTomlString(source, "model_reasoning_effort", "high");
      assert.equal(updated, `model_reasoning_effort = "high"\r\n${source}`);
      const { model_reasoning_effort, ...nested } = TOML.parse(updated);
      assert.equal(model_reasoning_effort, "high");
      assert.deepEqual(nested, TOML.parse(source));
    });
  }
});

describe("basic string escape handling", () => {
  const escapedBasicStringCases: Array<{ name: string; body: string }> = [
    { name: "escaped backslashes", body: String.raw`C:\\Users\\me\\config.md` },
    { name: "escaped quotes", body: String.raw`a \"quoted\" b` },
    { name: "tab and newline", body: String.raw`line\nindented\tend` },
    { name: "unicode escapes", body: String.raw`caf\u00e9 \U0001F600` },
  ];

  for (const { name, body } of escapedBasicStringCases) {
    it(`decodes ${name} like a TOML parser`, () => {
      const source = `model = "${body}"\n`;
      assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
    });
  }

  it("keeps literal (single-quoted) string bodies verbatim", () => {
    const source = String.raw`model = 'C:\Users\me'` + "\n";
    assert.equal(readTopLevelTomlString(source, "model"), String.raw`C:\Users\me`);
    assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
  });

  it("round-trips an escaped Windows path without re-escaping it", () => {
    const source = String.raw`model = "C:\\Users\\me\\config.md"` + "\n";
    const read = readTopLevelTomlString(source, "model");
    assert.equal(read, String.raw`C:\Users\me\config.md`);

    const updated = upsertTopLevelTomlString(source, "model", read as string);
    assert.equal(updated, source);
    assert.equal(TOML.parse(updated).model, read);
  });

  it("escapes control characters so a written value parses back unchanged", () => {
    const value = 'tab\there\nnewline and "quotes" and \\backslash\\';
    const written = `model = "${escapeTomlString(value)}"\n`;
    assert.equal(TOML.parse(written).model, value);
    assert.equal(readTopLevelTomlString(written, "model"), value);
  });
});

describe("surrogate escape handling", () => {
  // TOML basic strings must escape scalar values, so surrogate code points are
  // invalid input rather than a character. Decoding them would put an unpaired
  // surrogate into the value, which a later UTF-8 write silently replaces with
  // U+FFFD.
  const surrogateEscapes = [
    String.raw`\uD800`,
    String.raw`\uDFFF`,
    String.raw`\U0000D800`,
    String.raw`\uD83D\uDE00`,
  ];

  for (const escape of surrogateEscapes) {
    it(`keeps the invalid ${escape} escape verbatim instead of decoding a surrogate`, () => {
      const source = `model = "before ${escape} after"\n`;
      const read = readTopLevelTomlString(source, "model");
      assert.equal(read, `before ${escape} after`);
      assert.equal(/\p{Surrogate}/u.test(read as string), false);
    });
  }

  it("matches a TOML parser rejecting surrogate escapes", () => {
    for (const escape of surrogateEscapes) {
      const source = `model = "before ${escape} after"\n`;
      // Documents why the reader keeps the escape: the reference parser refuses it.
      assert.throws(() => TOML.parse(source), /reserved|surrogate/i);
    }
  });

  it("still decodes the non-surrogate emoji spelling", () => {
    const source = String.raw`model = "emoji \U0001F600"` + "\n";
    assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
  });
});

describe("multiline top-level TOML strings", () => {
  for (const delimiter of ['"""', "'''"]) {
    it(`reads single-line ${delimiter} strings and ignores trailing comments`, () => {
      for (const source of [
        `model = ${delimiter}provider#model${delimiter}\n`,
        `model = ${delimiter}provider#model${delimiter} # trailing comment\n`,
        `model = ${delimiter}${delimiter}\n`,
      ]) {
        assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
      }
    });

    it(`reads multi-line ${delimiter} values matching TOML.parse (LF and CRLF)`, () => {
      for (const eol of ["\n", "\r\n"]) {
        const source = [
          `developer_instructions = ${delimiter}`,
          "line 1 # keep hash",
          "[not-a-table]",
          "line 3",
          `${delimiter} # closing comment`,
          "[features]",
          "foo = true",
          "",
        ].join(eol);
        assert.equal(
          readTopLevelTomlString(source, "developer_instructions"),
          TOML.parse(source).developer_instructions,
        );
      }
    });

    it(`trims only the first immediate newline after opening ${delimiter}`, () => {
      const source = `model = ${delimiter}\n\nvalue\n${delimiter}\n`;
      assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
    });

    it(`replaces an existing multi-line ${delimiter} assignment without leaving orphaned lines`, () => {
      for (const eol of ["\n", "\r\n"]) {
        const source = [
          `developer_instructions = ${delimiter}`,
          "line 1",
          'model_reasoning_effort = "fake"',
          "[not-a-table]",
          `${delimiter} # closing comment`,
          'model_reasoning_effort = "medium"',
          "[features]",
          "foo = true",
          "",
        ].join(eol);
        const updated = upsertTopLevelTomlString(source, "developer_instructions", "short");
        const parsed = TOML.parse(updated);
        assert.equal(parsed.developer_instructions, "short");
        assert.equal(parsed.model_reasoning_effort, "medium");
        assert.deepEqual(parsed.features, { foo: true });
        assert.equal(updated.includes("line 1"), false);
      }
    });

    it(`replaces a multi-line ${delimiter} assignment at EOF without a trailing newline`, () => {
      const source = `model = ${delimiter}\ngpt-5\n${delimiter}`;
      const updated = upsertTopLevelTomlString(source, "model", "gpt-5.4");
      assert.equal(updated, 'model = "gpt-5.4"\n');
      assert.equal(TOML.parse(updated).model, "gpt-5.4");
    });
  }

  it("handles escapes and line-ending backslashes in multiline basic strings", () => {
    const cases = [
      'model = """\nhello \\\n  world\n"""\n',
      'model = """hello \\   \r\n  world"""\r\n',
      'model = """hello \\\\\nworld"""\n',
      String.raw`model = """caf\u00e9 \U0001F600"""` + "\n",
      'model = """hello \\\n"""\n',
    ];
    for (const source of cases) {
      assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
    }
  });

  it("keeps backslashes verbatim in multiline literal strings", () => {
    const source = "model = '''\nC:\\Users\\me\nline2\\n'''\n";
    assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
  });

  it("supports up to two quotes immediately before the closing triple delimiter", () => {
    assert.equal(
      readTopLevelTomlString('model = """say "hi""""\n', "model"),
      'say "hi"',
    );
    assert.equal(
      readTopLevelTomlString('model = """say ""hi"""""\n', "model"),
      'say ""hi""',
    );
    assert.equal(
      readTopLevelTomlString("model = '''say 'hi''''\n", "model"),
      "say 'hi'",
    );
  });

  it("returns null for unterminated or malformed multiline strings", () => {
    assert.equal(readTopLevelTomlString('model = """\nunterminated\n', "model"), null);
    assert.equal(readTopLevelTomlString("model = '''\nunterminated\n", "model"), null);
    assert.equal(readTopLevelTomlString('model = """ok""" trailing\n', "model"), null);
  });

  it("reads and round-trips single-line values containing U+2028 or U+2029", () => {
    for (const separator of ["\u2028", "\u2029"]) {
      for (const source of [`model = "a${separator}b"\n`, `model = 'a${separator}b'\n`]) {
        assert.equal(readTopLevelTomlString(source, "model"), `a${separator}b`);
      }
      const updated = upsertTopLevelTomlString("model = \"old\"\n", "model", `a${separator}b`);
      assert.equal(readTopLevelTomlString(updated, "model"), `a${separator}b`);
      assert.equal(TOML.parse(updated).model, `a${separator}b`);
    }
  });

  it("reads multiline values with U+2028 or U+2029 in closing-line comments", () => {
    for (const separator of ["\u2028", "\u2029"]) {
      for (const [source, expected] of [
        [`model = """\ngpt-5.4\n""" # note${separator}here\n`, "gpt-5.4\n"],
        [`model = '''\ngpt-5.4\n''' # note${separator}here\n`, "gpt-5.4\n"],
        [`model = """gpt-5.4""" # note${separator}here\n`, "gpt-5.4"],
      ] as const) {
        assert.equal(readTopLevelTomlString(source, "model"), expected);
        assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
      }
    }
  });

  it("reads multiline values containing U+2028 or U+2029 inside the string", () => {
    for (const separator of ["\u2028", "\u2029"]) {
      for (const source of [
        `model = """\na${separator}b\n"""\n`,
        `model = '''\na${separator}b\n'''\n`,
      ]) {
        assert.equal(readTopLevelTomlString(source, "model"), `a${separator}b\n`);
        assert.equal(readTopLevelTomlString(source, "model"), TOML.parse(source).model);
      }
    }
  });

  it("round-trips a multiline top-level value through read and upsert", () => {
    const source = 'developer_instructions = """\nline 1\nline 2\n"""\n[features]\nfoo = true\n';
    const original = readTopLevelTomlString(source, "developer_instructions");
    assert.equal(original, TOML.parse(source).developer_instructions);
    const updated = upsertTopLevelTomlString(source, "developer_instructions", original as string);
    const parsed = TOML.parse(updated);
    assert.equal(parsed.developer_instructions, original);
    assert.deepEqual(parsed.features, { foo: true });
    assert.equal(readTopLevelTomlString(updated, "developer_instructions"), original);
  });
});

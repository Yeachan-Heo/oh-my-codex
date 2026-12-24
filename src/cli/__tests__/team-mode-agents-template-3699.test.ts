import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentsModelTableDefinitionsForTeamMode, renderAgentsTemplate } from "../setup.js";
import {
  addGeneratedAgentsMarker,
  hasOmxAgentsContract,
  hasVersionedOmxAgentsOwnership,
  upsertManagedAgentsBlock,
} from "../../utils/agents-md.js";
import {
  OMX_MODELS_END_MARKER,
  OMX_MODELS_START_MARKER,
  resolveAgentsModelTableContext,
  upsertAgentsModelTable,
} from "../../utils/agents-model-table.js";

const packagedTemplatePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "templates",
  "AGENTS.md",
);
const packageJsonPath = join(dirname(packagedTemplatePath), "..", "package.json");

const capabilityCells = [
  ["U1", "user", "legacy", "enabled"],
  ["U2", "user", "legacy", "disabled"],
  ["P1", "project", "legacy", "enabled"],
  ["P2", "project", "legacy", "disabled"],
  ["U3", "user", "plugin", "enabled"],
  ["U4", "user", "plugin", "disabled"],
  ["P3", "project", "plugin", "enabled"],
  ["P4", "project", "plugin", "disabled"],
] as const;

function capabilityRender(content: string, cell: (typeof capabilityCells)[number]) {
  const [, scope, installMode, teamMode] = cell;
  const rendered = renderAgentsTemplate(content, scope, installMode, teamMode);
  const context = resolveAgentsModelTableContext("", {
    codexHomeOverride: packageJsonPath,
    env: {},
  });
  const definitions = getAgentsModelTableDefinitionsForTeamMode(teamMode);
  const withModelTable = upsertAgentsModelTable(
    rendered.markdown,
    context,
    definitions,
    { codexHomeOverride: packageJsonPath },
  );
  return {
    ...rendered,
    definitions,
    withModelTable,
    generated: addGeneratedAgentsMarker(withModelTable),
  };
}

async function renderTeamDisabledTemplate(): Promise<string> {
  const template = await readFile(packagedTemplatePath, "utf-8");
  return renderAgentsTemplate(template, "user", "legacy", "disabled").markdown;
}

describe("#4310 setup renders worker guidance once", () => {
  for (const mode of ["enabled", "disabled"] as const) {
    it(`keeps one escalation rule with Team ${mode}`, async () => {
      const template = await readFile(packagedTemplatePath, "utf-8");
      const rendered = renderAgentsTemplate(template, "user", "legacy", mode).markdown;
      const protocol = rendered.split("<child_agent_protocol>")[1].split("</child_agent_protocol>")[0];
      assert.ok(protocol.toLowerCase().includes("escalate from worker to leader"));
      assert.ok(protocol.includes("missing authority"));
      assert.ok(protocol.includes("Report recommended handoffs upward"));
      assert.equal(rendered.toLowerCase().split("leader vs worker:").length - 1, 1);
      assert.equal(rendered.split("shared-file conflicts").length - 1, 1);
      assert.equal(rendered.split("is a team-runtime surface").length - 1, mode === "enabled" ? 1 : 0);
    });
  }
});

describe("#3699 disabling Team keeps non-Team AGENTS.md guidance intact", () => {
  it("preserves line breaks around a wrapped inline Team option", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const edited = template.replace(" THIS IS COMPLEMENTARY TO OMX TEAM MODE.", "\nTeam is also available.");
    const enabled = renderAgentsTemplate(edited, "user", "legacy", "enabled").markdown;
    const disabled = renderAgentsTemplate(edited, "user", "legacy", "disabled").markdown;
    assert.ok(enabled.includes("SINGLE DELEGATION STATEMENT IN <workflows>.\nTeam is also available.\n<!-- END AUTONOMY DIRECTIVE -->"));
    assert.ok(disabled.includes("SINGLE DELEGATION STATEMENT IN <workflows>.\n<!-- END AUTONOMY DIRECTIVE -->"));
  });

  it("#4522 preserves native delegation when the Team sentence changes", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const edited = template.replace("THIS IS COMPLEMENTARY TO OMX TEAM MODE.", "OMX TEAM MODE\nIS ALSO AVAILABLE!");
    const disabled = renderAgentsTemplate(edited, "user", "legacy", "disabled").markdown;
    assert.ok(disabled.includes("USE CODEX NATIVE SUBAGENTS ONLY UNDER THE SINGLE DELEGATION STATEMENT IN <workflows>"));
    assert.ok(!disabled.includes("IS ALSO AVAILABLE!"));
    assert.ok(renderAgentsTemplate(edited, "user", "legacy", "enabled").markdown.includes("IS ALSO AVAILABLE!"));
  });

  it("preserves the native subagent directive without the Team complement sentence", async () => {
    const disabled = await renderTeamDisabledTemplate();
    assert.match(
      disabled,
      /USE CODEX NATIVE SUBAGENTS ONLY UNDER THE SINGLE DELEGATION STATEMENT IN <workflows>\./,
    );
    assert.doesNotMatch(disabled, /COMPLEMENTARY TO OMX TEAM MODE/i);
    assert.match(
      disabled,
      /- Delegate under the single statement in <delegation_rules>\./,
    );
  });

  it("preserves the child-agent limit rules line without the Team-runtime clause", async () => {
    const disabled = await renderTeamDisabledTemplate();
    assert.match(disabled, /Rules: max 6 concurrent child agents;/);
    assert.match(
      disabled,
      /Rules: max 6 concurrent child agents;[^\n]*prefer inherited model defaults unless a task has a concrete model reason\.\n/,
    );
    assert.doesNotMatch(disabled, /is a team-runtime surface/i);
  });

  it("does not leave malformed sentences behind after Team wording is removed", async () => {
    const disabled = await renderTeamDisabledTemplate();
    assert.match(
      disabled,
      /- Outside active `swarm` mode, use `executor` for bounded implementation or review slices/,
    );
    assert.doesNotMatch(disabled, /Outside active\/`swarm`/);
    assert.doesNotMatch(disabled, /^- Use when an approved plan/m);
    assert.doesNotMatch(disabled, /^-\s*$/m);
    assert.doesNotMatch(disabled, /\s,/);
  });

  it("removes every remaining Team-only instruction", async () => {
    const disabled = await renderTeamDisabledTemplate();
    assert.doesNotMatch(disabled, /team/i);
    assert.doesNotMatch(disabled, /### Team protocol/);
    assert.doesNotMatch(disabled, /\$team/);
  });

  it("rejects missing, duplicate or mismatched options before returning Markdown", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    for (const invalid of [
      template.replace("<!-- OMX:OPTION:complement:START -->", ""),
      template + template,
      template.replace("complement:END", "pane:END"),
    ]) {
      assert.throws(() => renderAgentsTemplate(invalid, "user", "legacy", "enabled"), /AGENTS.md option/);
    }
  });
});

describe("#4522 setup guidance matrix", () => {
  it("keeps routing bullets separate when END moves onto the last content line", async () => {
    const template = (await readFile(packagedTemplatePath, "utf-8")).replaceAll("\r\n", "\n");
    const marker = "<!-- OMX:OPTION:routing:END -->";
    const edited = template.replace("\n" + marker, marker);
    assert.notEqual(edited, template);
    for (const mode of ["enabled", "disabled"] as const) {
      const expected = renderAgentsTemplate(template, "user", "legacy", mode).markdown;
      const actual = renderAgentsTemplate(edited, "user", "legacy", mode).markdown;
      assert.ok(actual === expected, `routing layout changed with Team ${mode}`);
    }
  });

  it("keeps paraphrased inline guidance when Team is disabled", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const translated = template
      .split("\n")
      .map((line) => {
        if (line.includes("<!-- OMX:OPTION:executor:START -->")) {
          return line
            .replace("Outside active ", "Fuera de ")
            .replace("`team`", "`equipo`")
            .replace("`swarm` mode, use `executor`", "`swarm` modo, usa `executor`");
        }
        if (line.includes("<!-- OMX:OPTION:coordination:START -->")) {
          return line
            .replace(
              "Use Team only for durable multi-lane coordination that is worth the overhead; when",
              "Usa Team solo para coordinación multi-lane duradera cuando valga la pena; cuando",
            )
            .replace(
              "<!-- OMX:OPTION:coordination:ELSE -->When<!--",
              "<!-- OMX:OPTION:coordination:ELSE -->Cuando<!--",
            );
        }
        if (line.includes("single source of truth for durable state ownership")) {
          return line.replaceAll("cancellation", "cancelación");
        }
        if (line.includes("Durable state is authoritative only")) {
          return line
            .replace("session", "sesión")
            .replace("Team", "Equipo")
            .replace(/scope(?=<!--|\.)/g, "ámbito");
        }
        return line;
      })
      .join("\n");
    assert.notEqual(translated, template);
    const enabled = renderAgentsTemplate(translated, "user", "legacy", "enabled").markdown;
    const disabled = renderAgentsTemplate(translated, "user", "legacy", "disabled").markdown;
    assert.ok(enabled.includes("Fuera de `equipo`/`swarm` modo, usa `executor`"));
    assert.ok(disabled.includes("Fuera de `swarm` modo, usa `executor`"));
    assert.ok(enabled.includes("cancelación, and Team coordination"));
    assert.ok(disabled.includes("and cancelación"));
    assert.ok(disabled.includes("current, proven sesión ámbito."));
    assert.ok(disabled.includes("Cuando unsupported-mode evidence"));
    assert.ok(!disabled.includes("Outside active"));
    assert.ok(!disabled.includes("session scope"));
    assert.ok(!disabled.includes("When unsupported-mode evidence"));
  });

  it("keeps plugin discovery and Team block spacing consistent on CRLF checkouts", async () => {
    const lf = (await readFile(packagedTemplatePath, "utf-8")).replaceAll("\r\n", "\n");
    const crlf = lf.replaceAll("\n", "\r\n");
    for (const mode of ["enabled", "disabled"] as const) {
      const expected = renderAgentsTemplate(lf, "project", "plugin", mode).markdown;
      const actual = renderAgentsTemplate(crlf, "project", "plugin", mode).markdown;
      assert.equal(actual, expected.replaceAll("\n", "\r\n"));
    }
  });

  it("resolves discovery paths from explicit inputs without rewriting unrelated template prose", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8") + "\nSee `~/.codex/config.toml`.\n";
    for (const scope of ["user", "project"] as const) {
      for (const install of ["legacy", "plugin"] as const) {
        const { markdown } = renderAgentsTemplate(template, scope, install, "enabled");
        assert.ok(markdown.includes("See `~/.codex/config.toml`."));
        assert.ok(!markdown.includes("{{"));
        if (install === "legacy") {
          const home = scope === "project" ? "./.codex" : "~/.codex";
          for (const dir of ["prompts", "skills", "agents"]) {
            assert.ok(markdown.includes(`\`${home}/${dir}\``), `${scope} legacy ${dir}`);
          }
          assert.ok(!markdown.includes("Registered Codex plugin marketplace"));
        } else if (scope === "project") {
          assert.ok(markdown.includes("`./.codex/skills` for project scope, or `~/.codex/skills` for user-installed skills"));
        } else {
          assert.ok(markdown.includes("User-installed skills may still live under `~/.codex/skills`."));
          assert.ok(!markdown.includes("for project scope"));
        }
      }
    }
  });

  it("keeps paraphrased discovery and plugin wording in the template", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const edited = template
      .replace("Role prompts under", "Las indicaciones de rol bajo")
      .replace(
        "When OMX is installed, load the installed prompt/skill/agent surfaces from",
        "Cuando OMX está instalado, carga las superficies instaladas desde",
      )
      .replace(
        "Registered Codex plugin marketplace surfaces supply OMX workflows and plugin-scoped companion resources when the plugin is installed.",
        "Las superficies del marketplace de Codex suministran los flujos de OMX cuando el plugin está instalado.",
      )
      .replace(
        "User-installed skills may still live under `~/.codex/skills`.",
        "Las habilidades instaladas por el usuario pueden vivir en `~/.codex/skills`.",
      )
      .replace(
        "User-installed skills may still live under `./.codex/skills` for project scope, or `~/.codex/skills` for user-installed skills.",
        "Las habilidades del proyecto viven en `./.codex/skills` y las del usuario en `~/.codex/skills`.",
      );
    assert.notEqual(edited, template);

    for (const scope of ["user", "project"] as const) {
      const legacy = renderAgentsTemplate(edited, scope, "legacy", "enabled").markdown;
      assert.ok(legacy.includes("Las indicaciones de rol bajo"));
      assert.ok(legacy.includes("Cuando OMX está instalado, carga las superficies instaladas desde"));
      assert.ok(!legacy.includes("Role prompts under"));
      assert.ok(!legacy.includes("When OMX is installed"));
      assert.ok(!legacy.includes("Registered Codex plugin marketplace"));

      const plugin = renderAgentsTemplate(edited, scope, "plugin", "enabled").markdown;
      assert.ok(plugin.includes("Las superficies del marketplace de Codex"));
      assert.ok(
        plugin.includes(
          scope === "project"
            ? "Las habilidades del proyecto viven en `./.codex/skills` y las del usuario en `~/.codex/skills`."
            : "Las habilidades instaladas por el usuario pueden vivir en `~/.codex/skills`.",
        ),
      );
      assert.ok(!plugin.includes("Registered Codex plugin marketplace"));
      assert.ok(!plugin.includes("User-installed skills"));
      assert.ok(!plugin.includes("Role prompts under"));
    }
  });

  for (const scope of ["user", "project"] as const) {
    for (const install of ["legacy", "plugin"] as const) {
      for (const mode of ["enabled", "disabled"] as const) {
        it(`${scope} ${install} Team ${mode}`, async () => {
          const template = await readFile(packagedTemplatePath, "utf-8");
          const edited = template
            .replace("# oh-my-codex - Intelligent Multi-Agent Orchestration", "# oh-my-codex - Orquestación Multi-Agente Inteligente")
            .replace("AGENTS.md is the top-level operating contract for the workspace.", "AGENTS.md es el contrato operativo de nivel superior del espacio de trabajo.")
            .replace("THIS IS COMPLEMENTARY TO OMX TEAM MODE.", "OMX TEAM MODE\nIS ALSO AVAILABLE!")
            .replace("### Team protocol", "### Protocole collectif")
            .replace("### Cancellation boundary", "### Límites de cancelación!")
            .replace("For prompt-side `$team`,", "Desde el chat,\npara `$team`…")
            .replace("Role prompts under", "Role prompts\nunder")
            .replace("Rules: max 6 concurrent child agents;", "Rules,\nmax 6 concurrent child agents;");
          const baseline = renderAgentsTemplate(template, scope, install, mode);
          const result = renderAgentsTemplate(edited, scope, install, mode);
          assert.deepEqual(result, renderAgentsTemplate(edited, scope, install, mode));
          assert.deepEqual(result.included, baseline.included);
          for (const { markdown, included } of [baseline, result]) {
            assert.equal(included.includes("complement"), mode === "enabled");
            assert.equal(included.includes("discovery"), install === "legacy");
            assert.equal(included.includes("plugin-skills-user"), install === "plugin" && scope === "user");
            assert.equal(included.includes("plugin-skills-project"), install === "plugin" && scope === "project");
            assert.equal(markdown.includes("Registered Codex plugin marketplace"), install === "plugin");
            assert.ok(!markdown.includes("{{"));
            assert.ok(markdown.includes(scope === "project" ? "./.codex/skills" : "~/.codex/skills"));
            assert.equal(markdown.includes("$team"), mode === "enabled");
            assert.ok(!markdown.includes("OMX:OPTION:"));
            for (const required of [
              "USE CODEX NATIVE SUBAGENTS", "use `executor`", "<verification>",
              "<!-- OMX:MODELS:START -->", "Durable state is authoritative",
              "Cancellation parses and validates", "legacy roots", "tmux sessions untouched",
            ]) assert.ok(markdown.includes(required), required);
          }
          assert.ok(result.markdown.includes("Límites de cancelación!"));
          assert.equal(result.markdown.includes("Protocole collectif"), mode === "enabled");
          assert.equal(result.markdown.includes("Desde el chat,\npara `$team`…"), mode === "enabled");
          assert.equal(result.markdown.includes("IS ALSO AVAILABLE!"), mode === "enabled");
          assert.ok(result.markdown.includes("Rules,\nmax 6 concurrent child agents;"));
        });
      }
    }
  }

  for (const cell of capabilityCells) {
    it(`${cell[0]} checks capabilities, ownership, and byte stability`, async () => {
      const [cellId, scope, installMode, teamMode] = cell;
      const enabled = teamMode === "enabled";
      const template = await readFile(packagedTemplatePath, "utf-8");
      const first = capabilityRender(template, cell);
      const second = capabilityRender(template, cell);
      assert.equal(first.markdown, second.markdown, `${cellId} repeated render changed`);
      assert.equal(first.withModelTable, second.withModelTable, `${cellId} model table render changed`);
      assert.deepEqual(first.included, second.included, `${cellId} selected IDs changed`);

      const { markdown, included, withModelTable, generated, definitions } = first;
      const home = scope === "project" ? "./.codex" : "~/.codex";
      assert.equal(included.includes("complement"), enabled);
      assert.equal(included.includes("discovery"), installMode === "legacy");
      assert.equal(included.includes("plugin-skills-user"), installMode === "plugin" && scope === "user");
      assert.equal(included.includes("plugin-skills-project"), installMode === "plugin" && scope === "project");
      assert.ok(!markdown.includes("{{"));
      assert.ok(!markdown.includes("OMX:OPTION:"));
      for (const marker of ["GUIDANCE:OPERATING", "GUIDANCE:VERIFYSEQ", "MODELS"]) {
        assert.equal(markdown.split(`<!-- OMX:${marker}:START -->`).length - 1, 1, `${cellId} ${marker} START`);
        assert.equal(markdown.split(`<!-- OMX:${marker}:END -->`).length - 1, 1, `${cellId} ${marker} END`);
      }
      assert.equal(markdown.split("<!-- OMX:TEAM:WORKER:START -->").length - 1, enabled ? 1 : 0);

      if (installMode === "legacy") {
        for (const dir of ["prompts", "skills", "agents"]) {
          assert.ok(markdown.includes(`\`${home}/${dir}\``), `${cellId} ${dir}`);
        }
        assert.ok(!markdown.includes("Registered Codex plugin marketplace"));
      } else {
        assert.ok(markdown.includes("Registered Codex plugin marketplace"));
        assert.ok(!markdown.includes("Role prompts under"));
        if (scope === "project") {
          assert.ok(markdown.includes("`./.codex/skills` for project scope, or `~/.codex/skills`"));
        } else {
          assert.ok(markdown.includes("User-installed skills may still live under `~/.codex/skills`."));
        }
        for (const dir of ["prompts", "agents"]) {
          assert.ok(!markdown.includes(`\`${home}/${dir}\``), `${cellId} no legacy ${dir}`);
        }
      }

      assert.ok(markdown.includes("USE CODEX NATIVE SUBAGENTS ONLY UNDER THE SINGLE DELEGATION STATEMENT"));
      assert.ok(markdown.includes("use `executor`"));
      assert.ok(markdown.includes("Codex native subagents for independent, bounded implementation"));
      for (const role of [
        "explore", "researcher", "dependency-expert", "planner", "architect",
        "debugger", "executor", "test-engineer", "verifier", "critic",
      ]) {
        assert.ok(markdown.includes(`\`${role}\``), `${cellId} role ${role}`);
      }

      assert.ok(markdown.includes("<verification>"));
      assert.ok(markdown.includes("Verify before claiming completion."));
      assert.equal(Object.hasOwn(definitions, "team-executor"), enabled);
      assert.ok(withModelTable.includes("## Model Capability Table"));
      assert.ok(withModelTable.includes("| Leader/main session | config.toml root |"));
      assert.ok(withModelTable.includes("| `executor` |"));
      assert.ok(withModelTable.includes("| `explore` |"));
      assert.equal(withModelTable.includes("| `team-executor` |"), enabled);
      assert.ok(withModelTable.includes(OMX_MODELS_START_MARKER));
      assert.ok(withModelTable.includes(OMX_MODELS_END_MARKER));

      assert.ok(hasVersionedOmxAgentsOwnership(generated), `${cellId} versioned ownership`);
      assert.ok(hasOmxAgentsContract(generated), `${cellId} contract ownership`);
      const wrapped = upsertManagedAgentsBlock("# User notes\nKeep my rule.\n", generated);
      assert.ok(wrapped.startsWith("# User notes\nKeep my rule.\n"));
      assert.ok(wrapped.includes(generated.trimEnd()));

      assert.ok(markdown.includes("### Cancellation boundary"));
      assert.ok(markdown.includes("Cancellation parses and validates arguments before mutation"));
      assert.ok(markdown.includes("`--force` does not widen cancellation scope"));
      assert.ok(markdown.includes("leaves unrelated sessions, legacy roots,"));
      assert.ok(markdown.includes("tmux sessions untouched."));
      assert.equal(markdown.includes("Team cancellation requires exact frozen Team root"), enabled);
      assert.equal(markdown.includes("### Team protocol"), enabled);
      assert.equal(markdown.includes("$team"), enabled);
      if (!enabled) assert.ok(!markdown.toLowerCase().includes("team"), `${cellId} leaked team`);
    });
  }

  for (const cell of capabilityCells) {
    it(`${cell[0]} old/new outputs keep machine markers and capabilities aligned`, async () => {
      const [cellId] = cell;
      const template = await readFile(packagedTemplatePath, "utf-8");
      const paraphrased = template
        .replace("# oh-my-codex - Intelligent Multi-Agent Orchestration", "# oh-my-codex - Orchestration multi-agents intelligente")
        .replace("AGENTS.md is the top-level operating contract for the workspace.", "AGENTS.md est le contrat opérationnel principal de l’espace de travail.")
        .replace("THIS IS COMPLEMENTARY TO OMX TEAM MODE.", "En modo de equipo,\nla delegación sigue disponible.")
        .replace("### Team protocol", "### Protocolo del equipo")
        .replace("### Cancellation boundary", "### Límites de cancelación")
        .replace("Role prompts under", "Rôles disponibles\ndans")
        .replace("For prompt-side `$team`,", "Desde el chat,\npara `$team`…")
        .replace("Registered Codex plugin marketplace surfaces", "Plugin surfaces\nfrom the marketplace")
        .replace("USE CODEX NATIVE SUBAGENTS ONLY UNDER THE SINGLE DELEGATION STATEMENT IN <workflows>.", "USE CODEX NATIVE SUBAGENTS ONLY UNDER THE SINGLE DELEGATION STATEMENT IN <workflows>!")
        .replace("Rules: max 6 concurrent child agents;", "Rules — max 6 concurrent child agents;");
      assert.notEqual(paraphrased, template);
      const oldOutput = capabilityRender(template, cell);
      const newOutput = capabilityRender(paraphrased, cell);
      assert.deepEqual(newOutput.included, oldOutput.included, `${cellId} included IDs`);
      assert.equal(newOutput.markdown, capabilityRender(paraphrased, cell).markdown);
      const markers = (markdown: string) =>
        [...markdown.matchAll(/<!-- OMX:[A-Z:]+:(?:START|END) -->/g)].map((match) => match[0]);
      assert.deepEqual(markers(newOutput.markdown), markers(oldOutput.markdown), `${cellId} markers`);
      assert.ok(hasOmxAgentsContract(newOutput.generated), `${cellId} new ownership`);
      assert.ok(hasOmxAgentsContract(oldOutput.generated), `${cellId} old ownership`);
      for (const capability of [
        "USE CODEX NATIVE SUBAGENTS", "use `executor`", "<verification>",
        "## Model Capability Table", "### Límites de cancelación", "Cancellation parses and validates",
      ]) {
        assert.ok(newOutput.withModelTable.includes(capability), `${cellId} ${capability}`);
      }
      assert.ok(newOutput.markdown.includes("Límites de cancelación"));
      assert.equal(newOutput.markdown.includes("Protocolo del equipo"), cell[3] === "enabled");
      assert.equal(newOutput.markdown.includes("Rôles disponibles\ndans"), cell[2] === "legacy");
    });
  }
});

describe("#4522 setup guidance reference validation", () => {
  it("rejects broken role, workflow, discovery, and marker references", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const invalid: Array<[string, string, RegExp]> = [
      [
        "role",
        template.replace("Key roles: `explore`", "Key roles: `missing-role`"),
        /AGENTS\.md role reference: missing-role/,
      ],
      [
        "workflow",
        template.replace("`$plan` for lightweight", "`$missing-workflow` for lightweight"),
        /AGENTS\.md workflow reference: \$missing-workflow/,
      ],
      [
        "discovery",
        template.replace("{{codexHome}}/skills", "{{codexHome}}/other"),
        /AGENTS\.md discovery path/,
      ],
      [
        "marker",
        template.replace("<!-- OMX:MODELS:END -->", ""),
        /AGENTS\.md marker reference: MODELS/,
      ],
    ];
    for (const [label, edited, error] of invalid) {
      assert.notEqual(edited, template, label);
      assert.throws(() => renderAgentsTemplate(edited, "project", "legacy", "enabled"), error, label);
    }
    const brokenPluginPath = template.replace(
      "User-installed skills may still live under `~/.codex/skills`.",
      "User-installed skills may still live under `~/.codex/other`.",
    );
    assert.notEqual(brokenPluginPath, template);
    assert.throws(
      () => renderAgentsTemplate(brokenPluginPath, "user", "plugin", "enabled"),
      /AGENTS\.md discovery path/,
    );
  });

  it("rejects unresolved template inputs", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const edited = template.replace("{{codexHome}}/prompts", "{{missingInput}}/prompts");
    assert.notEqual(edited, template);
    assert.throws(
      () => renderAgentsTemplate(edited, "project", "legacy", "enabled"),
      /Unresolved AGENTS\.md template input: \{\{missingInput\}\}/,
    );
  });

  it("rejects role references unavailable when Team is disabled", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const edited = template.replace(
      "and `critic`. Use the installed",
      "and `team-executor`. Use the installed",
    );
    assert.notEqual(edited, template);
    assert.ok(
      renderAgentsTemplate(edited, "user", "legacy", "enabled").markdown.includes("`team-executor`"),
    );
    assert.throws(
      () => renderAgentsTemplate(edited, "user", "legacy", "disabled"),
      /AGENTS\.md role reference: team-executor/,
    );
  });

  it("rejects Team workflow references when Team is disabled", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const edited = `${template}\n- Use \`$team\` when needed.\n`;
    assert.notEqual(edited, template);
    assert.ok(
      renderAgentsTemplate(edited, "user", "legacy", "enabled").markdown.includes("`$team`"),
    );
    assert.throws(
      () => renderAgentsTemplate(edited, "user", "legacy", "disabled"),
      /AGENTS\.md workflow reference: \$team/,
    );
  });

  it("rejects duplicate markers and Team markers in Team-disabled renders", async () => {
    const template = await readFile(packagedTemplatePath, "utf-8");
    const duplicated = `${template}\n<!-- OMX:GUIDANCE:OPERATING:START -->\n<!-- OMX:GUIDANCE:OPERATING:END -->\n`;
    assert.throws(
      () => renderAgentsTemplate(duplicated, "user", "legacy", "disabled"),
      /Invalid AGENTS\.md marker reference: GUIDANCE:OPERATING/,
    );
    const leakedTeamMarker = `${template}\n<!-- OMX:TEAM:WORKER:START -->\n<!-- OMX:TEAM:WORKER:END -->\n`;
    assert.throws(
      () => renderAgentsTemplate(leakedTeamMarker, "user", "legacy", "disabled"),
      /Unexpected AGENTS\.md marker reference: TEAM:WORKER/,
    );
  });
});

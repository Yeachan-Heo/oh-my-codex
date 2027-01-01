import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentsTemplate } from "../setup.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const UNTAGGED_VERSION = "0.0.0-untagged";
const FULL_REVISION = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

interface PackageMetadata {
	version?: string;
}

async function readJsonFile<T>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, "utf-8")) as T;
}

function extractGuidanceSchemaReference(markdown: string): string {
	const line = markdown.match(/^Canonical guidance schema: (.+)$/m)?.[1];
	assert.ok(line, "generated guidance must include the canonical guidance schema reference");
	const reference = line.match(/^\[docs\/guidance-schema\.md\]\((https:\/\/[^)]+)\)\.$/)?.[1];
	assert.ok(
		reference,
		`generated guidance schema reference must be a resolvable link, received: ${line}`,
	);
	return reference;
}

describe("guidance schema reference after installation", () => {
	it("resolves stable release and dev commit refs in installed npm and plugin layouts", async () => {
		const wd = await mkdtemp(join(tmpdir(), "omx-guidance-schema-ref-"));
		try {
			const repoPackage = await readJsonFile<PackageMetadata>(join(repoRoot, "package.json"));
			const repoPlugin = await readJsonFile<PackageMetadata>(
				join(repoRoot, "plugins", "oh-my-codex", ".codex-plugin", "plugin.json"),
			);
			assert.ok(repoPackage.version, "package.json must declare a version");
			assert.equal(repoPlugin.version, repoPackage.version);

			const npmRoot = join(wd, "npm-install", "node_modules", "oh-my-codex");
			await mkdir(join(npmRoot, "templates"), { recursive: true });
			await cp(join(repoRoot, "package.json"), join(npmRoot, "package.json"));
			await writeFile(
				join(npmRoot, "package.json"),
				JSON.stringify({ ...repoPackage, version: UNTAGGED_VERSION }, null, 2),
			);
			await cp(
				join(repoRoot, "templates", "AGENTS.md"),
				join(npmRoot, "templates", "AGENTS.md"),
			);

			const pluginRoot = join(wd, "plugin-install", "oh-my-codex", UNTAGGED_VERSION);
			await mkdir(join(pluginRoot, ".codex-plugin"), { recursive: true });
			await mkdir(join(pluginRoot, "templates"), { recursive: true });
			await cp(
				join(repoRoot, "plugins", "oh-my-codex", ".codex-plugin", "plugin.json"),
				join(pluginRoot, ".codex-plugin", "plugin.json"),
			);
			await writeFile(
				join(pluginRoot, ".codex-plugin", "plugin.json"),
				JSON.stringify({ ...repoPlugin, version: UNTAGGED_VERSION }, null, 2),
			);
			await cp(
				join(repoRoot, "plugins", "oh-my-codex", "templates", "AGENTS.md"),
				join(pluginRoot, "templates", "AGENTS.md"),
			);

			// The installed package and plugin omit the source checkout's docs tree.
			assert.equal(existsSync(join(npmRoot, "docs", "guidance-schema.md")), false);
			assert.equal(existsSync(join(pluginRoot, "docs", "guidance-schema.md")), false);

			const npmVersion = (await readJsonFile<PackageMetadata>(join(npmRoot, "package.json"))).version;
			const pluginVersion = (
				await readJsonFile<PackageMetadata>(join(pluginRoot, ".codex-plugin", "plugin.json"))
			).version;
			assert.equal(npmVersion, UNTAGGED_VERSION);
			assert.equal(pluginVersion, UNTAGGED_VERSION);

			const layouts = [
				{
					label: "npm",
					templatePath: join(npmRoot, "templates", "AGENTS.md"),
					installMode: "legacy" as const,
				},
				{
					label: "plugin",
					templatePath: join(pluginRoot, "templates", "AGENTS.md"),
					installMode: "plugin" as const,
				},
			];
			const scenarios = [
				{
					label: "stable",
					stamp: {
						installed_version: UNTAGGED_VERSION,
						setup_completed_version: UNTAGGED_VERSION,
						install_channel: "stable",
					},
					expectedReference:
						`https://github.com/Yeachan-Heo/oh-my-codex/blob/v${UNTAGGED_VERSION}/docs/guidance-schema.md`,
				},
				{
					label: "dev",
					stamp: {
						installed_version: UNTAGGED_VERSION,
						setup_completed_version: UNTAGGED_VERSION,
						install_channel: "dev",
						dev_base_version: UNTAGGED_VERSION,
						install_revision: FULL_REVISION,
					},
					expectedReference:
						`https://github.com/Yeachan-Heo/oh-my-codex/blob/${FULL_REVISION}/docs/guidance-schema.md`,
				},
			];

			for (const scenario of scenarios) {
				const stampPath = join(wd, `${scenario.label}-codex-home`, ".omx", "install-state.json");
				await mkdir(dirname(stampPath), { recursive: true });
				await writeFile(stampPath, JSON.stringify(scenario.stamp, null, 2));
				for (const layout of layouts) {
					const template = await readFile(layout.templatePath, "utf-8");
					for (const scope of ["user", "project"] as const) {
						for (const teamMode of ["enabled", "disabled"] as const) {
							const rendered = renderAgentsTemplate(
								template,
								scope,
								layout.installMode,
								teamMode,
								{ packageRoot: npmRoot, stampPath },
							).markdown;
							assert.equal(
								extractGuidanceSchemaReference(rendered),
								scenario.expectedReference,
								`${scenario.label} ${layout.label} ${scope}/${teamMode} guidance must link to the installed ${scenario.label} schema`,
							);
							assert.doesNotMatch(
								rendered,
								/`docs\/guidance-schema\.md`/,
								`${layout.label} ${scope}/${teamMode} guidance must not keep the checkout-only path`,
							);
						}
					}
				}
			}
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});
});

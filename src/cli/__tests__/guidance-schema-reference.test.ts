import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderAgentsTemplate } from "../setup.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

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
	it("resolves in installed npm and plugin layouts for user and project guidance", async () => {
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
			await cp(
				join(repoRoot, "templates", "AGENTS.md"),
				join(npmRoot, "templates", "AGENTS.md"),
			);

			const pluginRoot = join(wd, "plugin-install", "oh-my-codex", repoPackage.version);
			await mkdir(join(pluginRoot, ".codex-plugin"), { recursive: true });
			await mkdir(join(pluginRoot, "templates"), { recursive: true });
			await cp(
				join(repoRoot, "plugins", "oh-my-codex", ".codex-plugin", "plugin.json"),
				join(pluginRoot, ".codex-plugin", "plugin.json"),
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
			assert.ok(npmVersion);
			assert.ok(pluginVersion);

			const layouts = [
				{
					label: "npm",
					templatePath: join(npmRoot, "templates", "AGENTS.md"),
					installMode: "legacy" as const,
					installedVersion: npmVersion,
				},
				{
					label: "plugin",
					templatePath: join(pluginRoot, "templates", "AGENTS.md"),
					installMode: "plugin" as const,
					installedVersion: pluginVersion,
				},
			];

			for (const layout of layouts) {
				const template = await readFile(layout.templatePath, "utf-8");
				const expectedReference =
					`https://github.com/Yeachan-Heo/oh-my-codex/blob/v${layout.installedVersion}/docs/guidance-schema.md`;
				for (const scope of ["user", "project"] as const) {
					for (const teamMode of ["enabled", "disabled"] as const) {
						const rendered = renderAgentsTemplate(
							template,
							scope,
							layout.installMode,
							teamMode,
						).markdown;
						assert.equal(
							extractGuidanceSchemaReference(rendered),
							expectedReference,
							`${layout.label} ${scope}/${teamMode} guidance must link to the installed version schema`,
						);
						assert.doesNotMatch(
							rendered,
							/`docs\/guidance-schema\.md`/,
							`${layout.label} ${scope}/${teamMode} guidance must not keep the checkout-only path`,
						);
					}
				}
			}
		} finally {
			await rm(wd, { recursive: true, force: true });
		}
	});
});

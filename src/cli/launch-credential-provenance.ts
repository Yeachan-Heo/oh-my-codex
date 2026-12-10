import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, open, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { codexHome } from "../utils/paths.js";

/**
 * Credential provenance for project-scope launches (issue #3629).
 *
 * Seeding copies the caller's auth.json as opaque bytes into the session's
 * runtime CODEX_HOME. The copy and any auth.json written during the session
 * stay in that home. Cleanup handles project history and trust writeback and
 * checks directory identity before deleting the runtime home. Incomplete
 * history writeback keeps the runtime home and its credentials for recovery.
 *
 * Seeding checks for a regular source file, opens a staging file exclusively,
 * and sets mode 0600 before publishing the copy. The runtime manifest records
 * seeded files alongside any launch trust baseline.
 */

const CODEX_AUTH_FILE_NAME = "auth.json";
export const SEEDED_RUNTIME_AUTH_MANIFEST_NAME = "seeded-runtime-auth.json";

interface RuntimeCodexHomeManifest {
	files: string[];
	projectTrustBaseline?: string;
}

export async function writeRuntimeCodexHomeManifest(
	runtimeCodexHome: string,
	manifest: RuntimeCodexHomeManifest,
): Promise<void> {
	const path = join(runtimeCodexHome, SEEDED_RUNTIME_AUTH_MANIFEST_NAME);
	const stage = `${path}.tmp-${randomUUID()}`;
	try {
		await writeFile(stage, JSON.stringify(manifest), { mode: 0o600, flag: "wx" });
		await rename(stage, path);
	} catch (error) {
		await rm(stage, { force: true }).catch(() => undefined);
		throw error;
	}
}

export async function readRuntimeProjectTrustBaseline(runtimeCodexHome: string): Promise<string | undefined> {
	try {
		const path = join(runtimeCodexHome, SEEDED_RUNTIME_AUTH_MANIFEST_NAME);
		if (!(await lstat(path)).isFile()) return undefined;
		const manifest = JSON.parse(await readFile(path, "utf8")) as Partial<RuntimeCodexHomeManifest> | null;
		return typeof manifest?.projectTrustBaseline === "string" ? manifest.projectTrustBaseline : undefined;
	} catch (error) {
		if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

export type CredentialProvenanceOutcome =
	| "seeded"
	| "missing"
	| "unsafe-source"
	| "unsafe-destination"
	| "unreadable-source"
	| "copy-failed";

export interface CodexCredentialSeedResult {
	outcome: CredentialProvenanceOutcome;
	/** Present only when outcome === "seeded". */
	sourcePath?: string;
	/** Present only when outcome === "seeded". */
	destinationPath?: string;
}

export interface CodexCredentialSource {
	/** Absolute path of the caller's regular auth.json file. */
	sourcePath: string;
	/** Absolute path inside the runtime home the copy was written to. */
	destinationPath: string;
}

export type CredentialSourceResolution =
	| { status: "found"; path: string }
	| { status: "missing" }
	| { status: "unsafe" };

/**
 * Locate the caller's regular auth.json. An explicit CODEX_HOME takes
 * precedence over the user home (~/.codex).
 */
export async function resolveUserCredentialSource(
	env: NodeJS.ProcessEnv = process.env,
): Promise<CredentialSourceResolution> {
	const explicitHome = env.CODEX_HOME;
	const homeDir =
		typeof explicitHome === "string" && explicitHome.trim() !== ""
			? explicitHome.trim()
			: codexHome();
	const candidate = join(homeDir, CODEX_AUTH_FILE_NAME);
	if (!existsSync(candidate)) return { status: "missing" };
	try {
		const info = await lstat(candidate);
		if (!info.isFile()) return { status: "unsafe" };
		// Verify that the open handle refers to the inspected regular file.
		const handle = await open(candidate, "r");
		try {
			const openInfo = await handle.stat();
			if (!openInfo.isFile()) return { status: "unsafe" };
			if (openInfo.dev !== info.dev || openInfo.ino !== info.ino) {
				return { status: "unsafe" };
			}
		} finally {
			await handle.close();
		}
		return { status: "found", path: candidate };
	} catch {
		// existsSync true but open/lstat failed: treat as unreadable source.
		return { status: "unsafe" };
	}
}

/**
 * Back-compat helper: the caller's auth.json path when resolvable as a
 * regular file.
 */
export async function resolveUserCredentialFilePath(
	env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
	const resolution = await resolveUserCredentialSource(env);
	return resolution.status === "found" ? resolution.path : undefined;
}

function noFollowFlag(): number {
	return process.platform === "win32" ? 0 : (constants.O_NOFOLLOW ?? 0);
}

/** Record the seeded credential alongside any existing launch trust baseline. */
export async function recordSeededRuntimeAuth(
	runtimeCodexHome: string,
): Promise<void> {
	try {
		const projectTrustBaseline = await readRuntimeProjectTrustBaseline(runtimeCodexHome);
		await writeRuntimeCodexHomeManifest(runtimeCodexHome, { files: [CODEX_AUTH_FILE_NAME], projectTrustBaseline });
	} catch {
		// The staged credential has already been published, so launch can proceed.
	}
}

/**
 * Copy the caller's auth.json into the runtime home. The outcome describes
 * this seed attempt. An existing runtime auth entry blocks seeding.
 */
export async function seedCredentialIntoRuntimeHome(
	runtimeCodexHome: string,
	env: NodeJS.ProcessEnv = process.env,
): Promise<CodexCredentialSeedResult> {
	const source = await resolveUserCredentialSource(env);
	if (source.status === "missing") return { outcome: "missing" };
	if (source.status === "unsafe") return { outcome: "unsafe-source" };
	const sourcePath = source.path;
	const destinationPath = join(runtimeCodexHome, CODEX_AUTH_FILE_NAME);
	try {
		if (existsSync(destinationPath) || existsSync(`${destinationPath}.`)) {
			return { outcome: "unsafe-destination" };
		}
		const info = await lstat(destinationPath).catch(() => undefined);
		if (info) return { outcome: "unsafe-destination" };
		await mkdir(runtimeCodexHome, { recursive: true });
		// Set the credential file mode before publishing auth.json.
		const stagingPath = `${destinationPath}.omx-seed-${process.pid}-${Math.random().toString(36).slice(2)}`;
		let staged = false;
		try {
			const handle = await open(
				stagingPath,
				constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollowFlag(),
				0o600,
			);
			try {
				await copyFile(sourcePath, stagingPath);
				const stagedInfo = await lstat(stagingPath);
				if (!stagedInfo.isFile()) return { outcome: "unsafe-destination" };
				// copyFile adopts the source mode; force 0600 regardless.
				await chmod(stagingPath, 0o600);
				staged = true;
			} finally {
				await handle.close();
			}
			await rename(stagingPath, destinationPath);
			await recordSeededRuntimeAuth(runtimeCodexHome);
			return { outcome: "seeded", sourcePath, destinationPath };
		} finally {
			if (!staged) await rm(stagingPath, { force: true }).catch(() => undefined);
		}
	} catch {
		await unlink(destinationPath).catch(() => undefined);
		return { outcome: "copy-failed" };
	}
}

import { once } from "node:events";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join } from "node:path";
import { resolveCodexConfigPathForLaunch } from "../../../cli/codex-home.js";
import { setup } from "../../../cli/setup.js";
import { repairConfigIfNeeded } from "../../generator.js";

const [writer, pauseAt, scope, runtimeHome] = process.argv.slice(2);
const configPath = resolveCodexConfigPathForLaunch(process.cwd());
const canonicalPath = join(await fs.realpath(dirname(configPath)), basename(configPath));
const rename = fs.rename;
const writeFile = fs.writeFile;
let lockAttempts = 0;
let paused = false;
let contended = false;

fs.rename = async (from, to) => {
  const target = String(to);
  const lock = basename(target) === ".omx-config-config.toml.lock";
  const publishing = from === canonicalPath || to === canonicalPath;
  const committing = lock && ++lockAttempts === 2;
  if (!paused && ((pauseAt === "publish" && publishing) || (pauseAt === "commit" && committing))) {
    paused = true;
    const parkingOriginal = writer === "setup" && from === canonicalPath;
    if (parkingOriginal) await rename(from, to);
    const released = once(process, "message");
    process.send?.("paused");
    await released;
    if (parkingOriginal) return;
  }
  try {
    await rename(from, to);
  } catch (error) {
    if (lock && !contended) {
      contended = true;
      process.send?.("contended");
    }
    throw error;
  }
};
// Repair and trust publish by writing the config in place.
fs.writeFile = (async (path, ...args) => {
  if (!paused && pauseAt === "publish" && path === canonicalPath) {
    paused = true;
    const released = once(process, "message");
    process.send?.("paused");
    await released;
  }
  return writeFile(path, ...args);
}) as typeof writeFile;
syncBuiltinESMExports();

try {
  if (writer === "setup") {
    await setup({
      scope: scope === "project" ? "project" : "user",
      installMode: "legacy",
      codexFeaturesProbe: () => "hooks stable true\n",
      codexVersionProbe: () => "codex-cli 0.999.0",
    });
    process.send?.({ result: "setup complete" });
  } else if (writer === "trust") {
    const { persistProjectLaunchRuntimeProjectTrustState } = await import("../../../cli/index.js");
    await persistProjectLaunchRuntimeProjectTrustState(runtimeHome, dirname(configPath));
    process.send?.({ result: "trust persisted" });
  } else {
    process.send?.({ result: await repairConfigIfNeeded(configPath, process.cwd()) });
  }
} catch (error) {
  process.send?.({ error: String(error) });
} finally {
  process.disconnect?.();
}

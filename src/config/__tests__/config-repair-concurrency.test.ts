import assert from "node:assert/strict";
import { execFileSync, fork, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "@iarna/toml";
import { prepareRuntimeCodexHomeForProjectLaunch, persistProjectLaunchRuntimeProjectTrustState } from "../../cli/index.js";
import { seedCredentialIntoRuntimeHome, SEEDED_RUNTIME_AUTH_MANIFEST_NAME } from "../../cli/launch-credential-provenance.js";
import { resolveWindowsPowerShellPath } from "../codex-hooks.js";
import { mergeConfig, repairConfigIfNeeded } from "../generator.js";

const userConfig = [
  'model  =  "new-model" # modèle',
  'model_reasoning_effort = "high"',
  'notify = [ "node", "custom.js" ]',
  "",
  "[mcp_servers.my_new_server]",
  'command = "/opt/my-new-server"',
  "",
  '[hooks.state."user-hook"]',
  'trusted_hash = "sha256:custom"',
  "",
].join("\n");
const launcherGap = '\n[mcp_servers.launcher]\ncommand = "npx"\n';
const launcherFixed = launcherGap + "startup_timeout_sec = 15\n";
const retiredTable = '\n[mcp_servers.omx_team_run]\ncommand = "legacy"\n';
const firstTui = '\n[tui]\nstatus_line = ["model"]\n';
const duplicateTui = '\n[tui]\nanimations = false\n';

async function isolatedConfig(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "omx-config-repair-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = join(root, "project");
  const home = join(root, "home");
  const codexHome = join(root, "codex-home");
  await Promise.all([project, home, codexHome].map((path) => fs.mkdir(path)));
  return { project, home, codexHome, config: join(codexHome, "config.toml") };
}

async function isolatedTrustConfig(t: TestContext) {
  const fixture = await isolatedConfig(t);
  const { project, home, codexHome } = fixture;
  const previousOmxRoot = process.env.OMX_ROOT;
  process.env.OMX_ROOT = join(project, ".omx");
  t.after(() => {
    if (previousOmxRoot === undefined) delete process.env.OMX_ROOT;
    else process.env.OMX_ROOT = previousOmxRoot;
  });
  const prepareRuntime = (id: string) => prepareRuntimeCodexHomeForProjectLaunch(project, id, codexHome, { userCodexHome: home });
  return { ...fixture, prepareRuntime };
}

type WriterResult = { result: boolean | "setup complete" | "trust persisted" } | { error: string };
type WriterSignal = "paused" | "contended";
const writerScript = fileURLToPath(new URL("./fixtures/config-writer.js", import.meta.url));

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function startWriter(
  t: TestContext,
  fixture: Awaited<ReturnType<typeof isolatedConfig>>,
  writer: "repair" | "setup" | "trust",
  pause?: "publish" | "commit",
  scope: "user" | "project" = "user",
  cwd = fixture.project,
  runtimeHome = "",
) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: fixture.home, USERPROFILE: fixture.home, CODEX_HOME: fixture.codexHome };
  delete env.OMX_ROOT;
  delete env.OMX_STATE_ROOT;
  if (scope === "project") delete env.CODEX_HOME;
  const child = fork(writerScript, [writer, pause ?? "", scope, runtimeHome], { cwd, env, silent: true, execArgv: [] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
  child.stdout?.resume();
  let stderr = "";
  child.stderr?.setEncoding("utf8").on("data", (data: string) => { stderr += data; });

  const signals = { paused: signal(), contended: signal() };
  let output: WriterResult | undefined;
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  child.on("message", (message) => {
    if (message === "paused" || message === "contended") signals[message].resolve();
    else output = message as WriterResult;
  });

  return {
    waitFor: (signal: WriterSignal) => Promise.race([
      signals[signal].promise,
      exited.then(() => assert.fail(`${writer} exited before ${signal}: ${JSON.stringify(output)} ${stderr}`)),
    ]),
    release: () => child.send("release"),
    async stop() {
      child.kill();
      await exited;
    },
    async result() {
      assert.equal(await exited, 0, stderr);
      assert.ok(output, stderr);
      return output;
    },
  };
}

for (const [name, trigger, repaired] of [
  ["retired MCP", userConfig + retiredTable, userConfig.trimEnd()],
  ["duplicate tui", userConfig + firstTui + duplicateTui, userConfig + firstTui],
  ["launcher timeout", userConfig + launcherGap, userConfig + launcherFixed],
]) {
  test(`repairs ${name} and preserves unaffected CRLF bytes`, async (t) => {
    const { config, project } = await isolatedConfig(t);
    const before = trigger.replace(/\n/g, "\r\n");
    const expected = repaired.replace(/\n/g, "\r\n");
    await fs.writeFile(config, before);

    assert.equal(await repairConfigIfNeeded(config, project), true);
    assert.deepEqual(await fs.readFile(config), Buffer.from(expected));
    parse(expected);
    const repairedStat = await fs.stat(config);
    assert.equal(await repairConfigIfNeeded(config, project), false);
    assert.deepEqual(await fs.readFile(config), Buffer.from(expected));
    const currentStat = await fs.stat(config);
    assert.equal(currentStat.ino, repairedStat.ino);
    assert.equal(currentStat.mtimeMs, repairedStat.mtimeMs);
  });
}

test("healthy and absent configurations leave the filesystem unchanged", async (t) => {
  const { config, codexHome, project } = await isolatedConfig(t);
  assert.equal(await repairConfigIfNeeded(config, project), false);
  assert.deepEqual(await fs.readdir(codexHome), []);
  await fs.writeFile(config, userConfig);
  const before = await fs.stat(config);

  assert.equal(await repairConfigIfNeeded(config, project), false);
  assert.deepEqual(await fs.readFile(config), Buffer.from(userConfig));
  const after = await fs.stat(config);
  assert.equal(after.ino, before.ino);
  assert.equal(after.ctimeMs, before.ctimeMs);
  assert.deepEqual(await fs.readdir(codexHome), ["config.toml"]);
});

test("repair recomputes from a new model, MCP and trust baseline", { timeout: 15_000 }, async (t) => {
  const { config, project } = await isolatedConfig(t);
  const original = 'model = "old-model"\n' + retiredTable;
  await fs.writeFile(config, original);
  const read = signal();
  const release = signal();
  const readFile = fs.readFile;
  fs.readFile = (async (...args: Parameters<typeof readFile>) => {
    const bytes = await readFile(...args);
    if (args[0] === config) {
      fs.readFile = readFile;
      syncBuiltinESMExports();
      read.resolve();
      await release.promise;
    }
    return bytes;
  }) as typeof readFile;
  syncBuiltinESMExports();
  const repair = repairConfigIfNeeded(config, project);
  try {
    await Promise.race([read.promise, repair.then(() => assert.fail("repair finished before the real read was paused"))]);
    await fs.writeFile(config, userConfig + launcherGap);
  } finally {
    fs.readFile = readFile;
    syncBuiltinESMExports();
    release.resolve();
  }
  assert.equal(await repair, true);
  assert.deepEqual(await fs.readFile(config), Buffer.from(userConfig + launcherFixed));
});

for (const [first, second] of [
  ["repair", "repair"],
  ["setup", "repair"],
  ["repair", "setup"],
] as const) {
  test(`${second} waits for ${first} on the same Codex config`, { timeout: 30_000 }, async (t) => {
    const fixture = await isolatedConfig(t);
    const original = userConfig + launcherGap;
    await fs.writeFile(fixture.config, original);
    const owner = startWriter(t, fixture, first, "publish");
    await owner.waitFor("paused");

    const follower = startWriter(t, fixture, second);
    await follower.waitFor("contended");
    if (first === "setup") {
      await assert.rejects(fs.stat(fixture.config), { code: "ENOENT" });
    } else {
      assert.equal(await fs.readFile(fixture.config, "utf8"), original);
    }
    owner.release();

    assert.deepEqual(await owner.result(), { result: first === "setup" ? "setup complete" : true });
    assert.deepEqual(await follower.result(), { result: second === "setup" ? "setup complete" : false });
    const result = await fs.readFile(fixture.config, "utf8");
    assert.equal(parse(result).model, "new-model");
    assert.match(result, /\[mcp_servers\.my_new_server\]\ncommand = "\/opt\/my-new-server"/);
    assert.match(result, /\[hooks\.state\."user-hook"\]\ntrusted_hash = "sha256:custom"/);
    assert.match(result, /^startup_timeout_sec = 15$/m);
    if (first === "repair" && second === "repair") assert.equal(result, userConfig + launcherFixed);
  });
}

test("setup aborts when repair publishes after setup planned", { timeout: 30_000 }, async (t) => {
  const fixture = await isolatedConfig(t);
  await fs.writeFile(fixture.config, 'model = "old-model"\n' + launcherGap);
  const staleSetup = startWriter(t, fixture, "setup", "commit");
  await staleSetup.waitFor("paused");

  await fs.writeFile(fixture.config, userConfig + launcherGap);
  assert.equal(await repairConfigIfNeeded(fixture.config, fixture.project), true);
  staleSetup.release();

  const result = await staleSetup.result();
  assert.match("error" in result ? result.error : "", /precondition changed for config/);
  assert.deepEqual(await fs.readFile(fixture.config), Buffer.from(userConfig + launcherFixed));
  await assert.rejects(fs.stat(join(fixture.codexHome, "hooks.json")), { code: "ENOENT" });
});

test("refuses a changed baseline before publishing the staged bytes", async (t) => {
  const { config, project, codexHome } = await isolatedConfig(t);
  await fs.writeFile(config, 'model = "old-model"\n' + launcherGap);
  const lstat = fs.lstat;
  fs.lstat = (async (...args: Parameters<typeof lstat>) => {
    if (args[0] === config) {
      const entries = await fs.readdir(codexHome, { recursive: true, withFileTypes: true });
      // Both staging paths stat the config again before publishing.
      if (entries.some((entry) => entry.isFile() && entry.name === "config.tmp")) {
        fs.lstat = lstat;
        syncBuiltinESMExports();
        await fs.writeFile(config, userConfig);
      }
    }
    return lstat(...args);
  }) as typeof lstat;
  syncBuiltinESMExports();
  try {
    await assert.rejects(repairConfigIfNeeded(config, project), /Codex config changed before publication/);
  } finally {
    fs.lstat = lstat;
    syncBuiltinESMExports();
  }
  assert.deepEqual(await fs.readFile(config), Buffer.from(userConfig));
  assert.deepEqual(await fs.readdir(codexHome), ["config.toml"]);
});

test("failed publication preserves the original file and lets repair retry", async (t) => {
  const { config, project, codexHome } = await isolatedConfig(t);
  const original = Buffer.from(userConfig + launcherGap);
  await fs.writeFile(config, original);
  const before = await fs.stat(config);
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (to === config) throw Object.assign(new Error("injected rename failure"), { code: "EIO" });
    await rename(from, to);
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(repairConfigIfNeeded(config, project), { code: "EIO" });
  } finally {
    fs.rename = rename;
    syncBuiltinESMExports();
  }
  assert.deepEqual(await fs.readFile(config), original);
  assert.equal((await fs.stat(config)).ino, before.ino);
  assert.deepEqual(await fs.readdir(codexHome), ["config.toml"]);
  assert.equal(await repairConfigIfNeeded(config, project), true);
});

test("a transient lock cleanup failure keeps the successful repair result", async (t) => {
  const { config, project, codexHome } = await isolatedConfig(t);
  await fs.writeFile(config, userConfig + launcherGap);
  const rm = fs.rm;
  let failed = false;
  fs.rm = async (path, options) => {
    if (!failed && String(path).includes(`config.toml.lock${sep}`)) {
      failed = true;
      throw Object.assign(new Error("injected lock cleanup failure"), { code: "EIO" });
    }
    await rm(path, options);
  };
  syncBuiltinESMExports();
  try {
    assert.equal(await repairConfigIfNeeded(config, project), true);
  } finally {
    fs.rm = rm;
    syncBuiltinESMExports();
  }
  assert.ok(failed);
  assert.equal(await fs.readFile(config, "utf8"), userConfig + launcherFixed);
  assert.deepEqual(await fs.readdir(codexHome), ["config.toml"]);
});

test("repair retains mode, UID, GID and a symlink to the config", { skip: process.platform === "win32" }, async (t) => {
  const { config, project } = await isolatedConfig(t);
  const target = join(project, "linked-config.toml");
  await fs.writeFile(target, userConfig + launcherGap, { mode: 0o640 });
  await fs.chmod(target, 0o640);
  const initial = await fs.stat(target);
  const otherGroup = process.getgroups?.().find((group) => group !== initial.gid);
  if (otherGroup !== undefined) {
    try {
      await fs.chown(target, initial.uid, otherGroup);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EINVAL" && code !== "EPERM") throw error;
      t.diagnostic("Supplementary GID unavailable to the fixture. Testing with the current file GID.");
    }
  }
  const before = await fs.stat(target);
  await fs.symlink(target, config);

  assert.equal(await repairConfigIfNeeded(config, project), true);
  const after = await fs.stat(target);
  assert.deepEqual({ mode: after.mode, uid: after.uid, gid: after.gid }, { mode: before.mode, uid: before.uid, gid: before.gid });
  assert.equal(await fs.readlink(config), target);
  assert.equal(await fs.readFile(target, "utf8"), userConfig + launcherFixed);
});

test("repair retains an extended ACL and its owning-group restriction", {
  skip: process.platform !== "linux" || spawnSync("getfacl", ["--version"]).status !== 0 ||
    spawnSync("setfacl", ["--version"]).status !== 0,
}, async (t) => {
  const { config, project } = await isolatedConfig(t);
  await fs.writeFile(config, userConfig + launcherGap, { mode: 0o640 });
  const ownerGroup = (await fs.stat(config)).gid;
  let aclGroup = ownerGroup === 65534 ? 0 : 65534;
  const setAcl = (group: number) => spawnSync("setfacl",
    ["-m", `g::---,g:${group}:r--,m::r--`, config], { encoding: "utf8" });
  let acl = setAcl(aclGroup);
  if (acl.status !== 0) {
    // A single-GID user namespace can only name its mapped group.
    aclGroup = ownerGroup;
    acl = setAcl(aclGroup);
  }
  assert.equal(acl.status, 0, acl.stderr);
  const before = execFileSync("getfacl", ["-cpn", config], { encoding: "utf8" });
  assert.match(before, /^group::---$/m);
  assert.ok(before.split("\n").includes(`group:${aclGroup}:r--`));

  assert.equal(await repairConfigIfNeeded(config, project), true);
  assert.equal(execFileSync("getfacl", ["-cpn", config], { encoding: "utf8" }), before);
  assert.equal(await fs.readFile(config, "utf8"), userConfig + launcherFixed);
});

function runWindowsAclFixture(path: string, command: string): string {
  const script = `
$ErrorActionPreference = 'Stop'
$path = $env:OMX_TEST_CONFIG_PATH
$sections = [System.Security.AccessControl.AccessControlSections]'Access, Owner, Group'
${command}
`;
  return execFileSync(resolveWindowsPowerShellPath(),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    { env: { ...process.env, OMX_TEST_CONFIG_PATH: path }, encoding: "utf8" }).trim();
}

const readWindowsAcl = "([IO.File]::GetAccessControl($path, $sections)).GetSecurityDescriptorSddlForm($sections)";

function windowsAclEntries(sddl: string): string {
  // Compare the owner, group, ACEs and protection flag. Windows can
  // recompute the auto-inheritance bookkeeping when creating the stage.
  return sddl.replace(/D:(P?)(?:AI|AR)+/, "D:$1");
}

for (const kind of ["inherited", "protected"] as const) {
  test(`Windows config ACL is preserved for an ${kind === "inherited" ? "inherited" : "explicitly protected"} DACL`, {
    skip: process.platform !== "win32", timeout: 30_000,
  }, async (t) => {
    const { codexHome, config, project } = await isolatedConfig(t);
    runWindowsAclFixture(codexHome, `
$acl = [IO.Directory]::GetAccessControl($path)
$everyone = [System.Security.Principal.SecurityIdentifier]::new('S-1-1-0')
$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
  $everyone, 'ReadAndExecute', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
[IO.Directory]::SetAccessControl($path, $acl)
`);
    await fs.writeFile(config, (userConfig + launcherGap).replaceAll("\n", "\r\n"));
    const inherited = runWindowsAclFixture(config, readWindowsAcl);
    assert.match(inherited, /;;;(?:WD|S-1-1-0)\)/);
    let before = inherited;
    if (kind === "protected") {
      before = runWindowsAclFixture(config, `
$acl = [IO.File]::GetAccessControl($path, $sections)
$acl.SetAccessRuleProtection($true, $false)
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
[IO.File]::SetAccessControl($path, $acl)
${readWindowsAcl}
`);
      assert.match(before, /D:P/);
      assert.doesNotMatch(before, /;;;(?:WD|S-1-1-0)\)/);
    }

    assert.equal(await repairConfigIfNeeded(config, project), true);
    assert.equal(windowsAclEntries(runWindowsAclFixture(config, readWindowsAcl)), windowsAclEntries(before));
    assert.deepEqual(await fs.readFile(config), Buffer.from((userConfig + launcherFixed).replaceAll("\n", "\r\n")));
  });
}

test("Windows config ACL preparation failure preserves the original file", {
  skip: process.platform !== "win32", timeout: 30_000,
}, async (t) => {
  const { codexHome, config, project } = await isolatedConfig(t);
  const original = userConfig + launcherGap;
  await fs.writeFile(config, original);
  const before = await fs.stat(config);
  const acl = runWindowsAclFixture(config, readWindowsAcl);
  const systemRoot = process.env.SystemRoot;
  // The isolated directory has no Windows PowerShell executable.
  process.env.SystemRoot = codexHome;
  try {
    await assert.rejects(repairConfigIfNeeded(config, project), /Could not preserve the Windows Codex config ACL/);
  } finally {
    if (systemRoot === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = systemRoot;
  }
  assert.equal((await fs.stat(config)).ino, before.ino);
  assert.equal(runWindowsAclFixture(config, readWindowsAcl), acl);
  assert.equal(await fs.readFile(config, "utf8"), original);
  assert.deepEqual(await fs.readdir(codexHome), ["config.toml"]);
});

test("repair through a symlink waits while setup parks the referent", {
  skip: process.platform === "win32", timeout: 30_000,
}, async (t) => {
  const fixture = await isolatedConfig(t);
  const aliasHome = join(fixture.project, "alias");
  const alias = join(aliasHome, "config.toml");
  await fs.mkdir(aliasHome);
  await fs.writeFile(fixture.config, userConfig + launcherGap);
  const link = relative(aliasHome, fixture.config);
  await fs.symlink(link, alias);

  const owner = startWriter(t, fixture, "setup", "publish");
  await owner.waitFor("paused");
  const follower = startWriter(t, { ...fixture, codexHome: aliasHome }, "repair");
  await follower.waitFor("contended");
  owner.release();

  assert.deepEqual(await owner.result(), { result: "setup complete" });
  assert.deepEqual(await follower.result(), { result: false });
  assert.equal(await fs.readlink(alias), link);
  assert.match(await fs.readFile(alias, "utf8"), /^startup_timeout_sec = 15$/m);
});

test("project-scope repair uses the project lock and leaves the user config alone", { timeout: 30_000 }, async (t) => {
  const fixture = await isolatedConfig(t);
  const { project, home } = fixture;
  const nested = join(project, "nested");
  await Promise.all([nested, join(project, ".omx"), join(project, ".codex"), join(home, ".codex")].map((path) => fs.mkdir(path)));
  const projectConfig = join(project, ".codex", "config.toml");
  const user = join(home, ".codex", "config.toml");
  await fs.writeFile(join(project, ".omx", "setup-scope.json"), '{"scope":"project"}\n');
  await fs.writeFile(projectConfig, userConfig + launcherGap);
  await fs.writeFile(user, 'model = "user-model"\n' + launcherGap);

  const owner = startWriter(t, fixture, "setup", "publish", "project");
  await owner.waitFor("paused");
  const follower = startWriter(t, fixture, "repair", undefined, "project", nested);
  await follower.waitFor("contended");
  owner.release();

  assert.deepEqual(await owner.result(), { result: "setup complete" });
  assert.deepEqual(await follower.result(), { result: false });
  assert.match(await fs.readFile(projectConfig, "utf8"), /^startup_timeout_sec = 15$/m);
  assert.equal(await fs.readFile(user, "utf8"), 'model = "user-model"\n' + launcherGap);
});

test("competing repairs recover a dead lock owner", { timeout: 30_000 }, async (t) => {
  const fixture = await isolatedConfig(t);
  await fs.writeFile(fixture.config, userConfig + launcherGap);
  const owner = startWriter(t, fixture, "repair", "publish");
  await owner.waitFor("paused");
  await owner.stop();

  const a = startWriter(t, fixture, "repair");
  const b = startWriter(t, fixture, "repair");
  const results = await Promise.all([a.result(), b.result()]);
  assert.equal(results.filter((entry) => "result" in entry && entry.result === true).length, 1);
  assert.equal(results.filter((entry) => "result" in entry && entry.result === false).length, 1);
  assert.equal(await fs.readFile(fixture.config, "utf8"), userConfig + launcherFixed);
  assert.deepEqual(await fs.readdir(fixture.codexHome), ["config.toml"]);
});

test("a one-file writer leaves a parked config for setup recovery", { timeout: 30_000 }, async (t) => {
  const fixture = await isolatedConfig(t);
  await fs.writeFile(fixture.config, userConfig + launcherGap);
  const interrupted = startWriter(t, fixture, "setup", "publish");
  await interrupted.waitFor("paused");
  await interrupted.stop();

  await assert.rejects(mergeConfig(fixture.config, fixture.project), /pending native-hook transaction/);
  await assert.rejects(fs.stat(fixture.config), { code: "ENOENT" });
  const recovering = startWriter(t, fixture, "setup");
  assert.deepEqual(await recovering.result(), { result: "setup complete" });
  const result = await fs.readFile(fixture.config, "utf8");
  assert.equal(parse(result).model, "new-model");
  assert.match(result, /\[mcp_servers\.my_new_server\]/);
  assert.match(result, /^startup_timeout_sec = 15$/m);
});

test("a later unchanged runtime leaves an earlier session's saved trust intact", async (t) => {
  const { home, codexHome, config, prepareRuntime } = await isolatedTrustConfig(t);
  const baseline = 'model = "custom-model"\n';
  await fs.writeFile(config, baseline);
  await fs.writeFile(join(home, "auth.json"), "{}\n");
  const projectManifestPath = join(codexHome, SEEDED_RUNTIME_AUTH_MANIFEST_NAME);
  const projectManifest = '{"files":[]}\n';
  await fs.writeFile(projectManifestPath, projectManifest);
  const first = await prepareRuntime("first");
  const later = await prepareRuntime("later");
  assert.equal((await seedCredentialIntoRuntimeHome(first, { CODEX_HOME: home })).outcome, "seeded");
  const manifest = JSON.parse(await fs.readFile(join(first, SEEDED_RUNTIME_AUTH_MANIFEST_NAME), "utf8"));
  assert.deepEqual(manifest.files, ["auth.json"]);
  assert.equal(typeof manifest.projectTrustBaseline, "string");
  await fs.appendFile(join(first, "config.toml"), '\n[projects."/tmp/newly-trusted"]\ntrust_level = "trusted"\n');

  await persistProjectLaunchRuntimeProjectTrustState(first, codexHome);
  const saved = await fs.readFile(config, "utf8");
  assert.deepEqual(parse(saved).projects, { "/tmp/newly-trusted": { trust_level: "trusted" } });

  await persistProjectLaunchRuntimeProjectTrustState(later, codexHome);
  assert.equal(await fs.readFile(config, "utf8"), saved);
  assert.equal(await fs.readFile(projectManifestPath, "utf8"), projectManifest);
});

test("concurrent runtimes merge independent trust edits after acquiring the config lock", { timeout: 30_000 }, async (t) => {
  const fixture = await isolatedTrustConfig(t);
  const { project, config, prepareRuntime } = fixture;
  const baseline = 'model = "custom-model"\n';
  const newTrust = '\n[projects."/tmp/newly-trusted"]\ntrust_level = "trusted"\n';
  const otherTrust = '\n[projects."/tmp/other-trust-change"]\ntrust_level = "trusted"\n';
  await fs.writeFile(config, baseline);
  const firstRuntime = await prepareRuntime("first");
  const laterRuntime = await prepareRuntime("later");
  const unchangedRuntime = await prepareRuntime("unchanged");
  await Promise.all([
    fs.appendFile(join(firstRuntime, "config.toml"), newTrust),
    fs.appendFile(join(laterRuntime, "config.toml"), otherTrust),
  ]);

  const owner = startWriter(t, fixture, "trust", "publish", "user", project, firstRuntime);
  await owner.waitFor("paused");
  const unchanged = startWriter(t, fixture, "trust", undefined, "user", project, unchangedRuntime);
  assert.deepEqual(await unchanged.result(), { result: "trust persisted" });
  const follower = startWriter(t, fixture, "trust", undefined, "user", project, laterRuntime);
  await follower.waitFor("contended");
  owner.release();

  assert.deepEqual(await owner.result(), { result: "trust persisted" });
  assert.deepEqual(await follower.result(), { result: "trust persisted" });
  const persisted = parse(await fs.readFile(config, "utf8"));
  assert.deepEqual(persisted.projects, {
    "/tmp/newly-trusted": { trust_level: "trusted" },
    "/tmp/other-trust-change": { trust_level: "trusted" },
  });
});

test("runtime trust writeback keeps newer decisions and applies independent removals", async (t) => {
  const { codexHome, config, prepareRuntime } = await isolatedTrustConfig(t);
  const hook = join(codexHome, "hooks.json") + ":pre_tool_use:0:0";
  const base = '# Keep user formatting\nmodel  =  "custom-model"\n';
  const firstProject = '\n[projects."/tmp/changed"]\ntrust_level = "trusted"\n';
  const removedProject = '\n[projects."/tmp/removed"]\ntrust_level = "trusted"\n';
  const hookEntry = `\n[hooks.state.${JSON.stringify(hook)}]\ntrusted_hash = "sha256:initial"\n`;
  await fs.writeFile(config, base);

  const seeding = await prepareRuntime("seed");
  await fs.appendFile(join(seeding, "config.toml"), firstProject + removedProject + hookEntry);
  await persistProjectLaunchRuntimeProjectTrustState(seeding, codexHome);

  const first = await prepareRuntime("first");
  const later = await prepareRuntime("later");
  await fs.writeFile(join(first, "config.toml"),
    base + firstProject.replace('"trusted"', '"untrusted"') + removedProject + hookEntry.replace("sha256:initial", "sha256:newer"));
  await persistProjectLaunchRuntimeProjectTrustState(first, codexHome);

  // The later session removed both projects and the hook from its own snapshot.
  await fs.writeFile(join(later, "config.toml"), base);
  await persistProjectLaunchRuntimeProjectTrustState(later, codexHome);

  const saved = await fs.readFile(config, "utf8");
  assert.ok(saved.startsWith(base));
  const persisted = parse(saved);
  assert.deepEqual(persisted.projects, { "/tmp/changed": { trust_level: "untrusted" } });
  assert.deepEqual(persisted.hooks, { state: { [hook]: { trusted_hash: "sha256:newer" } } });
});

test("trust writeback warns and skips a pre-upgrade runtime with no launch baseline", async (t) => {
  const { project, codexHome, config } = await isolatedConfig(t);
  const before = 'model = "custom-model"\n';
  await fs.writeFile(config, before);
  const runtime = join(project, "legacy-runtime");
  await fs.mkdir(runtime);
  const warn = t.mock.method(console, "warn", () => {});
  await persistProjectLaunchRuntimeProjectTrustState(runtime, codexHome);
  assert.equal(warn.mock.callCount(), 0);

  await fs.writeFile(join(runtime, "config.toml"), before + '\n[projects."/tmp/old"]\ntrust_level = "trusted"\n');
  await persistProjectLaunchRuntimeProjectTrustState(runtime, codexHome);
  assert.equal(await fs.readFile(config, "utf8"), before);
  assert.equal(warn.mock.callCount(), 1);
  const message = warn.mock.calls[0]!.arguments[0];
  assert.match(message, /no launch baseline/);
  assert.ok(message.includes(runtime));
});

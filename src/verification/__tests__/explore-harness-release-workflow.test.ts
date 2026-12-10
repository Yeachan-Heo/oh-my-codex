import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function jobBlock(workflow: string, jobName: string): string {
  const job = workflow.split(/^  (?=[a-z0-9-]+:$)/m).find((block) => block.startsWith(`${jobName}:\n`));
  assert.ok(job, `missing release job: ${jobName}`);
  return job;
}

function stepBlock(job: string, stepName: string): string {
  const step = job.split(/^      - /m).find((block) => block.startsWith(`name: ${stepName}\n`));
  assert.ok(step, `missing release step: ${stepName}`);
  return step;
}

function flattenReleaseArtifacts(sourcePaths: string[]): string[] {
  const destinations = new Set<string>();

  for (const source of sourcePaths) {
    const basename = source.slice(source.lastIndexOf('/') + 1);
    if (destinations.has(basename)) {
      throw new Error(`release asset basename collision: ${source} -> release-assets/${basename}`);
    }
    destinations.add(basename);
  }

  return [...destinations];
}




describe('native release workflow', () => {
  it('defines a unified tag workflow that publishes native binaries without a token npm publisher', async () => {
    const workflowPath = join(process.cwd(), '.github', 'workflows', 'release.yml');
    assert.equal(existsSync(workflowPath), true, `missing workflow: ${workflowPath}`);

    const workflow = readFileSync(workflowPath, 'utf-8').replace(/\r\n/g, '\n');
    assert.match(workflow, /name:\s*Release/);
    assert.match(workflow, /push:\s*\n\s*tags:/);
    assert.match(workflow, /^permissions:\n  contents: read$/m);
    assert.doesNotMatch(workflow, /id-token:\s*write/);
    assert.match(workflow, /ubuntu-24\.04/);
    assert.match(workflow, /ubuntu-24\.04-arm/);
    assert.match(workflow, /x86_64-unknown-linux-gnu/);
    assert.match(workflow, /x86_64-unknown-linux-musl/);
    assert.match(workflow, /aarch64-unknown-linux-gnu/);
    assert.match(workflow, /aarch64-unknown-linux-musl/);
    assert.match(workflow, /macos-15-intel/);
    assert.match(workflow, /runner: macos-15$/m);
    assert.match(workflow, /windows-latest/);
    assert.match(workflow, /runner: windows-11-arm\n\s+target: aarch64-pc-windows-msvc/);
    assert.match(workflow, /musl-tools/);
    assert.match(workflow, /CC_x86_64_unknown_linux_musl=musl-gcc/);
    assert.match(workflow, /CC_aarch64_unknown_linux_musl=musl-gcc/);
    assert.match(workflow, /cargo install cargo-dist/);
    assert.match(workflow, /dist build -a local/);
    assert.match(workflow, /dist plan --output-format=json/);
    assert.match(workflow, /actions\/upload-artifact@v4/);
    assert.match(workflow, /actions\/download-artifact@v8/);
    assert.match(workflow, /softprops\/action-gh-release@v3/);
    assert.match(workflow, /generate-release-body\.js/);
    assert.match(workflow, /omx-api/);
    assert.match(workflow, /omx-explore-harness/);
    assert.match(workflow, /omx-sparkshell/);
    assert.match(workflow, /native-release-manifest\.json/);
    assert.match(workflow, /Publish Native Assets/);
    assert.match(workflow, /Smoke Verify Published Native Assets/);
    assert.match(workflow, /Smoke Test Packed Global Install/);
    assert.doesNotMatch(workflow, /Publish npm Package/);
    assert.doesNotMatch(workflow, /publish-npm:/);
    assert.doesNotMatch(workflow, /NODE_AUTH_TOKEN/);
    assert.doesNotMatch(workflow, /NPM_TOKEN/);
    assert.doesNotMatch(workflow, /npm publish/);
    assert.doesNotMatch(workflow, /Older Linux Runtime Proof/);
    assert.doesNotMatch(workflow, /node:20-bullseye/);
    assert.doesNotMatch(workflow, /docker run --rm/);
    assert.doesNotMatch(workflow, /scripts\/check-version-sync\.mjs/);
    assert.doesNotMatch(workflow, /scripts\/generate-native-release-manifest\.mjs/);
    assert.doesNotMatch(workflow, /scripts\/verify-native-release-assets\.mjs/);
    assert.doesNotMatch(workflow, /scripts\/smoke-packed-install\.mjs/);
    assert.doesNotMatch(workflow, /--require-no-fallback/);

    assert.match(workflow, /verify-version-sync:[\s\S]*Verify version sync against workspace crates[\s\S]*node --input-type=module/);
    assert.match(workflow, /Verify tag is an ancestor of origin\/main/);
    assert.match(workflow, /git merge-base --is-ancestor "\$TAG_COMMIT" "\$MAIN_COMMIT"/);
    assert.match(workflow, /git fetch --no-tags origin \+refs\/heads\/main:refs\/remotes\/origin\/main/);
  });

  it('requires successful verification and packed install before publishing the same asset bundle', () => {
    const workflow = readFileSync(join(process.cwd(), '.github', 'workflows', 'release.yml'), 'utf-8').replace(/\r\n/g, '\n');
    const prepare = jobBlock(workflow, 'prepare-native-assets');
    const packed = jobBlock(workflow, 'smoke-packed-install');
    const publish = jobBlock(workflow, 'publish-native-assets');
    const publicSmoke = jobBlock(workflow, 'smoke-verify-native');
    const generation = 'Generate release manifest from cargo-dist plan';
    const verification = 'Verify release archives and manifest';
    const upload = 'Upload release asset bundle for follow-up jobs';
    const smoke = 'Smoke test packed install boot + core commands';
    const tagCheck = 'Verify tag still points to the tested candidate';
    const release = 'Attach native assets to GitHub Release';

    assert.match(prepare, /^    needs: \[build-native\]$/m);
    assert.match(stepBlock(prepare, generation), /node dist\/scripts\/generate-native-release-manifest\.js/);
    assert.match(stepBlock(prepare, verification), /node dist\/scripts\/verify-native-release-assets\.js --manifest release-assets\/native-release-manifest\.json --artifacts-dir release-assets/);
    assert.ok(prepare.indexOf(verification) > prepare.indexOf(generation));
    assert.ok(prepare.indexOf(upload) > prepare.indexOf(verification));
    assert.match(prepare, /actions\/download-artifact@v8[\s\S]*pattern:\s*native-\*[\s\S]*merge-multiple:\s*false/);
    assert.match(prepare, /bundle-id: \$\{\{ steps\.upload\.outputs\.artifact-id \}\}/);
    assert.match(stepBlock(prepare, upload), /id: upload[\s\S]*name: release-asset-bundle\n\s*path: release-assets\/\*\n\s*if-no-files-found: error\n(?:\s*#.*\n)?\s*overwrite: true/);

    assert.match(packed, /^    needs: \[prepare-native-assets\]$/m);
    assert.match(stepBlock(packed, smoke), /node dist\/scripts\/smoke-packed-install\.js --release-assets-dir release-assets/);
    assert.match(publish, /^    needs: \[prepare-native-assets, smoke-packed-install\]$/m);
    assert.match(publish, /^    if: github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)$/m);
    assert.match(publish, /^    permissions:\n      contents: write$/m);
    assert.equal((workflow.match(/contents: write/g) ?? []).length, 1);
    for (const job of [packed, publish]) {
      assert.match(job, /actions\/download-artifact@v8\n\s*with:\n\s*artifact-ids: \$\{\{ needs\.prepare-native-assets\.outputs\.bundle-id \}\}\n\s*path: release-assets/);
      assert.doesNotMatch(job, /^\s*ref:/m, 'checkout must use the triggering ref and SHA');
    }

    for (const job of [prepare, packed, publish]) {
      assert.doesNotMatch(job, /^\s*continue-on-error:/m, 'a failed prerequisite must block publication');
    }
    for (const step of [
      stepBlock(prepare, generation),
      stepBlock(prepare, verification),
      stepBlock(prepare, upload),
      stepBlock(packed, smoke),
      stepBlock(publish, tagCheck),
      stepBlock(publish, release),
    ]) {
      assert.doesNotMatch(step, /^\s*if:/m, 'release gates and transfers must retain the default success() condition');
    }
    assert.match(stepBlock(publish, 'Generate release body'), /node dist\/scripts\/generate-release-body\.js --template RELEASE_BODY\.md --out RELEASE_BODY\.generated\.md/);
    assert.ok(publish.indexOf(tagCheck) < publish.indexOf(release));
    assert.match(stepBlock(publish, tagCheck), /test "\$\(git rev-parse 'FETCH_HEAD\^\{\}'\)" = "\$\(git rev-parse 'HEAD\^\{\}'\)"/);
    const releaseStep = stepBlock(publish, release);
    assert.match(releaseStep, /uses: softprops\/action-gh-release@v3[\s\S]*tag_name: \$\{\{ github\.ref_name \}\}[\s\S]*body_path: RELEASE_BODY\.generated\.md\n\s*files: release-assets\/\*\n\s*fail_on_unmatched_files: true/);
    assert.doesNotMatch(releaseStep, /^\s*target_commitish:/m);
    assert.equal((workflow.match(/uses: softprops\/action-gh-release@v3/g) ?? []).length, 1);

    assert.match(publicSmoke, /^    needs: \[publish-native-assets\]$/m);
    assert.match(publicSmoke, /OMX_NATIVE_RELEASE_BASE_URL="https:\/\/github\.com\/\$\{GITHUB_REPOSITORY\}\/releases\/download\/\$\{GITHUB_REF_NAME\}"/);
    assert.match(publicSmoke, /await hydrateOmxRuntime\(\)/);
  });

  it('fails closed before manifest generation when downloaded artifacts share a basename', () => {
    const duplicateArchiveBasenameFixture = [
      'release-artifacts/native-x86/omx-api-v0.20.3-x86_64-unknown-linux-gnu.tar.xz',
      'release-artifacts/native-arm/omx-api-v0.20.3-x86_64-unknown-linux-gnu.tar.xz',
    ];
    const duplicateChecksumBasenameFixture = [
      'release-artifacts/native-x86/omx-api-v0.20.3-x86_64-unknown-linux-gnu.tar.xz.sha256',
      'release-artifacts/native-arm/omx-api-v0.20.3-x86_64-unknown-linux-gnu.tar.xz.sha256',
    ];
    for (const fixture of [duplicateArchiveBasenameFixture, duplicateChecksumBasenameFixture]) {
      assert.throws(
        () => flattenReleaseArtifacts(fixture),
        /release asset basename collision: release-artifacts\/native-arm\/.* -> release-assets\//,
      );
    }

    const workflowPath = join(process.cwd(), '.github', 'workflows', 'release.yml');
    const workflow = readFileSync(workflowPath, 'utf-8');
    const manifestGeneration = workflow.indexOf('Generate release manifest from cargo-dist plan');
    const verification = workflow.indexOf('Verify release archives and manifest', manifestGeneration);
    const bundleUpload = workflow.indexOf('Upload release asset bundle for follow-up jobs', manifestGeneration);
    const collisionCheck = workflow.indexOf('release asset basename collision:', manifestGeneration);
    const copy = workflow.indexOf('cp -- "$source" "$destination"', manifestGeneration);

    assert.ok(collisionCheck > manifestGeneration, 'collision detection must be in the artifact collection step');
    assert.ok(copy > collisionCheck, 'collision detection must run before copying an artifact basename');
    assert.ok(verification > copy, 'verification must not run when collision detection blocks manifest generation');
    assert.ok(bundleUpload > verification, 'upload must not run when collision detection blocks manifest generation or verification');
    assert.match(workflow, /destination="release-assets\/\$\(basename "\$source"\)"[\s\S]*if \[\[ -e "\$destination" \|\| -L "\$destination" \]\]; then[\s\S]*exit 1[\s\S]*cp -- "\$source" "\$destination"/);
  });

  it('keeps cargo-dist Linux targets aligned with musl-first plus glibc fallback assets', () => {
    const distWorkspacePath = join(process.cwd(), 'dist-workspace.toml');
    assert.equal(existsSync(distWorkspacePath), true, `missing cargo-dist config: ${distWorkspacePath}`);

    const config = readFileSync(distWorkspacePath, 'utf-8');
    assert.match(config, /aarch64-unknown-linux-gnu/);
    assert.match(config, /aarch64-unknown-linux-musl/);
    assert.match(config, /x86_64-unknown-linux-gnu/);
    assert.match(config, /x86_64-unknown-linux-musl/);
    assert.match(config, /x86_64-pc-windows-msvc/);
    assert.match(config, /aarch64-pc-windows-msvc/);
  });

  it('retires the old explore-only release workflow', () => {
    const legacyWorkflowPath = join(process.cwd(), '.github', 'workflows', 'explore-harness-artifacts.yml');
    assert.equal(existsSync(legacyWorkflowPath), false, `legacy workflow should be removed: ${legacyWorkflowPath}`);
  });
});

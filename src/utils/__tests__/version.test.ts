import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  GUIDANCE_SCHEMA_CHANNEL_ENV,
  GUIDANCE_SCHEMA_REVISION_ENV,
  resolveGuidanceSchemaReference,
  resolveOmxDisplayVersionSync,
} from '../version.js';

async function withVersionFixture(
  run: (fixture: { packageRoot: string; stampPath: string }) => Promise<void> | void,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'omx-version-fixture-'));
  try {
    await mkdir(join(root, 'pkg'), { recursive: true });
    await mkdir(join(root, 'state'), { recursive: true });
    await writeFile(join(root, 'pkg', 'package.json'), JSON.stringify({ version: '0.18.8' }, null, 2));
    await run({ packageRoot: join(root, 'pkg'), stampPath: join(root, 'state', 'install-state.json') });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('resolveOmxDisplayVersionSync', () => {
  it('returns a plain release version when no current dev install stamp is present', async () => {
    await withVersionFixture(({ packageRoot, stampPath }) => {
      assert.equal(resolveOmxDisplayVersionSync({ packageRoot, stampPath }), 'v0.18.8');
    });
  });

  it('adds dev revision from the current dev install stamp', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_source: 'github:Yeachan-Heo/oh-my-codex#dev',
        install_revision: 'abcdef1234567890',
        updated_at: '2026-06-02T00:00:00.000Z',
      }, null, 2));

      assert.equal(resolveOmxDisplayVersionSync({ packageRoot, stampPath }), 'v0.18.8-dev-abcdef123456');
    });
  });

  it('falls back to OMX_GIT_REVISION when OMX_VERSION_REVISION is invalid', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
      }, null, 2));

      assert.equal(resolveOmxDisplayVersionSync({
        packageRoot,
        stampPath,
        env: {
          OMX_VERSION_REVISION: 'not-a-revision',
          OMX_GIT_REVISION: 'abcdef1234567890',
        },
      }), 'v0.18.8-dev-abcdef123456');
    });
  });



  it('uses a dev base version from the install stamp when package.json lags the release baseline', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        dev_base_version: '0.18.9',
        install_channel: 'dev',
        install_source: 'github:Yeachan-Heo/oh-my-codex#dev',
        install_revision: 'feedfacecafebeef',
        updated_at: '2026-06-09T00:00:00.000Z',
      }, null, 2));

      assert.equal(resolveOmxDisplayVersionSync({ packageRoot, stampPath }), 'v0.18.9-dev-feedfacecafe');
    });
  });

  it('does not apply stale dev stamp metadata to a different package version', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.7',
        setup_completed_version: '0.18.7',
        install_channel: 'dev',
        install_revision: 'abcdef123456',
        updated_at: '2026-06-02T00:00:00.000Z',
      }, null, 2));

      assert.equal(resolveOmxDisplayVersionSync({ packageRoot, stampPath }), 'v0.18.8');
    });
  });

  it('does not let stale dev_base_version metadata make a mismatched stamp current', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.7',
        setup_completed_version: '0.18.7',
        dev_base_version: '0.18.11',
        install_channel: 'dev',
        install_revision: 'feedfacecafebeef',
        updated_at: '2026-06-09T00:00:00.000Z',
      }, null, 2));

      assert.equal(resolveOmxDisplayVersionSync({ packageRoot, stampPath }), 'v0.18.8');
    });
  });
});

const FULL_REVISION = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

describe('resolveGuidanceSchemaReference', () => {
  const schemaReference = (reference: string) =>
    `https://github.com/Yeachan-Heo/oh-my-codex/blob/${reference}/docs/guidance-schema.md`;

  it('uses the stable release tag when no current dev install stamp is present', async () => {
    await withVersionFixture(({ packageRoot, stampPath }) => {
      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference('v0.18.8'),
      );
    });
  });

  it('keeps the stable release tag for a current stable install stamp', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'stable',
        install_revision: FULL_REVISION,
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference('v0.18.8'),
      );
    });
  });

  it('pins the full commit SHA for a current dev install stamp', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_revision: FULL_REVISION,
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference(FULL_REVISION),
      );
    });
  });

  it('degrades to the release tag when a current dev stamp only has an unverifiable short revision', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_revision: FULL_REVISION.slice(0, 12),
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference('v0.18.8'),
      );
    });
  });

  it('expands a short dev revision when installed package metadata proves the full commit SHA', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(join(packageRoot, 'package.json'), JSON.stringify({
        version: '0.18.8',
        gitHead: FULL_REVISION,
      }, null, 2));
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_revision: FULL_REVISION.slice(0, 12),
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference(FULL_REVISION),
      );
    });
  });

  it('degrades to the release tag when a dev stamp revision is missing', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference('v0.18.8'),
      );
    });
  });

  it('uses the release tag when a dev stamp belongs to a different package version', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.7',
        setup_completed_version: '0.18.7',
        install_channel: 'dev',
        install_revision: FULL_REVISION,
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({ packageRoot, stampPath, env: {} }),
        schemaReference('v0.18.8'),
      );
    });
  });

  it('lets an explicit stable refresh override a dev stamp on disk', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_revision: FULL_REVISION,
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({
          packageRoot,
          stampPath,
          env: { [GUIDANCE_SCHEMA_CHANNEL_ENV]: 'stable' },
        }),
        schemaReference('v0.18.8'),
      );
    });
  });

  it('lets an explicit dev refresh full revision override the stamp on disk', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      const previousRevision = '1111111111111111111111111111111111111111';
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_revision: previousRevision,
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({
          packageRoot,
          stampPath,
          env: {
            [GUIDANCE_SCHEMA_CHANNEL_ENV]: 'dev',
            [GUIDANCE_SCHEMA_REVISION_ENV]: FULL_REVISION,
          },
        }),
        schemaReference(FULL_REVISION),
      );
    });
  });

  it('falls back to the release tag when an explicit dev refresh has no valid full revision', async () => {
    await withVersionFixture(async ({ packageRoot, stampPath }) => {
      await writeFile(stampPath, JSON.stringify({
        installed_version: '0.18.8',
        setup_completed_version: '0.18.8',
        install_channel: 'dev',
        install_revision: FULL_REVISION,
      }, null, 2));

      assert.equal(
        resolveGuidanceSchemaReference({
          packageRoot,
          stampPath,
          env: {
            [GUIDANCE_SCHEMA_CHANNEL_ENV]: 'dev',
            [GUIDANCE_SCHEMA_REVISION_ENV]: FULL_REVISION.slice(0, 12),
          },
        }),
        schemaReference('v0.18.8'),
      );
    });
  });
});

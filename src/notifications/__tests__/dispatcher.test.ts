import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import type {
  DiscordNotificationConfig,
  DiscordBotNotificationConfig,
  TelegramNotificationConfig,
  SlackNotificationConfig,
  WebhookNotificationConfig,
  FullNotificationPayload,
  FullNotificationConfig,
} from '../types.js';
import {
  sendDiscord,
  sendDiscordBot,
  sendSlack,
  sendWebhook,
  dispatchNotifications,
} from '../dispatcher.js';

const basePayload: FullNotificationPayload = {
  event: 'session-idle',
  sessionId: 'test-session-123',
  message: 'Test notification message',
  timestamp: new Date('2025-01-15T12:00:00Z').toISOString(),
  projectPath: '/home/user/project',
  projectName: 'project',
};

// ---------------------------------------------------------------------------
// sendDiscord
// ---------------------------------------------------------------------------

describe('sendDiscord', () => {
  it('returns error when not enabled', async () => {
    const config: DiscordNotificationConfig = { enabled: false, webhookUrl: '' };
    const result = await sendDiscord(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.platform, 'discord');
    assert.ok(result.error?.includes('Not configured'));
  });

  it('returns error when webhookUrl is empty', async () => {
    const config: DiscordNotificationConfig = { enabled: true, webhookUrl: '' };
    const result = await sendDiscord(config, basePayload);
    assert.equal(result.success, false);
  });

  it('rejects invalid webhook URL (non-discord host)', async () => {
    const config: DiscordNotificationConfig = {
      enabled: true,
      webhookUrl: 'https://evil.com/webhook',
    };
    const result = await sendDiscord(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid webhook URL');
  });

  it('rejects http:// webhook URL', async () => {
    const config: DiscordNotificationConfig = {
      enabled: true,
      webhookUrl: 'http://discord.com/api/webhooks/123/abc',
    };
    const result = await sendDiscord(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid webhook URL');
  });

  it('rejects malformed URL', async () => {
    const config: DiscordNotificationConfig = {
      enabled: true,
      webhookUrl: 'not-a-url',
    };
    const result = await sendDiscord(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid webhook URL');
  });
});

// ---------------------------------------------------------------------------
// sendDiscordBot
// ---------------------------------------------------------------------------

describe('sendDiscordBot', () => {
  it('returns error when not enabled', async () => {
    const config: DiscordBotNotificationConfig = { enabled: false };
    const result = await sendDiscordBot(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.platform, 'discord-bot');
    assert.ok(result.error?.includes('Not enabled'));
  });

  it('returns error when missing botToken', async () => {
    const config: DiscordBotNotificationConfig = {
      enabled: true,
      channelId: '123456',
    };
    const result = await sendDiscordBot(config, basePayload);
    assert.equal(result.success, false);
    assert.ok(result.error?.includes('Missing botToken or channelId'));
  });

  it('returns error when missing channelId', async () => {
    const config: DiscordBotNotificationConfig = {
      enabled: true,
      botToken: 'token',
    };
    const result = await sendDiscordBot(config, basePayload);
    assert.equal(result.success, false);
    assert.ok(result.error?.includes('Missing botToken or channelId'));
  });
});

// ---------------------------------------------------------------------------
// sendSlack
// ---------------------------------------------------------------------------

describe('sendSlack', () => {
  it('returns error when not enabled', async () => {
    const config: SlackNotificationConfig = { enabled: false, webhookUrl: '' };
    const result = await sendSlack(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.platform, 'slack');
  });

  it('rejects invalid slack webhook URL', async () => {
    const config: SlackNotificationConfig = {
      enabled: true,
      webhookUrl: 'https://evil.com/services/hook',
    };
    const result = await sendSlack(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid webhook URL');
  });

  it('rejects http:// slack webhook URL', async () => {
    const config: SlackNotificationConfig = {
      enabled: true,
      webhookUrl: 'http://hooks.slack.com/services/test',
    };
    const result = await sendSlack(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid webhook URL');
  });

  it('prepends validated mention to slack webhook text', async () => {
    const proxyKeys = ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'] as const;
    const savedEnv = Object.fromEntries(proxyKeys.map((key) => [key, process.env[key]]));
    for (const key of proxyKeys) {
      delete process.env[key];
    }

    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response('ok', { status: 200 });
      },
    );

    try {
      const channelResult = await sendSlack(
        {
          enabled: true,
          webhookUrl: 'https://hooks.slack.com/services/T0/B0/X',
          mention: '<!here>',
          channel: '#alerts',
          username: 'omx-bot',
        },
        basePayload,
      );
      const userResult = await sendSlack(
        {
          enabled: true,
          webhookUrl: 'https://hooks.slack.com/services/T0/B0/X',
          mention: '<@U12345678>',
        },
        basePayload,
      );
      assert.deepEqual(channelResult, { platform: 'slack', success: true });
      assert.deepEqual(userResult, { platform: 'slack', success: true });
      assert.deepEqual(bodies, [
        {
          text: `<!here>\n${basePayload.message}`,
          channel: '#alerts',
          username: 'omx-bot',
        },
        {
          text: `<@U12345678>\n${basePayload.message}`,
        },
      ]);
    } finally {
      fetchMock.mock.restore();
      for (const key of proxyKeys) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
      }
    }
  });

  it('ignores invalid slack mention when composing webhook text', async () => {
    const proxyKeys = ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'] as const;
    const savedEnv = Object.fromEntries(proxyKeys.map((key) => [key, process.env[key]]));
    for (const key of proxyKeys) {
      delete process.env[key];
    }

    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response('ok', { status: 200 });
      },
    );

    try {
      const result = await sendSlack(
        {
          enabled: true,
          webhookUrl: 'https://hooks.slack.com/services/T0/B0/X',
          mention: '@channel',
        },
        basePayload,
      );
      assert.deepEqual(result, { platform: 'slack', success: true });
      assert.deepEqual(bodies, [{ text: basePayload.message }]);
    } finally {
      fetchMock.mock.restore();
      for (const key of proxyKeys) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// sendWebhook
// ---------------------------------------------------------------------------

describe('sendWebhook', () => {
  it('returns error when not enabled', async () => {
    const config: WebhookNotificationConfig = { enabled: false, url: '' };
    const result = await sendWebhook(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.platform, 'webhook');
  });

  it('rejects http:// URL (requires HTTPS)', async () => {
    const config: WebhookNotificationConfig = {
      enabled: true,
      url: 'http://example.com/hook',
    };
    const result = await sendWebhook(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid URL (HTTPS required)');
  });

  it('rejects malformed URL', async () => {
    const config: WebhookNotificationConfig = {
      enabled: true,
      url: 'not-a-url',
    };
    const result = await sendWebhook(config, basePayload);
    assert.equal(result.success, false);
    assert.equal(result.error, 'Invalid URL (HTTPS required)');
  });
});

// ---------------------------------------------------------------------------
// dispatchNotifications
// ---------------------------------------------------------------------------

describe('dispatchNotifications', () => {
  it('returns empty results when no platforms enabled', async () => {
    const config: FullNotificationConfig = { enabled: true };
    const result = await dispatchNotifications(config, 'session-idle', basePayload);
    assert.equal(result.event, 'session-idle');
    assert.equal(result.results.length, 0);
    assert.equal(result.anySuccess, false);
  });

  it('returns empty when config disabled', async () => {
    const config: FullNotificationConfig = {
      enabled: true,
      discord: { enabled: false, webhookUrl: '' },
    };
    const result = await dispatchNotifications(config, 'session-end', basePayload);
    assert.equal(result.results.length, 0);
    assert.equal(result.anySuccess, false);
  });

  it('dispatches to enabled platforms and collects results', async () => {
    const config: FullNotificationConfig = {
      enabled: true,
      discord: { enabled: true, webhookUrl: 'not-valid' },
      slack: { enabled: true, webhookUrl: 'not-valid' },
    };
    const result = await dispatchNotifications(config, 'session-end', basePayload);
    assert.ok(result.results.length > 0);
    // Both should fail (invalid URLs)
    assert.equal(result.anySuccess, false);
  });

  it('uses event-level platform config when present', async () => {
    const config: FullNotificationConfig = {
      enabled: true,
      events: {
        'session-end': {
          enabled: true,
          discord: { enabled: true, webhookUrl: 'invalid-url' },
        },
      },
    };
    const result = await dispatchNotifications(config, 'session-end', basePayload);
    assert.ok(result.results.length > 0);
    assert.equal(result.results[0].platform, 'discord');
  });

  it('falls back to top-level config when event has no platform override', async () => {
    const config: FullNotificationConfig = {
      enabled: true,
      discord: { enabled: true, webhookUrl: 'invalid-url' },
      events: {
        'session-start': { enabled: true },
      },
    };
    const result = await dispatchNotifications(config, 'session-start', basePayload);
    assert.ok(result.results.length > 0);
    assert.equal(result.results[0].platform, 'discord');
  });

  it('merges event-level platform config with top-level platform defaults', async () => {
    const config: FullNotificationConfig = {
      enabled: true,
      discord: { enabled: true, webhookUrl: 'invalid-url' },
      events: {
        'session-end': {
          enabled: true,
          discord: { enabled: true } as DiscordNotificationConfig,
        },
      },
    };

    const result = await dispatchNotifications(config, 'session-end', basePayload);

    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].platform, 'discord');
    assert.equal(result.results[0].error, 'Invalid webhook URL');
  });
});

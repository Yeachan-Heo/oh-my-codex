import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getVerbosity,
  isEventAllowedByVerbosity,
  shouldIncludeTmuxTail,
  isEventEnabled,
} from '../config.js';
import { formatSessionEnd, formatSessionIdle, formatSessionStop } from '../formatter.js';
import type { FullNotificationConfig, FullNotificationPayload, VerbosityLevel } from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeConfig(overrides: Partial<FullNotificationConfig> = {}): FullNotificationConfig {
  return {
    enabled: true,
    discord: { enabled: true, webhookUrl: 'https://discord.com/api/webhooks/test' },
    ...overrides,
  };
}

const basePayload: FullNotificationPayload = {
  event: 'session-end',
  sessionId: 'test-session-1',
  message: '',
  timestamp: '2026-02-19T12:00:00.000Z',
  projectPath: '/home/user/my-project',
  projectName: 'my-project',
};

// ---------------------------------------------------------------------------
// getVerbosity
// ---------------------------------------------------------------------------

describe('getVerbosity', () => {
  const origEnv = process.env.OMX_NOTIFY_VERBOSITY;

  afterEach(() => {
    if (origEnv === undefined) {
      delete process.env.OMX_NOTIFY_VERBOSITY;
    } else {
      process.env.OMX_NOTIFY_VERBOSITY = origEnv;
    }
  });

  it('defaults to "session" when no config or env var', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    assert.equal(getVerbosity(makeConfig()), 'session');
  });

  it('reads verbosity from config', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    assert.equal(getVerbosity(makeConfig({ verbosity: 'minimal' })), 'minimal');
  });

  it('env var overrides config', () => {
    process.env.OMX_NOTIFY_VERBOSITY = 'verbose';
    assert.equal(getVerbosity(makeConfig({ verbosity: 'minimal' })), 'verbose');
  });

  it('ignores invalid env var and falls back to config', () => {
    process.env.OMX_NOTIFY_VERBOSITY = 'invalid';
    assert.equal(getVerbosity(makeConfig({ verbosity: 'agent' })), 'agent');
  });

  it('ignores invalid config value and falls back to default', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    assert.equal(getVerbosity(makeConfig({ verbosity: 'bogus' as VerbosityLevel })), 'session');
  });

  it('handles null config gracefully', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    assert.equal(getVerbosity(null), 'session');
  });
});

// ---------------------------------------------------------------------------
// isEventAllowedByVerbosity
// ---------------------------------------------------------------------------

describe('isEventAllowedByVerbosity', () => {
  // Minimal: start, stop, end only
  it('minimal allows session-start', () => {
    assert.equal(isEventAllowedByVerbosity('minimal', 'session-start'), true);
  });
  it('minimal allows session-stop', () => {
    assert.equal(isEventAllowedByVerbosity('minimal', 'session-stop'), true);
  });
  it('minimal allows session-end', () => {
    assert.equal(isEventAllowedByVerbosity('minimal', 'session-end'), true);
  });
  it('minimal rejects session-idle', () => {
    assert.equal(isEventAllowedByVerbosity('minimal', 'session-idle'), false);
  });
  it('minimal rejects ask-user-question', () => {
    assert.equal(isEventAllowedByVerbosity('minimal', 'ask-user-question'), false);
  });

  // Session: includes idle
  it('session allows session-idle', () => {
    assert.equal(isEventAllowedByVerbosity('session', 'session-idle'), true);
  });
  it('session rejects ask-user-question', () => {
    assert.equal(isEventAllowedByVerbosity('session', 'ask-user-question'), false);
  });

  // Agent: includes ask-user-question
  it('agent allows ask-user-question', () => {
    assert.equal(isEventAllowedByVerbosity('agent', 'ask-user-question'), true);
  });
  it('agent allows session-idle', () => {
    assert.equal(isEventAllowedByVerbosity('agent', 'session-idle'), true);
  });

  // Verbose: allows everything
  it('verbose allows all events', () => {
    assert.equal(isEventAllowedByVerbosity('verbose', 'session-start'), true);
    assert.equal(isEventAllowedByVerbosity('verbose', 'session-stop'), true);
    assert.equal(isEventAllowedByVerbosity('verbose', 'session-end'), true);
    assert.equal(isEventAllowedByVerbosity('verbose', 'session-idle'), true);
    assert.equal(isEventAllowedByVerbosity('verbose', 'ask-user-question'), true);
  });
});

// ---------------------------------------------------------------------------
// shouldIncludeTmuxTail
// ---------------------------------------------------------------------------

describe('shouldIncludeTmuxTail', () => {
  it('returns false for minimal', () => {
    assert.equal(shouldIncludeTmuxTail('minimal'), false);
  });
  it('returns true for session', () => {
    assert.equal(shouldIncludeTmuxTail('session'), true);
  });
  it('returns true for agent', () => {
    assert.equal(shouldIncludeTmuxTail('agent'), true);
  });
  it('returns true for verbose', () => {
    assert.equal(shouldIncludeTmuxTail('verbose'), true);
  });
});

// ---------------------------------------------------------------------------
// isEventEnabled with verbosity
// ---------------------------------------------------------------------------

describe('isEventEnabled with verbosity', () => {
  const origEnv = process.env.OMX_NOTIFY_VERBOSITY;

  afterEach(() => {
    if (origEnv === undefined) {
      delete process.env.OMX_NOTIFY_VERBOSITY;
    } else {
      process.env.OMX_NOTIFY_VERBOSITY = origEnv;
    }
  });

  it('minimal config blocks session-idle', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config = makeConfig({ verbosity: 'minimal' });
    assert.equal(isEventEnabled(config, 'session-idle'), false);
  });

  it('minimal config allows session-end', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config = makeConfig({ verbosity: 'minimal' });
    assert.equal(isEventEnabled(config, 'session-end'), true);
  });

  it('session config allows session-idle', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config = makeConfig({ verbosity: 'session' });
    assert.equal(isEventEnabled(config, 'session-idle'), true);
  });

  it('session config blocks ask-user-question', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config = makeConfig({ verbosity: 'session' });
    assert.equal(isEventEnabled(config, 'ask-user-question'), false);
  });

  it('env var override takes precedence', () => {
    process.env.OMX_NOTIFY_VERBOSITY = 'verbose';
    const config = makeConfig({ verbosity: 'minimal' });
    assert.equal(isEventEnabled(config, 'ask-user-question'), true);
  });

  it('openclaw-only config passes the platform gate', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config: FullNotificationConfig = {
      enabled: true,
      openclaw: { enabled: true },
    };
    assert.equal(isEventEnabled(config, 'session-start'), true);
  });

  it('openclaw-only config returns true when event has no per-event override', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config: FullNotificationConfig = {
      enabled: true,
      openclaw: { enabled: true },
    };
    assert.equal(isEventEnabled(config, 'session-end'), true);
  });

  it('openclaw-only config returns false when globally disabled', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config: FullNotificationConfig = {
      enabled: false,
      openclaw: { enabled: true },
    };
    assert.equal(isEventEnabled(config, 'session-start'), false);
  });

  it('openclaw-only config falls through to top-level check when event config exists without platform overrides', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const config: FullNotificationConfig = {
      enabled: true,
      openclaw: { enabled: true },
      events: {
        'session-start': { enabled: true },
      },
    };
    assert.equal(isEventEnabled(config, 'session-start'), true);
  });

  it('uses notifications.events for event gating rather than telegram.events', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;
    const misplacedTelegramEvents = makeConfig({
      telegram: {
        enabled: true,
        botToken: '123:abc',
        chatId: '456',
        events: {
          'session-start': { enabled: false },
        },
      } as FullNotificationConfig['telegram'] & {
        events: Record<string, { enabled: boolean }>;
      },
    });
    assert.equal(isEventEnabled(misplacedTelegramEvents, 'session-start'), true);

    const topLevelEvents = makeConfig({
      events: {
        'session-start': { enabled: false },
      },
    });
    assert.equal(isEventEnabled(topLevelEvents, 'session-start'), false);
  });

  it('respects per-event platform enabled: false overrides consistently with getEnabledPlatforms', () => {
    delete process.env.OMX_NOTIFY_VERBOSITY;

    // Single top-level platform explicitly disabled on this event -> false
    const allDisabledForEvent = makeConfig({
      events: {
        'session-idle': {
          enabled: true,
          discord: { enabled: false, webhookUrl: 'https://discord.com/api/webhooks/test' },
        },
      },
    });
    assert.equal(isEventEnabled(allDisabledForEvent, 'session-idle'), false);

    // One platform disabled for the event while another top-level platform remains enabled -> true
    const partialDisabledForEvent = makeConfig({
      slack: { enabled: true, webhookUrl: 'https://hooks.slack.com/services/T/B/X' },
      events: {
        'session-idle': {
          enabled: true,
          discord: { enabled: false, webhookUrl: 'https://discord.com/api/webhooks/test' },
        },
      },
    });
    assert.equal(isEventEnabled(partialDisabledForEvent, 'session-idle'), true);

    // Platform disabled for the event while OpenClaw remains enabled -> true
    const openclawFallback = makeConfig({
      openclaw: { enabled: true },
      events: {
        'session-idle': {
          enabled: true,
          discord: { enabled: false, webhookUrl: 'https://discord.com/api/webhooks/test' },
        },
      },
    });
    assert.equal(isEventEnabled(openclawFallback, 'session-idle'), true);

    // Top-level platform disabled, re-enabled on this specific event -> true
    const eventReenabled: FullNotificationConfig = {
      enabled: true,
      discord: { enabled: false, webhookUrl: 'https://discord.com/api/webhooks/test' },
      events: {
        'session-idle': {
          enabled: true,
          discord: { enabled: true, webhookUrl: 'https://discord.com/api/webhooks/test' },
        },
      },
    };
    assert.equal(isEventEnabled(eventReenabled, 'session-idle'), true);
  });
});

// ---------------------------------------------------------------------------
// Formatter tmux tail inclusion
// ---------------------------------------------------------------------------

describe('formatter tmux tail inclusion', () => {
  it('formatSessionEnd includes tmux tail when present', () => {
    const msg = formatSessionEnd({
      ...basePayload,
      durationMs: 60000,
      reason: 'session_exit',
      tmuxTail: '$ npm test\nAll tests passed\n$',
    });
    assert.ok(msg.includes('Recent output:'));
    assert.ok(msg.includes('npm test'));
    assert.ok(msg.includes('All tests passed'));
  });

  it('formatSessionEnd omits tmux tail when absent', () => {
    const msg = formatSessionEnd({
      ...basePayload,
      durationMs: 60000,
      reason: 'session_exit',
    });
    assert.ok(!msg.includes('Recent output:'));
  });

  it('formatSessionIdle includes tmux tail when present', () => {
    const msg = formatSessionIdle({
      ...basePayload,
      event: 'session-idle',
      tmuxTail: 'waiting for input...',
    });
    assert.ok(msg.includes('Recent output:'));
    assert.ok(msg.includes('waiting for input...'));
  });

  it('formatSessionStop includes tmux tail when present', () => {
    const msg = formatSessionStop({
      ...basePayload,
      event: 'session-stop',
      tmuxTail: 'iteration 3/10 complete',
    });
    assert.ok(msg.includes('Recent output:'));
    assert.ok(msg.includes('iteration 3/10 complete'));
  });
});

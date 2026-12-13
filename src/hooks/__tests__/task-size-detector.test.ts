import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyTaskSize,
  countWords,
  detectEscapeHatch,
  hasSmallTaskSignals,
  hasLargeTaskSignals,
  isHeavyMode,
  HEAVY_MODE_KEYWORDS,
  DEFAULT_THRESHOLDS,
} from '../task-size-detector.js';

describe('task-size-detector', () => {
  it('ignores excluded scope without discarding a separate refactor request', () => {
    assert.equal(classifyTaskSize('帮我实现一个按钮，不要添加端到端测试').size, 'small');
    assert.equal(classifyTaskSize('请把按钮改成蓝色，不要重构整个页面').size, 'small');
    assert.equal(classifyTaskSize('不要添加端到端测试，请重构登录模块').size, 'large');
    assert.equal(classifyTaskSize('リファクタリングはしないで、ボタンだけ実装してください').size, 'small');
    assert.equal(classifyTaskSize('エンドツーエンドテストは追加せず、ボタンだけ実装してください').size, 'small');
    assert.equal(classifyTaskSize('エンドツーエンドテストは追加せず、認証処理をリファクタリングしてください').size, 'large');
  });

  describe('countWords', () => {
    it('counts each Chinese or Japanese character and each embedded Latin run (#4409)', () => {
      assert.equal(countWords('API接口'), 3);
      assert.equal(countWords('修复bug2个'), 4);
      assert.equal(countWords('页面，并且'), 4);
      assert.equal(countWords('fix — it'), 3);
    });

    it('counts words correctly', () => {
      assert.equal(countWords('hello world'), 2);
    });

    it('handles leading/trailing whitespace', () => {
      assert.equal(countWords('  hello world  '), 2);
    });

    it('handles multiple spaces between words', () => {
      assert.equal(countWords('hello   world'), 2);
    });

    it('handles empty string', () => {
      assert.equal(countWords(''), 0);
    });

    it('handles single word', () => {
      assert.equal(countWords('hello'), 1);
    });

    it('handles newlines and tabs', () => {
      assert.equal(countWords('hello\nworld\ttab'), 3);
    });

    it('counts CJK words correctly - Chinese (issue #4409)', () => {
      // The reported issue: this should not be classified as 1 word
      const chinesePrompt = '帮我实现一个带记住我功能的登录页面，并且补充端到端测试';
      const count = countWords(chinesePrompt);
      assert.equal(count, 26);
    });

    it('counts Japanese words correctly', () => {
      const japanesePrompt = 'ログイン機能を実装してください';
      const count = countWords(japanesePrompt);
      assert.equal(count, 15);
    });

    it('counts Korean words correctly', () => {
      const koreanPrompt = '로그인 페이지를 구현해 주세요';
      const count = countWords(koreanPrompt);
      assert.equal(count, 4);
    });

    it('counts mixed CJK and English correctly', () => {
      const mixedPrompt = '帮我实现一个 remember 我功能的登录 page，并且 add 补充';
      const count = countWords(mixedPrompt);
      assert.equal(count, 19);
    });

    it('preserves English word count with whitespace split', () => {
      // Control test: ensure English counting uses whitespace split (12 words)
      const englishPrompt = 'implement a login page with remember me functionality and add end-to-end tests';
      const count = countWords(englishPrompt);
      assert.equal(count, 12, `Expected English word count 12, got ${count}`);
    });
  });

  describe('detectEscapeHatch', () => {
    it('detects quick: prefix', () => {
      assert.equal(detectEscapeHatch('quick: fix the typo'), 'quick:');
    });

    it('detects simple: prefix', () => {
      assert.equal(detectEscapeHatch('simple: rename the variable'), 'simple:');
    });

    it('detects tiny: prefix', () => {
      assert.equal(detectEscapeHatch('tiny: add a comment'), 'tiny:');
    });

    it('detects minor: prefix', () => {
      assert.equal(detectEscapeHatch('minor: update README'), 'minor:');
    });

    it('detects small: prefix', () => {
      assert.equal(detectEscapeHatch('small: fix lint warning'), 'small:');
    });

    it('detects just: prefix', () => {
      assert.equal(detectEscapeHatch('just: update the version number'), 'just:');
    });

    it('detects only: prefix', () => {
      assert.equal(detectEscapeHatch('only: add a missing semicolon'), 'only:');
    });

    it('is case-insensitive', () => {
      assert.equal(detectEscapeHatch('Quick: fix this'), 'quick:');
      assert.equal(detectEscapeHatch('SIMPLE: rename'), 'simple:');
    });

    it('returns null when no escape hatch', () => {
      assert.equal(detectEscapeHatch('fix the authentication bug'), null);
    });

    it('returns null for partial prefix match', () => {
      assert.equal(detectEscapeHatch('quickly fix the bug'), null);
    });

    it('returns null for empty string', () => {
      assert.equal(detectEscapeHatch(''), null);
    });
  });

  describe('hasSmallTaskSignals', () => {
    it('detects typo signal', () => {
      assert.equal(hasSmallTaskSignals('fix the typo in README'), true);
    });

    it('detects spelling signal', () => {
      assert.equal(hasSmallTaskSignals('fix spelling error'), true);
    });

    it('detects rename signal', () => {
      assert.equal(hasSmallTaskSignals('rename foo to bar'), true);
    });

    it('detects single file signal', () => {
      assert.equal(hasSmallTaskSignals('change this in single file'), true);
    });

    it('detects "in this file" signal', () => {
      assert.equal(hasSmallTaskSignals('update the config in this file'), true);
    });

    it('detects "this function" signal', () => {
      assert.equal(hasSmallTaskSignals('fix this function to return null'), true);
    });

    it('detects minor fix signal', () => {
      assert.equal(hasSmallTaskSignals('minor fix needed in the handler'), true);
    });

    it('detects quick fix signal', () => {
      assert.equal(hasSmallTaskSignals('quick fix for the login bug'), true);
    });

    it('detects whitespace signal', () => {
      assert.equal(hasSmallTaskSignals('remove extra whitespace'), true);
    });

    it('detects indentation signal', () => {
      assert.equal(hasSmallTaskSignals('fix indentation in the block'), true);
    });

    it('detects add comment signal', () => {
      assert.equal(hasSmallTaskSignals('add a comment to this block'), true);
    });

    it('detects bump version signal', () => {
      assert.equal(hasSmallTaskSignals('bump version to 2.0.0'), true);
    });

    it('returns false for regular task', () => {
      assert.equal(hasSmallTaskSignals('implement user authentication flow'), false);
    });

    it('returns false for empty string', () => {
      assert.equal(hasSmallTaskSignals(''), false);
    });
  });

  describe('hasLargeTaskSignals', () => {
    it('detects architecture signal', () => {
      assert.equal(hasLargeTaskSignals('redesign the architecture of the auth system'), true);
    });

    it('detects refactor signal', () => {
      assert.equal(hasLargeTaskSignals('refactor the entire module'), true);
    });

    it('detects redesign signal', () => {
      assert.equal(hasLargeTaskSignals('redesign the API layer'), true);
    });

    it('detects "entire codebase" signal', () => {
      assert.equal(hasLargeTaskSignals('update imports across the entire codebase'), true);
    });

    it('detects "all files" signal', () => {
      assert.equal(hasLargeTaskSignals('update all files to use ESM'), true);
    });

    it('detects "multiple files" signal', () => {
      assert.equal(hasLargeTaskSignals('change imports across multiple files'), true);
    });

    it('detects migration signal', () => {
      assert.equal(hasLargeTaskSignals('migrate the database schema'), true);
    });

    it('detects "from scratch" signal', () => {
      assert.equal(hasLargeTaskSignals('rewrite the parser from scratch'), true);
    });

    it('detects "end-to-end" signal', () => {
      assert.equal(hasLargeTaskSignals('implement end-to-end testing'), true);
    });

    it('detects overhaul signal', () => {
      assert.equal(hasLargeTaskSignals('overhaul the permissions system'), true);
    });

    it('detects comprehensive signal', () => {
      assert.equal(hasLargeTaskSignals('do a comprehensive review'), true);
    });

    it('returns false for small task', () => {
      assert.equal(hasLargeTaskSignals('fix the typo'), false);
    });

    it('returns false for medium task', () => {
      assert.equal(hasLargeTaskSignals('add error handling to the login handler'), false);
    });

    it('returns false for empty string', () => {
      assert.equal(hasLargeTaskSignals(''), false);
    });
  });

  describe('classifyTaskSize', () => {
    describe('escape hatch detection', () => {
      it('classifies as small when quick: prefix present', () => {
        const result = classifyTaskSize('quick: refactor the entire auth system');
        assert.equal(result.size, 'small');
        assert.equal(result.hasEscapeHatch, true);
        assert.equal(result.escapePrefixUsed, 'quick:');
      });

      it('classifies as small for simple: prefix even with large signals', () => {
        const result = classifyTaskSize('simple: redesign the entire architecture');
        assert.equal(result.size, 'small');
        assert.equal(result.hasEscapeHatch, true);
      });

      it('includes the escape prefix in result', () => {
        const result = classifyTaskSize('tiny: fix the return type');
        assert.equal(result.escapePrefixUsed, 'tiny:');
      });
    });

    describe('small task classification', () => {
      it('classifies short prompt as small', () => {
        const result = classifyTaskSize('Fix the typo in the README.');
        assert.equal(result.size, 'small');
      });

      it('classifies prompt with small signals as small', () => {
        const result = classifyTaskSize('Rename the getUserById function to fetchUserById in this file');
        assert.equal(result.size, 'small');
      });

      it('classifies typo fix as small', () => {
        const result = classifyTaskSize('fix a typo in the login error message');
        assert.equal(result.size, 'small');
      });

      it('classifies minor change as small', () => {
        const result = classifyTaskSize('minor fix: update the comment in the validator');
        assert.equal(result.size, 'small');
      });

      it('includes word count in result', () => {
        const result = classifyTaskSize('fix typo');
        assert.equal(result.wordCount, 2);
      });

      it('hasEscapeHatch is false for organic small task', () => {
        const result = classifyTaskSize('fix the typo');
        assert.equal(result.hasEscapeHatch, false);
      });
    });

    describe('large task classification', () => {
      it('classifies prompt with large signals as large', () => {
        const result = classifyTaskSize(
          'Refactor the authentication module to support OAuth2 and clean up the token management'
        );
        assert.equal(result.size, 'large');
      });

      it('classifies very long prompt as large', () => {
        const longPrompt = Array(250).fill('word').join(' ');
        const result = classifyTaskSize(longPrompt);
        assert.equal(result.size, 'large');
      });

      it('classifies "entire codebase" task as large', () => {
        const result = classifyTaskSize('Update all imports across the entire codebase to use path aliases');
        assert.equal(result.size, 'large');
      });

      it('classifies migration as large even if short', () => {
        const text = 'migrate the database schema to the new format using the updated ORM models and fix related tests';
        const result = classifyTaskSize(text);
        assert.equal(result.size, 'large');
      });
    });

    describe('CJK task classification (issue #4409)', () => {
      it('recognizes refactoring and end-to-end scope below the small word limit', () => {
        for (const prompt of [
          '帮我实现一个带记住我功能的登录页面，并且补充端到端测试',
          '请把这个项目里所有使用旧 API 的调用点重构为新的客户端封装',
          'ログイン画面とエンドツーエンドテストを実装してください',
        ]) {
          assert.equal(classifyTaskSize(prompt).size, 'large', prompt);
        }
      });

      it('counts Chinese prompt correctly (not as 1 word)', () => {
        // The reported issue: countWords returned 1, now should return >= 12
        const result = classifyTaskSize('帮我实现一个带记住我功能的登录页面，并且补充端到端测试');
        assert.equal(result.wordCount, 26);
      });

      it('counts Japanese prompt correctly', () => {
        const result = classifyTaskSize('ログイン機能を実装してください');
        assert.equal(result.wordCount, 15);
      });

      it('counts Korean prompt correctly', () => {
        const result = classifyTaskSize('로그인 페이지를 구현해 주세요');
        assert.equal(result.wordCount, 4);
      });

      it('counts mixed CJK and English prompt', () => {
        const result = classifyTaskSize('帮我实现一个 remember 我功能的登录 page，并且 add 补充端到端测试');
        assert.equal(result.wordCount, 24);
      });
    });

    describe('medium task classification', () => {
      it('classifies medium-length prompt with no special signals as medium', () => {
        const words = Array(80).fill('word').join(' ');
        const result = classifyTaskSize(`Add error handling to the login handler. ${words}`);
        assert.equal(result.size, 'medium');
      });

      it('returns medium when between limits and no signals', () => {
        const text = Array(75).fill('update').join(' ');
        const result = classifyTaskSize(text);
        assert.equal(result.size, 'medium');
      });
    });

    describe('custom thresholds', () => {
      it('uses custom smallWordLimit', () => {
        const result = classifyTaskSize('word '.repeat(30).trim(), {
          smallWordLimit: 100,
          largeWordLimit: 200,
        });
        assert.equal(result.size, 'small');
      });

      it('uses custom largeWordLimit', () => {
        const result = classifyTaskSize('word '.repeat(60).trim(), {
          smallWordLimit: 10,
          largeWordLimit: 50,
        });
        assert.equal(result.size, 'large');
      });
    });

    describe('reason field', () => {
      it('includes reason for escape hatch', () => {
        const result = classifyTaskSize('quick: fix this');
        assert.ok(result.reason.includes('quick:'));
      });

      it('includes reason for large signals', () => {
        const result = classifyTaskSize(
          'Refactor the entire architecture of the application including all modules and cross-cutting concerns to support microservices'
        );
        assert.ok(result.reason.toLowerCase().includes('large'));
      });

      it('includes word count in reason for word-count-based decisions', () => {
        const shortText = 'fix the bug';
        const result = classifyTaskSize(shortText);
        assert.ok(result.reason.includes(String(result.wordCount)));
      });
    });
  });

  describe('isHeavyMode', () => {
    it('returns true for ralph', () => {
      assert.equal(isHeavyMode('ralph'), true);
    });

    it('returns true for autopilot', () => {
      assert.equal(isHeavyMode('autopilot'), true);
    });

    it('returns true for team', () => {
      assert.equal(isHeavyMode('team'), true);
    });

    it('returns true for ultrawork', () => {
      assert.equal(isHeavyMode('ultrawork'), true);
    });

    it('returns true for swarm', () => {
      assert.equal(isHeavyMode('swarm'), true);
    });

    it('returns true for ralplan', () => {
      assert.equal(isHeavyMode('ralplan'), true);
    });

    it('returns true for ccg', () => {
      assert.equal(isHeavyMode('ccg'), true);
    });

    it('returns false for cancel', () => {
      assert.equal(isHeavyMode('cancel'), false);
    });

    it('returns false for plan', () => {
      assert.equal(isHeavyMode('plan'), false);
    });

    it('returns false for tdd', () => {
      assert.equal(isHeavyMode('tdd'), false);
    });

    it('returns false for ultrathink', () => {
      assert.equal(isHeavyMode('ultrathink'), false);
    });

    it('returns false for deepsearch', () => {
      assert.equal(isHeavyMode('deepsearch'), false);
    });

    it('returns false for analyze', () => {
      assert.equal(isHeavyMode('analyze'), false);
    });

    it('returns false for codex', () => {
      assert.equal(isHeavyMode('codex'), false);
    });

    it('returns false for gemini', () => {
      assert.equal(isHeavyMode('gemini'), false);
    });

    it('returns false for unknown keyword', () => {
      assert.equal(isHeavyMode('unknown-mode'), false);
    });
  });

  describe('HEAVY_MODE_KEYWORDS set', () => {
    it('contains expected heavy modes', () => {
      const expected = ['ralph', 'autopilot', 'team', 'ultrawork', 'ultragoal', 'swarm', 'ralplan', 'ccg'];
      for (const mode of expected) {
        assert.ok(HEAVY_MODE_KEYWORDS.has(mode), `Expected HEAVY_MODE_KEYWORDS to contain "${mode}"`);
      }
    });

    it('does not contain lightweight modes', () => {
      const lightweight = ['cancel', 'plan', 'tdd', 'ultrathink', 'deepsearch', 'analyze', 'codex', 'gemini'];
      for (const mode of lightweight) {
        assert.ok(!HEAVY_MODE_KEYWORDS.has(mode), `Expected HEAVY_MODE_KEYWORDS NOT to contain "${mode}"`);
      }
    });
  });

  describe('DEFAULT_THRESHOLDS', () => {
    it('has smallWordLimit of 50', () => {
      assert.equal(DEFAULT_THRESHOLDS.smallWordLimit, 50);
    });

    it('has largeWordLimit of 200', () => {
      assert.equal(DEFAULT_THRESHOLDS.largeWordLimit, 200);
    });
  });
});

/**
 * Tests for Wiki Query
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import { expect } from './test-helpers.js';
import fsp from 'fs/promises';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { queryWiki } from '../query.js';
import { writePage, ensureWikiDir, getLegacyWikiDir, getWikiDir } from '../storage.js';
import { WIKI_SCHEMA_VERSION } from '../types.js';
import type { WikiPage } from '../types.js';

function makePage(filename: string, opts: {
  title?: string;
  tags?: string[];
  category?: string;
  content?: string;
  confidence?: string;
} = {}): WikiPage {
  return {
    filename,
    frontmatter: {
      title: opts.title || filename.replace('.md', ''),
      tags: opts.tags || [],
      created: '2025-01-01T00:00:00.000Z',
      updated: '2025-01-01T00:00:00.000Z',
      sources: [],
      links: [],
      category: (opts.category || 'reference') as WikiPage['frontmatter']['category'],
      confidence: (opts.confidence || 'medium') as WikiPage['frontmatter']['confidence'],
      schemaVersion: WIKI_SCHEMA_VERSION,
    },
    content: opts.content || `\n# ${opts.title || filename}\n\nDefault content.\n`,
  };
}

describe('Wiki Query', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'wiki-query-test-'));
    ensureWikiDir(tempDir);
  });

  afterEach(async () => {
    await fsp.rm(tempDir, { recursive: true, force: true });
  });

  it('should return empty for empty wiki', () => {
    const results = queryWiki(tempDir, 'anything');
    expect(results).toEqual([]);
  });

  it('should match by title', () => {
    writePage(tempDir, makePage('auth.md', { title: 'Authentication Flow', tags: ['auth'] }));
    writePage(tempDir, makePage('db.md', { title: 'Database Schema', tags: ['db'] }));

    const results = queryWiki(tempDir, 'authentication');
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].page.filename).toBe('auth.md');
  });

  it('should match by content', () => {
    writePage(tempDir, makePage('page.md', {
      title: 'Unrelated Title',
      content: '\n# Something\n\nThis page describes JWT token validation.\n',
    }));

    const results = queryWiki(tempDir, 'JWT');
    expect(results.length).toBe(1);
    expect(results[0].snippet).toContain('JWT');
  });

  it('should match by tags', () => {
    writePage(tempDir, makePage('tagged.md', { title: 'Tagged Page', tags: ['security', 'auth'] }));
    writePage(tempDir, makePage('untagged.md', { title: 'Untagged' }));

    const results = queryWiki(tempDir, 'anything', { tags: ['security'] });
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].page.filename).toBe('tagged.md');
  });

  it('should filter by category', () => {
    writePage(tempDir, makePage('arch.md', { title: 'Architecture', category: 'architecture' }));
    writePage(tempDir, makePage('debug.md', { title: 'Debug Info', category: 'debugging' }));

    const results = queryWiki(tempDir, 'info', { category: 'debugging' });
    // Should only return debugging category
    for (const r of results) {
      expect(r.page.frontmatter.category).toBe('debugging');
    }
  });

  it('should respect limit', () => {
    for (let i = 0; i < 5; i++) {
      writePage(tempDir, makePage(`page-${i}.md`, {
        title: `Test Page ${i}`,
        tags: ['common'],
        content: `\n# Page ${i}\n\nCommon keyword here.\n`,
      }));
    }

    const results = queryWiki(tempDir, 'common', { limit: 2 });
    expect(results.length).toBe(2);
  });

  it('should sort by score descending', () => {
    writePage(tempDir, makePage('low.md', {
      title: 'Unrelated',
      content: '\n# Low\n\nContains auth once.\n',
    }));
    writePage(tempDir, makePage('high.md', {
      title: 'Auth Architecture',
      tags: ['auth'],
      content: '\n# Auth\n\nFull auth documentation.\n',
    }));

    const results = queryWiki(tempDir, 'auth');
    expect(results.length).toBe(2);
    expect(results[0].score).toBeGreaterThanOrEqual(results[1].score);
    expect(results[0].page.filename).toBe('high.md');
  });

  it('should provide snippets', () => {
    writePage(tempDir, makePage('snippet.md', {
      title: 'Snippet Test',
      content: '\n# Snippet\n\nSome text before the keyword. Important keyword here with context after.\n',
    }));

    const results = queryWiki(tempDir, 'keyword');
    expect(results.length).toBe(1);
    expect(results[0].snippet.length).toBeGreaterThan(0);
  });

  it('should match query terms against page tags', () => {
    writePage(tempDir, makePage('tagged.md', {
      title: 'No Match Title',
      tags: ['authentication', 'security'],
      content: '\n# Nothing\n\nNo query terms in content.\n',
    }));

    const results = queryWiki(tempDir, 'authentication');
    expect(results.length).toBe(1);
    expect(results[0].score).toBeGreaterThan(0);
  });

  it('logs query operations by default', async () => {
    writePage(tempDir, makePage('auth.md', {
      title: 'Authentication Flow',
      content: '\n# Auth\n\nSessionStart authentication details.\n',
    }));

    queryWiki(tempDir, 'authentication');

    const logPath = path.join(getWikiDir(tempDir), 'log.md');
    expect(fs.existsSync(logPath)).toBe(true);
    const logContent = await fsp.readFile(logPath, 'utf8');
    expect(logContent).toContain('Query "authentication"');
  });



  it('does not create canonical omx_wiki while querying legacy fallback', async () => {
    await fsp.rm(getWikiDir(tempDir), { recursive: true, force: true });
    const legacyDir = getLegacyWikiDir(tempDir);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'legacy.md'), `---
title: "Legacy Auth"
tags: ["auth"]
created: 2025-01-01T00:00:00.000Z
updated: 2025-01-01T00:00:00.000Z
sources: []
links: []
category: reference
confidence: medium
schemaVersion: 1
---

# Legacy Auth

legacy authentication note
`);

    const results = queryWiki(tempDir, 'authentication');

    expect(results.length).toBe(1);
    expect(results[0].page.filename).toBe('legacy.md');
    expect(fs.existsSync(getWikiDir(tempDir))).toBe(false);
  });

  it('can skip query logging for read-only callers', () => {
    writePage(tempDir, makePage('runtime.md', {
      title: 'Runtime Architecture',
      content: '\n# Runtime\n\nSessionStart uses native hooks.\n',
    }));

    const results = queryWiki(tempDir, 'sessionstart', { logQuery: false });
    expect(results.length).toBe(1);
    expect(fs.existsSync(path.join(getWikiDir(tempDir), 'log.md'))).toBe(false);
  });

  it('does not match untagged pages when query text is empty or whitespace', () => {
    writePage(tempDir, makePage('tagged.md', { title: 'Security', tags: ['security'] }));
    writePage(tempDir, makePage('untagged.md', { title: 'Database Schema', tags: ['db'] }));

    expect(queryWiki(tempDir, '')).toEqual([]);
    expect(queryWiki(tempDir, ' ')).toEqual([]);
    expect(queryWiki(tempDir, '   \t\n  ')).toEqual([]);

    const emptyTagOnly = queryWiki(tempDir, '', { tags: ['security'] });
    expect(emptyTagOnly.map(r => r.page.filename)).toEqual(['tagged.md']);

    const spaceTagOnly = queryWiki(tempDir, ' ', { tags: ['security'] });
    expect(spaceTagOnly.map(r => r.page.filename)).toEqual(['tagged.md']);
  });

  it('trims surrounding whitespace before title matching', () => {
    writePage(tempDir, makePage('auth.md', { title: 'Authentication Flow', tags: ['auth'] }));

    const exact = queryWiki(tempDir, 'Authentication Flow');
    const padded = queryWiki(tempDir, '  Authentication Flow  ');
    expect(padded.length).toBe(1);
    expect(padded[0].score).toBe(exact[0].score);
  });
});

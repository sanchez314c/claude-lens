import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ClaudeLensDB } from '../src/database.js';

const TEST_DB = path.join(os.tmpdir(), `claude-lens-test-${Date.now()}.db`);

describe('ClaudeLensDB', () => {
  let db;

  before(() => {
    db = new ClaudeLensDB(TEST_DB);
  });

  after(() => {
    db.close();
    try { fs.unlinkSync(TEST_DB); } catch (_) {}
    try { fs.unlinkSync(TEST_DB + '-wal'); } catch (_) {}
    try { fs.unlinkSync(TEST_DB + '-shm'); } catch (_) {}
  });

  describe('schema', () => {
    it('creates all content tables', () => {
      const tables = db._db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
      ).all().map(r => r.name);

      assert.ok(tables.includes('sessions'));
      assert.ok(tables.includes('messages'));
      assert.ok(tables.includes('tool_calls'));
    });

    it('creates FTS5 virtual tables', () => {
      const tables = db._db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%_fts'"
      ).all().map(r => r.name);

      assert.ok(tables.includes('messages_fts'));
      assert.ok(tables.includes('sessions_fts'));
      assert.ok(tables.includes('tool_calls_fts'));
    });

    it('creates indexes', () => {
      const indexes = db._db.prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'"
      ).all().map(r => r.name);

      assert.ok(indexes.includes('idx_messages_session'));
      assert.ok(indexes.includes('idx_tool_calls_session'));
      assert.ok(indexes.includes('idx_tool_calls_name'));
      assert.ok(indexes.includes('idx_sessions_project'));
      assert.ok(indexes.includes('idx_sessions_created'));
    });
  });

  describe('insertSession + search', () => {
    before(() => {
      db.insertSession({
        sessionId: 'test-session-001',
        filePath: '/tmp/test.jsonl',
        fileMtime: 1234567890,
        projectPath: '/home/user/projects/myapp',
        projectSlug: '-home-user-projects-myapp',
        cwd: '/home/user/projects/myapp',
        title: 'Fix authentication bug in login flow',
        slug: 'fix-auth-bug',
        model: 'claude-opus-4-6',
        version: '2.1.104',
        createdAt: '2026-04-10T10:00:00.000Z',
        updatedAt: '2026-04-10T11:00:00.000Z',
        messages: [
          { role: 'user', content: 'Fix the authentication bug where JWT tokens expire too early', timestamp: '2026-04-10T10:00:00.000Z', uuid: 'msg-001' },
          { role: 'assistant', content: 'Found the issue in auth middleware. The token expiry was set to 5 minutes instead of 24 hours.', timestamp: '2026-04-10T10:01:00.000Z', model: 'claude-opus-4-6', uuid: 'msg-002' },
          { role: 'user', content: 'Great, fix it', timestamp: '2026-04-10T10:02:00.000Z', uuid: 'msg-003' },
        ],
        toolCalls: [
          { toolName: 'Read', inputSummary: 'Read /home/user/projects/myapp/src/auth.js', outputSummary: 'const TOKEN_EXPIRY = 300;', isError: false, timestamp: '2026-04-10T10:01:00.000Z', uuid: 'msg-002' },
          { toolName: 'Edit', inputSummary: 'Edit /home/user/projects/myapp/src/auth.js: "300" -> "86400"', outputSummary: 'File edited successfully', isError: false, timestamp: '2026-04-10T10:01:30.000Z', uuid: 'msg-002' },
          { toolName: 'Bash', inputSummary: 'npm test', outputSummary: 'Error: test suite failed', isError: true, timestamp: '2026-04-10T10:02:00.000Z', uuid: 'msg-002' },
        ],
        filesTouched: ['/home/user/projects/myapp/src/auth.js'],
      });

      db.insertSession({
        sessionId: 'test-session-002',
        filePath: '/tmp/test2.jsonl',
        fileMtime: 1234567891,
        projectPath: '/home/user/projects/betterclaw',
        projectSlug: '-home-user-projects-betterclaw',
        cwd: '/home/user/projects/betterclaw',
        title: 'Set up cloudflare tunnel for betterclaw',
        slug: 'cloudflare-setup',
        model: 'claude-sonnet-4-6',
        version: '2.1.104',
        createdAt: '2026-04-11T14:00:00.000Z',
        updatedAt: '2026-04-11T15:00:00.000Z',
        messages: [
          { role: 'user', content: 'Configure the cloudflare tunnel to expose betterclaw on port 18789', timestamp: '2026-04-11T14:00:00.000Z', uuid: 'msg-010' },
          { role: 'assistant', content: 'I will update the cloudflared config.yml and add the DNS route.', timestamp: '2026-04-11T14:01:00.000Z', model: 'claude-sonnet-4-6', uuid: 'msg-011' },
        ],
        toolCalls: [
          { toolName: 'Bash', inputSummary: 'sudo systemctl restart cloudflared', outputSummary: '', isError: false, timestamp: '2026-04-11T14:01:00.000Z', uuid: 'msg-011' },
        ],
        filesTouched: ['/etc/cloudflared/config.yml'],
      });
    });

    it('searches messages by keyword', () => {
      const result = db.searchMessages('authentication');
      assert.ok(result.total > 0);
      assert.equal(result.results[0].session_id, 'test-session-001');
    });

    it('searches messages with project filter', () => {
      const result = db.searchMessages('configure', { project: 'betterclaw' });
      assert.ok(result.total > 0);
      assert.equal(result.results[0].session_id, 'test-session-002');
    });

    it('searches session titles', () => {
      const result = db.searchMessages('cloudflare tunnel');
      assert.ok(result.total > 0);
    });

    it('returns snippets with highlights', () => {
      const result = db.searchMessages('JWT tokens');
      assert.ok(result.results.length > 0);
      assert.ok(result.results[0].snippets.length > 0);
    });

    it('returns empty for no matches', () => {
      const result = db.searchMessages('xyznonexistent');
      assert.equal(result.total, 0);
    });
  });

  describe('searchToolCalls', () => {
    it('finds tool calls by content', () => {
      const result = db.searchToolCalls('auth.js');
      assert.ok(result.results.length > 0);
    });

    it('filters by tool name', () => {
      const result = db.searchToolCalls('npm test', { toolName: 'Bash' });
      assert.ok(result.results.length > 0);
      assert.equal(result.results[0].tool_name, 'Bash');
    });

    it('filters by project', () => {
      const result = db.searchToolCalls('cloudflared', { project: 'betterclaw' });
      assert.ok(result.results.length > 0);
    });
  });

  describe('getSession', () => {
    it('returns full session with messages and tool calls', () => {
      const session = db.getSession('test-session-001');
      assert.ok(session);
      assert.equal(session.session_id, 'test-session-001');
      assert.equal(session.messages.length, 3);
      assert.equal(session.tool_calls.length, 3);
    });

    it('returns null for nonexistent session', () => {
      assert.equal(db.getSession('nonexistent'), null);
    });
  });

  describe('getSessionSummary', () => {
    it('returns summary with tool stats', () => {
      const summary = db.getSessionSummary('test-session-001');
      assert.ok(summary);
      assert.equal(summary.message_count, 3);
      assert.equal(summary.tool_call_count, 3);
      assert.ok(summary.tool_stats.Read > 0);
      assert.ok(summary.tool_stats.Bash > 0);
      assert.ok(summary.first_message.includes('JWT'));
    });
  });

  describe('filterByProject', () => {
    it('filters sessions by project path', () => {
      const results = db.filterByProject('betterclaw');
      assert.ok(results.length > 0);
      assert.equal(results[0].session_id, 'test-session-002');
    });
  });

  describe('filterByDate', () => {
    it('filters sessions by date range', () => {
      const results = db.filterByDate('2026-04-11', '2026-04-12');
      assert.ok(results.length > 0);
      assert.equal(results[0].session_id, 'test-session-002');
    });

    it('returns empty for out-of-range dates', () => {
      const results = db.filterByDate('2020-01-01', '2020-01-02');
      assert.equal(results.length, 0);
    });
  });

  describe('listProjects', () => {
    it('lists projects with counts', () => {
      const projects = db.listProjects();
      assert.ok(projects.length >= 2);
      assert.ok(projects[0].session_count > 0);
    });
  });

  describe('getStats', () => {
    it('returns aggregate stats', () => {
      const stats = db.getStats();
      assert.ok(stats.total_sessions >= 2);
      assert.ok(stats.total_messages >= 5);
      assert.ok(stats.total_tool_calls >= 4);
      assert.ok(stats.total_projects >= 2);
      assert.ok(stats.date_range.earliest);
      assert.ok(stats.date_range.latest);
      assert.ok(Object.keys(stats.top_tools).length > 0);
    });
  });

  describe('searchErrors', () => {
    it('finds error tool calls', () => {
      const errors = db.searchErrors({});
      assert.ok(errors.length > 0);
      assert.equal(errors[0].tool_name, 'Bash');
    });

    it('searches error content', () => {
      const errors = db.searchErrors({ query: 'npm test' });
      assert.ok(errors.length > 0);
    });
  });

  describe('sanitizeFTSQuery', () => {
    it('wraps terms in quotes', () => {
      assert.equal(db.sanitizeFTSQuery('hello world'), '"hello" "world"');
    });

    it('strips special characters', () => {
      assert.equal(db.sanitizeFTSQuery('hello! @world#'), '"hello" "world"');
    });

    it('returns null for empty', () => {
      assert.equal(db.sanitizeFTSQuery(''), null);
      assert.equal(db.sanitizeFTSQuery('!!!'), null);
    });
  });

  describe('cascade delete', () => {
    it('deletes messages and tool calls when session deleted', () => {
      const before = db.getSession('test-session-001');
      assert.ok(before);
      assert.ok(before.messages.length > 0);

      db._stmts.deleteSession.run('test-session-001');

      const after = db.getSession('test-session-001');
      assert.equal(after, null);

      const msgs = db._stmts.getMessages.all('test-session-001');
      assert.equal(msgs.length, 0);

      const tcs = db._stmts.getToolCalls.all('test-session-001');
      assert.equal(tcs.length, 0);
    });
  });
});

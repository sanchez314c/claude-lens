import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ClaudeLensDB } from '../src/database.js';
import { SessionIndexer } from '../src/indexer.js';

const TEST_DB = path.join(os.tmpdir(), `claude-lens-indexer-test-${Date.now()}.db`);
const FIXTURE_DIR = path.join(os.tmpdir(), `claude-lens-fixtures-${Date.now()}`);
const PROJECTS_DIR = path.join(FIXTURE_DIR, 'projects');
const PROJECT_SLUG = '-home-user-projects-testapp';
const SESSION_DIR = path.join(PROJECTS_DIR, PROJECT_SLUG);

// Fixture: realistic Claude Code session JSONL
const FIXTURE_JSONL = [
  JSON.stringify({
    type: 'permission-mode',
    permissionMode: 'default',
    sessionId: 'fixture-session-001',
  }),
  JSON.stringify({
    type: 'user',
    uuid: 'u-001',
    timestamp: '2026-04-10T10:00:00.000Z',
    parentUuid: null,
    sessionId: 'fixture-session-001',
    cwd: '/home/user/projects/testapp',
    version: '2.1.104',
    slug: 'fix-the-bug',
    message: { role: 'user', content: 'Fix the database connection timeout error in production' },
  }),
  JSON.stringify({
    type: 'assistant',
    uuid: 'a-001',
    timestamp: '2026-04-10T10:01:00.000Z',
    parentUuid: 'u-001',
    sessionId: 'fixture-session-001',
    cwd: '/home/user/projects/testapp',
    version: '2.1.104',
    slug: 'fix-the-bug',
    message: {
      model: 'claude-opus-4-6',
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'analyzing the issue', signature: 'abc123' },
        { type: 'text', text: 'I found the connection pool configuration issue.' },
        {
          type: 'tool_use',
          id: 'tool-001',
          name: 'Read',
          input: { file_path: '/home/user/projects/testapp/src/db.js' },
        },
      ],
      stop_reason: 'tool_use',
    },
  }),
  JSON.stringify({
    type: 'user',
    uuid: 'u-002',
    timestamp: '2026-04-10T10:01:30.000Z',
    parentUuid: 'a-001',
    sessionId: 'fixture-session-001',
    cwd: '/home/user/projects/testapp',
    version: '2.1.104',
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tool-001',
          content: 'const pool = new Pool({ max: 5, idleTimeoutMillis: 1000 });',
          is_error: false,
        },
      ],
    },
  }),
  JSON.stringify({
    type: 'assistant',
    uuid: 'a-002',
    timestamp: '2026-04-10T10:02:00.000Z',
    parentUuid: 'u-002',
    sessionId: 'fixture-session-001',
    cwd: '/home/user/projects/testapp',
    version: '2.1.104',
    message: {
      model: 'claude-opus-4-6',
      role: 'assistant',
      content: [
        { type: 'text', text: 'The idle timeout is too short. Let me fix it.' },
        {
          type: 'tool_use',
          id: 'tool-002',
          name: 'Edit',
          input: {
            file_path: '/home/user/projects/testapp/src/db.js',
            old_string: 'idleTimeoutMillis: 1000',
            new_string: 'idleTimeoutMillis: 30000',
          },
        },
      ],
      stop_reason: 'tool_use',
    },
  }),
  JSON.stringify({
    type: 'user',
    uuid: 'u-003',
    timestamp: '2026-04-10T10:02:30.000Z',
    parentUuid: 'a-002',
    sessionId: 'fixture-session-001',
    cwd: '/home/user/projects/testapp',
    version: '2.1.104',
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tool-002',
          content: 'File edited successfully',
          is_error: false,
        },
      ],
    },
  }),
  JSON.stringify({
    type: 'assistant',
    uuid: 'a-003',
    timestamp: '2026-04-10T10:03:00.000Z',
    parentUuid: 'u-003',
    sessionId: 'fixture-session-001',
    cwd: '/home/user/projects/testapp',
    version: '2.1.104',
    message: {
      model: 'claude-opus-4-6',
      role: 'assistant',
      content: [
        { type: 'text', text: 'Fixed. The idle timeout was 1 second, now 30 seconds.' },
      ],
      stop_reason: 'end_turn',
    },
  }),
].join('\n');

// Subagent fixture (should be skipped)
const SUBAGENT_JSONL = JSON.stringify({
  type: 'user',
  uuid: 'sub-001',
  timestamp: '2026-04-10T10:00:00.000Z',
  sessionId: 'subagent-session',
  message: { role: 'user', content: 'subagent task' },
});

describe('SessionIndexer', () => {
  let db;
  let indexer;

  before(() => {
    // Create fixture directory structure
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    fs.mkdirSync(path.join(SESSION_DIR, 'subagents'), { recursive: true });

    // Write fixture JSONL
    fs.writeFileSync(path.join(SESSION_DIR, 'fixture-session-001.jsonl'), FIXTURE_JSONL);

    // Write subagent fixture (should be skipped)
    fs.writeFileSync(path.join(SESSION_DIR, 'subagents', 'agent-001.jsonl'), SUBAGENT_JSONL);

    db = new ClaudeLensDB(TEST_DB);
    indexer = new SessionIndexer(db, { claudeDir: FIXTURE_DIR });
  });

  after(() => {
    db.close();
    try { fs.rmSync(FIXTURE_DIR, { recursive: true }); } catch (_) {}
    try { fs.unlinkSync(TEST_DB); } catch (_) {}
    try { fs.unlinkSync(TEST_DB + '-wal'); } catch (_) {}
    try { fs.unlinkSync(TEST_DB + '-shm'); } catch (_) {}
  });

  describe('indexAll', () => {
    it('indexes session files', () => {
      const result = indexer.indexAll();
      assert.ok(result.indexed >= 1);
      assert.equal(result.errors, 0);
    });

    it('skips already-indexed files on second run', () => {
      const result = indexer.indexAll();
      assert.equal(result.indexed, 0);
      assert.ok(result.skipped >= 1);
    });

    it('skips subagent sessions', () => {
      const session = db.getSession('subagent-session');
      assert.equal(session, null);
    });
  });

  describe('parsed session data', () => {
    it('has correct metadata', () => {
      const session = db.getSession('fixture-session-001');
      assert.ok(session);
      assert.equal(session.cwd, '/home/user/projects/testapp');
      assert.equal(session.model, 'claude-opus-4-6');
      assert.equal(session.version, '2.1.104');
      assert.equal(session.slug, 'fix-the-bug');
      assert.ok(session.title.includes('database connection timeout'));
    });

    it('extracts messages correctly', () => {
      const session = db.getSession('fixture-session-001');
      // user messages with text content (tool_result-only user messages have no text)
      const userMsgs = session.messages.filter(m => m.role === 'user');
      const assistantMsgs = session.messages.filter(m => m.role === 'assistant');

      assert.ok(userMsgs.length >= 1);
      assert.ok(assistantMsgs.length >= 2);

      // First user message
      assert.ok(userMsgs[0].content.includes('database connection timeout'));

      // Assistant messages should NOT contain thinking blocks
      for (const msg of assistantMsgs) {
        assert.ok(!msg.content.includes('analyzing the issue'));
      }
    });

    it('extracts tool calls', () => {
      const session = db.getSession('fixture-session-001');
      assert.ok(session.tool_calls.length >= 2);

      const readCall = session.tool_calls.find(tc => tc.tool_name === 'Read');
      assert.ok(readCall);
      assert.ok(readCall.input_summary.includes('db.js'));
      assert.ok(readCall.output_summary.includes('Pool'));

      const editCall = session.tool_calls.find(tc => tc.tool_name === 'Edit');
      assert.ok(editCall);
      assert.ok(editCall.input_summary.includes('1000'));
      assert.ok(editCall.input_summary.includes('30000'));
    });

    it('extracts files touched', () => {
      const session = db.getSession('fixture-session-001');
      const files = session.files_touched;
      assert.ok(files.includes('/home/user/projects/testapp/src/db.js'));
    });

    it('derives project path from directory structure', () => {
      const session = db.getSession('fixture-session-001');
      assert.ok(session.project_path);
      assert.ok(session.project_slug);
    });
  });

  describe('FTS search on indexed data', () => {
    it('finds session by message content', () => {
      const result = db.searchMessages('connection timeout');
      assert.ok(result.total > 0);
    });

    it('finds tool calls by content', () => {
      const result = db.searchToolCalls('db.js');
      assert.ok(result.results.length > 0);
    });

    it('finds errors', () => {
      // No errors in our fixture, but the query should not crash
      const errors = db.searchErrors({});
      assert.ok(Array.isArray(errors));
    });
  });
});

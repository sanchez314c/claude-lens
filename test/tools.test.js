import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ClaudeLensDB } from '../src/database.js';

const TEST_DB = path.join(os.tmpdir(), `claude-lens-tools-test-${Date.now()}.db`);

describe('Tool handler logic (via DB methods)', () => {
  let db;

  before(() => {
    db = new ClaudeLensDB(TEST_DB);

    // Seed test data
    db.insertSession({
      sessionId: 'tools-test-001',
      filePath: '/tmp/t1.jsonl',
      fileMtime: 100,
      projectPath: '/home/user/projects/webapp',
      projectSlug: '-home-user-projects-webapp',
      cwd: '/home/user/projects/webapp',
      title: 'Implement user registration endpoint',
      slug: 'user-registration',
      model: 'claude-opus-4-6',
      version: '2.1.104',
      createdAt: '2026-04-08T09:00:00.000Z',
      updatedAt: '2026-04-08T10:00:00.000Z',
      messages: [
        { role: 'user', content: 'Add a POST /api/register endpoint with email validation', timestamp: '2026-04-08T09:00:00.000Z', uuid: 'm1' },
        { role: 'assistant', content: 'I will create the registration endpoint with Zod validation.', timestamp: '2026-04-08T09:01:00.000Z', model: 'claude-opus-4-6', uuid: 'm2' },
      ],
      toolCalls: [
        { toolName: 'Write', inputSummary: 'Write /home/user/projects/webapp/src/routes/register.js (450 chars)', outputSummary: 'File created', isError: false, timestamp: '2026-04-08T09:01:00.000Z', uuid: 'm2' },
        { toolName: 'Bash', inputSummary: 'npm test -- --filter register', outputSummary: 'FAIL: Cannot find module zod', isError: true, timestamp: '2026-04-08T09:02:00.000Z', uuid: 'm2' },
        { toolName: 'Bash', inputSummary: 'npm install zod', outputSummary: 'added 1 package', isError: false, timestamp: '2026-04-08T09:03:00.000Z', uuid: 'm2' },
      ],
      filesTouched: ['/home/user/projects/webapp/src/routes/register.js'],
    });

    db.insertSession({
      sessionId: 'tools-test-002',
      filePath: '/tmp/t2.jsonl',
      fileMtime: 200,
      projectPath: '/home/user/projects/webapp',
      projectSlug: '-home-user-projects-webapp',
      cwd: '/home/user/projects/webapp',
      title: 'Debug CSS layout issue on mobile',
      slug: 'css-mobile-debug',
      model: 'claude-sonnet-4-6',
      version: '2.1.104',
      createdAt: '2026-04-09T14:00:00.000Z',
      updatedAt: '2026-04-09T15:00:00.000Z',
      messages: [
        { role: 'user', content: 'The sidebar overlaps the main content on mobile screens', timestamp: '2026-04-09T14:00:00.000Z', uuid: 'm10' },
      ],
      toolCalls: [
        { toolName: 'Grep', inputSummary: 'Grep "sidebar" in /home/user/projects/webapp/src', outputSummary: 'src/layout.css:42 .sidebar { position: fixed }', isError: false, timestamp: '2026-04-09T14:01:00.000Z', uuid: 'm11' },
      ],
      filesTouched: ['/home/user/projects/webapp/src/layout.css'],
    });

    db.insertSession({
      sessionId: 'tools-test-003',
      filePath: '/tmp/t3.jsonl',
      fileMtime: 300,
      projectPath: '/home/user/projects/api-server',
      projectSlug: '-home-user-projects-api-server',
      cwd: '/home/user/projects/api-server',
      title: 'Optimize database queries for reports page',
      slug: 'optimize-db-queries',
      model: 'claude-opus-4-6',
      version: '2.1.104',
      createdAt: '2026-04-10T08:00:00.000Z',
      updatedAt: '2026-04-10T09:00:00.000Z',
      messages: [
        { role: 'user', content: 'The reports page takes 30 seconds to load. Optimize the SQL queries.', timestamp: '2026-04-10T08:00:00.000Z', uuid: 'm20' },
      ],
      toolCalls: [],
      filesTouched: [],
    });
  });

  after(() => {
    db.close();
    try { fs.unlinkSync(TEST_DB); } catch (_) {}
    try { fs.unlinkSync(TEST_DB + '-wal'); } catch (_) {}
    try { fs.unlinkSync(TEST_DB + '-shm'); } catch (_) {}
  });

  it('search_sessions: finds by keyword', () => {
    const result = db.searchMessages('registration');
    assert.ok(result.total > 0);
    assert.ok(result.results.some(r => r.session_id === 'tools-test-001'));
  });

  it('search_sessions: date filter works', () => {
    const result = db.searchMessages('optimize', { dateFrom: '2026-04-10', dateTo: '2026-04-10' });
    assert.ok(result.total > 0);
  });

  it('search_tool_calls: finds bash commands', () => {
    const result = db.searchToolCalls('npm test', { toolName: 'Bash' });
    assert.ok(result.results.length > 0);
    assert.ok(result.results[0].tool_name === 'Bash');
  });

  it('search_tool_calls: finds file operations', () => {
    const result = db.searchToolCalls('register.js');
    assert.ok(result.results.length > 0);
  });

  it('get_session: returns full data', () => {
    const session = db.getSession('tools-test-001');
    assert.ok(session);
    assert.equal(session.messages.length, 2);
    assert.equal(session.tool_calls.length, 3);
    assert.ok(session.files_touched.includes('/home/user/projects/webapp/src/routes/register.js'));
  });

  it('get_session_summary: includes tool stats', () => {
    const summary = db.getSessionSummary('tools-test-001');
    assert.ok(summary);
    assert.equal(summary.tool_stats.Bash, 2);
    assert.equal(summary.tool_stats.Write, 1);
    assert.ok(summary.first_message.includes('POST /api/register'));
  });

  it('filter_by_project: groups correctly', () => {
    const results = db.filterByProject('webapp');
    assert.equal(results.length, 2);
  });

  it('filter_by_project: different project', () => {
    const results = db.filterByProject('api-server');
    assert.equal(results.length, 1);
    assert.equal(results[0].session_id, 'tools-test-003');
  });

  it('filter_by_date: returns correct range', () => {
    const results = db.filterByDate('2026-04-09', '2026-04-09');
    assert.ok(results.length >= 1);
    assert.ok(results.some(r => r.session_id === 'tools-test-002'));
  });

  it('list_projects: returns all projects', () => {
    const projects = db.listProjects();
    assert.ok(projects.length >= 2);
    const webapp = projects.find(p => p.project_path.includes('webapp'));
    assert.ok(webapp);
    assert.equal(webapp.session_count, 2);
  });

  it('get_stats: returns aggregates', () => {
    const stats = db.getStats();
    assert.ok(stats.total_sessions >= 3);
    assert.ok(stats.total_messages >= 4);
    assert.ok(stats.total_tool_calls >= 4);
    assert.ok(stats.top_tools.Bash >= 2);
  });

  it('search_errors: finds error tool calls', () => {
    const errors = db.searchErrors({});
    assert.ok(errors.length >= 1);
    assert.ok(errors.some(e => e.output_summary.includes('Cannot find module zod')));
  });

  it('search_errors: searches error content', () => {
    const errors = db.searchErrors({ query: 'zod' });
    assert.ok(errors.length >= 1);
  });
});

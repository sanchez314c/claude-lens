import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export class ClaudeLensDB {
  constructor(dbPath) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    this._db = new Database(dbPath);
    this._db.pragma('journal_mode = WAL');
    this._db.pragma('foreign_keys = ON');
    this._stmts = {};

    this._initSchema();
    this._ensureFTS();
    this._prepareStatements();
  }

  // ---------------------------------------------------------------------------
  // Schema
  // ---------------------------------------------------------------------------

  _initSchema() {
    this._db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL UNIQUE,
        project_path TEXT,
        project_slug TEXT,
        cwd TEXT,
        title TEXT,
        slug TEXT,
        model TEXT,
        version TEXT,
        message_count INTEGER DEFAULT 0,
        tool_call_count INTEGER DEFAULT 0,
        files_touched TEXT,
        created_at TEXT,
        updated_at TEXT,
        file_path TEXT NOT NULL,
        file_mtime REAL NOT NULL,
        indexed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        timestamp TEXT,
        model TEXT,
        uuid TEXT,
        FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tool_calls (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        input_summary TEXT,
        output_summary TEXT,
        is_error INTEGER DEFAULT 0,
        timestamp TEXT,
        uuid TEXT,
        FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
      CREATE INDEX IF NOT EXISTS idx_tool_calls_session ON tool_calls(session_id);
      CREATE INDEX IF NOT EXISTS idx_tool_calls_name ON tool_calls(tool_name);
      CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_path);
      CREATE INDEX IF NOT EXISTS idx_sessions_created ON sessions(created_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_mtime ON sessions(file_mtime);
    `);
  }

  // ---------------------------------------------------------------------------
  // FTS5
  // ---------------------------------------------------------------------------

  _ensureFTS() {
    const db = this._db;

    // Messages FTS
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='messages_fts'").get()) {
      db.exec(`
        CREATE VIRTUAL TABLE messages_fts USING fts5(
          content,
          content='messages',
          content_rowid='rowid',
          tokenize='porter unicode61'
        );

        CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
        END;
        CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.rowid, old.content);
        END;
        CREATE TRIGGER messages_fts_au AFTER UPDATE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.rowid, old.content);
          INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
        END;
      `);
    }

    // Sessions FTS (title search)
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sessions_fts'").get()) {
      db.exec(`
        CREATE VIRTUAL TABLE sessions_fts USING fts5(
          title,
          content='sessions',
          content_rowid='id',
          tokenize='porter unicode61'
        );

        CREATE TRIGGER sessions_fts_ai AFTER INSERT ON sessions BEGIN
          INSERT INTO sessions_fts(rowid, title) VALUES (new.id, new.title);
        END;
        CREATE TRIGGER sessions_fts_ad AFTER DELETE ON sessions BEGIN
          INSERT INTO sessions_fts(sessions_fts, rowid, title) VALUES('delete', old.id, old.title);
        END;
        CREATE TRIGGER sessions_fts_au AFTER UPDATE ON sessions BEGIN
          INSERT INTO sessions_fts(sessions_fts, rowid, title) VALUES('delete', old.id, old.title);
          INSERT INTO sessions_fts(rowid, title) VALUES (new.id, new.title);
        END;
      `);
    }

    // Tool calls FTS
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tool_calls_fts'").get()) {
      db.exec(`
        CREATE VIRTUAL TABLE tool_calls_fts USING fts5(
          input_summary,
          output_summary,
          content='tool_calls',
          content_rowid='rowid',
          tokenize='porter unicode61'
        );

        CREATE TRIGGER tool_calls_fts_ai AFTER INSERT ON tool_calls BEGIN
          INSERT INTO tool_calls_fts(rowid, input_summary, output_summary)
            VALUES (new.rowid, new.input_summary, new.output_summary);
        END;
        CREATE TRIGGER tool_calls_fts_ad AFTER DELETE ON tool_calls BEGIN
          INSERT INTO tool_calls_fts(tool_calls_fts, rowid, input_summary, output_summary)
            VALUES('delete', old.rowid, old.input_summary, old.output_summary);
        END;
        CREATE TRIGGER tool_calls_fts_au AFTER UPDATE ON tool_calls BEGIN
          INSERT INTO tool_calls_fts(tool_calls_fts, rowid, input_summary, output_summary)
            VALUES('delete', old.rowid, old.input_summary, old.output_summary);
          INSERT INTO tool_calls_fts(rowid, input_summary, output_summary)
            VALUES (new.rowid, new.input_summary, new.output_summary);
        END;
      `);
    }
  }

  // ---------------------------------------------------------------------------
  // Prepared Statements
  // ---------------------------------------------------------------------------

  _prepareStatements() {
    const db = this._db;

    this._stmts.insertSession = db.prepare(`
      INSERT OR REPLACE INTO sessions
        (session_id, project_path, project_slug, cwd, title, slug, model, version,
         message_count, tool_call_count, files_touched, created_at, updated_at,
         file_path, file_mtime, indexed_at)
      VALUES
        (@session_id, @project_path, @project_slug, @cwd, @title, @slug, @model, @version,
         @message_count, @tool_call_count, @files_touched, @created_at, @updated_at,
         @file_path, @file_mtime, @indexed_at)
    `);

    this._stmts.insertMessage = db.prepare(`
      INSERT INTO messages (session_id, role, content, timestamp, model, uuid)
      VALUES (@session_id, @role, @content, @timestamp, @model, @uuid)
    `);

    this._stmts.insertToolCall = db.prepare(`
      INSERT INTO tool_calls (session_id, tool_name, input_summary, output_summary, is_error, timestamp, uuid)
      VALUES (@session_id, @tool_name, @input_summary, @output_summary, @is_error, @timestamp, @uuid)
    `);

    this._stmts.getSessionMtime = db.prepare(
      'SELECT file_mtime FROM sessions WHERE session_id = ?'
    );

    this._stmts.deleteSession = db.prepare(
      'DELETE FROM sessions WHERE session_id = ?'
    );

    this._stmts.getSession = db.prepare(
      'SELECT * FROM sessions WHERE session_id = ?'
    );

    this._stmts.getMessages = db.prepare(
      'SELECT * FROM messages WHERE session_id = ? ORDER BY rowid ASC'
    );

    this._stmts.getToolCalls = db.prepare(
      'SELECT * FROM tool_calls WHERE session_id = ? ORDER BY rowid ASC'
    );

    this._stmts.sessionCount = db.prepare('SELECT COUNT(*) as cnt FROM sessions');
    this._stmts.messageCount = db.prepare('SELECT COUNT(*) as cnt FROM messages');
    this._stmts.toolCallCount = db.prepare('SELECT COUNT(*) as cnt FROM tool_calls');
  }

  // ---------------------------------------------------------------------------
  // Write Operations
  // ---------------------------------------------------------------------------

  insertSession(data) {
    const insert = this._db.transaction(() => {
      // Delete existing if re-indexing
      this._stmts.deleteSession.run(data.sessionId);

      this._stmts.insertSession.run({
        session_id: data.sessionId,
        project_path: data.projectPath || null,
        project_slug: data.projectSlug || null,
        cwd: data.cwd || null,
        title: data.title || null,
        slug: data.slug || null,
        model: data.model || null,
        version: data.version || null,
        message_count: data.messages.length,
        tool_call_count: data.toolCalls.length,
        files_touched: JSON.stringify(data.filesTouched || []),
        created_at: data.createdAt || null,
        updated_at: data.updatedAt || null,
        file_path: data.filePath,
        file_mtime: data.fileMtime,
        indexed_at: new Date().toISOString(),
      });

      for (const msg of data.messages) {
        this._stmts.insertMessage.run({
          session_id: data.sessionId,
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp || null,
          model: msg.model || null,
          uuid: msg.uuid || null,
        });
      }

      for (const tc of data.toolCalls) {
        this._stmts.insertToolCall.run({
          session_id: data.sessionId,
          tool_name: tc.toolName,
          input_summary: tc.inputSummary || null,
          output_summary: tc.outputSummary || null,
          is_error: tc.isError ? 1 : 0,
          timestamp: tc.timestamp || null,
          uuid: tc.uuid || null,
        });
      }
    });

    insert();
  }

  getSessionMtime(sessionId) {
    const row = this._stmts.getSessionMtime.get(sessionId);
    return row ? row.file_mtime : null;
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  sanitizeFTSQuery(query) {
    const cleaned = query.replace(/[^\w\s]/g, ' ').trim();
    if (!cleaned) return null;
    const terms = cleaned.split(/\s+/).filter(Boolean);
    if (terms.length === 0) return null;
    return terms.map(t => `"${t}"`).join(' ');
  }

  searchMessages(query, options = {}) {
    const sanitized = this.sanitizeFTSQuery(query);
    if (!sanitized) return { results: [], total: 0 };

    const limit = options.limit || 20;
    const offset = options.offset || 0;

    let where = '';
    const params = [sanitized];

    if (options.project) {
      where += ' AND s.project_path LIKE ?';
      params.push(`%${options.project}%`);
    }
    if (options.dateFrom) {
      where += ' AND s.created_at >= ?';
      params.push(options.dateFrom);
    }
    if (options.dateTo) {
      where += ' AND s.created_at <= ?';
      params.push(options.dateTo + 'T23:59:59.999Z');
    }

    // Search messages via FTS5
    const msgSql = `
      SELECT
        m.session_id,
        m.role,
        snippet(messages_fts, 0, '>>>', '<<<', '...', 40) as snippet
      FROM messages_fts
      JOIN messages m ON m.rowid = messages_fts.rowid
      JOIN sessions s ON s.session_id = m.session_id
      WHERE messages_fts MATCH ?${where}
      ORDER BY messages_fts.rank
    `;

    let msgRows;
    try {
      msgRows = this._db.prepare(msgSql).all(...params);
    } catch (_) {
      msgRows = [];
    }

    // Search session titles
    const titleSql = `
      SELECT
        s.session_id,
        snippet(sessions_fts, 0, '>>>', '<<<', '...', 40) as snippet
      FROM sessions_fts
      JOIN sessions s ON s.id = sessions_fts.rowid
      WHERE sessions_fts MATCH ?
      ORDER BY sessions_fts.rank
    `;

    let titleRows;
    try {
      titleRows = this._db.prepare(titleSql).all(sanitized);
    } catch (_) {
      titleRows = [];
    }

    // Group by session
    const sessionMap = new Map();

    for (const row of msgRows) {
      if (!sessionMap.has(row.session_id)) {
        sessionMap.set(row.session_id, { snippets: [], matchCount: 0 });
      }
      const entry = sessionMap.get(row.session_id);
      entry.snippets.push({ text: row.snippet, role: row.role });
      entry.matchCount++;
    }

    for (const row of titleRows) {
      if (!sessionMap.has(row.session_id)) {
        sessionMap.set(row.session_id, { snippets: [], matchCount: 0 });
      }
      const entry = sessionMap.get(row.session_id);
      entry.snippets.push({ text: row.snippet, role: 'title' });
      entry.matchCount++;
    }

    const sorted = Array.from(sessionMap.entries())
      .sort((a, b) => b[1].matchCount - a[1].matchCount);

    const total = sorted.length;
    const paged = sorted.slice(offset, offset + limit);

    const results = [];
    for (const [sessionId, data] of paged) {
      const session = this._stmts.getSession.get(sessionId);
      if (!session) continue;
      results.push({
        session_id: session.session_id,
        title: session.title,
        project_path: session.project_path,
        model: session.model,
        created_at: session.created_at,
        message_count: session.message_count,
        tool_call_count: session.tool_call_count,
        match_count: data.matchCount,
        snippets: data.snippets.slice(0, 5),
      });
    }

    return { results, total };
  }

  searchToolCalls(query, options = {}) {
    const sanitized = this.sanitizeFTSQuery(query);
    if (!sanitized) return { results: [], total: 0 };

    const limit = options.limit || 20;
    const offset = options.offset || 0;

    let where = '';
    const params = [sanitized];

    if (options.toolName) {
      where += ' AND tc.tool_name = ?';
      params.push(options.toolName);
    }
    if (options.project) {
      where += ' AND s.project_path LIKE ?';
      params.push(`%${options.project}%`);
    }

    const sql = `
      SELECT
        tc.session_id,
        tc.tool_name,
        tc.is_error,
        tc.timestamp,
        snippet(tool_calls_fts, 0, '>>>', '<<<', '...', 40) as input_snippet,
        snippet(tool_calls_fts, 1, '>>>', '<<<', '...', 40) as output_snippet
      FROM tool_calls_fts
      JOIN tool_calls tc ON tc.rowid = tool_calls_fts.rowid
      JOIN sessions s ON s.session_id = tc.session_id
      WHERE tool_calls_fts MATCH ?${where}
      ORDER BY tool_calls_fts.rank
      LIMIT ? OFFSET ?
    `;

    params.push(limit, offset);

    let rows;
    try {
      rows = this._db.prepare(sql).all(...params);
    } catch (_) {
      rows = [];
    }

    // Enrich with session metadata
    const results = rows.map(row => {
      const session = this._stmts.getSession.get(row.session_id);
      return {
        session_id: row.session_id,
        session_title: session ? session.title : null,
        project_path: session ? session.project_path : null,
        tool_name: row.tool_name,
        input_snippet: row.input_snippet,
        output_snippet: row.output_snippet,
        is_error: row.is_error === 1,
        timestamp: row.timestamp,
      };
    });

    return { results, total: results.length };
  }

  // ---------------------------------------------------------------------------
  // Read Operations
  // ---------------------------------------------------------------------------

  getSession(sessionId) {
    const session = this._stmts.getSession.get(sessionId);
    if (!session) return null;

    const messages = this._stmts.getMessages.all(sessionId);
    const toolCalls = this._stmts.getToolCalls.all(sessionId);

    return {
      ...session,
      files_touched: this._parseJSON(session.files_touched),
      messages,
      tool_calls: toolCalls,
    };
  }

  getSessionSummary(sessionId) {
    const session = this._stmts.getSession.get(sessionId);
    if (!session) return null;

    // Get first user message as summary
    const firstMsg = this._db.prepare(
      "SELECT content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY rowid ASC LIMIT 1"
    ).get(sessionId);

    // Tool usage breakdown
    const toolStats = this._db.prepare(
      'SELECT tool_name, COUNT(*) as count FROM tool_calls WHERE session_id = ? GROUP BY tool_name ORDER BY count DESC'
    ).all(sessionId);

    return {
      session_id: session.session_id,
      title: session.title,
      project_path: session.project_path,
      cwd: session.cwd,
      model: session.model,
      version: session.version,
      slug: session.slug,
      message_count: session.message_count,
      tool_call_count: session.tool_call_count,
      files_touched: this._parseJSON(session.files_touched),
      created_at: session.created_at,
      updated_at: session.updated_at,
      first_message: firstMsg ? firstMsg.content.slice(0, 500) : null,
      tool_stats: Object.fromEntries(toolStats.map(r => [r.tool_name, r.count])),
    };
  }

  filterByProject(projectPath, options = {}) {
    const limit = options.limit || 30;
    const offset = options.offset || 0;
    const sort = options.sort || 'newest';

    const orderBy = {
      newest: 'created_at DESC',
      oldest: 'created_at ASC',
      most_messages: 'message_count DESC',
      most_tools: 'tool_call_count DESC',
    }[sort] || 'created_at DESC';

    return this._db.prepare(`
      SELECT session_id, title, project_path, model, created_at, message_count, tool_call_count, slug
      FROM sessions
      WHERE project_path LIKE ?
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `).all(`%${projectPath}%`, limit, offset);
  }

  filterByDate(dateFrom, dateTo, options = {}) {
    const limit = options.limit || 30;
    const offset = options.offset || 0;

    let where = 'created_at >= ? AND created_at <= ?';
    const params = [dateFrom, dateTo + 'T23:59:59.999Z'];

    if (options.project) {
      where += ' AND project_path LIKE ?';
      params.push(`%${options.project}%`);
    }

    params.push(limit, offset);

    return this._db.prepare(`
      SELECT session_id, title, project_path, model, created_at, message_count, tool_call_count
      FROM sessions
      WHERE ${where}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params);
  }

  listProjects(options = {}) {
    const limit = options.limit || 100;
    const sort = options.sort || 'last_active';

    const orderBy = {
      name: 'project_path ASC',
      session_count: 'session_count DESC',
      last_active: 'last_active DESC',
    }[sort] || 'last_active DESC';

    return this._db.prepare(`
      SELECT
        project_path,
        project_slug,
        COUNT(*) as session_count,
        SUM(message_count) as total_messages,
        SUM(tool_call_count) as total_tool_calls,
        MIN(created_at) as first_session,
        MAX(created_at) as last_active
      FROM sessions
      WHERE project_path IS NOT NULL
      GROUP BY project_path
      ORDER BY ${orderBy}
      LIMIT ?
    `).all(limit);
  }

  getStats() {
    const sessions = this._stmts.sessionCount.get().cnt;
    const messages = this._stmts.messageCount.get().cnt;
    const toolCalls = this._stmts.toolCallCount.get().cnt;

    const dateRange = this._db.prepare(
      'SELECT MIN(created_at) as earliest, MAX(created_at) as latest FROM sessions'
    ).get();

    const topTools = this._db.prepare(
      'SELECT tool_name, COUNT(*) as count FROM tool_calls GROUP BY tool_name ORDER BY count DESC LIMIT 10'
    ).all();

    const projectCount = this._db.prepare(
      'SELECT COUNT(DISTINCT project_path) as cnt FROM sessions WHERE project_path IS NOT NULL'
    ).get().cnt;

    let dbSizeMb = 0;
    try {
      const pageCount = this._db.pragma('page_count', { simple: true });
      const pageSize = this._db.pragma('page_size', { simple: true });
      dbSizeMb = Math.round((pageCount * pageSize) / 1024 / 1024 * 10) / 10;
    } catch (_) {}

    return {
      total_sessions: sessions,
      total_messages: messages,
      total_tool_calls: toolCalls,
      total_projects: projectCount,
      date_range: {
        earliest: dateRange.earliest,
        latest: dateRange.latest,
      },
      top_tools: Object.fromEntries(topTools.map(r => [r.tool_name, r.count])),
      db_size_mb: dbSizeMb,
    };
  }

  searchErrors(options = {}) {
    const limit = options.limit || 20;
    const offset = options.offset || 0;

    let where = 'tc.is_error = 1';
    const params = [];

    if (options.query) {
      const sanitized = this.sanitizeFTSQuery(options.query);
      if (sanitized) {
        // Use FTS for query, filter by is_error after
        const sql = `
          SELECT
            tc.session_id, tc.tool_name, tc.input_summary, tc.output_summary, tc.timestamp,
            s.title as session_title, s.project_path
          FROM tool_calls_fts
          JOIN tool_calls tc ON tc.rowid = tool_calls_fts.rowid
          JOIN sessions s ON s.session_id = tc.session_id
          WHERE tool_calls_fts MATCH ? AND tc.is_error = 1
          ORDER BY tool_calls_fts.rank
          LIMIT ? OFFSET ?
        `;
        try {
          return this._db.prepare(sql).all(sanitized, limit, offset);
        } catch (_) {
          return [];
        }
      }
    }

    if (options.toolName) {
      where += ' AND tc.tool_name = ?';
      params.push(options.toolName);
    }
    if (options.project) {
      where += ' AND s.project_path LIKE ?';
      params.push(`%${options.project}%`);
    }

    params.push(limit, offset);

    return this._db.prepare(`
      SELECT
        tc.session_id, tc.tool_name, tc.input_summary, tc.output_summary, tc.timestamp,
        s.title as session_title, s.project_path
      FROM tool_calls tc
      JOIN sessions s ON s.session_id = tc.session_id
      WHERE ${where}
      ORDER BY tc.timestamp DESC
      LIMIT ? OFFSET ?
    `).all(...params);
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  _parseJSON(str) {
    if (!str) return [];
    try { return JSON.parse(str); } catch (_) { return []; }
  }

  close() {
    this._db.close();
  }
}

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const OUTPUT_TRUNCATE = 500;
const TITLE_TRUNCATE = 120;

export class SessionIndexer {
  constructor(db, options = {}) {
    this._db = db;
    this._claudeDir = options.claudeDir || path.join(os.homedir(), '.claude');
    this._skipSubagents = options.skipSubagents !== false;
  }

  // ---------------------------------------------------------------------------
  // Public
  // ---------------------------------------------------------------------------

  indexAll() {
    const start = Date.now();
    const projectsDir = path.join(this._claudeDir, 'projects');

    if (!fs.existsSync(projectsDir)) {
      return { indexed: 0, skipped: 0, errors: 0, durationMs: Date.now() - start };
    }

    const files = this._findJsonlFiles(projectsDir);
    let indexed = 0;
    let skipped = 0;
    let errors = 0;

    for (const filePath of files) {
      try {
        const sessionId = path.basename(filePath, '.jsonl');
        if (!this._needsReindex(sessionId, filePath)) {
          skipped++;
          continue;
        }

        const data = this._parseSession(filePath);
        if (!data || data.messages.length === 0) {
          skipped++;
          continue;
        }

        this._db.insertSession(data);
        indexed++;

        if (indexed % 500 === 0) {
          process.stderr.write(`[claude-lens] Indexed ${indexed} sessions...\n`);
        }
      } catch (err) {
        errors++;
        if (errors <= 5) {
          process.stderr.write(`[claude-lens] Error indexing ${path.basename(filePath)}: ${err.message}\n`);
        }
      }
    }

    const duration = Date.now() - start;
    process.stderr.write(
      `[claude-lens] Index complete: ${indexed} indexed, ${skipped} skipped, ${errors} errors (${duration}ms)\n`
    );

    return { indexed, skipped, errors, durationMs: duration };
  }

  // ---------------------------------------------------------------------------
  // File Discovery
  // ---------------------------------------------------------------------------

  _findJsonlFiles(projectsDir) {
    const files = [];
    this._walkDir(projectsDir, (filePath) => {
      if (!filePath.endsWith('.jsonl')) return;
      if (this._skipSubagents && filePath.includes('/subagents/')) return;
      files.push(filePath);
    });
    return files;
  }

  _walkDir(dirPath, callback) {
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (_) {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        this._walkDir(fullPath, callback);
      } else if (entry.isFile()) {
        callback(fullPath);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Incremental Check
  // ---------------------------------------------------------------------------

  _needsReindex(sessionId, filePath) {
    const stored = this._db.getSessionMtime(sessionId);
    if (stored === null) return true;

    try {
      const stat = fs.statSync(filePath);
      return stat.mtimeMs !== stored;
    } catch (_) {
      return true;
    }
  }

  // ---------------------------------------------------------------------------
  // JSONL Parser
  // ---------------------------------------------------------------------------

  _parseSession(filePath) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const lines = raw.split('\n').filter(l => l.trim());

    let sessionId = path.basename(filePath, '.jsonl');
    let cwd = '';
    let version = '';
    let model = '';
    let slug = '';
    let firstTimestamp = '';
    let lastTimestamp = '';

    const messages = [];
    const toolCalls = [];
    const filesTouched = new Set();

    // We need to track assistant lines to pair tool_use with tool_result
    let pendingToolUses = new Map(); // tool_use_id -> {toolName, inputSummary, timestamp, uuid}

    for (const line of lines) {
      let obj;
      try {
        obj = JSON.parse(line);
      } catch (_) {
        continue;
      }

      if (!obj.type) continue;

      // Extract session metadata from first occurrence
      if (!cwd && obj.cwd) cwd = obj.cwd;
      if (!version && obj.version) version = obj.version;
      if (!slug && obj.slug) slug = obj.slug;
      if (obj.sessionId) sessionId = obj.sessionId;

      const timestamp = obj.timestamp || '';
      if (timestamp) {
        if (!firstTimestamp) firstTimestamp = timestamp;
        lastTimestamp = timestamp;
      }

      // User messages
      if (obj.type === 'user' && obj.message) {
        const content = this._extractTextContent(obj.message.content);
        if (content) {
          messages.push({
            role: 'user',
            content,
            timestamp,
            model: null,
            uuid: obj.uuid || null,
          });
        }

        // Check for tool_result parts in user message content (they arrive here)
        if (Array.isArray(obj.message.content)) {
          for (const part of obj.message.content) {
            if (part && part.type === 'tool_result' && part.tool_use_id) {
              const pending = pendingToolUses.get(part.tool_use_id);
              if (pending) {
                const outputText = typeof part.content === 'string'
                  ? part.content
                  : (Array.isArray(part.content)
                    ? part.content.map(p => typeof p === 'string' ? p : (p.text || '')).join('\n')
                    : '');

                pending.outputSummary = outputText.slice(0, OUTPUT_TRUNCATE);
                pending.isError = !!part.is_error;
                toolCalls.push(pending);
                pendingToolUses.delete(part.tool_use_id);
              }
            }
          }
        }
      }

      // Assistant messages
      if (obj.type === 'assistant' && obj.message) {
        const msgModel = obj.message.model || '';
        if (!model && msgModel) model = msgModel;

        const content = this._extractTextContent(obj.message.content);
        if (content) {
          messages.push({
            role: 'assistant',
            content,
            timestamp,
            model: msgModel || null,
            uuid: obj.uuid || null,
          });
        }

        // Extract tool_use parts
        if (Array.isArray(obj.message.content)) {
          for (const part of obj.message.content) {
            if (part && part.type === 'tool_use') {
              const inputSummary = this._summarizeInput(part);

              // Track files touched
              this._extractFilePaths(part, filesTouched);

              pendingToolUses.set(part.id, {
                toolName: part.name || 'unknown',
                inputSummary,
                outputSummary: '',
                isError: false,
                timestamp,
                uuid: obj.uuid || null,
              });
            }
          }
        }
      }
    }

    // Flush any pending tool uses without results
    for (const [, pending] of pendingToolUses) {
      toolCalls.push(pending);
    }

    if (messages.length === 0) return null;

    // Title from first user message
    const firstUser = messages.find(m => m.role === 'user');
    const title = firstUser
      ? firstUser.content.slice(0, TITLE_TRUNCATE).replace(/\n/g, ' ').trim()
      : path.basename(cwd || path.dirname(filePath));

    // Project path from directory structure
    const { projectPath, projectSlug } = this._extractProject(filePath);

    const stat = fs.statSync(filePath);

    return {
      sessionId,
      filePath,
      fileMtime: stat.mtimeMs,
      projectPath,
      projectSlug,
      cwd,
      title,
      slug,
      model,
      version,
      createdAt: firstTimestamp || null,
      updatedAt: lastTimestamp || firstTimestamp || null,
      messages,
      toolCalls,
      filesTouched: Array.from(filesTouched),
    };
  }

  // ---------------------------------------------------------------------------
  // Content Extraction
  // ---------------------------------------------------------------------------

  _extractTextContent(content) {
    if (!content) return '';

    if (typeof content === 'string') return content;

    if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (typeof part === 'string') {
          parts.push(part);
        } else if (part && part.type === 'text' && part.text) {
          parts.push(part.text);
        }
        // Skip thinking, tool_use, tool_result blocks
      }
      return parts.join('\n');
    }

    return '';
  }

  // ---------------------------------------------------------------------------
  // Tool Call Summarization
  // ---------------------------------------------------------------------------

  _summarizeInput(part) {
    const { name, input } = part;
    if (!input) return name || '';

    switch (name) {
      case 'Bash':
        return input.command || '';
      case 'Read':
        return `Read ${input.file_path || ''}`;
      case 'Edit':
        return `Edit ${input.file_path || ''}: "${(input.old_string || '').slice(0, 80)}" -> "${(input.new_string || '').slice(0, 80)}"`;
      case 'Write':
        return `Write ${input.file_path || ''} (${(input.content || '').length} chars)`;
      case 'Grep':
        return `Grep "${input.pattern || ''}" in ${input.path || 'cwd'}`;
      case 'Glob':
        return `Glob "${input.pattern || ''}" in ${input.path || 'cwd'}`;
      case 'Agent':
        return `Agent: ${(input.prompt || input.description || '').slice(0, 200)}`;
      case 'WebSearch':
        return `WebSearch: ${input.query || ''}`;
      case 'WebFetch':
        return `WebFetch: ${input.url || ''}`;
      case 'TaskCreate':
        return `TaskCreate: ${input.subject || ''}`;
      case 'TaskUpdate':
        return `TaskUpdate #${input.taskId || ''}: ${input.status || ''}`;
      default:
        return `${name}: ${JSON.stringify(input).slice(0, 200)}`;
    }
  }

  _extractFilePaths(part, set) {
    if (!part.input) return;

    const fp = part.input.file_path;
    if (fp && typeof fp === 'string') {
      set.add(fp);
    }

    if (part.name === 'Glob' || part.name === 'Grep') {
      const p = part.input.path;
      if (p && typeof p === 'string') set.add(p);
    }
  }

  // ---------------------------------------------------------------------------
  // Project Extraction
  // ---------------------------------------------------------------------------

  _extractProject(filePath) {
    // Path: ~/.claude/projects/<project-slug>/<session-id>.jsonl
    // The slug is the dir name under projects/
    const parts = filePath.split('/projects/');
    if (parts.length < 2) return { projectPath: null, projectSlug: null };

    const afterProjects = parts[1];
    const projectSlug = afterProjects.split('/')[0];

    // Convert slug to readable path: -home-user-Desktop-project -> /home/user/Desktop/project
    // This is lossy (hyphens in dir names), so we also store the raw slug
    const projectPath = '/' + projectSlug.replace(/^-/, '').replace(/-/g, '/');

    return { projectPath, projectSlug };
  }
}

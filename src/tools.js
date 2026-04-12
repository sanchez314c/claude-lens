import { z } from 'zod';

export function registerTools(server, db) {

  // ─── search_sessions ────────────────────────────────────────────────
  server.tool(
    'search_sessions',
    'Full-text search across all past Claude Code session messages. Finds conversations where specific topics were discussed, decisions made, or problems solved. Returns matching sessions with highlighted snippets.',
    {
      query: z.string().describe('Search terms (ANDed together)'),
      limit: z.number().int().min(1).max(100).default(20).optional().describe('Max results'),
      offset: z.number().int().min(0).default(0).optional().describe('Pagination offset'),
      project: z.string().optional().describe('Filter to a specific project path (partial match)'),
      date_from: z.string().optional().describe('ISO date (e.g. 2026-04-01), filter sessions after this date'),
      date_to: z.string().optional().describe('ISO date (e.g. 2026-04-11), filter sessions before this date'),
    },
    async (args) => {
      const result = db.searchMessages(args.query, {
        limit: args.limit,
        offset: args.offset,
        project: args.project,
        dateFrom: args.date_from,
        dateTo: args.date_to,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
  );

  // ─── search_tool_calls ──────────────────────────────────────────────
  server.tool(
    'search_tool_calls',
    'Search across all tool invocations (Bash commands, file reads/edits, grep searches, etc.) from past sessions. Find what commands were run, what files were edited, what patterns were searched.',
    {
      query: z.string().describe('Search terms to match against tool inputs and outputs'),
      tool_name: z.string().optional().describe('Filter by tool: Bash, Read, Edit, Write, Grep, Glob, Agent, etc.'),
      limit: z.number().int().min(1).max(100).default(20).optional(),
      offset: z.number().int().min(0).default(0).optional(),
      project: z.string().optional().describe('Filter to a specific project path'),
    },
    async (args) => {
      const result = db.searchToolCalls(args.query, {
        toolName: args.tool_name,
        limit: args.limit,
        offset: args.offset,
        project: args.project,
      });
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
  );

  // ─── get_session ────────────────────────────────────────────────────
  server.tool(
    'get_session',
    'Retrieve the complete conversation transcript for a specific session, including all messages and tool calls. Use a session_id from search results to examine the full context.',
    {
      session_id: z.string().describe('The session UUID to retrieve'),
      include_tool_calls: z.boolean().default(true).optional().describe('Include tool call details'),
      message_limit: z.number().int().min(1).max(500).default(100).optional().describe('Max messages to return'),
    },
    async (args) => {
      const session = db.getSession(args.session_id);
      if (!session) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: 'Session not found' }) }] };
      }

      // Apply message limit
      if (args.message_limit && session.messages.length > args.message_limit) {
        session.messages = session.messages.slice(0, args.message_limit);
        session._truncated = true;
      }

      // Optionally strip tool calls
      if (args.include_tool_calls === false) {
        delete session.tool_calls;
      }

      return { content: [{ type: 'text', text: JSON.stringify(session, null, 2) }] };
    }
  );

  // ─── get_session_summary ────────────────────────────────────────────
  server.tool(
    'get_session_summary',
    'Get a concise summary of a session: title, timestamps, project, model, tool usage breakdown, and files touched. Faster than loading the full transcript when you just need the overview.',
    {
      session_id: z.string().describe('The session UUID to summarize'),
    },
    async (args) => {
      const summary = db.getSessionSummary(args.session_id);
      if (!summary) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: 'Session not found' }) }] };
      }
      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
    }
  );

  // ─── filter_by_project ──────────────────────────────────────────────
  server.tool(
    'filter_by_project',
    'List all sessions for a specific project. Find what work was done on a particular codebase.',
    {
      project: z.string().describe('Project path or slug to filter by (partial match supported)'),
      limit: z.number().int().min(1).max(100).default(30).optional(),
      offset: z.number().int().min(0).default(0).optional(),
      sort: z.enum(['newest', 'oldest', 'most_messages', 'most_tools']).default('newest').optional(),
    },
    async (args) => {
      const results = db.filterByProject(args.project, {
        limit: args.limit,
        offset: args.offset,
        sort: args.sort,
      });
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }
  );

  // ─── filter_by_date ─────────────────────────────────────────────────
  server.tool(
    'filter_by_date',
    'List sessions within a date range. Find what was worked on last week, this month, or a specific day.',
    {
      date_from: z.string().describe('Start date (ISO format, e.g. 2026-04-01)'),
      date_to: z.string().describe('End date (ISO format, e.g. 2026-04-11)'),
      limit: z.number().int().min(1).max(100).default(30).optional(),
      offset: z.number().int().min(0).default(0).optional(),
      project: z.string().optional().describe('Optional project filter'),
    },
    async (args) => {
      const results = db.filterByDate(args.date_from, args.date_to, {
        limit: args.limit,
        offset: args.offset,
        project: args.project,
      });
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }
  );

  // ─── list_projects ──────────────────────────────────────────────────
  server.tool(
    'list_projects',
    'List all projects that have indexed sessions, with session counts and last active dates. Overview of the full history.',
    {
      sort: z.enum(['name', 'session_count', 'last_active']).default('last_active').optional(),
      limit: z.number().int().min(1).max(500).default(100).optional(),
    },
    async (args) => {
      const results = db.listProjects({
        sort: args.sort,
        limit: args.limit,
      });
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }
  );

  // ─── get_stats ──────────────────────────────────────────────────────
  server.tool(
    'get_stats',
    'Get overall index statistics: total sessions, messages, tool calls, top tools used, date range, project count, database size.',
    {},
    async () => {
      const stats = db.getStats();
      return { content: [{ type: 'text', text: JSON.stringify(stats, null, 2) }] };
    }
  );

  // ─── search_errors ──────────────────────────────────────────────────
  server.tool(
    'search_errors',
    'Find tool calls that resulted in errors across past sessions. Useful for finding how specific error types were previously diagnosed and resolved.',
    {
      query: z.string().optional().describe('Search terms to match in error outputs. Omit to list recent errors.'),
      tool_name: z.string().optional().describe('Filter by tool name'),
      limit: z.number().int().min(1).max(100).default(20).optional(),
      offset: z.number().int().min(0).default(0).optional(),
      project: z.string().optional().describe('Filter to a specific project'),
    },
    async (args) => {
      const results = db.searchErrors({
        query: args.query,
        toolName: args.tool_name,
        limit: args.limit,
        offset: args.offset,
        project: args.project,
      });
      return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
    }
  );
}

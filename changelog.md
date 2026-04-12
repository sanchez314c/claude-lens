# claude-lens Changelog

## v1.0.0 - 2026-04-12

### Initial Release
- MCP server with StdioServerTransport for Claude Code integration
- SQLite + FTS5 full-text search across all Claude Code session history
- JSONL parser handling 7 line types (user, assistant, system, attachment, permission-mode, file-history-snapshot, queue-operation)
- Tool call extraction from assistant messages (Bash, Read, Edit, Write, Grep, Glob, Agent, etc.)
- Per-tool input summarization for human-readable search results
- Incremental indexing via file mtime tracking
- 3 content tables: sessions, messages, tool_calls
- 3 FTS5 virtual tables with auto-sync triggers
- 9 MCP tools: search_sessions, search_tool_calls, get_session, get_session_summary, filter_by_project, filter_by_date, list_projects, get_stats, search_errors
- install.sh for automated setup and MCP registration
- Tests using node:test

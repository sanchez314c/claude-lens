# claude-lens

MCP server giving Claude Code searchable memory across all past sessions.

## Architecture
- SQLite + FTS5 for instant full-text search
- Indexes 12,000+ session JSONL files from ~/.claude/projects/
- Incremental indexing via file mtime tracking
- 9 search/query tools exposed via MCP stdio transport

## Dev
- Plain JavaScript ESM (type: "module"), no TypeScript, no build step
- Dependencies: @modelcontextprotocol/sdk, better-sqlite3
- Tests: `npm test` (node --test)

## Key files
- src/index.js — MCP server entry point + startup indexing
- src/database.js — SQLite schema, FTS5, prepared statements, query methods
- src/indexer.js — JSONL parser, tool call extraction, incremental index
- src/tools.js — 9 MCP tool definitions with zod schemas

## DB location
~/.claude-lens/claude-lens.db (WAL mode, better-sqlite3 synchronous)

## Constraints
- No embeddings v1 (FTS5 handles 90% of queries)
- Tool output truncated to 500 chars
- Index on MCP server startup only
- Subagent sessions skipped
- Logs go to stderr (stdout reserved for MCP protocol)

#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { ClaudeLensDB } from './database.js';
import { SessionIndexer } from './indexer.js';
import { registerTools } from './tools.js';

const DB_DIR = path.join(os.homedir(), '.claude-lens');
const DB_PATH = path.join(DB_DIR, 'claude-lens.db');

async function main() {
  // Ensure data directory exists
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  // Initialize database
  process.stderr.write('[claude-lens] Initializing database...\n');
  const db = new ClaudeLensDB(DB_PATH);

  // Run incremental indexing
  process.stderr.write('[claude-lens] Indexing sessions...\n');
  const indexer = new SessionIndexer(db);
  try {
    indexer.indexAll();
  } catch (err) {
    process.stderr.write(`[claude-lens] Indexing failed (server will start with existing data): ${err.message}\n`);
  }

  // Create MCP server
  const server = new McpServer({
    name: 'claude-lens',
    version: '1.0.0',
  });

  // Register all tools
  registerTools(server, db);

  // Connect via stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.stderr.write('[claude-lens] MCP server running on stdio\n');

  // Graceful shutdown
  const shutdown = () => {
    process.stderr.write('[claude-lens] Shutting down...\n');
    try { db.close(); } catch (_) {}
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  process.stderr.write(`[claude-lens] Fatal error: ${err.message}\n${err.stack}\n`);
  process.exit(1);
});

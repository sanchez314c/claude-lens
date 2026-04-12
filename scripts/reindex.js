#!/usr/bin/env node

import path from 'node:path';
import os from 'node:os';
import { ClaudeLensDB } from '../src/database.js';
import { SessionIndexer } from '../src/indexer.js';

const dbPath = path.join(os.homedir(), '.claude-lens', 'claude-lens.db');
console.log('[claude-lens] Force re-indexing all sessions...');
console.log('[claude-lens] DB:', dbPath);

const db = new ClaudeLensDB(dbPath);

// Drop all data
db._db.exec('DELETE FROM sessions');
console.log('[claude-lens] Cleared existing data');

const indexer = new SessionIndexer(db);
const result = indexer.indexAll();

console.log(`[claude-lens] Complete: ${result.indexed} indexed, ${result.errors} errors, ${result.durationMs}ms`);
db.close();

#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DB_DIR="$HOME/.claude-lens"
SETTINGS="$HOME/.claude/settings.json"

echo "[claude-lens] Installing..."

# Create DB directory
mkdir -p "$DB_DIR"

# Install dependencies
cd "$REPO_DIR"
npm install --production

# Register as MCP server in Claude Code settings.json
if [ -f "$SETTINGS" ]; then
  node -e "
    const fs = require('fs');
    const settings = JSON.parse(fs.readFileSync('$SETTINGS', 'utf8'));
    if (!settings.mcpServers) settings.mcpServers = {};
    settings.mcpServers['claude-lens'] = {
      command: 'node',
      args: ['$REPO_DIR/src/index.js']
    };
    fs.writeFileSync('$SETTINGS', JSON.stringify(settings, null, 2) + '\n');
    console.log('[claude-lens] Registered in ' + '$SETTINGS');
  "
else
  echo "[claude-lens] WARNING: $SETTINGS not found."
  echo "[claude-lens] Add manually to settings.json:"
  echo "  \"mcpServers\": { \"claude-lens\": { \"command\": \"node\", \"args\": [\"$REPO_DIR/src/index.js\"] } }"
fi

echo "[claude-lens] Done. Restart Claude Code to activate."
echo "[claude-lens] First startup will index all sessions (may take 1-3 minutes)."

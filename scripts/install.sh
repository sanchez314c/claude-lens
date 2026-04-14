#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DB_DIR="$HOME/.claude-lens"

echo "[claude-lens] Installing..."

# Create DB directory
mkdir -p "$DB_DIR"

# Install dependencies
cd "$REPO_DIR"
npm install --omit=dev

# Register MCP server via Claude Code CLI
if command -v claude &> /dev/null; then
  # Remove existing registration if present (idempotent)
  claude mcp remove claude-lens 2>/dev/null || true

  # Register at user scope so it's available in all projects
  claude mcp add -s user claude-lens -- node "$REPO_DIR/src/index.js"

  echo "[claude-lens] Registered with Claude Code"
else
  echo "[claude-lens] ERROR: 'claude' CLI not found in PATH."
  echo "[claude-lens] Install Claude Code first, then run this script again."
  echo "[claude-lens] Or register manually:"
  echo "  claude mcp add -s user claude-lens -- node $REPO_DIR/src/index.js"
  exit 1
fi

echo "[claude-lens] Done. Restart Claude Code to activate."
echo "[claude-lens] First startup will index all sessions (~40s for 10K sessions)."

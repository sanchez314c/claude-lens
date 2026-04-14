#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
INSTALL_DIR="$HOME/.claude/mods/claude-lens"
DB_DIR="$HOME/.claude-lens"

echo "[claude-lens] Installing..."
echo "[claude-lens] Source:  $SOURCE_DIR"
echo "[claude-lens] Install: $INSTALL_DIR"

# Runtime data directory
mkdir -p "$DB_DIR"

# Sync source to mods install location, excluding dev artifacts
mkdir -p "$(dirname "$INSTALL_DIR")"
rsync -a --delete --delete-excluded \
  --exclude='node_modules' \
  --exclude='.git' \
  --exclude='test' \
  "$SOURCE_DIR/" "$INSTALL_DIR/"

# Install production dependencies in the runtime copy
cd "$INSTALL_DIR"
npm install --omit=dev --silent

# Register MCP server via Claude Code CLI (user scope)
if command -v claude &> /dev/null; then
  claude mcp remove claude-lens 2>/dev/null || true
  claude mcp add -s user claude-lens -- node "$INSTALL_DIR/src/index.js"
  echo "[claude-lens] Registered with Claude Code (user scope)"
else
  echo "[claude-lens] ERROR: 'claude' CLI not found in PATH."
  echo "[claude-lens] Install Claude Code first, then run this script again."
  echo "[claude-lens] Or register manually:"
  echo "  claude mcp add -s user claude-lens -- node $INSTALL_DIR/src/index.js"
  exit 1
fi

echo ""
echo "[claude-lens] Install complete."
echo "[claude-lens] Restart Claude Code to activate the tools."
echo "[claude-lens] First startup indexes all sessions (~40s for 10K sessions)."
echo "[claude-lens] Source repo: $SOURCE_DIR"
echo "[claude-lens] Runtime:     $INSTALL_DIR"
echo "[claude-lens] DB:          $DB_DIR/claude-lens.db"

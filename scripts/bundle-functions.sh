#!/usr/bin/env bash
# Bündelt jede Edge Function zu einer einzelnen JS-Datei (für Deploys ohne Supabase-CLI, z. B. per MCP/Dashboard).
set -euo pipefail
cd "$(dirname "$0")/../supabase/functions"
out="${1:-/tmp/deploy}"
mkdir -p "$out"
for f in tmdb recs signup; do
  npx -y esbuild@0.24 "$f/index.ts" --bundle --format=esm --platform=neutral --target=es2022 \
    --external:'npm:*' --legal-comments=none --minify-whitespace --minify-syntax --outfile="$out/$f.js" --log-level=warning
done
ls -l "$out"

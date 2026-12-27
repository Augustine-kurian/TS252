#!/bin/zsh
# Demo mode: fictional data in its own database. Never use for real customers.
cd "$(dirname "$0")"
export TS252_DB=data/ts252-demo.db TS252_DEMO=1 TS252_MEDIA=data/demo-media
if [ ! -f "$TS252_DB" ]; then
  for n in "$(command -v node)" "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"; do [ -x "$n" ] && { "$n" scripts/demo.mjs seed; break; }; done
fi
echo "DEMO selector: http://127.0.0.1:5173/demo"
exec ./start-preview.sh

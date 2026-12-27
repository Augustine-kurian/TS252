#!/bin/zsh
# Local preview without a system Node install. Uses the first working Node it finds.
cd "$(dirname "$0")"
for n in "$(command -v node)" "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"; do
  [ -x "$n" ] && "$n" -e "require('./node_modules/.pnpm/@rolldown+binding-darwin-arm64@1.3.4/node_modules/@rolldown/binding-darwin-arm64/rolldown-binding.darwin-arm64.node')" 2>/dev/null && NODE="$n" && break
done
[ -z "$NODE" ] && { echo "No working Node found. Install Node 20+ from nodejs.org, then run: npm install && npm run dev"; exit 1; }
echo "Open http://127.0.0.1:5173/  and  http://127.0.0.1:5173/home"
exec "$NODE" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173

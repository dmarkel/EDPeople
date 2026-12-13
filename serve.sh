#!/bin/sh
# Serve the project so the prototypes can load GLBs and ES modules.
# Usage: ./serve.sh [port]   then open http://localhost:<port>/prototypes/
cd "$(dirname "$0")"
PORT="${1:-8080}"
echo "Prototypes: http://localhost:$PORT/prototypes/"
# tools/serve.py = http.server + "Cache-Control: no-cache" (browsers always pick up updated files)
exec python3 tools/serve.py "$PORT"

#!/usr/bin/env bash
# Starts Cutdown for this computer and for family on the same Wi-Fi, in their phone's browser. No Expo or Node needed.
cd "$(dirname "$0")"
. ./env.sh
PORT="${PORT:-8000}"
. ./ready.sh
echo "Open http://localhost:$PORT on this computer. The QR code and code for your family are on that page."
echo "Keep this window open. Ctrl+C stops it."
CUTDOWN_PHONE=1 CUTDOWN_PORT="$PORT" exec .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port "$PORT" --log-level warning

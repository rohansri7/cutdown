#!/usr/bin/env bash
cd "$(dirname "$0")"
. ./env.sh
if ! .venv/bin/python -c "import sherpa_onnx, uvicorn" 2>/dev/null; then
  echo "Setup hasn't finished. Run this first: bash setup.sh"
  exit 1
fi
echo "Open http://localhost:${PORT:-8000}"
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8000}" --log-level warning

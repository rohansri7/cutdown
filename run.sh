#!/usr/bin/env bash
cd "$(dirname "$0")"
echo "Open http://localhost:${PORT:-8000}"
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "${PORT:-8000}" --log-level warning

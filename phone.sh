#!/usr/bin/env bash
# Starts Cutdown for this computer and for your phone on the same Wi-Fi.
cd "$(dirname "$0")"
. ./env.sh
PORT="${PORT:-8000}"
.venv/bin/python -c "import sherpa_onnx, uvicorn" 2>/dev/null || { echo "Setup hasn't finished. Run this first: bash setup.sh"; exit 1; }
node_ok() { "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit((a==22&&b>=13)||(a==24&&b>=3)||a>=26?0:1)' 2>/dev/null; }
if ! node_ok node; then
  # nvm and similar tools can put an older Node ahead of Homebrew's
  for d in ${CUTDOWN_NODE_DIRS:-/opt/homebrew/opt/node/bin /usr/local/opt/node/bin}; do
    if node_ok "$d/node"; then export PATH="$d:$PATH"; break; fi
  done
fi
if ! node_ok node; then
  echo "The phone app needs Node 22.13+, 24.3+ or 26+; you have $(node -v 2>/dev/null || echo none). On a Mac: brew install node"; exit 1
fi
if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
  echo "Something is already running on port $PORT. If it's Cutdown, stop it with Ctrl+C in its window, then try again."; exit 1
fi
if [ ! -d mobile/node_modules ] || [ mobile/package-lock.json -nt mobile/node_modules/.package-lock.json ]; then
  echo "Installing the phone app's packages (first time only)"
  (cd mobile && npm ci --no-audit --no-fund) || exit 1
fi
# Expo Go on an iPhone only opens projects from a computer signed in to the same Expo account.
if ! (cd mobile && npx expo whoami) >/dev/null 2>&1; then
  echo
  echo "Using an iPhone? Expo Go needs the same free Expo account on this computer and on the phone."
  echo "Create one at https://expo.dev/signup if you don't have it."
  read -r -p "Press Enter to sign in here, or type s and Enter to skip (Android doesn't need it): " answer || answer=s
  if [ "$answer" != "s" ]; then (cd mobile && npx expo login) || exit 1; fi
fi
CUTDOWN_PHONE=1 .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port "$PORT" --log-level warning &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
trap 'exit 130' INT TERM
CODE=""
for _ in $(seq 30); do
  kill -0 $SERVER 2>/dev/null || { echo "Cutdown couldn't start. The message above says why."; exit 1; }
  CODE="$(curl -s "http://127.0.0.1:$PORT/api/pair" | sed -n 's/.*"code":"\([0-9]*\)".*/\1/p')"
  [ -n "$CODE" ] && break
  sleep 1
done
echo
echo "  Phone code: $CODE   (also shown at http://localhost:$PORT)"
echo "  Scan the QR code below with your phone. Keep this window open. Ctrl+C stops everything."
echo
cd mobile && EXPO_PUBLIC_CUTDOWN_PORT="$PORT" npx expo start --lan

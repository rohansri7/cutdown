#!/usr/bin/env bash
# One-time setup: Python packages and the speech model (about 480 MB).
set -euo pipefail
cd "$(dirname "$0")"
. ./env.sh
command -v ffmpeg >/dev/null || { echo "Install ffmpeg first (Mac: brew install ffmpeg-full, Ubuntu: sudo apt install ffmpeg)"; exit 1; }
# Read the whole list before searching it: with pipefail, "ffmpeg | grep -q" fails when grep stops early.
filters="$(ffmpeg -hide_banner -filters 2>/dev/null || true)"
case "$filters" in
  *" ass "*) ;;
  *) echo "The ffmpeg at $(command -v ffmpeg) was built without libass, which captions need. On a Mac: brew install ffmpeg-full"; exit 1;;
esac
if ! .venv/bin/python -c "" 2>/dev/null; then
  py=""
  for p in /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
    if "$p" -c "import sys; sys.exit(sys.version_info < (3, 10))" 2>/dev/null; then py="$p"; break; fi
  done
  [ -n "$py" ] || { echo "Install Python 3.10 or newer first (Mac: brew install python)"; exit 1; }
  "$py" -m venv --clear .venv
fi
.venv/bin/python -m pip install -q -r requirements.txt
M=sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8
if [ ! -f "models/$M/tokens.txt" ]; then
  mkdir -p models
  echo "Downloading the speech model (about 480 MB)"
  curl -fL -o models/model.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$M.tar.bz2"
  tar xjf models/model.tar.bz2 -C models && rm models/model.tar.bz2
fi
echo "Ready. Start it with: bash run.sh"

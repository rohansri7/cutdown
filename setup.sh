#!/usr/bin/env bash
# One-time setup: Python packages and the speech model (about 480 MB).
set -euo pipefail
cd "$(dirname "$0")"
command -v ffmpeg >/dev/null || { echo "Install ffmpeg first (Mac: brew install ffmpeg-full, Ubuntu: sudo apt install ffmpeg)"; exit 1; }
ffmpeg -hide_banner -filters 2>/dev/null | grep -q " ass " || { echo "This ffmpeg was built without libass, which captions need. On a Mac: brew install ffmpeg-full, then follow its PATH note."; exit 1; }
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
M=sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8
if [ ! -f "models/$M/tokens.txt" ]; then
  mkdir -p models
  curl -fL -o models/model.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$M.tar.bz2"
  tar xjf models/model.tar.bz2 -C models && rm models/model.tar.bz2
fi
echo "Ready. Start it with ./run.sh"

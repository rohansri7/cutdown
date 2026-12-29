# Shared checks for phone.sh and family.sh.
.venv/bin/python -c "import sherpa_onnx, uvicorn" 2>/dev/null || { echo "Setup hasn't finished. Run this first: bash setup.sh"; exit 1; }
# a newer version of Cutdown may need a package that an older setup didn't install
.venv/bin/python -c "import segno" 2>/dev/null || .venv/bin/python -m pip install -q -r requirements.txt || exit 1
if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
  echo "Something is already running on port $PORT. If it's Cutdown, stop it with Ctrl+C in its window, then try again."; exit 1
fi

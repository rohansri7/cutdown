# Cutdown

Removes pauses, filler words and retakes from talking-head videos, then adds captions.
Everything runs on your own computer: no accounts, no API keys, and no video leaves the machine.

## Run it

Needs Python 3.10+ and ffmpeg built with libass (Mac: `brew install ffmpeg-full`, then follow its PATH note; Ubuntu: `sudo apt install ffmpeg`).

    ./setup.sh   # once; downloads a ~480 MB speech model
    ./run.sh     # then open http://localhost:8000

## How it works

1. `app/media.py` transcribes the audio with NVIDIA Parakeet (through sherpa-onnx, on CPU) and makes a small preview copy.
2. `app/engine.py` lines words up with real silence, marks fillers and retakes, and builds the list of segments to keep.
3. The browser (`static/`) plays the preview, skipping the cuts. Export renders the same segment list from the original file.

`app/highlights.py` suggests moments that work as short clips. It scores how each one opens, the delivery, how much
detail it holds and whether it stands alone. These are rules, not AI judgement, so treat them as suggestions.

Your originals, edits and exports are in `data/`, one folder per project.

## Settings (environment variables)

`PORT` (8000), `CUTDOWN_DATA` (where projects are stored), `CUTDOWN_MAX_GB` (upload limit, 8), `CUTDOWN_MODEL` (model folder).

## Limits

- English only with the default model.
- One video is processed at a time.
- There is no login. It listens on this computer only; don't expose it to the internet as it is.

## Tests

    .venv/bin/pip install pytest && .venv/bin/python -m pytest

Fonts: Poppins and Instrument Sans, SIL Open Font License (`static/fonts`). Speech model: NVIDIA Parakeet TDT 0.6B v2, CC-BY-4.0.

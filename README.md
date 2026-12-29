# Cutdown

Removes pauses, filler words and retakes from talking-head videos, then adds captions.
Everything runs on your own computer: no accounts, no API keys, and no video leaves the machine.

## Run it

Needs Python 3.10+ and ffmpeg built with libass (Mac: `brew install python ffmpeg-full`; Ubuntu: `sudo apt install ffmpeg`).

    ./setup.sh   # once; downloads a ~480 MB speech model
    ./run.sh     # then open http://localhost:8000

## Family on the same Wi-Fi

    bash family.sh   # instead of run.sh

Open http://localhost:8000 on this computer. Family scan the QR code there, type their name and use Cutdown in their phone's
browser, with nothing to install. Each person sees only their own videos; this computer sees everyone's and can remove people.
`phone.sh` offers the same link.

## On your phone (iPhone or Android)

Needs Node 22.13+, 24.3+ or 26+ (Mac: `brew install node`) and the free Expo Go app on the phone. The phone and computer must be on the same Wi-Fi.

    bash phone.sh   # instead of run.sh; also serves http://localhost:8000

1. On an iPhone, sign in to Expo Go with the same free Expo account you use when `phone.sh` asks. Android doesn't need this.
2. Scan the QR code: with the Camera app on iPhone, or from inside Expo Go on Android.
3. Allow local network access if asked, then enter the code for your own phone, shown in Terminal. You only do this once.

The phone app is in `mobile/` (Expo, TypeScript). Your computer still does the editing. In phone mode the server listens on
your network, and every request from another device needs a pairing token. Traffic is not encrypted, so use it on Wi-Fi you trust.
To unpair your own phone, delete `data/phone-token` and restart.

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
- There are no user accounts, so don't expose it to the internet. `run.sh` listens on this computer only.

## Tests

    .venv/bin/pip install pytest httpx && .venv/bin/python -m pytest
    cd mobile && npm test && npm run typecheck

Fonts: Poppins and Instrument Sans, SIL Open Font License (`static/fonts`). Speech model: NVIDIA Parakeet TDT 0.6B v2, CC-BY-4.0.

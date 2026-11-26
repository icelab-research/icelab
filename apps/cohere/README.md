# Ice Lab Python example

Sync and async CLI demo for the Python SDK.

## setup

```bash
cp .env.example .env
# fill in ICELAB_API_KEY
```

## smoke check

```bash
python3 -m compileall -q icelab_py
```

## run

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
icelab_py demo "https://example.com/recording.mp4" "product launch"
```

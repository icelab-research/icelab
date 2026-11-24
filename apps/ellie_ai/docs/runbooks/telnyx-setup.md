# telnyx mission control setup for ellie

**Lifecycle:** application-side Telnyx support exists, but repository evidence
cannot confirm the external Mission Control setup or a live round-trip. The
known stage is recorded in [`../../MEMORY.md`](../../MEMORY.md), and external
verification remains in [`../../TODO.md`](../../TODO.md).

step-by-step for what to click in telnyx mission control to get a real
phone call into ellie. assumes the elixir side already compiles and
boots. you only do this once per number.

---

## 0. prerequisites

- a telnyx account with billing on
- a telnyx phone number you've purchased (one already provisioned, per the plan)
- ngrok (for local dev) — `brew install ngrok` and `ngrok config add-authtoken <token>` once
- ellie running locally on port `$ELLIE_AI_PORT` (default 4321) via `mise run dev`

---

## 1. create a voice api application

mission control → **call control** → **voice api applications** → **+ add new**.

  | field                              | value                                                       |
  |------------------------------------|-------------------------------------------------------------|
  | application name                   | `ellie-ai-dev` (or `prod`)                                  |
  | webhook url (primary)              | `https://<ngrok-host>/telnyx/webhook`                       |
  | webhook url (failover)             | leave empty for v0 (failover handled at number layer)       |
  | webhook api version                | `api v2`                                                    |
  | webhook timeout                    | `25`                                                        |
  | inbound webhook signing            | **on** (this is what generates the ed25519 signature)       |
  | dtmf type                          | `rfc 2833`                                                  |
  | first command timeout              | leave default                                               |

save. mission control will show a **public key** (base64-encoded ed25519,
32 bytes raw). copy it — you'll paste it as `TELNYX_PUBLIC_KEY` in
`.env`.

---

## 2. assign the phone number to the application

mission control → **numbers** → click the e.164 number you provisioned.

  | field                              | value                                                       |
  |------------------------------------|-------------------------------------------------------------|
  | connection / application           | the voice api app from step 1                               |
  | messaging profile                  | leave default                                               |
  | translated number                  | leave empty for v0                                          |

save.

> **failover (per plan, q3.b — no time cap, but staff fallback):**
> if you want telnyx to forward to a human staff line when ellie's
> server is unreachable, set the **failover destination** on the number
> to `STAFF_PHONE_E164`. caller hears a ring (no apology TTS) and gets
> a person. validate this by stopping `mise run dev` and dialing.

---

## 3. mint an api key (for outbound call control)

mission control → **api keys** → **+ create api v2 key**.

scope: leave default (full access for dev). copy the key into `.env` as
`TELNYX_API_KEY`. ellie uses this to call `/v2/calls/<ccid>/actions/answer`,
`/streaming_start`, `/hangup` from `EllieAi.Telnyx.Client`.

---

## 4. set the rest of the env vars

in the repo root `.env` (copy from `.env.example`):

```bash
TELNYX_API_KEY=KEY...
TELNYX_PUBLIC_KEY=base64-ed25519-pubkey-from-step-1
TELNYX_PHONE_NUMBER=+1...      # E.164, the number you assigned in step 2
STAFF_PHONE_E164=+1...         # E.164, the human fallback
OPENAI_API_KEY=sk-...
```

`mise run dev` reads `.env` and starts both apps. `EllieAi.EnvCheck`
will halt with a banner naming any missing var.

---

## 5. start the dev stack

```bash
mise run dev
```

this:
1. starts ngrok pointing at `$ELLIE_AI_PORT`
2. polls until ngrok's local api shows the public https url
3. writes `NGROK_URL=https://....ngrok-free.app` back into root `.env`
4. starts both phoenix apps with prefixed logs

ellie's webhook URL becomes `<NGROK_URL>/telnyx/webhook`. **after every
new ngrok session you must paste the new URL into the voice api app's
webhook field in mission control** (or use a paid ngrok subdomain to
keep it stable).

---

## 6. test the round-trip

dial the number from your mobile. you should see, in order, in the
`[ellie]`-prefixed log:

```
telnyx webhook: call.initiated
call.initiated for org=seasons-sf ccid=... from=+1...
telnyx webhook: call.answered
call.answered ccid=... → streaming_start to wss://....ngrok-free.app/telnyx/media-streaming
telnyx media streaming: connected
telnyx media streaming start ccid=... codec=PCMU rate=8000
telnyx first media frame: track=inbound bytes=... (base64)
audio_bridge connected to openai realtime
session.updated — sending response.create for greeting
```

then ellie greets you. say a few words. ellie echoes. say "bye". the
log shows `bye intent detected` and the call ends.

---

## 7. things that WILL trip you up

- **webhook url not updated after ngrok restart** — telnyx will retry
  the old url until the call gives up. always re-copy the ngrok url
  into mission control after `mise run dev` produces a fresh one.
- **`TELNYX_PUBLIC_KEY` mismatch** — you'll get 401s from `/telnyx/webhook`.
  in dev, the SignaturePlug logs a warning and bypasses verification
  if the key is unset; in prod this is fatal.
- **non-PCMU codec negotiated** — if the `start` event reports a codec
  other than `PCMU`/`8000`/`1` channel, our μ-law passthrough is wrong.
  check `streaming_start` request body in `EllieAi.Telnyx.Client` — we
  pin `stream_bidirectional_codec: "PCMU"`.
- **launch blocker (`../../TODO.md`)** — verify the very first `media`
  frame is raw μ-law (not RTP-framed) by inspecting the `bytes=...`
  log line and decoding by hand. our code assumes raw.
- **launch blocker (`../../TODO.md`)** — verify the ed25519 signature
  scheme matches what's in `EllieAi.Telnyx.Signature.verify/4`. we
  expect signed message = `<timestamp>|<raw_body>`.

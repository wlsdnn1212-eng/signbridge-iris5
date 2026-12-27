# SignBridge — API evidence (real requests to the Sign-Speak API)

All values below come from live calls made on **2026-12-27 (KST)** against the deployed app
(`https://signbridge-iris5.vercel.app`) and the Sign-Speak API directly. Request ids are the
`request-id` values returned by Sign-Speak (the proxy also returns them as `X-SignSpeak-Request-Id`).

> Secrets: the API key (`s8k_sk_…`), real-time client secrets (`s8k_cs_…`) and presigned S3 URLs are
> deliberately omitted. Everything else is copied from the responses.

## 1. Health — `GET /api/health` → `GET /v1/models`

```
200  {"ok":true,"keyConfigured":true,"irisModels":["iris.5.glimpse","iris.5.glance","iris.5.view","iris.5.gaze"]}
request id: req_f75de0bc42384ea59ad360cbc4a6b284
```

## 2. Recorded clip → captions (through the deployed proxy)

Sample clip: `public/assets/samples/bank.mp4` (avatar-signed with Sign-Speak `slg.3.md` from our own text,
ground truth: “Hi, I would like to open a new bank account, please.”). Counter setting: **Bank** (a `hint`
string is sent with the translation).

| Step | Endpoint (proxy → Sign-Speak) | Status | Sign-Speak request id |
| --- | --- | --- | --- |
| Upload | `POST /api/files` → `POST /v1/files` (`purpose=input`, then `file`) | 201 · `file_7aa02caef0e14f39b0f6b3e144c70472` | `req_9740af1efb3a4900b9c5b7c57c4c2c5a` |
| Translate | `POST /api/translate` → `POST /v1/sign/translations` (`iris.5.glance`, `hint`) | 202 · `slrtx_5f15bb39fdd340ff9c866f28a4045d9b` | `req_610fad6bcc0e413393b8179e26b7a3dc` |
| Poll | `GET /api/translate?id=slrtx_…` → `GET /v1/sign/translations/{id}` | 200 · completed in 13.3 s | — |

Result (verbatim):

```json
{
  "model": "iris.5.glance",
  "status": "completed",
  "text": "Hello, I would like to open a new bank account.",
  "confidence": 0.96272250987625,
  "segments": [
    { "id": "seg_75c5acab3fe840febfd9eb6235ec3f72", "start": 0.6, "end": 3.2,
      "text": "Hello, I would like to open a new bank account." }
  ],
  "usage": { "input_seconds": 3.333 }
}
```

All four bundled samples were also translated directly against the API (same model, `iris.5.glance`):

| Sample | Ground truth (our generated clip) | IRIS 5 output | Score | Translation id |
| --- | --- | --- | --- | --- |
| Greeting | Hello! How are you today? I am here to help you. | Hello, how are you today? I'm here to help you. | 0.91 | `slrtx_0bbc89aaa8794ff480db2b59ca7d4bcb` |
| Clinic check-in | Hello, I have an appointment at three o'clock. My name is Alex Kim. | Hello, I have an appointment at 2 o'clock. My name is Alec Kim. | 0.99 | `slrtx_52a80449d49f4e63af2362d0a7cc7f5e` |
| Bank account | Hi, I would like to open a new bank account, please. | Hello, I would like to open a new bank account. | 0.96 | `slrtx_52f0fecad1e24a29bd3fc1c266444645` |
| Introduce myself | I am Deaf. I use American Sign Language. Please write your answer down for me. | I'm Deaf and I use American Sign Language. Please write your answers for me. | 0.97 | `slrtx_1cbd2c8ae7444678b8a555e74f1b562b` |

The check-in row is a good example of why SignBridge shows a score and offers “✏️ Fix it”: IRIS 5 heard
“three” as “2” and “Alex” as “Alec”, and the correction is sent to `POST /v1/feedback`.

Same clip, with vs. without the counter `hint` (early probe, 2.4 s clip): **0.585 → 0.917**.

## 3. Caption feedback — `POST /api/feedback` → `POST /v1/feedback`

```
201  {"id":"fb_a35115b8c51242afbd4aab28ce62a8a0","object":"feedback",
      "segment_id":"seg_75c5acab3fe840febfd9eb6235ec3f72","created_at":1798378240}
request id: req_57fc0af26a9e4f82a64ca2dee908f91d
```

## 4. Typed reply → ASL avatar — `POST /api/sign` → `POST /v1/sign/generations`

```
POST /api/sign {"text":"Please sign here."}
202  slggen_3ec6c63034774f8bb801857fbc6dfd45   request id: req_96c9b4ee698c4a09aa5182a6a767f853
GET  /api/sign?id=slggen_…  → completed in 5.0 s (billed 1.325 s)
     model slg.3.md · avatar v2-subject-1 · output mp4 1.325 s
     segment: "Please sign here."  (seg_bf2240e8678c450e97acab21941fdc50)
     request id: req_21d3a526bd804f98a4aa8759ccd21a5f
```

20 avatar clips total were generated with `slg.3.md` / `v2-subject-1`: 4 samples + 16 phrase-board phrases
(they live in `public/assets/samples/` and `public/assets/phrases/`).

## 5. Real-time session — `POST /api/realtime` → `POST /v1/realtime/client_secrets`

```
201  {"id":"cs_e184ae38498043c0a5c662c84e8197fa", "iceServers": 2,
      "session": {"modalities":["slr"], "slr":{"model":"iris.5.glance","continuous":true,
                  "eagerness":"balanced","interim":{"model":"iris.5.glimpse","rate_hz":4}}}}
request id: req_90b51dcd51b6479f8d1ab5c3befc043f
(Header sent on mint: Sign-Speak-Beta: slr-continuous)
```

The browser then opens `POST https://api.sign-speak.com/v1/realtime/calls` (WebRTC offer, trickle ICE with
`PATCH`, data channel `sign-speak-events`: `slr.start`, `slr.stop`, `slr.transcript.delta`,
`slr.transcript.done`, `usage.update`, `session.*`).

### Real-time end-to-end runs (headless Chromium, fake camera fed a signing clip)

| Run | Final IRIS 5 text (`iris.5.glance`) | Score |
| --- | --- | --- |
| Bank clip (`Hello, I'd like to open a bank account.` in the demo video) | **Hello, I'd like to open a bank account.** | 0.88 |
| Bank clip, isolated test | Hello, I'd like to open a new bank account. | 0.97 |
| Bank clip, isolated test (other take) | I'd like a big bank with you. | 0.99 (wrong) |
| Clinic check-in clip (longer) | Hi, my name is Ackio. | 0.97 (wrong for the name) |

Real-time recognition is less stable than the uploaded-clip path — the app shows the score, lets the user
repeat (“Sign again”) and sends corrections to `/v1/feedback`. The demo video shows a real run with the
correct output.

## 6. What was run to verify the deployed app

- `qa/qa.py` against `https://signbridge-iris5.vercel.app`: **14/14** checks pass (health pill, sample
  translation, feedback, ASL avatar generation, phrase board, phrase dialog, API log, keyboard tabs, text
  size, no console errors).
- Mobile viewport 390×844: 0 px horizontal overflow; sample translation works.
- Live WebRTC path: session admitted within ~2.5 s; caption and final transcript arrive; session ends cleanly.
- Demo recording (`video/rec_good/exported-conversation.txt`) is the app's own `.txt` export from the take
  used in the video:

```
Counter setting: Bank
[10:20:44 PM] Deaf signer (ASL → English) · Sample clip · IRIS 5 · iris.5.glance · score 0.96
Hi, I'd like to open a new bank account, please.
[10:21:01 PM] Deaf signer (ASL → English) · Live signing · IRIS 5 · iris.5.glance · score 0.88
Hello, I'd like to open a bank account.
[10:21:11 PM] Hearing staff (English → ASL) · Typed reply → ASL avatar · slg.3.md
May I see your ID, please?
```

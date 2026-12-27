# SignBridge — a two-way ASL bridge for the counter

**SignBridge** lets a Deaf ASL user and a hearing staff member talk face to face on one screen.
The Deaf person signs → **Sign-Speak IRIS 5** turns the signing into large English captions (and speech).
The staff member types or picks a reply → **Sign-Speak sign generation (`slg.3.md`)** turns it into a signing avatar video.
Every turn lands in a shared conversation history both people can read, export and clear.

- **Live link:** https://signbridge-iris5.vercel.app
- **Demo video (2:26, YouTube):** https://youtu.be/5clKfwtwmRs (OK AI Lab channel)
- **Built by:** OK (solo) · **Contact:** wlsdnn1212@gmail.com
- **Hackathon:** The IRIS 5 Hackathon — Sign-Speak · submitted December 2026

Everything in this repository was written during the submission period (Dec 27–31, 2026). Nothing is built on an earlier project.

---

## What it does

| Side | What the user does | What Sign-Speak does | What SignBridge shows |
| --- | --- | --- | --- |
| **Deaf signer → English** | Press **Start live signing** and sign to the camera | Real-time WebRTC session: `iris.5.glimpse` interim deltas, `iris.5.glance` final text (continuous phrase locking) | Huge high-contrast caption, confidence score, **Speak aloud**, Copy, “Fix it” feedback |
| **Deaf signer → English (recorded)** | **Record & translate**, **Upload a video**, or press a **sample clip** | `POST /v1/files` → `POST /v1/sign/translations` → `GET /v1/sign/translations/{id}` with `iris.5.glance` and a setting-aware `hint` | Same caption box with timed segments and confidence |
| **Hearing staff → ASL** | Type a reply or tap a quick reply / phrase board card | `POST /v1/sign/generations` → `GET /v1/sign/generations/{id}` (`slg.3.md`, avatar `v2-subject-1`) | Autoplaying signing avatar video + the English text underneath |
| **Both** | — | `POST /v1/feedback` on a recognized segment | “👍 Yes / ✏️ Fix it” sends a rating and correction back to Sign-Speak |
| **Phrase board** | Tap one of 16 pre-signed phrases across Emergency / Hospital / Bank / Government office / Daily | Generated ahead of time with `slg.3.md`, stored as static MP4s in `public/assets/phrases/` | Full-screen phrase dialog: big text + instant ASL video + Speak aloud |

### Counter settings (context hints)
The **Where are you?** selector (Hospital / clinic, Bank, Government office, Pharmacy, General) sends a short
`hint` with every recorded translation (“Hospital or clinic front desk. A Deaf patient is speaking with a
receptionist. Expect appointments, times, names, symptoms, insurance, ID, prescriptions.”) and swaps the
quick replies on the staff side. In our own tests the same clip scored **0.585 → 0.917** with the hint on.

### Accessibility
- 4 text sizes (100%–140%) on a rem scale, persisted per browser.
- High-contrast theme (on by default) — white captions on near-black, ≥ 7:1 contrast.
- Reduce-motion switch (also honors `prefers-reduced-motion`).
- ARIA live regions for live captions, replies, progress and errors; full keyboard operation (tabs with ←/→/Home/End, Ctrl/⌘+Enter sends a reply); visible focus rings; 48 px minimum targets.
- Avatar videos always carry the English text underneath, so nothing depends on seeing the avatar.
- Plain-language progress and error messages.

### Privacy & security
- The long-lived Sign-Speak **secret key (`s8k_sk_…`) lives only in server-side environment variables** of the Vercel functions under `api/`. It is never sent to the browser, logged or committed.
- The browser receives only **short-lived one-session client secrets (`s8k_cs_…`)** minted by `POST /api/realtime`.
- SignBridge does not store clips or conversations on its servers. History lives in the browser's `localStorage` only and has **Clear** and **Export .txt** buttons.
- Clips sent for translation go to the Sign-Speak API under Sign-Speak's retention terms. The hosted demo accepts clips up to 4 MB.
- Every API call made by the page is listed in the **For judges → API activity** table with status, latency and Sign-Speak request id.

---

## Architecture

```
Browser (public/index.html, app.js, styles.css — static, no build step)
   │  fetch /api/* (same origin)
   ▼
Vercel serverless functions (api/*.js, Node 20, no dependencies)
   │  Authorization: Bearer $IRIS5_API_KEY   ← only lives here
   ▼
Sign-Speak API  https://api.sign-speak.com/v1
```

| Route | Upstream | Notes |
| --- | --- | --- |
| `GET /api/health` | `GET /v1/models` | Free check that the key works; lists `iris.5.*` |
| `POST /api/files` (raw video bytes) | `POST /v1/files` | Builds multipart with `purpose` before `file`; 4.2 MB cap |
| `GET /api/files?id=file_…` | `GET /v1/files/{id}` | Processing status |
| `POST /api/translate` | `POST /v1/sign/translations` | `model`, `input.file_id`, `hint`, `response_format`, `Idempotency-Key` |
| `GET /api/translate?id=slrtx_…` | `GET /v1/sign/translations/{id}` | Poll result |
| `POST /api/sign` | `POST /v1/sign/generations` | `slg.3.md`, `v2-subject-1`, ≤ 600 chars |
| `GET /api/sign?id=slggen_…` | `GET /v1/sign/generations/{id}` | Poll result |
| `POST /api/realtime` | `POST /v1/realtime/client_secrets` | `Sign-Speak-Beta: slr-continuous`; returns client secret + ICE servers only |
| `POST /api/feedback` | `POST /v1/feedback` | `segment_id`, `rating`, `correction` |

The browser also talks **directly** to `POST https://api.sign-speak.com/v1/realtime/calls` (WebRTC offer/answer,
trickle ICE via `PATCH`) using the short-lived client secret, as the Sign-Speak real-time guide specifies.
Data channel `sign-speak-events` carries `slr.start`, `slr.stop`, `slr.transcript.delta`, `slr.transcript.done`,
`usage.update`, `session.*` and `error` events.

### Real-time session config
```json
{
  "session": {
    "modalities": ["slr"],
    "slr": {
      "model": "iris.5.glance",
      "continuous": true,
      "eagerness": "balanced",
      "interim": { "model": "iris.5.glimpse", "rate_hz": 4 }
    }
  }
}
```

### REST translation config
```json
{
  "model": "iris.5.glance",
  "input": { "file_id": "file_…" },
  "hint": "Hospital or clinic front desk. …",
  "response_format": "json"
}
```

### Sign generation config
```json
{ "model": "slg.3.md", "input": { "text": "Please have a seat. The doctor will see you soon." }, "avatar": "v2-subject-1" }
```

---

## Run locally

```bash
# Node 20+
export IRIS5_API_KEY="s8k_sk_…"     # your Sign-Speak secret key (never commit it)
node qa/dev-server.js 8080
# open http://127.0.0.1:8080
```

Deploy on Vercel: import this repository, set the environment variable `IRIS5_API_KEY` (Production),
and deploy — `public/` is served statically and `api/*.js` become serverless functions.

## Repository layout

```
api/                 Vercel serverless proxy (secret key stays server-side)
public/              the web app (index.html, styles.css, app.js, assets/)
  assets/samples/    4 avatar-signed clips used by “Try a sample” (made with slg.3.md)
  assets/phrases/    16 pre-signed phrase-board clips (made with slg.3.md)
  assets/samples.json manifest
qa/                  local dev server + Playwright QA script
docs/                judges guide, API evidence, submission copy, demo video notes
```

## Tests & evidence

- `qa/qa.py` drives the real UI in headless Chromium (Chromium with a fake camera fed a signing clip for the live WebRTC path) and checks console errors, keyboard flow, contrast, history and export.
- `docs/API_EVIDENCE.md` lists real request ids and outputs from the Sign-Speak API (translations, generation, feedback, real-time).

## Limits (stated plainly)

- ASL recognition is probabilistic. Names, numbers and uncommon signs can be wrong; SignBridge always shows a score and offers “Fix it” feedback. It is not a replacement for a qualified interpreter for critical or legal communication.
- ASL grammar differs from English; captions are an interpretation, not a word-for-word transcript.
- The hosted demo caps clips at 4 MB (about 40 s of webcam recording) because of serverless request limits.
- Live session slots depend on Sign-Speak's real-time waiting room; if the session is busy the app says so.

## License

MIT — see [LICENSE](LICENSE).

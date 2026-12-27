# SignBridge — judge's quick guide

**Live link:** https://signbridge-iris5-wlsdnn1212-eng.vercel.app

## Try it in 30 seconds (no account, no install, no camera needed)

1. Open **Counter** (the default tab).
2. Under **“No camera? Try a sample signing clip”**, press **▶ Greeting** (or Clinic check-in / Bank account / Introduce myself).
   - The clip uploads from this site to SignBridge's serverless proxy → Sign-Speak `POST /v1/files` → `POST /v1/sign/translations` (`model: iris.5.glance`) → `GET /v1/sign/translations/{id}`.
   - The result appears in large high-contrast text with the Sign-Speak score (e.g. `0.91 · good`), timed segments and a “Speak aloud” button.
3. On the right (**Hearing staff → ASL**), type a reply or tap a quick reply, then press **Show in ASL →**.
   - `POST /v1/sign/generations` (`model: slg.3.md`, `avatar: v2-subject-1`) → `GET /v1/sign/generations/{id}`.
   - A signing-avatar video plays with the English text underneath, and the turn is added to the shared conversation history.
4. Press **👍 Yes** or **✏️ Fix it** under the caption to send `POST /v1/feedback` for that segment.
5. Open the **For judges** tab → **API activity (live)** table shows every call this page made with status, latency and Sign-Speak `request-id`.

### With a camera
- **▶ Start live signing**: the browser asks SignBridge's `/api/realtime` for a short-lived client secret
  (`POST /v1/realtime/client_secrets` with `Sign-Speak-Beta: slr-continuous`), then opens a WebRTC session
  directly to `POST https://api.sign-speak.com/v1/realtime/calls`.
  Session config: `iris.5.glance` final, `iris.5.glimpse` interim at 4 Hz, `continuous: true`, `eagerness: balanced`.
  Tentative words appear while you sign; locked phrases stop changing; **■ Done signing** sends `slr.stop` and
  the final transcript arrives as `slr.transcript.done`. **▶ Sign again** starts the next utterance without a new call.
- **● Record & translate**: records a video-only clip in the browser (≤ 40 s, ~600 kbps → under 4 MB) and runs the
  same REST translation path. **⬆ Upload a video** accepts a small MP4/WebM.

### Phrase board
16 pre-signed phrases across Emergency, Hospital, Bank, Government office and Daily. They were generated ahead of
time with `slg.3.md` and stored as static MP4s (`public/assets/phrases/`), so they play instantly. You can also
generate any custom phrase live.

## What is SignBridge?
A two-way ASL ⇄ English bridge for one shared screen at a hospital desk, bank counter or government office.
- Deaf ASL user signs → IRIS 5 writes English in large captions (and can speak it aloud).
- Hearing staff member types or chooses a reply → a signing avatar shows it in ASL.
- Both people can follow the same conversation history, export it as `.txt`, and clear it.

## Why it matters (30%)
At service counters there is often no interpreter. Writing notes loses ASL grammar, names, numbers and nuance.
SignBridge targets the short, high-stakes exchange (check-in, appointment, ID, prescription, form, signature),
and complements professional interpreters. About 15% of US adults report some trouble hearing (NIDCD).

## How Sign-Speak is used (25%)
| Feature | Endpoint / transport | Model |
| --- | --- | --- |
| Live signing → captions | `POST /v1/realtime/client_secrets`, `POST /v1/realtime/calls` (WebRTC + `sign-speak-events` data channel: `slr.start`, `slr.stop`, `slr.transcript.delta`, `slr.transcript.done`) | `iris.5.glance` + `iris.5.glimpse` interim, continuous preview |
| Recorded / uploaded / sample clip → captions | `POST /v1/files`, `POST /v1/sign/translations`, `GET /v1/sign/translations/{id}` (with `hint`) | `iris.5.glance` |
| Typed / quick reply → ASL avatar | `POST /v1/sign/generations`, `GET /v1/sign/generations/{id}` | `slg.3.md`, `v2-subject-1` |
| Phrase board & samples | pre-generated with `POST /v1/sign/generations` | `slg.3.md` |
| Caption feedback | `POST /v1/feedback` | — |
| Health check | `GET /v1/models` | — |

The secret key lives only in server-side Vercel env (`IRIS5_API_KEY`). The browser only gets short-lived
` s8k_cs_…` client secrets for single real-time sessions.

## New work (submission period Dec 27–31, 2026)
Everything in this repository is new. Highlights: two-way recognition + generation on one screen; counter-setting
`hint`s; interim + continuous phrase locking; pre-signed phrase board; confidence-aware caption with one-tap
`/v1/feedback` correction; accessibility-first UI (4 text sizes, high contrast, reduce motion, ARIA live regions,
keyboard operation); privacy-first design (browser-only history, server-side key).

## Evidence
- `docs/API_EVIDENCE.md` — real request ids and outputs.
- GitHub: https://github.com/wlsdnn1212-eng/signbridge-iris5
- Demo video: see the hackathon submission (YouTube, OK AI Lab channel).

## Known limits
- ASL recognition is probabilistic; names and numbers can be wrong. SignBridge shows a score and lets anyone fix it.
- Captions are an interpretation of ASL into English, not a word-for-word transcript.
- Hosted demo clip limit: 4 MB (~40 s of webcam recording).
- Live sessions use Sign-Speak's waiting room; if it is busy the UI says so.

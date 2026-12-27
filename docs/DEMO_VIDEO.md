# SignBridge demo video

- **YouTube (public):** https://youtu.be/5clKfwtwmRs
- **Channel:** OK AI Lab (`@okailab-dev`) — the brand channel used for all hackathon videos
- **Length:** 2:26 (limit: 3:00)
- **Language:** English narration (voice-over) + on-screen captions; no third-party footage or music

## What it shows (all live in the deployed app)

| Time | Scene | What runs |
| --- | --- | --- |
| 0:00 | Title | — |
| 0:08 | The problem: no interpreter at the counter | — |
| 0:25 | How it works: one screen, two directions | — |
| 0:39 | Counter setting **Bank** → sample clip → caption | `POST /v1/files` → `POST /v1/sign/translations` (`iris.5.glance`, `hint`) → poll |
| 0:54 | 👍 Yes → ✏️ Fix it → correction sent | `POST /v1/feedback` (good, then bad + correction) |
| 1:02 | **Start live signing** → WebRTC → **Done signing** → caption | `POST /v1/realtime/client_secrets` → `POST /v1/realtime/calls` → `slr.start` / `slr.stop` → `slr.transcript.done` (`iris.5.glance`, `iris.5.glimpse` interim, continuous) |
| 1:18 | Staff types “May I see your ID, please?” → **Show in ASL** | `POST /v1/sign/generations` (`slg.3.md`, `v2-subject-1`) → poll → avatar video |
| 1:31 | Conversation history + Export .txt | browser `localStorage` only |
| 1:39 | Phrase board: Bank filter → “I want to withdraw money.” → custom “Please sign here.” generated live | pre-signed `slg.3.md` MP4s + live `POST /v1/sign/generations` |
| 1:54 | For judges: API activity table, integration table, What is new, Accessibility & privacy, Links | live API log from the session |
| 2:13 | Close | — |

## How it was produced

- Screen capture: headless Chromium (Playwright + CDP `Page.startScreencast`, 1440×810) driving the
  deployed app at `https://signbridge-iris5.vercel.app`; the live scene used Chromium's fake camera fed a
  signing clip (`slg.3.md` avatar) so the WebRTC session with IRIS 5 was real.
- Slides: HTML rendered to PNG (1280×720).
- Narration: text-to-speech, one segment per scene; audio padded to each scene's length.
- Assembly: `ffmpeg` (per-scene clips → concat → AAC mux), 145.6 s, 1280×720.
- The take used in the video: live IRIS 5 final **“Hello, I'd like to open a bank account.”** (score 0.88);
  sample clip **0.96**. Earlier takes that produced a wrong live caption were discarded (see
  `docs/API_EVIDENCE.md` §5).

The working files (recording script, frames, narration, build script) are kept in the author's workspace;
this repository holds the app, the assets and the evidence.

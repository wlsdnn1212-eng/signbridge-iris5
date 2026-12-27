# SignBridge — IRIS 5 Hackathon submission record

**Submitted:** 2026-12-27 22:35 KST (deadline 2026-12-31 23:59 ET / 2027-01-01 13:59 KST)
**Confirmation shown by sign-speak.com/hackathon:** “🎉 Cheers! Project shipped. We received your project.
The team reviews every submission from January 1 to 5. We'll announce the winners on or about January 6.”

Entries are final and cannot be edited after submission.

## Submitted values

| Field | Value |
| --- | --- |
| Your name | OK |
| Email | wlsdnn1212@gmail.com |
| Team name / Collaborators | (blank — solo entry) |
| Project name | SignBridge |
| Short description | SignBridge turns a Deaf person's ASL into large English captions with Sign-Speak IRIS 5, and turns the hearing staff member's reply into a signing avatar video — a two-way bridge on one screen for the counter. |
| What problem does it solve, and who is it for? | 828 characters — no interpreter at hospital / bank / government counters; for Deaf and hard-of-hearing ASL users and the hearing staff who serve them; one shared screen, captions + avatar + shared history; complements interpreters. |
| Which parts are new? | 952 characters — everything is new (Dec 27, 2026): two-way counter screen, real-time WebRTC path, counter hints, 16-phrase pre-signed board, confidence-aware captions with `/v1/feedback` correction, accessibility-first UI, server-side key proxy. |
| Working prototype | https://signbridge-iris5.vercel.app (free, no key needed; sample clips work without a camera) · health: `/api/health` |
| Demo video | https://youtu.be/5clKfwtwmRs (2:26, OK AI Lab channel) |
| How is Sign-Speak's technology integrated? | 923 characters — `/realtime/client_secrets` → `/realtime/calls` (WebRTC, `slr.*` events; iris.5.glance + iris.5.glimpse, continuous), `/files` → `/sign/translations` (iris.5.glance, hint), `/sign/generations` (slg.3.md, v2-subject-1), `/feedback`, `/models`. |
| Technical verification | 926 characters — public MIT repo, hosted demo with live API activity table, real request ids (`slrtx_5f15bb39…`, `slggen_3ec6c630…`, `fb_a35115b8…`, `cs_e184ae38…`). |
| Code repository link | https://github.com/wlsdnn1212-eng/signbridge-iris5 |
| How easy was the Sign-Speak API to use? | 5 – Very easy |
| What worked well? / What should we improve? | Left-hand `hint` vs “Context” naming, real-time stability vs REST, `purpose` before `file` rule, per-key usage summary (see form). |

## Links

- Live app: https://signbridge-iris5.vercel.app
- GitHub: https://github.com/wlsdnn1212-eng/signbridge-iris5
- Demo video: https://youtu.be/5clKfwtwmRs
- API evidence: [docs/API_EVIDENCE.md](API_EVIDENCE.md)
- Judge guide: [docs/JUDGES.md](JUDGES.md)
- Demo video notes: [docs/DEMO_VIDEO.md](DEMO_VIDEO.md)

## Status after submission

- Judging: January 1–5, 2027 · Winners announced on or about January 6, 2027 (CES 2027).
- Keep the live link up through January 5, 2027 (Vercel Hobby, GitHub auto-deploy on `main`).
- The hosted app uses Sign-Speak credits from the hackathon's $100 free credit (≈3.4 of 400 credits used on Dec 27).

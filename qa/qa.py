#!/usr/bin/env python3
"""Playwright QA for SignBridge.

Usage:
  IRIS5_API_KEY=... node qa/dev-server.js 8080 &
  python3 qa/qa.py --base http://127.0.0.1:8080 --out qa/shots

Checks the real UI end to end:
  - health pill, sample clip translation, history
  - typed reply -> ASL avatar video (slg.3.md)
  - phrase board dialog
  - judges tab API log
  - console errors
  - optional live WebRTC path with a fake camera (--live-clip path.y4m)
"""
import argparse, json, os, sys, time
from playwright.sync_api import sync_playwright

CHROME = os.environ.get("CHROME_BIN", "/workspace/.tools/chrome-headless-shell-linux64/chrome-headless-shell")
LD = "/workspace/.tools/syslibs/usr/lib/x86_64-linux-gnu"

# Make LD_LIBRARY_PATH visible to the launched browser process.
os.environ["LD_LIBRARY_PATH"] = LD + ":" + os.environ.get("LD_LIBRARY_PATH", "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8080")
    ap.add_argument("--out", default="qa/shots")
    ap.add_argument("--live-clip", default="")
    ap.add_argument("--skip-slow", action="store_true")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    results = {"steps": [], "console_errors": [], "page_errors": []}

    def step(name, ok, detail=""):
        results["steps"].append({"name": name, "ok": bool(ok), "detail": detail})
        print(("PASS " if ok else "FAIL ") + name + (" — " + detail if detail else ""), flush=True)

    launch_args = ["--no-sandbox", "--disable-dev-shm-usage"]
    if args.live_clip:
        launch_args += [
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            f"--use-file-for-fake-video-capture={args.live_clip}",
        ]

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=launch_args)
        ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, locale="en-US")
        if args.live_clip:
            ctx.grant_permissions(["camera"], origin=args.base)
        page = ctx.new_page()
        page.on("console", lambda m: results["console_errors"].append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: results["page_errors"].append(str(e)))

        page.goto(args.base, wait_until="domcontentloaded")
        page.wait_for_selector("#apiPill")
        page.wait_for_function("document.querySelector('#apiPillText').textContent.includes('IRIS 5 connected')", timeout=15000)
        step("health pill shows IRIS 5 connected", True, page.inner_text("#apiPillText"))
        page.screenshot(path=os.path.join(args.out, "01-counter-initial.png"))

        # --- sample clip translation
        page.click("#sampleChips .chip >> nth=0")
        page.wait_for_function(
            "document.querySelector('#captionMeta').textContent.includes('IRIS 5') && !document.querySelector('#captionText').textContent.includes('Reading')",
            timeout=60000,
        )
        cap = page.inner_text("#captionText")
        meta = page.inner_text("#captionMeta")
        step("sample clip translated by IRIS 5", len(cap) > 5 and "IRIS 5" in meta, cap + " | " + meta)
        page.screenshot(path=os.path.join(args.out, "02-sample-caption.png"))
        hist_n = page.locator("#historyList .turn").count()
        step("history shows deaf turn", hist_n >= 1, f"turns={hist_n}")

        # feedback good
        page.click("#fbGood")
        page.wait_for_function("document.querySelector('#signProgress').textContent.includes('feedback')", timeout=15000)
        step("feedback good sent", True, page.inner_text("#signProgress"))

        # --- typed reply -> ASL avatar
        page.fill("#replyInput", "Please have a seat. The doctor will see you soon.")
        page.click("#signBtn")
        page.wait_for_function("document.querySelector('#avatarStage').classList.contains('has-video')", timeout=60000)
        src = page.eval_on_selector("#avatarVideo", "el => el.currentSrc || el.src")
        step("typed reply generated ASL avatar video", "http" in src, src[:90])
        time.sleep(1.5)
        page.screenshot(path=os.path.join(args.out, "03-avatar-reply.png"))
        hist_n = page.locator("#historyList .turn").count()
        step("history shows staff turn", hist_n >= 2, f"turns={hist_n}")

        # --- phrase board
        page.click("#tab-phrases")
        page.wait_for_selector("#phraseGrid .phrase-card")
        cards = page.locator("#phraseGrid .phrase-card").count()
        step("phrase board renders 16 cards", cards == 16, f"cards={cards}")
        page.click("#phraseGrid .phrase-card >> nth=0")
        page.wait_for_selector("#phraseDialog[open]")
        dlg_text = page.inner_text("#dialogText")
        dlg_src = page.eval_on_selector("#dialogVideo", "el => el.currentSrc || el.src")
        step("phrase dialog opens with local pre-signed video", bool(dlg_text) and "/assets/phrases/" in dlg_src, dlg_text + " | " + dlg_src)
        page.screenshot(path=os.path.join(args.out, "04-phrase-dialog.png"))
        page.click("#dialogClose")
        page.wait_for_function("!document.querySelector('#phraseDialog').open")

        # --- judges tab
        page.click("#tab-judges")
        page.wait_for_selector("#apiLogBody tr")
        rows = page.locator("#apiLogBody tr").count()
        log_text = page.inner_text("#apiLogBody")
        step("judges API log shows proxy calls with request ids", rows >= 3 and "req_" in log_text, f"rows={rows}")
        page.screenshot(path=os.path.join(args.out, "05-judges.png"), full_page=False)

        # --- keyboard: tabs arrow navigation
        page.focus("#tab-judges")
        page.keyboard.press("ArrowRight")
        sel = page.get_attribute("#tab-counter", "aria-selected")
        step("arrow key switches tabs", sel == "true", f"counter selected={sel}")

        # --- text size
        page.click("#scaleUp")
        scale = page.evaluate("document.documentElement.dataset.scale")
        step("text size control works", scale == "3", f"scale={scale}")
        page.click("#scaleDown")

        # --- export history (evaluate content builder without download)
        txt = page.evaluate("document.querySelector('#historyList .turn-text').textContent")
        step("history text present", len(txt) > 5, txt[:60])

        # --- optional live WebRTC path with fake camera
        if args.live_clip:
            page.click("#tab-counter")
            page.click("#liveBtn")
            page.wait_for_function(
                "document.querySelector('#camStatus').textContent.includes('Listening') || document.querySelector('#signProgress').textContent.includes('error') || document.querySelector('#signProgress').textContent.includes('could not')",
                timeout=90000,
            )
            status = page.inner_text("#camStatus")
            step("live WebRTC session admitted and listening", "Listening" in status, status)
            # Let the fake camera play the signing clip (deltas arrive immediately in continuous mode)
            captured_live = False
            deadline = time.time() + 40
            while time.time() < deadline:
                c = page.inner_text("#captionText")
                if len(c) > 8 and "Listening…" not in c:
                    captured_live = True
                    step("live interim/final captions appear", True, c[:120])
                    page.screenshot(path=os.path.join(args.out, "06-live-captions.png"))
                    break
                time.sleep(0.7)
            if not captured_live:
                step("live interim/final captions appear", False, "no text within 40s")
            # Press Done signing
            page.click("#doneBtn")
            try:
                page.wait_for_function(
                    "document.querySelector('#captionMeta').textContent.includes('Live signing')",
                    timeout=45000,
                )
                step("live final transcript committed", True, page.inner_text("#captionText")[:120])
                page.screenshot(path=os.path.join(args.out, "07-live-final.png"))
            except Exception as e:
                step("live final transcript committed", False, str(e)[:120])
            # speak button enabled
            step("speak button enabled after caption", page.is_enabled("#speakBtn"))
            # End session
            page.click("#endBtn")
            page.wait_for_function("document.querySelector('#camStatus').textContent.includes('Camera off')", timeout=10000)
            step("live session ends cleanly", True)

        results["console_errors"] = [e for e in results["console_errors"] if "favicon" not in e.lower()]
        step("no console errors", len(results["console_errors"]) == 0, "; ".join(results["console_errors"])[:300])
        step("no page errors", len(results["page_errors"]) == 0, "; ".join(results["page_errors"])[:300])

        ctx.close()
        browser.close()

    with open(os.path.join(args.out, "results.json"), "w") as f:
        json.dump(results, f, indent=1)
    failed = [s for s in results["steps"] if not s["ok"]]
    print(f"\n{len(results['steps']) - len(failed)}/{len(results['steps'])} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

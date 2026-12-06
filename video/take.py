#!/usr/bin/env python3
"""The AirGuard Airlines mock-first take, on the shared Story code: opens the lab (default http://127.0.0.1:7832), walks the video's scene tour (take.py's
SCENES) with numbered captions drawn by the shared overlay and held for the shared formulas, and the two full-screen slides. SAMPLE=1 is the default cut
the standards require first (a SAMPLE pill on screen, mock only); REHEARSE=1 runs it fast with no recording; HEADLESS_REAL=1 records the Real-mode cut
(sign-in included, refuses without it).

Usage: python3 take.py <work_dir>
  work_dir gets: sample.mp4 (SAMPLE=1) or take.mp4 (HEADLESS_REAL=1), take.log, result.json
Two cuts (owner, 2026-11-25), both on the Movie reel page (it reads easier than the sequence diagram):
  CUT=overview (default)  the scene tour: intro slide, the hop list, the reel
  CUT=stills              the detail walk-through as STILLS (owner, 2026-11-25, hybrid): the same walk, but every caption and slide is captured as a screenshot of one
                          real run and held for the same time; the first part (opening slide, sign-in, the first scene's run) stays a short LIVE clip.
                          Output detail-stills.mp4. A scene is re-made by re-running with SCENES_ONLY, no long real-time recording.
  CUT=detail              the walk-through: per scene, click every reel frame, scroll to its detail and explain it, with the fields that matter highlighted
                          (output detail.mp4 / detail-sample.mp4; SCENES_ONLY=MA1,MA4 limits it)
"""
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright
import captions, chapters, claims, lengths, onscreen_mask, receipt, proof_inputs
from story_bridge import overlay_script, slide_payload as _slide_payload, hold_bubble, hold_slide as _hold_slide, speed_factor, read_floor_bubble, read_floor_slide

OPENING_SLIDE = CLOSING_SLIDE = STEPS = SLIDES = None   # filled in main() from the lab's /api/captions (the one shared parser)
MASK_SCRIPT = None   # the on-screen masking script, built in main() from the lab's .env

WORK = Path(sys.argv[1] if len(sys.argv) > 1 else "take-work").resolve()
REHEARSE = os.environ.get("REHEARSE") == "1"
SAMPLE = os.environ.get("SAMPLE", "1") == "1"   # the mock-first cut is the default per the standards
HEADLESS_REAL = os.environ.get("HEADLESS_REAL") == "1"
# MA6's approval variant this take records (2026-12-05): its wording ("ma6-real" for lab-ciba, "ma6-<variant>-real" otherwise) and its claim. Set it to what the lab runs (MA_MA6_APPROVAL).
MA6_APPROVAL = os.environ.get("MA6_APPROVAL", "lab-ciba")
THEME = os.environ.get("THEME", "light")
APP = os.environ.get("APP_URL", "http://127.0.0.1:7832")
PROFILE_NAME = os.environ.get("PROFILE", "laptop")
PROFILES = {"monitor": dict(viewport=(1920, 1080), dsf=1, scale=1.3, font="L"),
            "laptop": dict(viewport=(1200, 779), dsf=2, scale=1.0, font="S")}
_prof = PROFILES[PROFILE_NAME]
VW, VH = (int(os.environ.get("VW", 0)) or _prof["viewport"][0]), (int(os.environ.get("VH", 0)) or _prof["viewport"][1])
SCALE = float(os.environ.get("SCALE", _prof["scale"]))
SPOTLIGHT = os.environ.get("SPOTLIGHT") != "0"   # the spotlight (owner 2026-11-30, on by default): a caption with a target dims the rest of the page and magnifies the target; SPOTLIGHT=0 records without it
PROOF = os.environ.get("PROOF") != "0"   # the proof strip along the top (owner 2026-11-30): counts computed from the runs recorded so far; PROOF=0 records without it
RAIL = os.environ.get("RAIL") != "0"   # the chapter rail (owner 2026-11-29: on by default): one segment per scene along the bottom; RAIL=0 records without it
CUT = os.environ.get("CUT", "overview")
if CUT not in ("overview", "detail", "stills"): raise SystemExit(f"take.py: CUT must be overview, detail or stills, not {CUT!r}")
STILLS = CUT == "stills"
DETAIL = CUT in ("detail", "stills")
OUT = WORK / ("detail-stills.mp4" if STILLS else (("detail" if DETAIL else "take") + ".mp4" if HEADLESS_REAL else ("detail-sample.mp4" if DETAIL else "sample.mp4")))
CATALOG = ["MA1", "MA2", "MA3", "MA4", "MA5", "MA6", "MA7", "MA8", "MA9", "MA10", "MA11"]   # the full catalog, one intro slide before each (owner, 2026-11-25)
# Three lengths from one script (owner idea 7, 2026-11-30): LENGTH=short|medium|full picks a recipe (scene set, shared speed, short opening); default full is what the take always was.
LENGTH = os.environ.get("LENGTH", "full")
try: RECIPE = lengths.recipe(LENGTH)
except ValueError as e: raise SystemExit(f"take.py: {e}")
SCENES = lengths.scenes_for(LENGTH, HEADLESS_REAL)   # a Real take may walk a different scene set: only scenes whose captions the live tenant's answers back up (claims.py)
REEL = RECIPE["reel"] or DETAIL   # the short cut skips the movie-reel step of each scene (the detail walk is the reel, so it always keeps it)
if os.environ.get("SCENES_ONLY"): SCENES = [u.strip() for u in os.environ["SCENES_ONLY"].split(",") if u.strip() in CATALOG]   # a hand-picked list overrides the recipe (and its length check)
TOTAL = None   # set in main(): sign-in + 2 captions per scene (hops, reel) (overview cut)

def log(*a):
    WORK.mkdir(parents=True, exist_ok=True)
    with (WORK / "take.log").open("a") as f:
        print(*a, file=f, flush=True)

def public_images(slides, rules, assets):
    """Every image any slide of this take can show, mapped to its OCR-checked redacted copy. Refuses before recording."""
    return {s["image"]: onscreen_mask.public_image(s["image"], assets, rules) for s in slides if s and s.get("image")}

def slide_payload(cfg, assets, images):
    """captions.py's flat slide -> the shared overlay's shape (story_bridge.slide_payload).
    A masked take shows only the redacted copy that main() checked; an image it did not check is never shown."""
    if cfg.get("image") and images is not None:
        cfg = {**cfg, "image": images.get(cfg["image"])}   # None (no image) if somehow unchecked: fail safe, without stopping the recorder
    return _slide_payload(cfg, assets)

def clip_window(first, last, delay=0.05, tail=0.8):
    """Where to cut the recorded video (seconds from the start of the page's own recording): from just after the first slide is drawn, so the first page
    of the video is the title (rule 29), to just after the closing slide has been held. A take with no slide is left whole. Returns {'start': s, 'end': s or None}."""
    if first is None: return {"start": 0.0, "end": None}
    start = first + delay   # the slide is painted within a frame of being drawn: the video never shows the page underneath
    return {"start": round(start, 2), "end": round(last + tail, 2) if last is not None else None}

def check_privilege_console():
    """MA5 reads the owner's Privilege Agent Registry from the desktop app's local console (127.0.0.1:8643, name local.procyon.ai). The console only listens while the
    PingOne Privilege app is open and signed in; with it down, MA5 fails Real and the take would show a broken scene. Any HTTP answer counts as up (it answers 302 to /).
    SKIP_CONSOLE_CHECK=1 skips it."""
    import http.client, ssl
    host, port = os.environ.get("CONSOLE_HOST", "local.procyon.ai"), int(os.environ.get("CONSOLE_PORT", "8643"))
    try:
        conn = http.client.HTTPSConnection(host, port, timeout=5, context=ssl._create_unverified_context())   # the console's own self-signed certificate
        conn.request("GET", "/"); conn.getresponse().read(); conn.close()
    except (OSError, http.client.HTTPException) as e:
        raise SystemExit(f"take.py: MA5 needs the PingOne Privilege desktop app open and signed in: its console at {host}:{port} is not answering ({type(e).__name__}). "
                         "Open the app, wait for it to sign in, then run again (SKIP_CONSOLE_CHECK=1 records anyway, and MA5 will fail Real).")

def assemble_stills(raw, live_start, live_end, stills, out):
    """The stills cut's video: the live opening (raw from live_start to live_end), then each still held for its time, joined. One encoding setting for both parts
    (size, 25 fps, yuv420p), so the join needs no re-timing."""
    live_clip, stills_clip, lst = WORK / "stills-live.mp4", WORK / "stills-only.mp4", WORK / "stills.ffconcat"
    enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "25"]
    vf = f"scale={VW}:{VH}:flags=lanczos,fps=25,format=yuv420p"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", str(live_start), "-t", str(round(live_end - live_start, 2)), "-i", str(raw), "-vf", vf, *enc, str(live_clip)], check=True)
    lines = ["ffconcat version 1.0"]
    for png, secs in stills: lines += [f"file '{png}'", f"duration {secs:.2f}"]
    lines.append(f"file '{stills[-1][0]}'")   # the concat demuxer needs the last file repeated for its duration to count
    lst.write_text("\n".join(lines) + "\n")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-vf", vf, *enc, str(stills_clip)], check=True)
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(live_clip), "-i", str(stills_clip), "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", *enc, str(out)], check=True)
    for f in (live_clip, stills_clip, lst): f.unlink(missing_ok=True)

def main():
    global OPENING_SLIDE, CLOSING_SLIDE, STEPS, SLIDES, TOTAL
    WORK.mkdir(parents=True, exist_ok=True)
    if HEADLESS_REAL and "MA5" in SCENES and os.environ.get("SKIP_CONSOLE_CHECK") != "1": check_privilege_console()
    result = {"ok": False}
    try:   # the wording, from the lab's /api/captions (the one shared parser), checked to be this checkout's captions.md
        OPENING_SLIDE, CLOSING_SLIDE, STEPS, SLIDES = captions.load(APP, Path(__file__).parent / "captions.md")
    except ValueError as e:
        log("cannot read the wording:", e); raise SystemExit(f"take.py: {e}")
    if HEADLESS_REAL:   # a Real recording never carries Mock wording: swap in every "<key>-real" variant, then refuse while anything about to be shown still reads as Mock
        OPENING_SLIDE, CLOSING_SLIDE, STEPS, SLIDES = captions.real_wording(OPENING_SLIDE, CLOSING_SLIDE, STEPS, SLIDES)
        if MA6_APPROVAL != "lab-ciba":   # another MA6 variant: its own wording, or no take
            k6 = f"ma6-{MA6_APPROVAL}"
            if f"{k6}-real" not in STEPS or f"{k6}-real" not in SLIDES: raise SystemExit(f"take.py: no '{k6}-real' slide and step in video/captions.md for MA6_APPROVAL={MA6_APPROVAL}")
            STEPS["ma6"] = STEPS[f"{k6}-real"]; SLIDES["ma6"] = SLIDES[f"{k6}-real"]
        used = {"opening": OPENING_SLIDE if not RECIPE["opening"] else SLIDES.get(RECIPE["opening"]), "closing": CLOSING_SLIDE, "compare": SLIDES.get("compare"), "observability": SLIDES.get("observability")}
        for uc in SCENES: used[f"slide {uc.lower()}"] = SLIDES.get(uc.lower()); used[f"step {uc.lower()}"] = STEPS.get(uc.lower())
        if RECIPE["signin"] and not DETAIL: used["step signin"] = STEPS.get("signin")
        used["step hops"] = STEPS.get("hops")
        left = captions.real_wording_left({k: v for k, v in used.items() if v})
        if left:
            log("Mock wording left in a Real take:", left)
            raise SystemExit(f"take.py: a Real take cannot record wording that reads as Mock ({', '.join(f'{k}: {w!r}' for k, w in left.items())}): add a '-real' variant in video/captions.md")
    if RECIPE["opening"]:   # the short cut's own opening slide (captions.md "# Slide: opening-short"): a missing one is refused before anything is recorded
        if RECIPE["opening"] not in SLIDES: raise SystemExit(f"take.py: LENGTH={LENGTH} needs the slide '# Slide: {RECIPE['opening']}' in video/captions.md (and a lab serving it)")
        OPENING_SLIDE = SLIDES[RECIPE["opening"]]
    # Every take is masked (the sample too): real hosts from the lab's .env never reach the page.
    global MASK_SCRIPT
    env_file = Path(os.environ.get("MASK_ENV", str(Path.home() / "Development/meridian-air-LAB/.env")))
    try:
        rules = onscreen_mask.mask_rules(env_file)
    except (OSError, onscreen_mask.MaskConfigError) as e:
        log("no on-screen masks: refusing the take"); raise SystemExit(f"take.py: cannot build the on-screen masks from {env_file} ({type(e).__name__}): a public video must not show real hosts; set MASK_ENV to the lab's .env")
    MASK_SCRIPT = onscreen_mask.mask_script(rules)
    log("on-screen masks:", len(rules["pairs"]), "rules,", len(rules["detect"]), "leak detectors")
    ASSETS = Path(__file__).parent / "assets"
    images = public_images([OPENING_SLIDE, CLOSING_SLIDE, *SLIDES.values()], rules, ASSETS)
    log("slide images: redacted copies checked by OCR:", len(images))
    with sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            tempfile.mkdtemp(prefix="meridian-take-"), headless=True,
            viewport={"width": VW, "height": VH}, device_scale_factor=_prof["dsf"], color_scheme="light",
            record_video_dir=str(WORK / "pw-video"),
            record_video_size={"width": VW, "height": VH})
        if MASK_SCRIPT: ctx.add_init_script(MASK_SCRIPT)   # first, so nothing real is ever drawn
        ctx.add_init_script("window.__cmScale = " + json.dumps(SCALE) + ";")
        if HEADLESS_REAL:   # the side panel beside the run is catalog text about the product (routing, rewrites, injection): a Real take shows only what the run shows
            ctx.add_init_script("document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '.cprail,[data-catalog],.agno [data-side=cp]{display:none !important} .agno:has(.cprail){grid-template-columns:auto 6px minmax(0,1fr) !important}'; document.documentElement.appendChild(st); });")
            # the step detail's "RFC info" column is general teaching text ("Each verdict has a decision id ..."), not what this run showed: start it closed
            ctx.add_init_script("try { localStorage.setItem('cal.ev.rfcInfo', '0'); } catch (e) {}")
        ctx.add_init_script("window.__rail = " + json.dumps(RAIL) + ";")
        ctx.add_init_script("window.__pillText = " + json.dumps("SAMPLE: simulated stand-in, not a live run" if SAMPLE and not HEADLESS_REAL else None) + ";")
        ctx.add_init_script(overlay_script())
        # The Real-or-mock modal would cover the take: pre-dismiss it for both modes (the lab's storageKey is "ma-mode").
        ctx.add_init_script("try { sessionStorage.setItem('ma-mode-seen-mock', '1'); sessionStorage.setItem('ma-mode-seen-real', '1'); } catch (e) {}")
        # The take's own bubble sizing (owner 2026-11-25): smaller caption bubbles than the shared overlay's default,
        # so more of the app shows through. Only width and font; placement logic still measures the drawn bubble.
        ctx.add_init_script("""
          document.addEventListener('DOMContentLoaded', () => {
            const S = window.__cmScale || 1; const st = document.createElement('style'); st.id = 'cm-take-style';
            st.textContent = `.story-bub{width:${Math.round(360 * S)}px !important;font:${Math.round(15 * S)}px/1.35 system-ui,sans-serif !important;padding:${Math.round(11 * S)}px ${Math.round(15 * S)}px ${Math.round(11 * S)}px ${Math.round(52 * S)}px !important}
              .story-bub .n{width:${Math.round(28 * S)}px;height:${Math.round(28 * S)}px;font:700 ${Math.round(15 * S)}px/${Math.round(28 * S)}px system-ui !important}
              .story-bub h3{padding-right:${Math.round(52 * S)}px !important}   /* the "2 of 3" counter sits top right: a long title ran under it (shared overlay) */
              .story-bub ul{margin:${Math.round(6 * S)}px 0 0 !important} .story-bub li{font-size:${Math.round(13 * S)}px !important}`
              + (window.__rail ? `.cm-pill{bottom:${Math.round(92 * S)}px !important}` : '');   // the chapter rail sits along the bottom: the SAMPLE pill rides above it
            document.documentElement.appendChild(st);
          });
        """)
        # A slide whose title or verdict cannot be read against its card is a bug of the shared overlay (the #782 conversion drew a white title on a --surface card, white in the light
        # theme; the dark-card fix is in the shared sheets and arrives with the next re-vendor). Until then, and as a guard after it, the take reads the contrast of what the slide
        # drew and gives an unreadable title or verdict the page's own text colour. A readable slide is never touched.
        ctx.add_init_script("""
          window.__fixSlideContrast = () => {
            const rgb = (c) => (c.match(/[\\d.]+/g) || []).slice(0, 4).map(Number);
            const lum = (c) => { const v = rgb(c).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
            const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
            const card = document.querySelector('.story-slide .card:not(.rcpt)'); if (!card) return 0;
            const bg = getComputedStyle(card).backgroundColor; let fixed = 0;
            card.querySelectorAll('h1, .verdict').forEach((e) => { if (ratio(getComputedStyle(e).color, bg) < 3) { e.style.setProperty('color', 'var(--text)', 'important'); fixed += 1; } });
            return fixed;
          };
        """)
        if RECORD := (SAMPLE or HEADLESS_REAL) and not REHEARSE:   # the page's own video starts when the page is created: make it ours, so the clip window is measured from the same moment
            initial = list(ctx.pages); page = ctx.new_page(); clock0 = time.monotonic()
            for p in initial: p.close()
        else:
            page = ctx.pages[0] if ctx.pages else ctx.new_page(); clock0 = time.monotonic()
        clip = {"first": None, "last": None}   # seconds from clock0: when the first slide is drawn and when the closing slide has been held
        marks = []   # (seconds from the start of the delivered video, label): where each scene begins, for the rail's clock and the chapters file
        # Rule 27: the run answer the page already receives carries the lab's own record of the run (`run.runObservability`). Keep the latest one per scene,
        # only the fields the receipt shows (the server has already masked them); nothing is requested again and nothing is made up.
        obs_last = {"rec": None, "hops": None}
        def _grab_obs(resp):
            try:
                if resp.request.method == "POST" and "/api/run/" in resp.url and resp.ok:
                    run = (resp.json() or {}).get("run") or {}
                    obs_last["hops"] = [proof_inputs.compact_hop(h) for h in run.get("hops") or [] if isinstance(h, dict)]   # a few fields per hop: never a header, a token or a body
                    ro = run.get("runObservability")
                    if isinstance(ro, dict) and isinstance(ro.get("rows"), list):
                        obs_last["rec"] = {"source": ro.get("source"), "rows": [{k: r.get(k) for k in ("seq", "at", "atExact", "layer", "origin", "outcome", "message", "label")} for r in ro["rows"] if isinstance(r, dict)]}
            except Exception as e:
                log("run-observability capture:", type(e).__name__)
        page.on("response", _grab_obs)
        page.goto(APP + "/")
        page.wait_for_selector('[data-testid="mode-select"]')
        if page.locator('[data-testid="theme-select"]').count():
            page.select_option('[data-testid="theme-select"]', THEME)
        # The Agent detail tab first: the setup sidebar (the shared Rail, with its edge toggle) lives there, the Chat tab has none.
        page.evaluate("() => { document.querySelector('[data-testid=\"nav-agent\"]')?.click(); }")
        page.wait_for_timeout(600)
        # The setup sidebar opens collapsed (owner, 2026-11-25), so chat and evidence have the room. A fresh recording browser has no saved choice;
        # if one ever left it open, collapse it before anything is recorded.
        if page.locator('[data-testid="rail-toggle"][aria-expanded="true"]').count():
            page.click('[data-testid="rail-toggle"]')
            page.wait_for_timeout(400)
            log("setup sidebar collapsed")
        # The evidence column shows the MOVIE REEL, never the sequence diagram (owner, 2026-11-25: the video uses the reel). It opens on Sequence, so switch it
        # once here; the choice holds for the whole take.
        if page.locator('[data-testid="evtab-reel"]').count():
            page.click('[data-testid="evtab-reel"]'); page.wait_for_timeout(400)
            log("evidence column on the movie reel")
        page.wait_for_timeout(1500)
        # the page's own mode (the badge): a headerless /api/info reports the DEFAULT workspace, not this page's
        page_mode = lambda: page.inner_text('[data-testid="mode-badge"]').strip().lower()
        mode = page_mode()
        log("lab mode:", mode)
        if HEADLESS_REAL and mode != "real":
            # through the UI: the button row (Sign in) is React state, an API-only switch leaves the page still in mock
            page.select_option('[data-testid="mode-select"]', "real"); page.wait_for_timeout(1200)
            mode = page_mode()
            log("switched to real for the real cut; mode:", mode)
        if HEADLESS_REAL and mode != "real":
            raise RuntimeError("HEADLESS_REAL needs Real mode; could not switch it")
        if SAMPLE and not HEADLESS_REAL and mode == "real":
            page.select_option('[data-testid="mode-select"]', "mock"); page.wait_for_timeout(800)
            log("switched to mock for the sample cut")
        RUN_MODE = "real" if mode == "real" else "mock"   # the mode the take actually RECORDS in (after the switch above), for the proof strip, the counts and every chip
        REAL = RUN_MODE == "real"
        result.update(mode=RUN_MODE)
        count = {"n": 0}
        HOLD = speed_factor(page, lengths.speed_for(LENGTH, REAL))   # the shared speed for this length (hold.js SPEEDS): every hold below is multiplied by it
        acct = {"hold": 0.0, "run_wait": 0.0}        # the holds the video will contain (summed, so a rehearsal can predict the length) and the time spent waiting for runs
        result.update(length=LENGTH, speed=lengths.speed_for(LENGTH, REAL), hold_factor=HOLD)
        stills = []                       # (png, seconds to hold it) in order, the stills cut only
        live = {"on": STILLS, "end": None}   # the stills cut records the opening live (until the first scene's walk starts), then captures stills
        stills_dir = WORK / "stills"
        def still(secs):
            """The stills cut: one screenshot of what the live take would have shown, held for the time the live take would have held it."""
            stills_dir.mkdir(parents=True, exist_ok=True)
            page.wait_for_timeout(250)   # let the overlay finish painting
            png = stills_dir / f"{len(stills) + 1:04d}.png"
            page.screenshot(path=str(png)); stills.append((png, float(secs)))
        TOTAL = (1 if RECIPE["signin"] and not DETAIL else 0) + (2 if REEL else 1) * len(SCENES)   # captions only (slides are not counted): sign-in (not in the short cut), then per scene the hop list and the reel
        shots = os.environ.get("REHEARSE_SHOTS")

        def video_t():
            """Seconds into the DELIVERED video right now: the live clip's own time, or, once the stills cut is on stills, the live opening plus every still held so far."""
            if clip["first"] is None: return 0.0
            if STILLS and not live["on"]: return (live["end"] - clip["first"] - 0.05) + sum(sec for _, sec in stills)
            return max(0.0, time.monotonic() - clock0 - (clip["first"] + 0.05))

        scene_labels = {}; rail_labels = {}
        def set_proof(uc):
            """The proof strip along the top: counts over the runs recorded so far, computed by the shared proof.js from their own hop lists (a count it cannot compute is left out, never 0).
            Nothing before the first scene's run is recorded, so nothing is drawn under the opening slide."""
            if not PROOF: return
            done = {k: v for k, v in (result.get("hops") or {}).items() if k in SCENES and SCENES.index(k) <= SCENES.index(uc)}
            if not done: return page.evaluate("() => window.__cm.proof(null)")
            counts = page.evaluate("([h, m]) => window.__proof.proofCounts(h, m)", [proof_inputs.proof_hops(done, REAL), RUN_MODE])
            drawn = page.evaluate("c => window.__proof.proofCells(c)", counts)
            page.evaluate("o => window.__cm.proof(o)", dict(cells=drawn["cells"], tag=drawn["tag"], elapsed=chapters.clock(video_t())))

        def set_rail(uc, step, steps):
            """The chapter rail under the bubbles and every slide, at this scene and step (RAIL=1). The clock is the video's own."""
            set_proof(uc)
            if not RAIL or uc not in rail_labels: return
            page.evaluate("o => window.__cm.rail(o)", dict(scenes=[dict(key=u, label=rail_labels[u]) for u in SCENES], index=SCENES.index(uc), step=step, steps=steps, elapsed=chapters.clock(video_t())))

        def snap(name):
            if REHEARSE and shots:
                page.wait_for_timeout(300); Path(shots).mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(Path(shots) / f"{name}.png"))

        def bubble(key, target=None, lines=None, secs=None, prefer=None):
            """One numbered caption, drawn by the shared overlay and held for the shared formula. {hops} in the wording is the page
            engine's live fill (Story mode); the video shows the hop lines beside the text instead, so the placeholder is dropped here."""
            st = STEPS[key]
            caption(st["title"], st["text"].replace(" {hops}", ""), target=target, lines=lines, secs=secs, prefer=prefer, basis=st.get("basis"))

        def caption(title, text, target=None, lines=None, secs=None, prefer=None, n=None, total=None, basis=None):
            """A caption with wording given here (the per-scene diagram shots), not from captions.md. n/total override the take's own count (the detail cut counts steps within a scene)."""
            count["n"] += 1
            if basis:   # the shared check first: a chip the run cannot back up is not drawn, and the take is not ok (a `proven` chip in a Mock run is refused)
                bad = page.evaluate("([b, m, h]) => window.__proof.basisCheck({basis: b}, {mode: m, hops: h})", [basis, RUN_MODE, proof_inputs.proof_hops(result.get("hops") or {}, REAL)])
                if bad: log("basis refused:", bad); result.setdefault("basis_problems", []).extend(bad); basis = None
                else: result.setdefault("basis_chips", []).append(dict(kind=basis["kind"], source=basis.get("source"), title=title[:60]))
            page.evaluate("o => window.__cm.cap(o)", dict(n=n if n is not None else count["n"], total=total if total is not None else TOTAL, title=title, text=text, target=target, lines=lines, prefer=prefer, spot=bool(SPOTLIGHT and target), basis=basis))
            snap(f"step-{count['n']:02d}")
            base_s = secs if secs is not None else hold_bubble(page, text, lines)
            floor_s = 0.0 if secs is not None else read_floor_bubble(page, text, lines)   # a step with its own fixed seconds (a prompt step) has no floor, as in the live engine
            hold_s = max(base_s * HOLD, min(floor_s, base_s))   # Faster shortens the padding, never the reading time; the floor never lengthens past the Normal hold (hold.js holdMs)
            acct["hold"] += hold_s
            if STILLS and not live["on"]: still(hold_s)   # captured, not waited out
            else: page.wait_for_timeout(int(hold_s * 1000 * (0.04 if REHEARSE else 1)))
            page.evaluate("() => window.__cm.clear()")

        def show_slide(cfg, name="slide"):
            payload = slide_payload(cfg, ASSETS, images)
            if clip["first"] is None: clip["first"] = time.monotonic() - clock0
            page.evaluate("o => window.__cm.slide(o)", payload)
            if page.evaluate("() => window.__fixSlideContrast()"): log(f"{name}: an unreadable title or verdict was given the page's text colour (shared overlay bug, see take.py)")
            snap(name)
            slide_s = _hold_slide(page, payload)   # the shared formula (ceiling 15 s at Normal)
            if payload.get("style") == "compare": slide_s = max(slide_s, 8.0)   # the shared formula counts only the lead and verdict; the two sides need reading time too (still under the 15 s cap). The reading floor below also counts only the lead and verdict, so a compare slide is exempt from it: its 8 s minimum is the video's own (the live Story has no compare slide yet)
            slide_s = max(slide_s * HOLD, min(read_floor_slide(page, payload), slide_s))   # at this length's speed, but Faster never goes below the reading time (capped at the Normal hold, as hold.js holdMs)
            acct["hold"] += slide_s
            if STILLS and not live["on"]:
                still(slide_s)
            else:
                total_ms = int(slide_s * 1000 * (0.04 if REHEARSE else 1))
                pre_ms = min(6000, int(total_ms * 0.45))
                page.wait_for_timeout(pre_ms)
                page.evaluate("() => window.__cm.scrollSlide()")   # the shared overlay scrolls a tall card to its verdict
                page.wait_for_timeout(max(0, total_ms - pre_ms))
            page.evaluate("() => window.__cm.clear()")
            if name == "closing": clip["last"] = time.monotonic() - clock0

        def walk_frames(uc):
            """The detail cut: click every frame of the reel and explain it (owner, 2026-11-25). No pop-up: the detail panel sits right under the reel, so the
            step is scrolled into view and the lab's own highlights do the pointing: the colored "Look at" line, then the warm-highlighted fields that matter.
            The words come from the page (the hop's own narrative, key fact and decision), so they always match what this run did."""
            frames = page.eval_on_selector_all('[data-testid^="frame-"]', "els => els.map(e => e.dataset.testid)")
            page.wait_for_timeout(600)
            for i, fid in enumerate(frames, 1):
                if STILLS and live["on"]:   # the live opening ends here: from the first explained step on, the video is stills
                    live["end"] = time.monotonic() - clock0; live["on"] = False; log(f"live clip ends at {live['end']:.1f}s; stills from here")
                page.evaluate("() => window.scrollTo(0, 0)")
                set_rail(uc, i - 1, len(frames))
                page.click(f'[data-testid="{fid}"]')
                page.wait_for_selector('[data-testid="step-detail"]', timeout=10000)
                page.wait_for_timeout(500 if not REHEARSE else 50)
                # 1. Explain the step with the reel still in view (the selected frame is lit), pointing at "What happened".
                info = page.evaluate("""() => {
                    const q = (s) => document.querySelector(s); const t = (e) => (e ? e.textContent.trim().replace(/\\s+/g, ' ') : '');
                    return { title: t(q('[data-testid="step-detail"] h3')), status: t(q('[data-testid="sdp-status"]')), narrative: t(q('[data-testid="sdp-narrative"]')), decision: t(q('[data-testid="decision"]')) };
                }""")
                head = f"{uc} · {info['title']}" + (f" ({info['status']})" if info["status"] and info["status"].lower() != "done" else "")
                hop = next((h for h in (result.get("hops") or {}).get(uc, []) if h.get("title") == info["title"] and h.get("source") != "not-run"), None)
                caption(head, (info["narrative"] if len(info["narrative"]) <= 300 else info["narrative"][:300].rsplit(" ", 1)[0] + "…") or info["title"], target='[data-testid="sdp-narrative"]', prefer="below", n=i, total=len(frames),
                        basis=proof_inputs.basis_for_hop(hop, uc, REAL) if hop else None)   # the chip comes from the hop's own record: in a Real take `proven` (the hop is in this run), in Mock its first versioned citation, else simulated (a Mock run proves nothing)
                # 2. Then the field that matters. Open every collapsed field of the request and response so the values (grant type, scope, tool,
                #    arguments) are on screen, pick the most telling visible one (the tool and its arguments first, the bare status last) and scroll to it.
                hot = page.evaluate("""() => {
                    document.querySelectorAll('[data-testid="step-detail"] details:not([open])').forEach((d) => { d.open = true; });
                    const t = (e) => (e ? e.textContent.trim().replace(/\\s+/g, ' ') : '');
                    // The most telling field first: the decision, the tool and its arguments, the money and the pushed details, scope and grant;
                    // tokens, trace ids and the bare HTTP status last (they are on every hop and say little).
                    const rows = [...document.querySelectorAll('[data-testid="step-detail"] .jform__row[data-hot="true"]')].filter((r) => r.getClientRects().length > 0);
                    const leaf = (k) => k.split('.').pop();
                    const score = (r) => {
                        const k = t(r.querySelector('.jform__k')), v = t(r.querySelector('.jform__v')), l = leaf(k);
                        if (l === 'status') return 90;
                        if (/authorization|access_token|id_token|refresh_token|traceparent|secret/i.test(k) || v.length > 100) return 80;
                        if (l === 'decision') return 0; if (l === 'tool' || k.endsWith('params.name')) return 1; if (k.includes('arguments')) return 2;
                        if (l === 'amount' || l === 'authorization_details') return 3; if (l === 'scope' || l === 'grant_type') return 4; return 50;
                    };
                    rows.sort((a, b) => score(a) - score(b));
                    document.querySelectorAll('[data-cm-pick]').forEach((e) => e.removeAttribute('data-cm-pick'));
                    const r = rows[0];
                    if (!r || score(r) >= 80) return null;   // tokens, trace ids and the bare HTTP status say little: no second caption for this step
                    r.setAttribute('data-cm-pick', '1');
                    return { key: t(r.querySelector('.jform__k')).replace(/^calls\\[\\d+\\]\\./, ''), val: t(r.querySelector('.jform__v')) };
                }""")
                if info["decision"]:
                    page.evaluate("() => document.querySelector('[data-testid=\"decision\"]').scrollIntoView({ block: 'center' })")
                    page.wait_for_timeout(300 if not REHEARSE else 50)
                    caption(head, f"The decision: {info['decision'][:160]}", target='[data-testid="decision"]', prefer="left", secs=4, n=i, total=len(frames))
                elif hot:
                    val = hot["val"] if len(hot["val"]) <= 70 else hot["val"][:40] + "… (shortened)"
                    page.evaluate("() => document.querySelector('[data-cm-pick]').scrollIntoView({ block: 'center' })")
                    page.wait_for_timeout(300 if not REHEARSE else 50)
                    caption(head, f"Highlighted: {hot['key']}" + (f" = {val}" if val else "") + ". This is the field that matters in this step.",
                            target='[data-cm-pick]', prefer="left", secs=4, n=i, total=len(frames))
            set_rail(uc, len(frames), len(frames))
            page.evaluate("() => window.scrollTo(0, 0)")

        def run_scene(uc, key, wait_s=25):
            # The prompt picker is a <select> (wtt-select, options wtt-opt-<uc>) since the dropdown
            # replaced the chip wall (2026-11-23): select by value, it fires onSay and resets itself.
            obs_last["rec"] = None; obs_last["hops"] = None
            t_run = time.monotonic()
            page.select_option('[data-testid="wtt-select"]', uc)
            # The evidence column (and its count line) lives on the Agent detail tab; the chat tab is the
            # default view, so bring the evidence into view before waiting for the run to start.
            if page.locator('[data-testid="evidence-count"]').count() == 0:
                page.evaluate("() => { const t = document.querySelector('[data-testid=\"nav-agent\"]'); if (t) t.click(); }")
            # The count line names the run it shows ("MA3 · 9 hops · REAL"); before this scene's run lands it still shows the previous scene's (or "nothing run yet").
            # A real-mode run can take 5-10 s (MA7 once slower still), so allow up to 40 s, then a short settle: no fixed stretch of idle screen.
            # A Real run that waits for a person (MA6's approval) lands only after they approve: wait as long as the lab does (claims.run_wait_s).
            deadline = time.time() + max(wait_s, claims.run_wait_s(uc, HEADLESS_REAL and not REHEARSE))
            while time.time() < deadline:
                if page.inner_text('[data-testid="evidence-count"]').strip().startswith(uc + " "):
                    break
                page.wait_for_timeout(400)
            else:
                raise RuntimeError(f"{uc}: the run never started")
            acct["run_wait"] += time.monotonic() - t_run   # the lab's own answering time (a rehearsal's is meaningless and is not used)
            page.wait_for_timeout(2000 if not REHEARSE else 300)
            ev = page.inner_text('[data-testid="evidence-count"]').strip()
            # A Real run that shows "+N not in this run" lost a hop to a transient failure (the SE gateway, or the registry, did not answer in time under
            # the recorder's load): run the scene again, up to twice, so the take shows a complete run. Mock always lists the hops it does not run, so
            # this is Real only. Every retry is logged and counted in result.json (a take that never recovers still records its blemish there).
            tries = 0
            # Never for an approval scene (MA6): its "not in this run" is the outcome (no approval, no refund call), and every re-run sends the person another push (2026-12-05).
            while HEADLESS_REAL and " REAL" in ev and "not in this run" in ev and tries < 2 and claims.CLAIMS.get(uc) != "approval":
                tries += 1
                log(f"{uc}: incomplete Real run ({ev!r}); retry {tries}")
                page.select_option('[data-testid="wtt-select"]', uc)
                page.wait_for_timeout(15000 if not REHEARSE else 500)   # the re-run shows the same text, so wait a window long enough for a Real run
                ev = page.inner_text('[data-testid="evidence-count"]').strip()
            if tries: result.setdefault("retries", {})[uc] = tries
            log(f"{uc}: evidence={ev!r}")
            result[f"{uc}_evidence"] = ev
            if obs_last["rec"]: result.setdefault("obs", {})[uc] = obs_last["rec"]   # the record of THIS run (a re-run replaces it)
            if obs_last["hops"]: result.setdefault("hops", {})[uc] = obs_last["hops"]
            set_proof(uc)   # the strip counts THIS scene's run from the moment its caption is up (it used to lag one scene behind: the run was only counted at the next scene)
            if HEADLESS_REAL and uc in claims.UNCHECKED: result.setdefault("claims_unchecked", {})[uc] = claims.UNCHECKED[uc]   # a claim no hop can show: not checked, listed for a person
            if HEADLESS_REAL:   # the captions of this scene claim an outcome (claims.py): check it against the live run's own hops BEFORE any caption is recorded as if the run had shown it
                met, expected, saw = claims.check(uc, obs_last["hops"], approval=MA6_APPROVAL) if obs_last["hops"] else (False, claims.SAYS[claims.CLAIMS.get(uc)], "no run record was captured")
                result.setdefault("claims", {})[uc] = dict(expected=expected, saw=saw, met=met)
                if not met:
                    why = f"{uc}: the captions claim {expected}; the live run showed {saw}. That is the tenant's policy, not something the take can change or fake."
                    log(why); result.setdefault("claim_unmet", {})[uc] = why
                    if not REHEARSE:   # a rehearsal only reports (it is how the recipe is chosen); a recording stops here, before minutes of video of a claim the run did not show
                        result["ok"] = False; (WORK / "result.json").write_text(json.dumps(result, indent=1))
                        raise SystemExit("take.py: " + why)
            # The details the owner asked the video to show (2026-11-25): open every hop of this run so the
            # request/response JSON is on screen, then point the caption at the expanded hop list. The hop
            # labels come from the page, so the bubble names the tools this run actually used.
            if not DETAIL:
                page.evaluate("() => { const t = document.querySelector('[data-testid=\"hops-toggle\"]'); if (t && t.textContent.includes('Open all')) t.click(); }")
                page.wait_for_timeout(600)
                hops = page.eval_on_selector_all('[data-testid="hop"] summary .hop__label', "els => els.slice(0, 4).map(e => e.textContent.trim())")
                hop_lines = hops if hops else []
                if len(hops) > 4: hop_lines.append(f"... {len(hops)} hops in all")
                bubble(key, target='[data-testid="hops"]', lines=hop_lines or None, prefer="left")
            if not REEL:   # the short cut: the hop list caption is the scene; no reel page, so nothing to go back from
                set_rail(uc, 1, 1)
                return
            # The Movie reel page (owner, 2026-11-25: the reel is easier to follow than the sequence diagram, so the video
            # uses it). The page opens on the sequence tab; switch to the reel before anything is shown.
            page.click('[data-testid="full-sequence"]')
            page.wait_for_selector('[data-testid="page-sequence"]', timeout=15000)
            page.click('[data-testid="full-tab-reel"]')
            page.wait_for_selector('[data-testid="page-reel"]', timeout=15000)
            page.wait_for_timeout(1200)
            if DETAIL:
                walk_frames(uc)
            else:
                # A step the chat had selected would leave its detail open under the reel and hide behind the caption: show the reel alone.
                page.evaluate("() => { const b = document.querySelector('[aria-label=\"Close step detail\"]'); if (b) b.click(); }")
                page.wait_for_timeout(300)
                set_rail(uc, 1, 2)
                caption(f"{uc} · movie reel",
                        "One frame per hop of this run, left to right: who it ran on, what it did, the one fact that matters and the verdict. Click a frame for its detail.",
                        target='[data-testid="page-reel"] .fullpage__main', prefer="below", secs=6)
                set_rail(uc, 2, 2)
            page.click('[data-testid="back-to-chat"]')
            page.wait_for_selector('[data-testid="wtt-select"]', timeout=15000)

        show_slide(OPENING_SLIDE, name="slide-opening")
        if HEADLESS_REAL:
            page.click('[data-testid="sign-in"]')
            page.wait_for_selector('[data-testid="signin-password"]', timeout=10000)
            pw = os.environ.get("MA_VIDEO_PASSWORD")
            if not pw:
                raise RuntimeError("HEADLESS_REAL needs MA_VIDEO_PASSWORD in the environment (never committed)")
            page.fill('[data-testid="signin-password"]', pw)
            t_sign = time.monotonic()
            page.click('[data-testid="signin-submit"]')
            page.wait_for_selector("text=Signed in", timeout=30000)
            acct["run_wait"] += time.monotonic() - t_sign; log(f"real sign-in took {time.monotonic() - t_sign:.1f}s (waiting for the tenant, not scripted)")   # the tenant's own latency, like a run's: reported, not counted against the target
        if not DETAIL and RECIPE["signin"]: bubble("signin", target='[data-testid="mode-select"]', prefer="below")
        for uc in SCENES:
            scene_labels[uc] = chapters.scene_label((SLIDES.get(uc.lower()) or {}).get("title") or uc) or uc
            rail_labels[uc] = chapters.rail_label(uc, (SLIDES.get(uc.lower()) or {}).get("title") or uc, real=HEADLESS_REAL) or uc
        marks.append((0.0, "Intro"))
        for uc in SCENES:
            slide = SLIDES.get(uc.lower())
            marks.append((video_t(), scene_labels[uc]))
            set_rail(uc, 0, 2 if (REEL and not DETAIL) else 1)   # under the intro slide (the slide covers it), and the first thing seen when the slide goes
            if slide:
                show_slide(slide, name=f"slide-{uc.lower()}")   # the intro: title, products used, the value (owner: a clear slide between use cases)
            run_scene(uc, uc.lower())
        if RAIL: page.evaluate("() => window.__cm.rail(null)")   # the closing slide is clean, and so is the frame after it
        if PROOF: page.evaluate("() => window.__cm.proof(null)")   # the strip is gone before the closing slides (the opening slide has none yet)
        cs = SLIDES.get("compare")   # an allowed call and a refused call side by side: both resolved from the runs just recorded, and refused (not drawn, take not ok) unless proof.js approves the pair
        cs_scenes = {str(cs.get(k) or "").split(":")[0] for k in ("left_hop", "right_hop")} if cs else set()
        if cs and cs.get("style") == "compare" and not cs_scenes <= set(SCENES):   # a recipe that does not walk both scenes has nothing to compare: no slide (and no failure)
            log(f"compare slide skipped: this take does not walk {sorted(cs_scenes - set(SCENES))}")
        elif cs and cs.get("style") == "compare":
            left, right = proof_inputs.compare_sides(result.get("hops"), cs.get("left_hop"), cs.get("right_hop"))
            problems = page.evaluate("([l, r]) => window.__proof.compareCheck(l, r)", [left, right])
            if problems:
                log("compare slide refused:", problems); result["compare_problems"] = problems
            else:
                diff = page.evaluate("([l, r]) => window.__proof.compareDiff(l, r).text", [left, right])
                if RAIL: page.evaluate("() => window.__cm.rail(null)")
                marks.append((video_t(), "Compare"))
                show_slide({**cs, "left": left, "right": right, "diff": diff}, name="compare")
                result["compare"] = dict(left=left.get("id"), right=right.get("id"), diff=diff)
        rs = SLIDES.get("observability")   # the run receipt (rule 27): what the recorded runs left behind, drawn from their own records
        if rs and rs.get("style") == "receipt":
            a, b, left = receipt.receipt_lines(result.get("obs"), permitted=receipt.permitted_scene(SCENES))
            if left: log(f"receipt: {left} row(s) left out (a run with no timed row)")
            if a or b:
                if RAIL: page.evaluate("() => window.__cm.rail(null)")
                marks.append((video_t(), "Receipt"))
                show_slide({**rs, "col_a_lines": a, "col_b_lines": b}, name="receipt")
                result["receipt_rows"] = len(a) + len(b)
            else: log("receipt: no run record was captured, so no receipt slide")
        if RAIL: page.evaluate("() => window.__cm.rail(null)")
        marks.append((video_t(), "Close"))
        show_slide(CLOSING_SLIDE, name="closing")
        page.wait_for_timeout(200 if REHEARSE else 1500)
        if MASK_SCRIPT:   # a public video: no real value may have been on the page at ANY point of this take
            try: leaks = page.evaluate("() => window.__onscreenMaskLeaks ? window.__onscreenMaskLeaks() : -1")
            except Exception: leaks = -1
            result["mask_leaks"] = leaks; log("on-screen mask check: leaks =", leaks)
            if leaks != 0: log("WARNING: real values reached the page (or the mask did not load): do not publish this take")
        blemished = [k[:-9] for k, v in result.items() if k.endswith("_evidence") and HEADLESS_REAL and " REAL" in v and "not in this run" in v]
        if blemished: log("WARNING: scenes that still show hops not run after the retries:", blemished); result["blemished"] = blemished
        result["ok"] = result.get("mask_leaks", 0) == 0 and not blemished and not result.get("compare_problems") and not result.get("basis_problems") and not result.get("claim_unmet")   # a take that leaked, or still shows a failed hop, is never ok
        result["clip"] = clip_window(clip["first"], clip["last"]); log("clip window (s):", result["clip"])
        video = page.video
        ctx.close()
        if video and STILLS:
            path = video.path()
            if path and Path(path).exists() and stills and live["end"] is not None:
                raw = WORK / "stills-raw.mp4"; Path(path).replace(raw)
                assemble_stills(raw, clip["first"] + 0.05, live["end"], stills, OUT)
                raw.unlink(missing_ok=True)
                result["stills"] = len(stills); result["live_s"] = round(live["end"] - clip["first"], 1); result["stills_s"] = round(sum(sec for _, sec in stills), 1)
                result["ok"] = result["ok"] and OUT.exists(); log("video:", OUT, f"({result['live_s']}s live + {result['stills_s']}s of {len(stills)} stills)")
            else:
                result["ok"] = False; log("WARNING: no stills were captured, or the live clip never ended: no video")
        elif video:
            path = video.path()
            if path and Path(path).exists():
                out = WORK / ("sample-raw.mp4" if SAMPLE else "take-raw.mp4")
                Path(path).replace(out)
                w = result["clip"]; cut = ["-ss", str(w["start"])] + (["-t", str(round(w["end"] - w["start"], 2))] if w["end"] is not None else [])
                subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *cut, "-i", str(out), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", str(OUT)], check=True)
                out.unlink(missing_ok=True)
                log("video:", OUT)
        result["scenes"] = [dict(start=round(t, 1), label=label) for t, label in marks]
        if (SAMPLE or HEADLESS_REAL) and not REHEARSE:
            total = (result.get("live_s", 0) + result.get("stills_s", 0)) if STILLS else (clip["last"] + 0.8 - clip["first"] - 0.05 if clip["first"] is not None and clip["last"] is not None else None)
            ch = chapters.chapters_text(marks, total)
            (WORK / "chapters.txt").write_text(ch)
            log("chapters:", f"{len(ch.splitlines())} written to chapters.txt" if ch else "fewer than 3 usable chapters: no chapters.txt content")
            # The length check (idea 7): the scripted length (the video minus the time spent waiting for the lab to answer) within 10% of this length's target.
            # Only the overview cut has these targets; a hand-picked SCENES_ONLY list or a detail cut is reported, not gated.
            result["run_wait_s"] = round(acct["run_wait"], 1)
            if total is not None:
                result["duration_s"] = round(total, 1); result["net_s"] = round(lengths.net_seconds(total, acct["run_wait"]), 1)
                gated = CUT == "overview" and not os.environ.get("SCENES_ONLY")
                ok_len, msg, tgt = lengths.check_duration(LENGTH, total, acct["run_wait"], HEADLESS_REAL) if gated else (True, f"{LENGTH}: {total:.0f}s, not gated (a hand-picked scene list or a {CUT} cut)", None)
                result["target_s"] = tgt; result["length_check"] = msg; log("length:", msg)
                if not ok_len: result["ok"] = False
        elif REHEARSE:
            result["predicted_s"] = round(lengths.predict_seconds(acct["hold"], len(SCENES), REEL), 1); result["holds_s"] = round(acct["hold"], 1)
            result["target_s"] = lengths.target_for(LENGTH, HEADLESS_REAL); log("predicted length (s):", result["predicted_s"], "target:", result["target_s"])
        (WORK / "result.json").write_text(json.dumps(result, indent=1))
        log("result:", json.dumps(result))

if __name__ == "__main__":
    main()

# AirGuard Airlines video (standalone lab): one tour of the trust plane, mock cut first

Follows the demo family's video standards: `AI-DEMO-Standalone/shared/story/VIDEO.md`.
Order of work: `SCRIPT.md` (sources first) -> `captions.md` (wording) -> **sample** -> review -> live take.

One part: sign-in (mock persona), then scenes MA1, MA2, MA7, MA5, MA6, MA4, MA9 via the WHAT-TO-TYPE dropdown, opening and closing with a slide.

    # sample: mock stand-ins, headless, labelled SAMPLE (no tenant, no gateway, no IdP)
    PORT=7845 ALLOW_MOCK_SIGNIN=1 node server/src/index.js        # from the repo root (mock lab)
    APP_URL=http://127.0.0.1:7845 SAMPLE=1 python3 video/take.py /tmp/ma-sample   # -> sample.mp4

    # rehearsal (fast, no video; REHEARSE_SHOTS=dir keeps a still per caption and slide)
    APP_URL=http://127.0.0.1:7845 REHEARSE=1 SAMPLE=1 REHEARSE_SHOTS=/tmp/ma-shots python3 video/take.py /tmp/ma-rehearse

    # live take (the lab in Real mode with the LIVE route): exact-size headless recording is the default
    HEADLESS_REAL=1 APP_URL=http://127.0.0.1:7832 PROFILE=monitor python3 video/take.py <dir>   # 1920x1080, app text L
    HEADLESS_REAL=1 APP_URL=http://127.0.0.1:7832 PROFILE=laptop  python3 video/take.py <dir>   # 1800x1169, app text S

**Two cuts (owner, 2026-11-25), both on the Movie reel page** (it reads easier than the sequence diagram, so the sequence shot is gone):

    # overview (default): intro slide, hop list, the reel — per scene
    HEADLESS_REAL=1 APP_URL=http://127.0.0.1:7832 PROFILE=monitor python3 video/take.py <dir>                 # -> take.mp4
    # detail: per scene, every reel frame is clicked and explained; the fields that matter are highlighted
    CUT=detail HEADLESS_REAL=1 APP_URL=http://127.0.0.1:7832 PROFILE=monitor python3 video/take.py <dir>      # -> detail.mp4
    CUT=detail SCENES_ONLY=MA1,MA4 ...                                                                         # a shorter detail cut

**The stills cut (owner, 2026-11-25, hybrid):** `CUT=stills ... python3 video/take.py <dir>` makes the detail video from screenshots of ONE real run instead of a long live recording. The opening (opening slide, sign-in, the first scene's run) stays a short live clip; from the first explained step on, every caption and slide is captured as a still and held for the time the live take would have held it, then ffmpeg joins them (`detail-stills.mp4`, 1920x1080, 25 fps). Same walk, same wording, same masks and leak check as the detail cut; only the capture differs, so a scene is re-made with `SCENES_ONLY=MA4` and no real-time recording, and the file is a fraction of the size. Three scenes: 34 s live + 265 s of 47 stills = 5 min 9 s, 11 MB.

The detail cut has no pop-up: the step-detail panel sits right under the reel, so each step gets (1) a caption on "What happened" with the reel still in view
(the selected frame is lit), then (2) the page scrolls to the most telling field — the decision, else the tool/arguments, money, scope or grant type, never a
token or the bare HTTP status — which the lab highlights in warm color, with a caption naming it. All wording comes from the page (the hop's own narrative,
key fact and decision), so it always matches what the run did. Collapsed request/response fields are opened first so the values are on screen.

**Before a Real take:** the PingOne Privilege desktop app must be open and signed in. MA5 reads the Agent Registry from its local console (`local.procyon.ai:8643`), which only listens while the app's session is up. `take.py` checks this first and stops with a message if it is down (`SKIP_CONSOLE_CHECK=1` skips the check).

**The video uses the live Story's own code (2026-11-24).** `take.py` has no copy of the pop-up code, the hold formulas or the wording parser: the pop-ups and slides are the vendored `web/src/story/overlay.js`, the holds are `web/src/story/hold.js` (Normal speed is what the video always did), and the wording is whatever the running lab serves at `GET /api/captions` (the shared Story parser reading `captions.md`; this lab's `GET /api/story` is its cast story, so the video wording uses a different route). `story_bridge.py` turns the vendored modules into classic scripts for the browser; `video/test_story_bridge.py` (run by `node --test test/videoBridge.test.js` / `npm test`) fails if take.py grows its own copy. So the lab must be running (it always had to be), and to change a pop-up or a hold you change `shared/story` in AI-DEMO-Standalone and re-vendor. A rehearsal of this version gave stills matching the previous take.py's apart from random workspace ids in the evidence-count text (8 of 11 stills differ only there); the old-vs-new bubble frame differs in 0.5% of pixels.

Needs node (with the repo's `node_modules`), python3 with playwright and pillow, ffmpeg, and tesseract (`brew install tesseract`). `out/` and `assets/` are gitignored. This lab's scenes show no real tenant data in the mock cut, so no `assets/` console screenshots or `.redacted.jpg` pairs are needed; if a Real cut ever puts a hostname, client id or policy name on screen, follow the masking rules in the A2A lab's `video/README.md` and `onscreen_mask.py`'s leak checks (already wired into `take.py`).

The first page of a published video is its title (rule 29). `take.py` cuts each headless recording to start just before the first slide is drawn, and to stop just after the closing slide has been held; the window is in `result.json` as `clip`. So the app page the recording opens on is not in the video. The take refuses to claim success (`result.json`) unless all 7 scene runs completed with their expected evidence lines and the on-screen mask found no leaks; sign-in uses the lab's mock sign-in (`ALLOW_MOCK_SIGNIN=1` must be set, and the lab must be in Mock mode unless `HEADLESS_REAL=1`).

**Chapter rail (owner, 2026-11-29, on by default):** every take draws a rail along the bottom, one segment per scene with the current scene named and the video's own clock, under the caption bubbles and under every slide (so the opening and closing slides stay clean). `RAIL=0` records without it. Every take also writes `chapters.txt` beside the video (`0:00 Intro`, one line per scene, a `Close` line; empty if fewer than 3 chapters of at least 10 s) and lists the scene start times in `result.json` under `scenes`. The scene names come from the intro slides' titles in `captions.md` (the part before the dash), so a wording change renames the chapter.

## Three lengths from one script (owner idea 7, 2026-11-30)

`LENGTH=short|medium|full` (default `full`, what the take always was) picks a **recipe** in `lengths.py`: a scene set, whether each scene also shows the movie reel, a speed name from the shared `hold.js` (`slower` / `normal` / `faster`: the live Story's own speeds, never a number of ours) and, for the short cut, a shorter opening slide (`# Slide: opening-short` in `captions.md`).

| Length | Target | Scenes | Speed | Reel step | Opening |
|---|---|---|---|---|---|
| `short` | about 2:35 Mock (target 155 s, predicted by a rehearsal), about 2:15 Real (target 125 s net) | MA1 (a permit), MA3 (a refusal with its reason), MA6 (a person approves big money) | faster (x0.67) | skipped | `opening-short` |
| `medium` | about 6:05 (target 365 s; it was 5:00 until the readable holds, 2026-12-01) | MA1, MA2, MA3, MA6, MA7, MA10 (front door, LLM keys, budget refusal, human approval, the attack, keys that never touch the agents) | normal | yes | the usual one |
| `full` | 11:30 (Real) | all eleven | normal | yes | the usual one |

**Each length is its own take and its own file, not a cut of the long one.** The chapter rail is baked into the recorded frames (one segment per recorded scene), so cutting scenes out of a recording would leave a rail that names scenes the viewer never sees; re-drawing it over a cut is possible but means re-encoding and a second rail code path for no gain, since a take costs minutes. Every length passes every gate (wording hash, masking, redacted stills, frame review, owner approval) on its own file.

**The length check.** `result.json` carries `length`, `speed`, `hold_factor`, `target_s`, `duration_s` (what the viewer watches), `run_wait_s` (time spent waiting for the lab to answer a run: reported, not counted, so a slow Real gateway cannot fail a good take) and `net_s` (= duration minus run wait). The take is `ok: false` when `net_s` is not within 10% of the target. `full` has a target only for a Real take (690 s, the Real overview); a mock sample of it has no gateway latency, so its length is reported and not gated. A hand-picked `SCENES_ONLY` list or a `CUT=detail|stills` take is reported, never gated. A rehearsal records nothing and so has no duration: it writes `holds_s` and `predicted_s` (the shared holds summed, plus a per-scene overhead calibrated on recordings, plus the 0.8 s clip tail).

**chapters.txt in the short cut.** Chapters need 10 s and at least three. The short cut's opening slide is under 10 s, so it merges forward (the first scene starts the list at 0:00 and keeps its name); the Close line is left out. The short cut therefore ships `0:00 The passenger books / 0:31 The CFO sleeps at night / 0:58 The $4,000 refund`.

**Wording.** `# Slide: opening-short` is new wording in `captions.md` (a shorter lead, one line per column, the same sample verdict): the owner approves it with the rest of the wording, and the live Story ignores it (it is a slide key, not a step).

**Recorded and predicted (2026-11-30, mock SAMPLE, monitor profile):**

| Length | Recorded | Predicted from the holds |
|---|---|---|
| short | **yes, before the 2026-12-01 readable holds: 91.2 s (net 90.3 s, target 90 s); the targets changed and are not re-measured except the Real short. Since 2026-12-03 the Real short is MA2 and MA3 (a rehearsal predicts 124 s, target 125 s; no take of it has been recorded yet)**; an earlier take 90.5 s | 89.5 s from the rehearsal (the per-scene overhead was calibrated on the full sample and the no-reel saving on these two takes) |
| medium | **not recorded** | 364.2 s from a 2026-12-01 Mock rehearsal (334.1 s of holds + 6 scenes), target 365 s; Real rehearsal the same day 387.0 s (356.8 s of holds), inside the window. Before the readable holds it was 297.5 s (267.3 s of holds). Predicted, not measured. A Real medium take is refused by the claims gate: MA2, MA3, MA6 and MA7 are not backed by the live tenant |
| full | not re-recorded here; the 2026-11-29 mock sample was 508.2 s | 599.2 s from the 2026-12-01 Mock rehearsal (544.5 s of holds + 11 scenes), reported, not gated; Real rehearsal the same day 643.2 s (588.5 s of holds), inside the 690 s window (621-759 s). A Real full take is refused by the claims gate: MA2, MA3, MA4, MA6 and MA7 are not backed by the live tenant |

Re-calibrate `SCENE_OVERHEAD_S` / `NO_REEL_SAVING_S` in `lengths.py` after a recorded medium take.

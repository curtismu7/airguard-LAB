"""Loads the video's wording from the lab's GET /api/captions into the shapes take.py uses: OPENING_SLIDE, CLOSING_SLIDE, SLIDES (a dict of slide key -> slide
with title/lead/col_a_heading/col_a_lines/col_b_heading/col_b_lines/verdict and optionally image and wide) and STEPS (a dict of step key -> {title, text}).

There is ONE parser of captions.md: the shared Story parser in the lab's server (server/src/story/captions.js, vendored from AI-DEMO-Standalone/shared/story).
The live Story and this video both read what it serves, so they cannot disagree about the wording. Edit captions.md (the format is described at its top), not
this file. (The lab's GET /api/story serves the vertical cast story to the UI, so the wording route takes the other name.) The lab must be running (take.py
runs against it anyway).
"""
import hashlib, json, os, urllib.error, urllib.request
from pathlib import Path

def _flat(slide):
    try:
        compare = slide.get("style") == "compare"   # a compare slide has no columns: it names the two hops it compares (resolved by the take from the run)
        a = slide.get("colA") or {}; b = slide.get("colB") or {}
        return {
            "image": slide.get("image"), "wide": bool(slide.get("wide")), "style": slide.get("style"), "header": slide.get("header"), "title": slide["title"], "lead": slide["lead"],
            "col_a_heading": a["heading"] if not compare else None, "col_a_lines": list(a["lines"]) if not compare else [],
            "col_b_heading": b["heading"] if not compare else None, "col_b_lines": list(b["lines"]) if not compare else [],
            "left_hop": slide.get("leftHop"), "right_hop": slide.get("rightHop"),
            "verdict": slide["verdict"],
        }
    except (KeyError, TypeError) as e:
        raise ValueError(f"/api/captions: a slide is missing {e}") from None

def from_captions(story):
    """The /api/captions document -> (opening, closing, steps, slides)."""
    for k in ("opening", "closing", "slides", "steps"):
        if k not in story:
            raise ValueError(f"/api/captions: the wording has no '{k}'")
    try:
        steps = {k: {"title": v["title"], "text": v["text"], "basis": v.get("basis")} for k, v in story["steps"].items()}
    except (KeyError, TypeError) as e:
        raise ValueError(f"/api/captions: a step is missing {e}") from None
    return _flat(story["opening"]), _flat(story["closing"]), steps, {k: _flat(v) for k, v in story["slides"].items()}

def load(app_url, local_file=None, timeout=15):
    """Fetch the wording from the running lab and convert it. With `local_file` (the repo's captions.md) the lab must be serving THAT file's bytes: a lab built before an edit would
    otherwise record stale wording without a sign (set ALLOW_STALE_WORDING=1 to record anyway)."""
    try:
        with urllib.request.urlopen(app_url.rstrip("/") + "/api/captions", timeout=timeout) as r:
            story = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:   # the lab answers 500 with {"error": "...names the problem..."} when captions.md is broken
        try: detail = json.loads(e.read().decode()).get("error")
        except Exception: detail = None
        raise ValueError(detail or f"/api/captions answered HTTP {e.code}") from None
    except (urllib.error.URLError, OSError) as e:
        raise ValueError(f"the lab is not reachable at {app_url} ({e}): the video reads its wording from the running lab") from None
    if not isinstance(story, dict):
        raise ValueError(f"{app_url} answered /api/captions with something that is not the Story wording (is this the lab?)")
    if "error" in story:
        raise ValueError(story["error"])
    if local_file is not None and os.environ.get("ALLOW_STALE_WORDING") != "1":
        try: want = hashlib.sha256(Path(local_file).read_bytes()).hexdigest()
        except OSError as e: raise ValueError(f"cannot read {local_file} to check the lab's wording against it ({e})") from None
        if story.get("sourceSha256") != want:
            raise ValueError("the lab is serving a different captions.md than " + str(local_file) + " (its wording is stale or from another checkout): recreate the lab's "
                             "container (`docker compose up -d --no-deps --force-recreate <service>`; a single-file bind mount keeps the old file until then), "
                             "or set ALLOW_STALE_WORDING=1 to record anyway")
    return from_captions(story)

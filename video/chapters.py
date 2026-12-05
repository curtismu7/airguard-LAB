"""Chapter marks for a recorded cut: one per scene, read from where take.py started each scene, never typed. Three jobs, all pure (no browser, no clock):
  scene_label(title)          the short name a scene's intro-slide title gives the rail ("MA1 · The passenger books — MCP through one front door" -> "The passenger books")
  rail_label(id, title)       the even shorter name the rail shows (at most 16 characters, so no segment is cut off at 1920 px): the lab's own table, else scene_label cut at 16
  clock(seconds)              m:ss (h:mm:ss from an hour), the elapsed text on the rail
  chapters_text(marks, total) the YouTube chapters list ("0:00 Intro" first; every chapter at least 10 s; at least 3, else nothing, because YouTube ignores a short list)
"""
import re

def scene_label(title, limit=28):
    t = re.sub(r"^\s*[A-Z]{1,4}\d+\s*[·:.\-–—]\s*", "", title or "").strip()   # the scene id is on screen elsewhere
    t = re.split(r"\s+[—–]\s+|\s*:\s+", t, maxsplit=1)[0].strip() or (title or "").strip()
    return t if len(t) <= limit else t[: limit - 1].rsplit(" ", 1)[0] + "…"

# Short names for the rail only (the segments are ~150 px wide at 1920). The captions.md titles are NOT changed (wording gate); chapters.txt keeps the full labels.
RAIL_SHORT = {"MA1": "Passenger books", "MA2": "Copilot's brain", "MA3": "CFO sleeps", "MA4": "AWS partner", "MA5": "Agent badges", "MA6": "$4,000 refund",
              "MA7": "The attack", "MA8": "Gold data", "MA9": "Govern & audit", "MA10": "Key broker", "MA11": "Auditor asks"}
RAIL_MAX = 16
# A Real take tells a different story for these scenes (approved "-real" slide titles): the rail repeats those words, not the Mock nicknames.
# MA6 (2026-12-05): a Real run shows no amount, so the Mock "$4,000 refund" never appears there; "A refund" is in all three approved MA6 variant titles.
RAIL_SHORT_REAL = {"MA2": "The copilot asks", "MA3": "A runaway loop", "MA6": "A refund", "MA10": "A model call"}

def rail_label(scene_id, title, real=False):
    sid = str(scene_id).upper()
    return (real and RAIL_SHORT_REAL.get(sid)) or RAIL_SHORT.get(sid) or scene_label(title, RAIL_MAX)

def clock(seconds):
    s = max(0, int(seconds))
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"

def chapters_text(marks, total, min_len=10.0):
    """marks: [(seconds_from_video_start, label)] in order. The first is moved to 0:00 (the opening slide is the first frame). A chapter shorter than `min_len` is merged:
    into the one before it, or, for the FIRST chapter (a short opening slide, as in the short cut), into the one after it, which then starts at 0:00 (a short opening must not
    swallow the first scene's name). total: the video's length in seconds (the last chapter is measured against it). Returns the text, or '' if fewer than 3 chapters remain."""
    ch = [[0.0 if i == 0 else float(t), label] for i, (t, label) in enumerate(marks)]
    while len(ch) > 1:
        ends = [c[0] for c in ch[1:]] + [total if total is not None else float("inf")]
        short = next((i for i, c in enumerate(ch) if ends[i] - c[0] < min_len), None)
        if short is None: break
        if short == 0: ch.pop(0); ch[0][0] = 0.0      # the opening is too short to be a chapter: the first scene starts the list
        else: ch.pop(short)                            # merged into the one before (a last chapter too short to matter is simply left out)
    return "" if len(ch) < 3 else "\n".join(f"{clock(t)} {label}" for t, label in ch) + "\n"

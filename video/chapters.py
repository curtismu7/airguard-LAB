"""Chapter marks for a recorded cut: one per scene, read from where take.py started each scene, never typed. Three jobs, all pure (no browser, no clock):
  scene_label(title)          the short name a scene's intro-slide title gives the rail ("MA1 · The passenger books — MCP through one front door" -> "The passenger books")
  clock(seconds)              m:ss (h:mm:ss from an hour), the elapsed text on the rail
  chapters_text(marks, total) the YouTube chapters list ("0:00 Intro" first; every chapter at least 10 s; at least 3, else nothing, because YouTube ignores a short list)
"""
import re

def scene_label(title, limit=28):
    t = re.sub(r"^\s*[A-Z]{1,4}\d+\s*[·:.\-–—]\s*", "", title or "").strip()   # the scene id is on screen elsewhere
    t = re.split(r"\s+[—–]\s+|\s*:\s+", t, maxsplit=1)[0].strip() or (title or "").strip()
    return t if len(t) <= limit else t[: limit - 1].rsplit(" ", 1)[0] + "…"

def clock(seconds):
    s = max(0, int(seconds))
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60}:{s % 60:02d}"

def chapters_text(marks, total, min_len=10.0):
    """marks: [(seconds_from_video_start, label)] in order. The first is moved to 0:00 (the opening slide is the first frame). A chapter shorter than `min_len`
    is merged into the one before it. total: the video's length in seconds (the last chapter is checked against it). Returns the text, or '' if fewer than 3 chapters remain."""
    kept = []
    for t, label in marks:
        if not kept: kept.append([0.0, label]); continue
        if t - kept[-1][0] < min_len: continue
        kept.append([float(t), label])
    if len(kept) > 1 and total is not None and total - kept[-1][0] < min_len: kept.pop()
    return "" if len(kept) < 3 else "\n".join(f"{clock(t)} {label}" for t, label in kept) + "\n"

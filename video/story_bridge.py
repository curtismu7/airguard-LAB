"""The bridge between take.py (Python, drives a browser) and the shared Story code (JavaScript, vendored byte for byte in ../web/src/story/).

The recorded video and the live Story must look and time the same, so the video does NOT carry its own copy of the pop-up code or the hold formulas: it takes both from the
vendored shared files. This module turns them into classic scripts the browser can run at page start (the vendored files are ES modules: only their `export` keywords are
stripped, nothing else is changed), and gives take.py the three things it needs:
  overlay_script(scale, pill_text)  the init script that defines window.__cm (cap, slide, clear, rail, proof, scrollSlide), window.__storyHold (bubbleHold, slideHold) and
                                    window.__proof (the shared checks and counts: compareCheck, compareDiff, basisCheck, proofCounts, proofCells)
  slide_payload(cfg, assets_dir)    a captions slide (the flat shape captions.py returns) in the shape the shared overlay draws
  speed_factor(page, name)          the shared speed (slower / normal / faster) as a multiplier of a hold
  hold_bubble / hold_slide          evaluate the shared hold formulas in the page (so Normal speed IS the live Story's Normal speed)
Nothing here is a copy of shared logic: change the canonical files in AI-DEMO-Standalone/shared/story, re-vendor, and the video follows.
"""
import base64, json, re
from pathlib import Path

STORY_DIR = Path(__file__).resolve().parent.parent / "web" / "src" / "story"

def classic(name):
    """A vendored ES module as a classic script: `export` keywords removed, and nothing else. It must have no imports (hold.js and overlay.js have none)."""
    src = (STORY_DIR / name).read_text()
    out = re.sub(r"^export\s+(const|function|class|let)\s", r"\1 ", src, flags=re.M)
    if re.search(r"^\s*(export|import)\b", out, re.M):
        raise ValueError(f"{name}: not a plain module any more (an import or a non-trivial export): extend story_bridge.classic before using it")
    return out

# take.py's own additions around the shared overlay: the SAMPLE pill, the reel pop-out pushed to the left edge (so the caption bubble sits beside it) and widened at the
# large scale, and the hidden protocolVersion row.
GUARD = "  if (window.__cm) return;"   # a second injection in one page does nothing

GLUE_BODY = r"""
  const S = window.__cmScale || 1;
  const ov = createOverlay({ scale: S, follow: false });   // follow: false: a caption is drawn once and stays exactly there, as the video always did
  window.__cm = { clear: ov.clear, cap: (o) => ov.cap(o), slide: (o) => ov.slide(o), rail: (o) => ov.rail(o), proof: (o) => ov.proof(o), scrollSlide: ov.scrollSlide };
  window.__proof = { compareCheck: compareCheck, compareDiff: compareDiff, basisCheck: basisCheck, proofCounts: proofCounts, proofCells: proofCells };   // the shared proof.js: the take asks these BEFORE it draws
  window.__storyHold = { bubbleHold: bubbleHold, slideHold: slideHold, speedFactor: speedFactor, readFloorSecs: readFloorSecs, slideWords: slideWords, bubbleWords: bubbleWords, unreadable: unreadable };
  // Stacking as before: caption bubble < the SAMPLE pill < a slide (the shared overlay's slide is one above its bubble, so the slide is raised one more).
  const css = `.story-slide{z-index:${OVERLAY_Z + 7} !important}
  .cm-pill{position:fixed;right:14px;bottom:12px;z-index:${OVERLAY_Z + 6};background:#1d232b;color:#f2f4f7;border:1px solid #3a4350;border-radius:999px;padding:4px 14px;font:700 13px system-ui,sans-serif;pointer-events:none}
  .reel-backdrop{justify-content:flex-start !important;padding-left:20px !important}
  .reel-dialog{width:min(${Math.round(880 * S)}px,100%) !important}`;
  const ensure = () => {
    if (!document.documentElement || document.getElementById('cm-style')) return;
    const st = document.createElement('style'); st.id = 'cm-style'; st.textContent = css; document.documentElement.appendChild(st);
    const pill = document.createElement('div'); pill.className = 'cm-pill'; pill.textContent = window.__pillText || ''; if (!window.__pillText) pill.style.display = 'none'; document.documentElement.appendChild(pill);
  };
  document.addEventListener('DOMContentLoaded', ensure); ensure();
  setInterval(() => { document.querySelectorAll('.aws__card dt').forEach((dt) => { if (dt.textContent === 'protocolVersion') { dt.style.display = 'none'; if (dt.nextElementSibling) dt.nextElementSibling.style.display = 'none'; } }); }, 250);
  window.__authUrl = null;
"""

def overlay_script():
    """One self-contained function: the shared names (words, holdMs, createOverlay ...) stay inside it, so nothing of ours can collide with the page's own scripts, and running it
    twice in one page is harmless. Only window.__cm and window.__storyHold are visible to take.py."""
    return ";(() => {\n" + GUARD + "\n" + classic("hold.js") + "\n" + classic("overlay.js") + "\n" + classic("proof.js") + "\n" + GLUE_BODY + "})();\n"

def slide_payload(cfg, assets_dir):
    """captions.py's flat slide -> the shared overlay's shape. An image is read from the local, gitignored assets folder (nothing ships in the repo)."""
    image = None
    if cfg.get("image"):
        raw = (Path(assets_dir) / cfg["image"]).read_bytes()
        image = "data:image/jpeg;base64," + base64.b64encode(raw).decode()
    base = dict(image=image, header=cfg.get("header"), title=cfg["title"], lead=cfg["lead"], verdict=cfg["verdict"], wide=bool(cfg.get("wide")), style=cfg.get("style"))
    if cfg.get("style") == "compare":   # no columns: the two sides the take resolved from the run (proof.js compareCheck passed), and the pill between them
        return dict(base, colA=None, colB=None, left=cfg.get("left"), right=cfg.get("right"), diff=cfg.get("diff"))
    return dict(base, colA=dict(heading=cfg["col_a_heading"], lines=cfg["col_a_lines"]), colB=dict(heading=cfg["col_b_heading"], lines=cfg["col_b_lines"]))

def hold_bubble(page, text, lines=None):
    """Seconds a numbered caption is held: the shared formula, evaluated in the page (the video's own words-times-0.30-plus-2.2, minimum 5)."""
    return float(page.evaluate("([t, l]) => window.__storyHold.bubbleHold(t, l)", [text, list(lines or [])]))

def hold_slide(page, payload):
    """Seconds a slide is held at Normal: the shared formula (ceiling 15 s since 2026-11-30)."""
    return float(page.evaluate("(p) => window.__storyHold.slideHold(p)", payload))

def read_floor_bubble(page, text, lines=None):
    """The least seconds a caption's words need (hold.js readFloorSecs at 220 words per minute): no speed takes a hold below it."""
    return float(page.evaluate("([t, l]) => window.__storyHold.readFloorSecs(window.__storyHold.bubbleWords(t, l))", [text, list(lines or [])]))

def read_floor_slide(page, payload):
    """The least seconds a slide's words (lead, column lines, verdict) need to be read."""
    return float(page.evaluate("(p) => window.__storyHold.readFloorSecs(window.__storyHold.slideWords(p))", payload))

def speed_factor(page, name):
    """The shared Story speed as a multiplier of a hold (normal 1, faster 0.67, slower 1.5): the live Story's own numbers, read from the vendored hold.js."""
    return float(page.evaluate("(n) => window.__storyHold.speedFactor(n)", name))

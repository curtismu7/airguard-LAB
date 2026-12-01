"""Three lengths from one script (owner idea 7, 2026-11-30): LENGTH=short|medium|full picks a RECIPE for take.py. Pure: no browser, no clock.

A recipe is a scene set, whether each scene also shows the movie reel, a speed name from the shared hold.js (slower / normal / faster: the live Story's own speeds, never a number of ours) and, for the short cut, a
shorter opening slide. Each length is its OWN take and its own file: the chapter rail is baked into the recorded frames (one segment per recorded scene), so cutting scenes
out of a longer recording would leave a rail that names scenes the viewer never sees. Every length passes every gate on its own file.

  duration_s   the delivered video's length (what the viewer watches)
  run_wait_s   the time the take spent waiting for the lab to answer a run (a Real run can take seconds; a mock run is instant). It is reported and NOT counted against the target:
               the target is the scripted length, and a slow gateway must not make a good take fail
  net_s        duration_s - run_wait_s: what the target is checked against, within TOLERANCE (10%)
"""
TOLERANCE = 0.10
CLIP_TAIL_S = 0.8        # take.py ends the clip this long after the closing slide has been held
SCENE_OVERHEAD_S = 4.9   # per scene, besides the holds: the select, the settle, expanding the hops, opening the reel. Calibrated on the 2026-11-29 full mock sample: 508.2 s measured, 454.0 s of holds, 11 scenes
NO_REEL_SAVING_S = 2.0   # per scene when the reel step is skipped (its page switches and waits). Calibrated on two recorded short samples (2026-11-30): net 89.8 s and 90.3 s for 80.9 s of holds, 3 scenes

RECIPES = {
    # The story in three scenes: a permit (MA1, one front door), a refusal with its reason (MA3, a budget cap), a human approving big money (MA6, CIBA + PingID).
    # Real (2026-11-30 rehearsal of all scenes against the live tenant): every scene answers allowed, with the same chain: no refusal (MA3, MA7), no hold (MA6), no LLM hop (MA2), no decision at all (MA4). Only a scene
    # whose caption the run backs can be recorded (claims.py), so the Real short cut is MA1 (a permit) and MA10 (the credential swap). Two scenes at the fastest shared speed scripted about 80 s until 2026-11-30, when the readable-holds change (slides held at least their reading time at Faster, docs/specs/2026-11-30-readable-holds.md in AI-DEMO-Standalone) made them 123 s net (measured), so the Real target is 125 s. The owner watched that take and said it looks good. The Mock target (three scenes) went from 90 s to 155 s the same way: a rehearsal on 2026-12-01 PREDICTED 156.2 s (predict_seconds, not a recorded take), so record a Mock short sample and correct this number if it measures differently.
    "short":  dict(label="2:35 Mock, 2:15 Real", target_s=dict(sample=155, real=125), scenes=["MA1", "MA3", "MA6"], scenes_real=["MA1", "MA10"], speed="faster", speed_real="faster", opening="opening-short", signin=False, reel=False),
    # The pillars in six: front door, LLM routing and virtual keys, the budget refusal, the human approval, the attack blocked, keys that never touch the agents.
    # Medium and full: the readable-holds change (2026-11-30) lengthened their holds (medium 267 s to 334 s, full 454 s to 545 s), so a 2026-12-01 Mock rehearsal PREDICTS medium at 364.2 s (predict_seconds, not a recorded take) and the target moves from 300 to 365 (the short cut went the same way, 90 to 155). A Real rehearsal the same day (REHEARSE=1 HEADLESS_REAL=1, nothing recorded) predicts medium at 387.0 s (inside 328-402 s) and full at 643.2 s (inside the 690 s window, 621-759 s), so both Real targets stand. NEITHER REAL CUT CAN BE RECORDED YET: the claims gate (claims.py) refuses them because the tenant's MA3 and MA7 refusals and MA6 hold do not fire (and MA2 shows no llm-plan hop, MA4 no decision); only the short cut's MA1 and MA10 are backed.
    "medium": dict(label="6:05", target_s=dict(sample=365, real=365), scenes=["MA1", "MA2", "MA3", "MA6", "MA7", "MA10"], speed="normal", opening=None, signin=True, reel=True),
    # What exists: all eleven scenes. 11:30 is the Real overview; a mock sample has no gateway latency, so its length is reported but not gated.
    "full":   dict(label="11:30", target_s=dict(sample=None, real=690), scenes=["MA1", "MA2", "MA3", "MA4", "MA5", "MA6", "MA7", "MA8", "MA9", "MA10", "MA11"], speed="normal", opening=None, signin=True, reel=True),
}
LENGTHS = tuple(RECIPES)

def scenes_for(name, real):
    """The scene list of this length in this mode. A recipe may carry its own `scenes_real` (the scenes whose CAPTIONS the live tenant's answers actually back up: see claims.py); Mock always walks `scenes`."""
    r = recipe(name)
    return list((r.get("scenes_real") if real and r.get("scenes_real") else r["scenes"]))

def speed_for(name, real):
    r = recipe(name)
    return (r.get("speed_real") if real and r.get("speed_real") else r["speed"])

def recipe(name):
    if name not in RECIPES: raise ValueError(f"LENGTH must be one of {', '.join(LENGTHS)}, not {name!r}")
    return RECIPES[name]

def target_for(name, real):
    """The target in seconds for this length in this mode, or None when the length is reported but not gated."""
    return recipe(name)["target_s"]["real" if real else "sample"]

def net_seconds(duration_s, run_wait_s):
    return max(0.0, float(duration_s) - float(run_wait_s or 0.0))

def check_duration(name, duration_s, run_wait_s, real):
    """(ok, message, target_s). ok is True when there is no target, or net_s is within TOLERANCE of it."""
    t = target_for(name, real)
    net = net_seconds(duration_s, run_wait_s)
    if t is None: return True, f"{name}: {net:.0f}s scripted, no target in this mode (reported, not gated)", None
    lo, hi = t * (1 - TOLERANCE), t * (1 + TOLERANCE)
    if lo <= net <= hi: return True, f"{name}: {net:.0f}s scripted is within 10% of {t}s", t
    return False, f"{name}: {net:.0f}s scripted is outside {lo:.0f}-{hi:.0f}s (target {t}s)", t

def predict_seconds(hold_s, n_scenes, reel=True):
    """The delivered length a take will have, from its holds (the shared formulas, summed) and the scenes it walks. Used by a rehearsal, which records nothing."""
    return hold_s + n_scenes * (SCENE_OVERHEAD_S - (0 if reel else NO_REEL_SAVING_S)) + CLIP_TAIL_S

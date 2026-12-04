"""The closing run-receipt slide's body lines, built from the rule-27 records the take captured (result["obs"]), never typed and never invented.
One line per chosen row, in the format the shared overlay's receipt style reads:  HH:MM:SS.mmm  <layer label>  [tag]  <message>
  origin simulated -> [simulated]   response -> [reply]   logged -> [logged]   not-logged -> [not logged]
This lab reads no product log, so a `logged` row cannot occur in its records; if one ever did it is shown as logged, because the record says so.
A row with no time (a not-logged layer) takes the start of its run's window (the earliest time the same run's other rows carry); a run with no timed row at all contributes nothing and is counted in `left_out`.
"""
import claims
import re

LAYER = {"person": "Person", "agent": "Agent", "authorize": "Authorize", "privilege": "Privilege", "gateway": "Gateway", "resource": "Resource"}
TAG = {"simulated": "simulated", "response": "reply", "logged": "logged", "not-logged": "not logged"}

def hhmmss(r):
    t = r.get("atExact") or ""
    return t[11:23] if len(t) >= 23 else t[11:19] if len(t) >= 19 else ""

def cut(msg, n=100):
    msg = re.sub(r"\s+", " ", str(msg or "")).strip()
    msg = re.sub(r"^The mock produced no event for this layer\.\s+", "", msg)   # the lab's own first sentence repeats the tag; its reason is the part worth the room
    return msg if len(msg) <= n else msg[: msg.rfind(" ", 0, n - 3)] + " ..."

def scene_lines(rec, limit):
    """Up to `limit` lines of one run's record, one row per layer: the row that says most about that layer (a refusal or block first, else the last allowed row, else the last row),
    and the layers that say most first: a refusal, then the Authorize / gateway / resource decisions, then a layer the lab could not see (named as not logged, with its true reason), then the rest.
    Lines come out in the record's own order."""
    rows = [r for r in (rec or {}).get("rows") or [] if isinstance(r, dict) and r.get("message")]
    timed = [hhmmss(r) for r in rows if hhmmss(r)]
    if not timed: return [], len(rows)
    start = min(timed)
    best = {}
    for i, r in enumerate(rows):
        lay = r.get("layer"); out = r.get("outcome")
        rank = 0 if out in ("refused", "blocked") else 1 if out == "allowed" else 2
        cur = best.get(lay)
        if cur is None or rank < cur[0] or (rank == cur[0] and rank > 0): best[lay] = (rank, i, r)   # a refusal keeps its first row; otherwise the later row wins
    def score(item):
        rank, i, r = item; lay = r.get("layer")
        if rank == 0: return 0
        if r.get("origin") != "not-logged" and rank == 1 and lay in ("authorize", "gateway", "resource", "privilege"): return 1
        if r.get("origin") == "not-logged": return 2
        return 3 if rank == 1 else 4
    pick = sorted(best.values(), key=lambda it: (score(it), it[1]))[:limit]
    pick.sort(key=lambda it: it[1])
    return [f'{hhmmss(r) or start}  {r.get("label") or LAYER.get(r.get("layer"), r.get("layer") or "run")}  [{TAG.get(r.get("origin"), r.get("origin"))}]  {cut(r["message"])}' for _, _, r in pick], 0

def permitted_scene(scenes):
    """The scene whose record fills the receipt's permitted column: the first one the take walks that claims an allowed call."""
    return next((s for s in scenes if claims.CLAIMS.get(s) == "permit"), "MA1")

def receipt_lines(obs, permitted="MA1", refused="MA3", limit=7):
    """(lines_for_column_a, lines_for_column_b, left_out). The permitted scene gets the larger share of the limit, the refused one the rest."""
    a, la = scene_lines((obs or {}).get(permitted), (limit + 1) // 2)
    b, lb = scene_lines((obs or {}).get(refused), limit // 2)
    return a, b, la + lb

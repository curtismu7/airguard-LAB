"""What the take hands the shared proof checks (proof.js: compareCheck, compareDiff, basisCheck, proofCounts, proofCells), built from the hops of the runs it recorded.
Pure (no browser, no clock), and nothing here is typed by hand: every value is copied from a hop's own record. The JavaScript decides whether it is true; this module only
resolves ids and reshapes records.

  compact_hop(hop)                      the few fields of a run's hop the take keeps in result.json (never a header, a token or a body)
  proof_hops(by_scene)                  [{id, ran, decision, origin}] for proofCounts, over the scenes recorded so far
  compare_sides(by_scene, left, right)  (left_side, right_side) for a compare slide; an id is "<scene>:<hop kind>" (for example "MA1:gateway-check"); a side not found is None
  basis_for_hop(hop)                    the basis chip a hop's caption wears: spec (its first versioned citation, from the hop's own record) else simulated (this lab's runs are mock)
Decision points are the ones claims._is_decision names (Authorize, the gateway check, and the Real LLM and A2A calls). Their verdict ok = allowed, deny = refused, anything else (an obligation: a hold) decides nothing yet.
"""
import re
from claims import _is_decision

VERSIONED = re.compile(r"(\b\d{4}-\d{2}-\d{2}\b|\bv?\d+\.\d+(?:\.\d+)?\b|\bRFC\s?\d{3,5}\b|\bdraft-[a-z0-9-]+-\d{2}\b)", re.I)   # the same test as proof.js VERSIONED

def _d(v): return v if isinstance(v, dict) else {}

def compact_hop(h):
    h = _d(h); req = _d(_d(h.get("request")).get("body")); params = _d(req.get("params")); args = _d(params.get("arguments")); res = _d(h.get("response")); body = _d(res.get("body"))
    checks = body.get("checks") if isinstance(body.get("checks"), list) else []
    failed = next((c for c in checks if isinstance(c, dict) and c.get("ok") is False), None) or {}
    refs = _d(h.get("spec")).get("refs")
    return {"n": h.get("n"), "kind": h.get("kind"), "verdict": h.get("verdict"), "source": h.get("source"), "title": h.get("title"),
            "status": res.get("status") if isinstance(res.get("status"), int) else None,
            "method": req.get("method") if isinstance(req.get("method"), str) else None,
            "tool": params.get("name") if isinstance(params.get("name"), str) else (req.get("action") if isinstance(req.get("action"), str) else None),
            "amount": args.get("amount") if isinstance(args.get("amount"), (int, float)) and not isinstance(args.get("amount"), bool) else None,
            "decision": body.get("decision") if isinstance(body.get("decision"), str) else None,
            # the decision's reason: Authorize's body, else the hop's own (MA7's content_blocked block)
            "decision_reason": body.get("reason") if isinstance(body.get("reason"), str) else (h.get("decision_reason") if isinstance(h.get("decision_reason"), str) else None),
            "error": body.get("error") if isinstance(body.get("error"), str) else None,
            # what the MA6 and MA7 claims read off the hop itself (2026-12-06: without them an approved lab-ciba run was refused)
            "asked_by": h.get("asked_by") if isinstance(h.get("asked_by"), str) else None,
            "approved": h.get("approved") if isinstance(h.get("approved"), bool) else None,
            "category": h.get("category") if isinstance(h.get("category"), str) else None,
            "why": failed.get("why") if isinstance(failed.get("why"), str) else None, "failed_check": failed.get("check") if isinstance(failed.get("check"), str) else None,
            "ref": next((r.get("label") for r in refs if isinstance(r, dict) and isinstance(r.get("label"), str) and VERSIONED.search(r["label"])), None) if isinstance(refs, list) else None}

def _ran(h): return h.get("source") != "not-run" and h.get("verdict") != "skip"

def proof_hops(by_scene, real=False):
    """real=True (a Real take): a hop that ran carries NO origin: this lab reads no product logs, so "simulated" would be false and "logged" is unknown (proof.js then leaves both counts out
    instead of showing 0)."""
    out = []
    for scene, hops in (by_scene or {}).items():
        for h in hops or []:
            ran = _ran(h) and (not real or h.get("source") == "real")   # in a Real take a simulated hop did not run
            decision = None
            if ran and _is_decision(h): decision = "allowed" if h.get("verdict") == "ok" else "refused" if h.get("verdict") == "deny" else None
            hop = {"id": f'{scene}:{h.get("kind")}:{h.get("n")}', "ran": ran, "decision": decision}
            if not ran: hop["origin"] = "not-logged"
            elif not real: hop["origin"] = "simulated" if h.get("source") == "mock" else None
            out.append(hop)
    return out

def find_hop(by_scene, hop_id):
    scene, _, kind = str(hop_id or "").partition(":")
    return scene, next((h for h in (by_scene or {}).get(scene) or [] if h.get("kind") == kind and _ran(h)), None)

def compare_sides(by_scene, left_id, right_id):
    def side(hop_id):
        scene, h = find_hop(by_scene, hop_id)
        if not h: return None
        outcome = "allowed" if h.get("verdict") == "ok" else "refused" if h.get("verdict") == "deny" else None
        pol = next((p for p in (by_scene or {}).get(scene) or [] if p.get("kind") == "authorize-decision" and _ran(p) and p.get("decision")), None)
        reason = None
        if outcome == "refused": reason = ": ".join(x for x in (h.get("error") or h.get("failed_check"), h.get("why")) if x) or None
        s = {"id": hop_id, "outcome": outcome, "title": f'{scene} · {h.get("title") or h.get("kind")}', "request": h.get("method"), "tool": h.get("tool"), "amount": h.get("amount"),
             "status": h.get("status"), "decision": f'Authorize: {pol["decision"]}' + (f' ({pol["decision_reason"]})' if pol.get("decision_reason") else "") if pol else None, "reason": reason}
        return {k: v for k, v in s.items() if v is not None}
    return side(left_id), side(right_id)

def hop_id(scene, h):
    return f'{scene}:{(h or {}).get("kind")}:{(h or {}).get("n")}'

def basis_for_hop(h, scene=None, real=False):
    """The chip a hop's caption wears. Real take: `proven` when the hop is a hop of THIS run (source real) and the scene is known: the caption's text is that hop's own record, and the id is the
    one proof_hops gives it (proof.js basisCheck refuses a proven chip whose hop is not in the run). Otherwise spec (its first versioned citation) else, in Mock only, simulated."""
    h = h or {}; ref = h.get("ref")
    if real:
        if scene and h.get("source") == "real" and h.get("n") is not None: return {"kind": "proven", "source": hop_id(scene, h)}
        return {"kind": "spec", "source": ref} if ref else None
    return {"kind": "spec", "source": ref} if ref else {"kind": "simulated", "source": "the lab's mock engine"}

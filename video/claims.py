"""What a scene's CAPTIONS claim the run shows, checked against the run's own hops (never typed). A Real take records captions that say "the rate limit refuses the loop", "the approval goes to a person by CIBA":
those are claims about the live tenant's policy, and a tenant that does not enforce that policy (yet) answers allowed. The take must not record such a caption as if the run had shown it, so it checks
right after the run and stops with a clear reason (or, in a rehearsal, reports the real outcome so a recipe can be chosen from scenes whose claims hold).

  CLAIMS[scene]            "permit" (no refusal in the run), "refusal" (a decision hop refused WITH a named reason), "permit_then_refusal" (an allowed decision, then a refusal), "hold" (a human-approval hop)
  observed(hops)           what the run did: {"refused": bool, "reason": bool, "allowed": bool, "hold": bool, "refusals": n, "decisions": n}
  check(scene, hops)       (met, expected, saw)

The expectations come from the lab's own catalog (data/usecases.json expectedOutcome) and the caption wording: MA3 DENY_429 -> refusal, MA7 DENY -> refusal, MA4 PERMIT_THEN_DENY -> permit_then_refusal, MA6 -> hold (its caption:
"the approval goes to a person by CIBA"), PERMIT scenes -> permit, MA9 GUIDED_DEMO -> no claim about a decision.
Decision points in this lab: the Authorize decision and the gateway check (their verdict ok = allowed, deny = refused, obligation = a hold); in MA4\'s Real A2A leg, the partner\'s answer and the refused call (see _is_decision).
"""
import re
DECISION_KINDS = ("authorize-decision", "gateway-check")

CLAIMS = {"MA1": "permit", "MA2": "permit", "MA3": "llm_loop", "MA4": "permit_then_refusal", "MA5": "permit", "MA6": "approval", "MA7": "guard_block", "MA8": "permit", "MA9": None, "MA10": "permit", "MA11": "permit"}
# Steps a caption's claim RESTS ON, beyond "nothing was refused": the scene's own step, really run and ok. Without it a run where nothing happened (a refused token, a failed tool) would read as allowed.
# MA2: the broker's LLM plan and the tool call. MA6: the approval that arrived, then the call it released (its captions say money moves only when a person says so). MA5: the registry's answer (the lab names that step gateway-permit). The others: the tool call that was dispatched.
# MA10 rests on its virtual-key model call (not on a credential-swap: the lab never sees an injection).
REQUIRES = {"MA1": ("tool-dispatched",), "MA2": ("llm-plan", "tool-dispatched"), "MA5": ("gateway-permit",), "MA8": ("tool-dispatched",), "MA10": ("llm-brokered-call",), "MA11": ("tool-dispatched",)}
# Claims no hop of the run can show (redaction of a profile, an entry in the customer's SIEM): they are not checked, and the take lists them in result.json ("claims_unchecked") so a person decides.
UNCHECKED = {"MA8": "the profile comes back redacted", "MA11": "the audit entry is in the customer's SIEM"}
SAYS = {"approval": "a person's approval, then the refund call it released, in the variant the wording names (MA6_APPROVAL)", "guard_block": "AI Guard's own block of the prompt injection on the guarded key: a refusal naming content_blocked (llm-guarded-call)", "llm_loop": "calls answered on the capped key, then the gateway's own refusal with its reason (llm-call hops)", "permit": "an allowed call and no refusal", "refusal": "a refusal that names its reason", "permit_then_refusal": "an allowed call, then a refusal",
        "hold": "a hold for a human approval (an accepted CIBA request)", None: "nothing about a decision"}

def _ran(h): return isinstance(h, dict) and h.get("source") != "not-run" and h.get("verdict") != "skip"

def _is_decision(h):
    """A decision hop: the Authorize decision and the gateway check, and, for MA4's Real A2A leg (2026-12-01), the partner's answer (an allowed decision, only when it answered: a failed call is not a refusal)
    and the refused call (a2a-mismatch-probe); for MA3 (2026-12-01) the calls of the Real LLM loop (llm-call). These kinds count only from a REAL run: the Mock engine writes a deny hop of the same kind, and a Mock hop never satisfies a Real claim."""
    kind = h.get("kind")
    if kind in DECISION_KINDS: return True
    if h.get("source") != "real": return False
    if kind == "a2a-protocol-message": return h.get("verdict") == "ok"
    if kind == "llm-brokered-call": return h.get("verdict") == "ok"   # MA10: the gateway answered the virtual-key call
    if kind == "llm-call": return h.get("verdict") in ("ok", "deny")   # MA3 (2026-12-01): a call of the Real loop on the capped key; deny only when the gateway answered 429
    return kind == "a2a-mismatch-probe" and h.get("verdict") in ("ok", "deny")

def observed(hops):
    hops = [h for h in (hops or []) if _ran(h)]
    dec = [h for h in hops if _is_decision(h)]
    refused = [h for h in dec if h.get("verdict") == "deny"]
    allowed = [h for h in dec if h.get("verdict") == "ok"]
    # a hold is an approval PingOne accepted and is waiting on (ciba-poll held), or a decision that obliges one; a request that failed holds nothing
    held = any(h.get("kind") == "ciba-poll" and h.get("verdict") == "held" for h in hops) or any(h.get("verdict") == "obligation" for h in dec)
    reason = any((h.get("decision_reason") or h.get("why") or h.get("error") or h.get("failed_check")) for h in refused)
    order_ok = False
    if allowed and refused:   # an allowed decision comes before a refusal (hop order is the run's order)
        order_ok = min(h.get("n") or 0 for h in allowed) < max(h.get("n") or 0 for h in refused)
    return {"refused": bool(refused), "reason": reason, "allowed": bool(allowed), "hold": held, "allowed_then_refused": order_ok, "refusals": len(refused), "decisions": len(dec)}

def _saw(o):
    if o["hold"]: return "a hold for a human approval"
    if o["refused"]: return "a refusal" + (" with a reason" if o["reason"] else " with no reason on the record")
    if o["allowed"]: return "an allowed call, nothing refused or held"
    return "no decision hop at all"

MA6_VARIANTS = ("lab-ciba", "authorize", "privilege-hitl")

def ma6_variant(hops):
    """Which MA6 approval the run's REAL hops show, in order (2026-12-05), or None:
      lab-ciba:       the lab's CIBA request (asked_by lab) is approved (ciba-poll ok), with no gateway hold before it, and only then the tool call runs
      authorize:      the gateway holds (authorize-decision held), then the lab's CIBA request (asked_by gateway-hold) is approved, then the tool call runs
      privilege-hitl: the Privilege door holds (privilege-hitl-hold held), then the call runs, recorded as approved"""
    r = [h for h in (hops or []) if _ran(h) and h.get("source") == "real"]
    n = lambda h: h.get("n") or 0
    ok_tool = [n(h) for h in r if h.get("kind") == "tool-dispatched" and h.get("verdict") == "ok"]
    polls = [n(h) for h in r if h.get("kind") == "ciba-poll" and h.get("verdict") == "ok"]
    asks = [h for h in r if h.get("kind") == "ciba-authorize" and h.get("verdict") == "ok"]
    if polls and asks and ok_tool:
        approved = min(polls); ask = asks[0]
        if n(ask) < approved and not any(t < approved for t in ok_tool) and any(t > approved for t in ok_tool):
            held_first = any(h.get("kind") == "authorize-decision" and h.get("verdict") == "held" and n(h) < n(ask) for h in r)
            if ask.get("asked_by") == "lab" and not held_first: return "lab-ciba"
            if ask.get("asked_by") == "gateway-hold" and held_first: return "authorize"
    holds = [n(h) for h in r if h.get("kind") == "privilege-hitl-hold" and h.get("verdict") == "held"]
    if holds and any(h.get("kind") == "privilege-hitl-call" and h.get("verdict") == "ok" and h.get("approved") is True and n(h) > min(holds) for h in r): return "privilege-hitl"
    return None

# How long a take waits for a scene's run to land. A Real approval scene (MA6) lands only after a person approves on their phone, and the lab waits
# up to 180 s for that (server/src/real.js approvalWaitMs): the take waits a little longer, so a slow tap is not a failed take (2026-12-05, 40 s was too short).
PERSON_WAIT_S = 200
def run_wait_s(scene, real):
    return PERSON_WAIT_S if real and CLAIMS.get(str(scene).upper()) == "approval" else 40

def check(scene, hops, approval=None):
    """(met, expected, saw). A scene with no claim is always met. A scene whose caption rests on a distinctive hop (REQUIRES) is met only if the run has that hop.
    Only a Real take calls this. A use case can run Mock in Real mode (its hops all say "mock"): a run with any hop that ran but did not really run backs no claim.
    approval: MA6's variant the take's wording claims (MA6_APPROVAL; lab-ciba when not given)."""
    claim_here = CLAIMS.get(str(scene).upper())
    simulated = [h for h in (hops or []) if _ran(h) and h.get("source") != "real"]
    if claim_here is not None and simulated: return False, SAYS[claim_here], f"a run with {len(simulated)} simulated hop(s)"
    if CLAIMS.get(str(scene).upper()) == "approval":
        want = approval or "lab-ciba"; seen = ma6_variant(hops)
        saw = f"the {seen} approval, then the refund call it released" if seen else "no approval followed by the refund call it released"
        if seen and seen != want: saw += f" (the wording is for {want})"
        return want in MA6_VARIANTS and seen == want, f"{SAYS['approval']}: {want}", saw
    if CLAIMS.get(str(scene).upper()) == "guard_block":
        # MA7 (2026-12-05): only AI Guard's own block backs the caption: a REAL llm-guarded-call refused with the gateway's content_blocked reason. A refused key, a pass or a block on another step is not it.
        calls = [h for h in (hops or []) if _ran(h) and h.get("kind") == "llm-guarded-call" and h.get("source") == "real"]
        # the wording names prompt_injection: a block of another category (jailbreak, a response-side category) or one that names none does not back it
        blocks = [h for h in calls if h.get("verdict") == "deny" and str(h.get("decision_reason") or "").startswith("content_blocked") and h.get("category") == "prompt_injection"]
        saw = ("AI Guard blocked the injection with its reason" if blocks else "the attack passed AI Guard" if any(h.get("verdict") == "ok" for h in calls)
               else "a refusal that is not AI Guard's block" if calls else "no llm-guarded-call hop in the run (the guarded key is not configured, or the call did not run)")
        return bool(blocks), SAYS["guard_block"], saw
    if CLAIMS.get(str(scene).upper()) == "llm_loop":
        # MA3 (2026-12-01): the caption is about a runaway loop on a capped key. Only the Real LLM loop backs it: at least one answered call, then a refused call that names its reason, from llm-call hops of a REAL run.
        calls = [h for h in (hops or []) if _ran(h) and h.get("kind") == "llm-call" and h.get("source") == "real"]
        ok = [h for h in calls if h.get("verdict") == "ok"]; deny = [h for h in calls if h.get("verdict") == "deny"]
        reasoned = [h for h in deny if (h.get("decision_reason") or h.get("why") or h.get("error") or h.get("failed_check"))]
        if not calls: saw = "no llm-call hop in the run (the capped key is not configured, or the loop did not run)"
        elif not deny: saw = "calls answered, none refused"
        elif not reasoned: saw = "a refusal with no reason on the record"
        elif not ok or min(h.get("n") or 0 for h in ok) >= min(h.get("n") or 0 for h in reasoned): saw = "a refusal with no answered call before it"
        elif len(ok) != 2: saw = f"{len(ok)} answered call(s) before the refusal, not the two the wording states"
        else: saw = "answered calls, then a refusal with a reason"
        met = saw == "answered calls, then a refusal with a reason"
        return met, SAYS["llm_loop"], saw
    claim = CLAIMS.get(str(scene).upper())
    o = observed(hops); saw = _saw(o); expected = SAYS[claim]
    need = REQUIRES.get(str(scene).upper())
    if need:
        have = {h.get("kind") for h in (hops or []) if _ran(h) and h.get("verdict") == "ok" and h.get("source") == "real"}   # only a step that really ran and succeeded backs a caption
        missing = [k for k in need if k not in have]
        expected = f"{expected} and the hop(s) it rests on ({', '.join(need)})"
        if missing: return False, expected, f"{saw}; no {', '.join(missing)} hop in the run"
    if claim is None: return True, expected, saw
    if claim == "permit": met = not o["refused"]   # a held-then-approved permit is still not a refusal
    elif claim == "refusal": met = o["refused"] and o["reason"]
    elif claim == "permit_then_refusal": met = o["allowed_then_refused"] and o["reason"]
    elif claim == "hold": met = o["hold"]
    else: met = False
    return bool(met), expected, saw

import sys, unittest
sys.path.insert(0, __import__("os").path.dirname(__file__))
from proof_inputs import compact_hop, proof_hops, compare_sides, basis_for_hop

def hop(n, kind, verdict="ok", source="mock", **kw):
    return {"n": n, "kind": kind, "verdict": verdict, "source": source, "title": kw.pop("title", kind), **kw}

MA1 = [hop(1, "sign-in"), hop(2, "authorize-decision", decision="PERMIT", decision_reason="no rule restricts this call"), hop(3, "gateway-check", status=200, method="tools/call", tool="booking__book-seat"), hop(4, "step-up", "skip", "not-run")]
MA3 = [hop(1, "sign-in"), hop(2, "gateway-check", "deny", status=429, method="tools/call", tool="get_itinerary", error="rate_limited", failed_check="rate_limited", why="call 61 in the window; the limit is 30 per 60 s"), hop(3, "tool-refused", "deny")]
RAW = {"n": 5, "kind": "gateway-check", "verdict": "deny", "source": "mock", "title": "Gateway", "spec": {"refs": [{"label": "RFC 6750 §3"}]},
       "request": {"headers": {"authorization": "Bearer SECRET"}, "body": {"method": "tools/call", "params": {"name": "x", "arguments": {"amount": 4000}}}},
       "response": {"status": 429, "body": {"error": "rate_limited", "checks": [{"check": "sig", "ok": True}, {"check": "rate_limited", "ok": False, "why": "too many"}]}}}

class Compact(unittest.TestCase):
    def test_keeps_the_fields_and_never_a_header_or_token(self):
        c = compact_hop(RAW); self.assertEqual((c["status"], c["tool"], c["amount"], c["error"], c["why"], c["ref"]), (429, "x", 4000, "rate_limited", "too many", "RFC 6750 §3"))
        self.assertNotIn("SECRET", str(c))
    def test_odd_input_is_not_an_error(self):
        self.assertEqual(compact_hop(None)["kind"], None); self.assertIsNone(compact_hop({"response": "x"})["status"])

class Hops(unittest.TestCase):
    def test_ran_decision_and_origin_come_from_the_hop(self):
        by = {"MA1": MA1, "MA3": MA3}; hs = {h["id"]: h for h in proof_hops(by)}
        self.assertEqual(hs["MA1:gateway-check:3"]["decision"], "allowed"); self.assertEqual(hs["MA3:gateway-check:2"]["decision"], "refused")
        self.assertIsNone(hs["MA3:tool-refused:3"]["decision"])   # the refusal's consequence is not a second decision
        self.assertFalse(hs["MA1:step-up:4"]["ran"]); self.assertEqual(hs["MA1:sign-in:1"]["origin"], "simulated")
    def test_an_obligation_decides_nothing_yet(self):
        self.assertIsNone(proof_hops({"MA6": [hop(1, "authorize-decision", "obligation")]})[0]["decision"])

class RealCallDecisions(unittest.TestCase):
    """A Real take's counters count the same hops its claim check counts (claims._is_decision): MA3's LLM calls and MA4's A2A answers are decisions too."""
    def test_real_llm_calls_are_counted_and_a_skipped_one_is_not(self):
        hops = [{"n": 1, "kind": "sign-in", "verdict": "ok", "source": "real"}, {"n": 2, "kind": "llm-call", "verdict": "ok", "source": "real"}, {"n": 3, "kind": "llm-call", "verdict": "ok", "source": "real"},
                {"n": 4, "kind": "llm-call", "verdict": "deny", "source": "real"}, {"n": 5, "kind": "llm-call", "verdict": "skip", "source": "not-run"}]
        self.assertEqual([h["decision"] for h in proof_hops({"MA3": hops}, real=True)], [None, "allowed", "allowed", "refused", None])
    def test_a_real_a2a_answer_and_a_real_refused_call_are_counted_and_a_failed_call_is_not(self):
        hops = [{"n": 1, "kind": "a2a-protocol-message", "verdict": "ok", "source": "real"}, {"n": 2, "kind": "a2a-mismatch-probe", "verdict": "deny", "source": "real"},
                {"n": 3, "kind": "a2a-protocol-message", "verdict": "deny", "source": "real"}]
        self.assertEqual([h["decision"] for h in proof_hops({"MA4": hops}, real=True)], ["allowed", "refused", None])
    def test_a_mock_hop_of_a_real_only_kind_is_not_a_decision(self):
        self.assertEqual(proof_hops({"MA4": [{"n": 1, "kind": "a2a-mismatch-probe", "verdict": "deny", "source": "mock"}]})[0]["decision"], None)

class MockHopsInARealTake(unittest.TestCase):
    """A Real run can carry Mock hops (a use case that runs Mock in Real mode). In a Real take they are not decisions and back no claim."""
    MOCKY = [{"n": 1, "kind": "authorize-decision", "verdict": "ok", "source": "mock"}, {"n": 2, "kind": "gateway-check", "verdict": "deny", "source": "mock", "why": "limit"}]
    def test_a_real_take_does_not_count_them_and_a_mock_take_still_does(self):
        self.assertEqual([h["decision"] for h in proof_hops({"MA7": self.MOCKY}, real=True)], [None, None])
        self.assertEqual([(h["ran"], h["origin"]) for h in proof_hops({"MA7": self.MOCKY}, real=True)], [(False, "not-logged"), (False, "not-logged")])   # nor as hops that ran
        self.assertEqual([h["decision"] for h in proof_hops({"MA7": self.MOCKY})], ["allowed", "refused"])
    def test_a_mock_refusal_or_hold_or_required_hop_backs_no_claim(self):
        import claims
        for scene, hops in (("MA7", self.MOCKY), ("MA1", [self.MOCKY[0]]), ("MA6", [{"n": 1, "kind": "ciba-authorize", "verdict": "ok", "source": "mock"}]),
                            ("MA10", [{"n": 1, "kind": "gateway-check", "verdict": "ok", "source": "real"}, {"n": 2, "kind": "credential-swap", "verdict": "ok", "source": "mock"}])):
            self.assertFalse(claims.check(scene, hops)[0], scene)
        self.assertTrue(claims.check("MA1", [{"n": 1, "kind": "gateway-check", "verdict": "ok", "source": "real"}, {"n": 2, "kind": "tool-dispatched", "verdict": "ok", "source": "real"}])[0])

class Compare(unittest.TestCase):
    def test_sides_are_copied_from_the_hops(self):
        l, r = compare_sides({"MA1": MA1, "MA3": MA3}, "MA1:gateway-check", "MA3:gateway-check")
        self.assertEqual((l["outcome"], l["tool"], l["status"]), ("allowed", "booking__book-seat", 200)); self.assertIn("PERMIT", l["decision"])
        self.assertEqual((r["outcome"], r["tool"], r["status"]), ("refused", "get_itinerary", 429)); self.assertNotIn("decision", r)   # a bare refusal: the overlay says no policy decision recorded
        self.assertIn("rate_limited: call 61", r["reason"])
    def test_a_missing_hop_is_none(self):
        self.assertEqual(compare_sides({"MA1": MA1}, "MA1:nope", "MA9:gateway-check"), (None, None))
    def test_a_hop_that_did_not_run_is_not_resolved(self):
        self.assertIsNone(compare_sides({"MA1": MA1}, "MA1:step-up", "MA1:step-up")[0])

class Basis(unittest.TestCase):
    def test_a_versioned_citation_is_spec_else_simulated(self):
        self.assertEqual(basis_for_hop({"ref": "MCP 2025-11-25"}), {"kind": "spec", "source": "MCP 2025-11-25"})
        self.assertEqual(basis_for_hop({"ref": None})["kind"], "simulated"); self.assertEqual(basis_for_hop(None)["kind"], "simulated")

if __name__ == "__main__": unittest.main()

"""A Real take must not record Mock wording, must label itself by the mode it records in, and must not record a caption whose claim the live run did not show.
Run: python3 -m unittest test_real_take  (from video/). The wording test runs the lab's own captions parser (node) over the real captions.md."""
import json, os, subprocess, sys, unittest
sys.path.insert(0, os.path.dirname(__file__))
import captions, claims, lengths, proof_inputs, receipt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def parsed_captions():
    code = "import('./server/src/story-captions.js').then(m => process.stdout.write(JSON.stringify(m.captionsResponse().body)))"
    out = subprocess.run(["node", "-e", code], cwd=ROOT, capture_output=True, text=True, timeout=60)
    if out.returncode != 0: raise unittest.SkipTest("node is not available here: " + out.stderr[:100])
    return captions.from_captions(json.loads(out.stdout))

def hop(n, kind, verdict="ok", source="real", **kw): return {"n": n, "kind": kind, "verdict": verdict, "source": source, **kw}

class RealWording(unittest.TestCase):
    def test_variants_replace_their_plain_keys_and_the_input_is_unchanged(self):
        op = {"title": "open", "verdict": "sample"}; cl = {"title": "close", "verdict": "simulated rehearsal"}
        steps = {"hops": {"title": "h", "text": "the mock engine"}, "hops-real": {"title": "h", "text": "the live tenant"}}
        slides = {"opening-short": {"title": "s", "verdict": "sample"}, "opening-short-real": {"title": "s", "verdict": "real run"},
                  "closing-real": {"title": "c", "verdict": "real run"}, "compare": {"title": "x", "verdict": "Mock runs"}, "compare-real": {"title": "x", "verdict": "Real runs"}}
        o, c, st, sl = captions.real_wording(op, cl, steps, slides)
        self.assertEqual(st["hops"]["text"], "the live tenant"); self.assertEqual(sl["opening-short"]["verdict"], "real run"); self.assertEqual(c["verdict"], "real run"); self.assertEqual(sl["compare"]["verdict"], "Real runs")
        self.assertEqual(steps["hops"]["text"], "the mock engine"); self.assertEqual(slides["compare"]["verdict"], "Mock runs")   # the Mock path never sees a -real variant

    def test_mock_words_are_found_and_clean_text_is_not(self):
        left = captions.real_wording_left({"a": {"title": "t", "verdict": "This cut is the simulated rehearsal"}, "b": {"title": "t", "text": "A real PingOne sign-in"}})
        self.assertEqual(list(left), ["a"])

    def test_the_real_captions_md_has_no_mock_wording_left_in_anything_a_real_take_shows(self):
        opening, closing, steps, slides = captions.real_wording(*parsed_captions())
        used = {"opening": opening, "closing": closing, "compare": slides["compare"], "observability": slides["observability"], "step signin": steps["signin"], "step hops": steps["hops"]}
        for uc in lengths.RECIPES["full"]["scenes"]: used[f"slide {uc.lower()}"] = slides[uc.lower()]; used[f"step {uc.lower()}"] = steps[uc.lower()]
        used["opening-short"] = slides["opening-short"]
        self.assertEqual(captions.real_wording_left(used), {})

    def test_the_mock_wording_is_untouched_by_the_real_variants(self):
        opening, closing, steps, slides = parsed_captions()
        self.assertIn("simulated", slides["opening-short"]["verdict"]); self.assertIn("simulated", closing["verdict"])

class ProofMode(unittest.TestCase):
    H = {"MA1": [hop(1, "sign-in", source="real"), hop(5, "gateway-check", source="real"), hop(9, "agent-reply", verdict="skip", source="not-run")]}
    def test_real_hops_carry_no_origin_so_no_simulated_or_logged_count_is_claimed(self):
        hops = proof_inputs.proof_hops(self.H, real=True)
        self.assertTrue(all("origin" not in h for h in hops if h["ran"]))
        self.assertEqual([h["origin"] for h in hops if not h["ran"]], ["not-logged"])

    def test_mock_hops_are_still_simulated(self):
        hops = proof_inputs.proof_hops({"MA1": [hop(1, "sign-in", source="mock")]}, real=False)
        self.assertEqual(hops[0]["origin"], "simulated")

    def test_real_chip_is_proven_for_a_hop_of_this_run_and_mock_chip_is_never_proven(self):
        h = hop(5, "gateway-check", source="real")
        self.assertEqual(proof_inputs.basis_for_hop(h, "MA1", True), {"kind": "proven", "source": "MA1:gateway-check:5"})
        self.assertEqual(proof_inputs.basis_for_hop(hop(5, "gateway-check", source="mock"), "MA1", False)["kind"], "simulated")
        self.assertEqual(proof_inputs.basis_for_hop(hop(5, "x", source="mock", ref="RFC 8693 §4.1"), "MA1", False), {"kind": "spec", "source": "RFC 8693 §4.1"})
        self.assertIsNone(proof_inputs.basis_for_hop(hop(5, "x", source="mock"), "MA1", True))   # a Real take never gets a "simulated" chip

    def test_the_proven_chip_source_is_an_id_proof_hops_gives_the_hop(self):
        ids = {h["id"] for h in proof_inputs.proof_hops(self.H, real=True)}
        self.assertIn(proof_inputs.basis_for_hop(self.H["MA1"][1], "MA1", True)["source"], ids)

class SceneClaims(unittest.TestCase):
    PERMIT = [hop(1, "authorize-decision"), hop(2, "gateway-check")]
    DENY = [hop(1, "authorize-decision"), hop(2, "gateway-check", verdict="deny", decision_reason="rate_limited")]
    def test_a_permit_scene_is_met_unless_something_was_refused(self):
        ran = [hop(7, "tool-dispatched")]
        self.assertTrue(claims.check("MA1", self.PERMIT + ran)[0]); self.assertFalse(claims.check("MA1", self.DENY + ran)[0])
        self.assertFalse(claims.check("MA1", self.PERMIT)[0], "a decision alone: the call was never dispatched")
    def test_the_refusal_scene_needs_a_refusal_with_a_reason(self):
        # MA7 (2026-12-05) is AI Guard's own block on the guarded key: a generic gateway or Authorize deny, even with a reason, is not its claim
        met, expected, saw = claims.check("MA7", self.DENY)
        self.assertFalse(met); self.assertIn("llm-guarded-call", expected); self.assertIn("no llm-guarded-call hop", saw)
        # MA3 (2026-12-01) is the LLM loop's own refusal: a generic gateway or Authorize deny, even with a reason, is not its claim
        met, expected, saw = claims.check("MA3", self.DENY)
        self.assertFalse(met); self.assertIn("llm-call", expected); self.assertIn("no llm-call hop", saw)
        self.assertFalse(claims.check("MA3", [hop(2, "gateway-check", verdict="deny")])[0])   # a refusal with no named reason is not the claim
    def test_the_approval_scene_is_never_met_by_a_permit_or_a_bare_hold(self):
        self.assertFalse(claims.check("MA6", self.PERMIT)[0])
        self.assertFalse(claims.check("MA6", [hop(2, "gateway-check", verdict="obligation")])[0])
    def test_not_run_hops_are_ignored_and_no_run_record_means_unmet(self):
        self.assertFalse(claims.check("MA3", [hop(2, "gateway-check", verdict="deny", decision_reason="x", source="not-run")])[0])
        self.assertFalse(claims.check("MA3", [])[0])
    def test_every_scene_of_the_catalog_has_a_declared_claim(self):
        for uc in lengths.RECIPES["full"]["scenes"]: self.assertIn(uc, claims.CLAIMS)

class A2aClaims(unittest.TestCase):
    """MA4 (2026-12-01): "an allowed call, then a refusal" rests on the Real A2A leg's own hops. The permitted answer is an allowed decision, the second
    call's refusal (a2a-mismatch-probe, verdict deny, with the gateway's reason) is the refusal, and nothing the lab writes itself or a failure counts."""
    ANSWER = hop(4, "a2a-protocol-message", verdict="ok", source="real")
    REFUSED = hop(5, "a2a-mismatch-probe", verdict="deny", source="real", decision_reason="the gateway refused it: HTTP 401, invalid_token")
    def test_an_answer_then_a_real_refusal_with_a_reason_is_the_claim(self):
        met, expected, saw = claims.check("MA4", [self.ANSWER, self.REFUSED])
        self.assertTrue(met, saw)
    def test_the_refusal_alone_or_before_the_answer_is_not_the_claim(self):
        self.assertFalse(claims.check("MA4", [self.REFUSED])[0])
        self.assertFalse(claims.check("MA4", [dict(self.REFUSED, n=1), dict(self.ANSWER, n=2)])[0])
    def test_a_refusal_with_no_reason_is_not_the_claim(self):
        self.assertFalse(claims.check("MA4", [self.ANSWER, dict(self.REFUSED, decision_reason=None)])[0])
    def test_a_mock_refusal_hop_never_satisfies_a_real_claim(self):
        self.assertFalse(claims.check("MA4", [self.ANSWER, dict(self.REFUSED, source="mock")])[0])
    def test_the_recorders_own_projection_keeps_the_reason_so_the_claim_is_met(self):
        raw = {"n": 5, "kind": "a2a-mismatch-probe", "verdict": "deny", "source": "real", "decision_reason": "x",
               "response": {"status": 401, "body": {"error": "the gateway refused it: HTTP 401, invalid_token"}}}
        answered = {"n": 4, "kind": "a2a-protocol-message", "verdict": "ok", "source": "real", "response": {"reply": "ok"}}
        kept = [proof_inputs.compact_hop(answered), proof_inputs.compact_hop(raw)]
        self.assertTrue(claims.check("MA4", kept)[0], kept)
    def test_a_failed_partner_call_is_not_a_refusal(self):
        failed = hop(4, "a2a-protocol-message", verdict="deny", source="real", note="the partner agent answered HTTP 502")
        self.assertFalse(claims.check("MA4", [failed])[0])
        self.assertFalse(claims.check("MA4", [failed, self.REFUSED])[0])   # no allowed decision came first
    def test_a_skipped_or_accepted_refused_call_is_not_a_refusal(self):
        self.assertFalse(claims.check("MA4", [self.ANSWER, dict(self.REFUSED, verdict="skip")])[0])
        met, _, saw = claims.check("MA4", [self.ANSWER, dict(self.REFUSED, verdict="ok", decision_reason=None)])
        self.assertFalse(met)

class LlmClaims(unittest.TestCase):
    """MA3 (2026-12-01): "a refusal that names its reason" rests on the Real LLM loop: the gateway's own 429 on the capped key. MA2: its llm-plan hop must be a real, answered call."""
    OK = lambda n: hop(n, "llm-call", verdict="ok", source="real")
    DENY = hop(3, "llm-call", verdict="deny", source="real", decision_reason="the gateway refused it: HTTP 429, tokens_rate_limit_exceeded")
    def test_calls_answered_then_the_gateways_429_is_the_claim(self):
        met, expected, saw = claims.check("MA3", [hop(1, "llm-call", source="real"), hop(2, "llm-call", source="real"), self.DENY])
        self.assertTrue(met, saw)
    def test_no_refusal_or_no_reason_or_a_skip_or_a_mock_hop_is_not_the_claim(self):
        self.assertFalse(claims.check("MA3", [hop(1, "llm-call", source="real"), hop(2, "llm-call", source="real")])[0])
        self.assertFalse(claims.check("MA3", [hop(1, "llm-call", source="real"), dict(self.DENY, decision_reason=None)])[0])
        self.assertFalse(claims.check("MA3", [hop(1, "llm-call", source="real"), dict(self.DENY, verdict="skip", source="not-run")])[0])
        self.assertFalse(claims.check("MA3", [hop(1, "llm-call", source="real"), dict(self.DENY, source="mock")])[0])
    def test_the_wording_says_two_answered_so_one_or_three_answered_is_not_the_claim(self):
        self.assertFalse(claims.check("MA3", [hop(1, "llm-call", source="real"), dict(self.DENY, n=2)])[0])
        self.assertFalse(claims.check("MA3", [hop(n, "llm-call", source="real") for n in (1, 2, 3)] + [dict(self.DENY, n=4)])[0])
    def test_a_refusal_on_the_first_call_is_not_answered_then_refused(self):
        met, _, saw = claims.check("MA3", [dict(self.DENY, n=1)])
        self.assertFalse(met); self.assertIn("no answered call before it", saw)
    def test_a_generic_deny_with_a_reason_does_not_meet_ma3_even_beside_answered_llm_calls_of_the_wrong_kind(self):
        generic = [hop(2, "gateway-check", verdict="deny", decision_reason="rate_limited")]
        self.assertFalse(claims.check("MA3", generic)[0])
        self.assertFalse(claims.check("MA3", [hop(1, "llm-plan", source="real")] + generic)[0])
    def test_the_recorders_projection_keeps_the_reason(self):
        raw = {"n": 3, "kind": "llm-call", "verdict": "deny", "source": "real", "decision_reason": "x", "response": {"status": 429, "body": {"error": "the gateway refused it: HTTP 429, tokens_rate_limit_exceeded"}}}
        ok = {"n": 2, "kind": "llm-call", "verdict": "ok", "source": "real", "response": {"status": 200, "body": {"model": "m"}}}
        self.assertTrue(claims.check("MA3", [proof_inputs.compact_hop(dict(ok, n=1)), proof_inputs.compact_hop(dict(ok, n=2)), proof_inputs.compact_hop(raw)])[0])
    def test_ma2_needs_a_real_answered_llm_plan_hop_not_a_skipped_one(self):
        chain = [hop(1, "sign-in"), hop(5, "gateway-check"), hop(6, "authorize-decision"), hop(7, "tool-dispatched"), hop(9, "agent-reply")]
        self.assertTrue(claims.check("MA2", chain + [hop(3, "llm-plan", source="real")])[0])
        self.assertFalse(claims.check("MA2", chain + [hop(3, "llm-plan", verdict="skip", source="not-run")])[0])
        self.assertFalse(claims.check("MA2", chain + [hop(3, "llm-plan", source="mock")])[0], "a Mock llm-plan never backs a Real caption")
        self.assertFalse(claims.check("MA2", [h for h in chain if h["kind"] != "tool-dispatched"] + [hop(3, "llm-plan", source="real")])[0], "the plan alone: the call was never dispatched")

class GuardClaims(unittest.TestCase):
    """MA7 Real (2026-12-05): the prompt injection is blocked by AI Guard on the guarded Privilege model key, with the gateway's own content_blocked reason."""
    BLOCK = "content_blocked: request blocked by security policy: prompt_injection"
    def test_ai_guards_own_block_is_the_claim(self):
        ran = [hop(1, "sign-in"), hop(2, "llm-guarded-call", verdict="deny", decision_reason=self.BLOCK, category="prompt_injection"), hop(3, "agent-reply")]
        met, expected, saw = claims.check("MA7", ran); self.assertTrue(met, saw); self.assertIn("content_blocked", expected)
    def test_anything_else_is_not_the_claim(self):
        for bad in ([hop(2, "llm-guarded-call")],                                                                   # the attack passed
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason="the gateway refused the key: HTTP 401")],   # a refused key is not AI Guard
                    [hop(2, "llm-guarded-call", verdict="deny")],                                                   # no reason on the record
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason=self.BLOCK, source="mock")],        # a Mock block
                    [hop(2, "llm-guarded-call", verdict="skip", source="not-run", decision_reason=self.BLOCK)],
                    [hop(2, "gateway-check", verdict="deny", decision_reason=self.BLOCK)],                          # the right words on another step
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason="content_blocked: request blocked by security policy: jailbreak")],   # another category: the wording names prompt_injection
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason="content_blocked: no message")],   # a block that names no category
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason="content_blocked: request blocked by security policy: data_exfiltration; prompt_injection_like")],   # not the category word itself
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason="content_blocked: request blocked by security policy: jailbreak (prompt_injection score 0.41)", category=None)],   # the word in free text: the recorded category decides
                    [hop(2, "llm-guarded-call", verdict="deny", decision_reason=self.BLOCK, category="jailbreak")]):   # the recorded category is another one
            self.assertFalse(claims.check("MA7", [hop(1, "sign-in")] + bad)[0], bad)

class Ma6Approval(unittest.TestCase):
    def test_a_real_approval_scene_is_never_re_run_by_the_take(self):   # each re-run would send the approver another push
        src = open(os.path.join(os.path.dirname(__file__), "take.py")).read()
        self.assertIn('and claims.CLAIMS.get(uc) != "approval":', src); self.assertEqual(claims.CLAIMS["MA6"], "approval")
    def test_a_real_approval_scene_waits_as_long_as_the_lab_does(self):
        import re
        src = open(os.path.join(os.path.dirname(__file__), "..", "server", "src", "real.js")).read()
        lab_ms = int(re.search(r"approvalWaitMs = ([\d_]+)", src).group(1).replace("_", ""))
        self.assertGreater(claims.run_wait_s("MA6", True), lab_ms / 1000)
        self.assertEqual(claims.run_wait_s("MA6", False), 40); self.assertEqual(claims.run_wait_s("MA3", True), 40)
        self.assertIn("claims.run_wait_s(uc,", open(os.path.join(os.path.dirname(__file__), "take.py")).read())
    def test_the_take_passes_its_ma6_variant_to_the_claim_and_picks_that_wording(self):
        src = open(os.path.join(os.path.dirname(__file__), "take.py")).read()
        self.assertIn('approval=MA6_APPROVAL', src); self.assertIn('f"ma6-{MA6_APPROVAL}"', src)
        md = open(os.path.join(os.path.dirname(__file__), "captions.md")).read()
        for v in ("ma6", "ma6-authorize", "ma6-privilege-hitl"): self.assertIn(f"# Slide: {v}-real\n", md); self.assertIn(f"# Step: {v}-real\n", md)
    """MA6 Real (2026-12-05): three approval variants, each met only by its own ordered pattern of REAL hops, and only when it is the variant the wording claims."""
    LAB = [hop(1, "sign-in"), hop(2, "gateway-check"), hop(3, "ciba-authorize", asked_by="lab"), hop(4, "ciba-poll", verdict="held"), hop(5, "ciba-poll"), hop(6, "authorize-decision"), hop(7, "tool-dispatched")]
    AUTH = [hop(1, "sign-in"), hop(2, "gateway-check"), hop(3, "authorize-decision", verdict="held"), hop(4, "ciba-authorize", asked_by="gateway-hold"), hop(5, "ciba-poll", verdict="held"),
            hop(6, "ciba-poll"), hop(7, "authorize-decision"), hop(8, "tool-dispatched")]
    DOOR = [hop(1, "sign-in"), hop(2, "privilege-hitl-hold", verdict="held"), hop(3, "privilege-hitl-call", approved=True)]
    def test_each_variant_meets_its_own_wording(self):
        self.assertTrue(claims.check("MA6", self.LAB)[0], "lab-ciba is the default wording")
        self.assertTrue(claims.check("MA6", self.LAB, approval="lab-ciba")[0])
        self.assertTrue(claims.check("MA6", self.AUTH, approval="authorize")[0])
        self.assertTrue(claims.check("MA6", self.DOOR, approval="privilege-hitl")[0])
    def test_a_run_of_one_variant_never_backs_another_variants_wording(self):
        for hops, wrong in ((self.LAB, "authorize"), (self.LAB, "privilege-hitl"), (self.AUTH, "lab-ciba"), (self.DOOR, "lab-ciba"), (self.DOOR, "authorize")):
            met, _, saw = claims.check("MA6", hops, approval=wrong); self.assertFalse(met, (wrong, saw)); self.assertIn(f"wording is for {wrong}", saw)
        self.assertFalse(claims.check("MA6", self.LAB, approval="phone")[0], "an unknown variant is never met")
    def test_lab_ciba_needs_the_approval_before_the_call(self):
        tool_first = [hop(1, "sign-in"), hop(2, "tool-dispatched"), hop(3, "ciba-authorize", asked_by="lab"), hop(4, "ciba-poll"), hop(5, "tool-dispatched")]
        for bad in (tool_first,
                    [h for h in self.LAB if h["kind"] != "tool-dispatched"],                                               # approved, but no call
                    [h if h["n"] != 5 else hop(5, "ciba-poll", verdict="deny") for h in self.LAB],                          # declined
                    [h if h["n"] != 5 else hop(5, "ciba-poll", source="mock") for h in self.LAB],                           # a Mock approval
                    [h if h["n"] != 3 else hop(3, "ciba-authorize", asked_by="gateway-hold") for h in self.LAB]):            # asked after a hold: not the lab asking
            self.assertFalse(claims.check("MA6", bad)[0], bad)
    def test_authorize_needs_the_gateways_hold_first(self):
        no_hold = [h for h in self.AUTH if not (h["kind"] == "authorize-decision" and h["verdict"] == "held")]
        self.assertFalse(claims.check("MA6", no_hold, approval="authorize")[0])
        late_hold = [h if h["n"] != 3 else hop(9, "authorize-decision", verdict="held") for h in self.AUTH]
        self.assertFalse(claims.check("MA6", late_hold, approval="authorize")[0])
        self.assertFalse(claims.check("MA6", [h for h in self.AUTH if h["kind"] != "tool-dispatched"], approval="authorize")[0])
    def test_privilege_hitl_needs_the_doors_hold_then_the_approved_call(self):
        for bad in ([hop(1, "sign-in"), hop(2, "privilege-hitl-call")],                                                     # ran with no hold
                    [hop(1, "sign-in"), hop(2, "privilege-hitl-hold", verdict="held"), hop(3, "privilege-hitl-call", verdict="deny")],
                    [hop(1, "sign-in"), hop(2, "privilege-hitl-hold", verdict="held"), hop(3, "privilege-hitl-call", verdict="skip", source="not-run", approved=True)],
                    [hop(1, "sign-in"), hop(2, "privilege-hitl-hold", verdict="held"), hop(3, "privilege-hitl-call")],                  # ran, but not recorded as approved
                    [hop(1, "sign-in"), hop(3, "privilege-hitl-hold", verdict="held"), hop(2, "privilege-hitl-call", approved=True)]):    # the call before the hold
            self.assertFalse(claims.check("MA6", bad, approval="privilege-hitl")[0], bad)
    def test_the_recorders_own_projection_keeps_what_the_ma6_and_ma7_claims_read(self):
        # 2026-12-06 take 6: an approved lab-ciba run was refused because compact_hop dropped asked_by. Hops shaped as the server sends them
        # (asked_by, approved, category and MA7's decision_reason sit on the hop itself), through the take's own projection.
        p = lambda hs: [proof_inputs.compact_hop(h) for h in hs]
        lab = [dict(h, request={"url": "https://auth.example/as/cibaAuthorization"}, response={"expires_in": 120, "interval": 5}) for h in self.LAB]
        self.assertTrue(claims.check("MA6", p(lab), approval="lab-ciba")[0], p(lab))
        self.assertTrue(claims.check("MA6", p(self.AUTH), approval="authorize")[0])
        self.assertTrue(claims.check("MA6", p(self.DOOR), approval="privilege-hitl")[0])
        block = "content_blocked: request blocked by security policy: prompt_injection"
        guard = {"n": 2, "kind": "llm-guarded-call", "verdict": "deny", "source": "real", "category": "prompt_injection", "decision_reason": block,
                 "response": {"status": 400, "error": {"code": "content_blocked", "message": "request blocked by security policy: prompt_injection", "category": "prompt_injection"}}}
        self.assertTrue(claims.check("MA7", p([hop(1, "sign-in"), guard, hop(3, "agent-reply")]))[0])
        odd = proof_inputs.compact_hop({"n": 1, "kind": "x", "asked_by": {"a": 1}, "approved": "yes", "category": 7, "decision_reason": ["r"]})
        self.assertEqual((odd["asked_by"], odd["approved"], odd["category"], odd["decision_reason"]), (None, None, None, None), "only plain values are kept")

class SceneHops(unittest.TestCase):
    CHAIN = [hop(1, "sign-in"), hop(5, "gateway-check"), hop(6, "authorize-decision"), hop(7, "tool-dispatched"), hop(9, "agent-reply")]
    def test_a_caption_that_rests_on_a_distinctive_hop_needs_that_hop(self):
        met, expected, saw = claims.check("MA2", self.CHAIN)
        self.assertFalse(met); self.assertIn("llm-plan", saw)   # the live chain has no LLM hop: the virtual-key caption is not backed
        self.assertTrue(claims.check("MA2", self.CHAIN + [hop(3, "llm-plan")])[0])
        # MA10's wording says the gateway injects a credential. No Real run shows that, so no Real take may record it, however well the tool call went.
        met, _, saw = claims.check("MA10", self.CHAIN); self.assertFalse(met); self.assertIn("llm-brokered-call", saw)
    def test_ma10_rests_on_the_answered_virtual_key_call_and_counts_it(self):
        ran = [hop(1, "sign-in"), hop(2, "llm-brokered-call"), hop(3, "agent-reply")]
        self.assertTrue(claims.check("MA10", ran)[0])
        self.assertFalse(claims.check("MA10", [hop(1, "sign-in"), hop(2, "llm-brokered-call", verdict="skip", source="not-run")])[0])
        self.assertFalse(claims.check("MA10", [hop(1, "sign-in"), hop(2, "llm-brokered-call", source="mock")])[0])
        self.assertFalse(claims.check("MA10", [hop(1, "sign-in"), hop(2, "llm-brokered-call", verdict="deny")])[0])   # the gateway refused the key
        self.assertEqual([h["decision"] for h in proof_inputs.proof_hops({"MA10": ran}, real=True)], [None, "allowed", None])
    def test_an_allowed_caption_needs_its_own_step_really_run_and_ok(self):
        refused_token = [hop(1, "sign-in"), hop(2, "actor-token", verdict="deny")]
        for scene in ("MA1", "MA5", "MA8", "MA11"):
            for name, hops in (("no hops", []), ("only skipped", [hop(2, "tool-dispatched", verdict="skip", source="not-run")]), ("refused token", refused_token),
                               ("tool answered an error", [hop(5, "gateway-check"), hop(7, "tool-dispatched", verdict="deny")]), ("sign-in only", [hop(1, "sign-in")])):
                self.assertFalse(claims.check(scene, hops)[0], f"{scene}: {name}")
        self.assertTrue(claims.check("MA1", self.CHAIN)[0])
        registry = [hop(1, "sign-in"), hop(2, "personal-agent-lookup"), hop(3, "gateway-permit"), hop(4, "agent-reply")]
        self.assertTrue(claims.check("MA5", registry)[0])
        self.assertFalse(claims.check("MA5", [hop(2, "personal-agent-lookup"), hop(3, "gateway-permit", verdict="deny")])[0])
        self.assertFalse(claims.check("MA5", self.CHAIN)[0], "a tool call is not the registry read")
    def test_claims_no_hop_can_show_are_listed_not_checked(self):
        self.assertIn("MA8", claims.UNCHECKED); self.assertIn("MA11", claims.UNCHECKED)
        self.assertTrue(claims.check("MA8", self.CHAIN)[0])

class ReceiptScenes(unittest.TestCase):
    def test_the_receipts_permitted_column_is_the_first_permit_scene_the_take_walks(self):
        self.assertEqual(receipt.permitted_scene(["MA2", "MA3"]), "MA2")
        self.assertEqual(receipt.permitted_scene(["MA1", "MA2", "MA3"]), "MA1")
        self.assertEqual(receipt.permitted_scene(["MA3"]), "MA1")   # none: the old default, and the column stays empty rather than showing a refusal as permitted

class RealRecipe(unittest.TestCase):
    def test_mock_walks_the_mock_scenes_and_real_may_walk_its_own(self):
        self.assertEqual(lengths.scenes_for("short", False), lengths.RECIPES["short"]["scenes"])
        self.assertEqual(lengths.scenes_for("short", True), lengths.RECIPES["short"].get("scenes_real") or lengths.RECIPES["short"]["scenes"])
    def test_the_real_short_cut_walks_only_scenes_whose_captions_a_real_run_can_back(self):
        self.assertEqual(lengths.scenes_for("short", True), ["MA2", "MA3"])   # both use Privilege in Real and both have met their claims live; MA10 is parked
        for uc in lengths.scenes_for("short", True):
            self.assertNotIn(uc, claims.UNCHECKED); self.assertIn(claims.CLAIMS[uc], ("permit", "llm_loop"))   # an allowed call, and the capped key's own refusal
        self.assertEqual(lengths.speed_for("short", False), "faster"); self.assertEqual(lengths.speed_for("short", True), lengths.RECIPES["short"].get("speed_real") or "faster")
    def test_every_real_scene_is_in_the_catalog_and_has_a_claim(self):
        for name in lengths.RECIPES:
            for uc in lengths.scenes_for(name, True): self.assertIn(uc, claims.CLAIMS)
    def test_the_real_sign_in_wait_is_not_counted_against_the_target(self):
        ok, msg, t = lengths.check_duration("short", 125 + 25, 25, True)
        self.assertTrue(ok, msg); self.assertEqual(t, 125)   # two scenes at the fastest shared speed, slides held their reading time: 125 s (the Mock short is 155 s for three scenes, predicted by a rehearsal)
        self.assertEqual(lengths.target_for("short", False), 155)

class RealTakePage(unittest.TestCase):
    def test_a_real_take_hides_the_step_details_teaching_column(self):
        # the "RFC info" column is general teaching text ("Each verdict has a decision id ...") that the run itself does not show
        src = open(os.path.join(os.path.dirname(__file__), "take.py")).read()
        block = src[src.index("if HEADLESS_REAL:   # the side panel beside the run"):]
        block = block[: block.index("ctx.add_init_script(\"window.__pillText")]
        lines = src.splitlines()
        at = next(i for i, l in enumerate(lines) if "localStorage.setItem('cal.ev.rfcInfo', '0')" in l)
        head = next(i for i in range(at, -1, -1) if lines[i].lstrip().startswith("if ") or lines[i].lstrip().startswith("with "))
        self.assertTrue(lines[head].strip().startswith("if HEADLESS_REAL:"), lines[head])   # only a Real take: Mock takes keep the column
        indent = lambda l: len(l) - len(l.lstrip())
        self.assertGreater(indent(lines[at]), indent(lines[head]))
        self.assertTrue(all(indent(l) > indent(lines[head]) for l in lines[head + 1: at] if l.strip()))   # nothing between leaves the if body
        panel = open(os.path.join(os.path.dirname(__file__), "..", "web", "src", "evidence", "StepDetailPanel.jsx")).read()
        self.assertIn('const RFC_KEY = "cal.ev.rfcInfo"', panel)   # the key the panel reads; a rename would silently show the column again

if __name__ == "__main__":
    unittest.main()

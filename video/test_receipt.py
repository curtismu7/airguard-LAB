import sys, unittest
sys.path.insert(0, __import__("os").path.dirname(__file__))
from receipt import receipt_lines, scene_lines, cut

def row(i, layer, origin, outcome, msg, t="2026-11-30T14:02:03.120Z"):
    return {"seq": i, "layer": layer, "origin": origin, "outcome": outcome, "message": msg, "atExact": t if origin != "not-logged" else None}

REC = {"rows": [row(1, "person", "simulated", "allowed", "Mock sign-in as emma"), row(2, "agent", "simulated", "info", "agent token"),
                row(3, "authorize", "simulated", "allowed", "PERMIT book_flight"), row(4, "gateway", "response", "info", "tools/list answered"),
                row(5, "privilege", "not-logged", "info", "Privilege has no product log here", None)]}
DENY = {"rows": [row(1, "person", "simulated", "allowed", "sign-in", "2026-11-30T14:03:15.002Z"), row(2, "authorize", "simulated", "refused", "DENY per-key budget cap", "2026-11-30T14:03:15.002Z")]}

class Receipt(unittest.TestCase):
    def test_format_matches_the_overlay_line_pattern(self):
        import re
        pat = re.compile(r"^(\d\d:\d\d:\d\d(?:\.\d+)?)\s+(.+?)\s+\[([a-z -]+)\]\s+(.*)$")
        a, b, left = receipt_lines({"MA1": REC, "MA3": DENY}, limit=10)
        self.assertEqual(left, 0)
        for l in a + b: self.assertTrue(pat.match(l), l)
        self.assertTrue(any("[reply]" in l for l in a)); self.assertTrue(any("[not logged]" in l for l in a))
        self.assertTrue(all("[logged]" not in l for l in a + b))   # nothing is ever claimed as read from a product log
    def test_limit_and_decisions_first(self):
        a, b, _ = receipt_lines({"MA1": REC, "MA3": DENY}, limit=4)
        self.assertLessEqual(len(a) + len(b), 4)
        self.assertTrue(any("DENY" in l for l in b))
    def test_not_logged_row_takes_the_run_start_time(self):
        a, _ = scene_lines(REC, 7)
        self.assertTrue([l for l in a if "[not logged]" in l][0].startswith("14:02:03.120"))
    def test_a_run_with_no_time_is_left_out_and_counted(self):
        a, b, left = receipt_lines({"MA1": {"rows": [row(1, "person", "not-logged", "info", "x", None)]}, "MA3": DENY})
        self.assertEqual(a, []); self.assertEqual(left, 1); self.assertTrue(b)
    def test_missing_scene_and_garbage_are_empty_not_errors(self):
        self.assertEqual(receipt_lines({}), ([], [], 0)); self.assertEqual(receipt_lines(None), ([], [], 0))
        self.assertEqual(scene_lines({"rows": ["x", None, {"message": ""}]}, 3), ([], 0))
    def test_long_message_is_cut_at_a_word(self):
        out = cut("word " * 40); self.assertTrue(out.endswith(" ...")); self.assertLessEqual(len(out), 100); self.assertNotIn("wor ...", out)

class Choice(unittest.TestCase):
    def test_not_logged_row_shows_its_reason_not_the_repeated_lead(self):
        self.assertEqual(cut("The mock produced no event for this layer. No Privilege step ran."), "No Privilege step ran.")

    T = "2026-11-30T12:56:46.659Z"
    MA3 = {"rows": [row(1, "person", "simulated", "allowed", "signed in", T), row(2, "gateway", "simulated", "allowed", "tools/list answered", T), row(3, "gateway", "simulated", "refused", "Gateway stopped the call at rate_limited (HTTP 429)", T),
                    row(4, "authorize", "not-logged", "info", "No Authorize decision on this run", None), row(5, "resource", "not-logged", "info", "The tool server was never reached", None)]}
    def test_a_refusal_is_always_shown_with_the_layers_the_lab_could_not_see(self):
        lines, _ = scene_lines(self.MA3, 3)
        self.assertEqual(len(lines), 3); self.assertTrue(any("rate_limited" in l for l in lines)); self.assertEqual(sum("[not logged]" in l for l in lines), 2)
        self.assertTrue(all(l.startswith("12:56:46.659") for l in lines))   # not-logged rows take the run's start time
    def test_one_row_per_layer_and_record_order(self):
        lines, _ = scene_lines(self.MA3, 5)
        self.assertEqual(len(lines), 4)   # person, gateway, authorize, resource: the gateway's two rows collapse to its refusal
        self.assertIn("rate_limited", [l for l in lines if "Gateway" in l][0])

class PrivilegeRow(unittest.TestCase):
    def test_the_permitted_column_keeps_the_privilege_models_answer(self):
        row = lambda layer: {"layer": layer, "outcome": "allowed", "origin": "response", "message": f"{layer} answered", "atExact": "2026-12-03T10:00:00.000Z"}
        obs = {"MA2": {"rows": [row(l) for l in ("person", "agent", "authorize", "privilege", "gateway", "resource")]}}
        a, _, _ = receipt_lines(obs, permitted="MA2")
        self.assertTrue(any("privilege answered" in line for line in a), a)

if __name__ == "__main__": unittest.main()

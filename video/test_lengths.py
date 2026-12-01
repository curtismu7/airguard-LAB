import os, re, sys, unittest
sys.path.insert(0, os.path.dirname(__file__))
import lengths
from lengths import RECIPES, recipe, target_for, net_seconds, check_duration, predict_seconds, TOLERANCE

HERE = os.path.dirname(__file__)
CATALOG = ["MA1", "MA2", "MA3", "MA4", "MA5", "MA6", "MA7", "MA8", "MA9", "MA10", "MA11"]

class Recipes(unittest.TestCase):
    def test_three_lengths_and_an_unknown_one_is_refused(self):
        self.assertEqual(list(RECIPES), ["short", "medium", "full"])
        with self.assertRaises(ValueError): recipe("tiny")
    def test_full_is_what_the_take_always_was(self):
        self.assertEqual(recipe("full")["scenes"], CATALOG); self.assertEqual(recipe("full")["speed"], "normal"); self.assertIsNone(recipe("full")["opening"]); self.assertTrue(recipe("full")["signin"])
    def test_every_recipe_scene_is_in_the_catalog_in_order_with_no_repeat(self):
        for name, r in RECIPES.items():
            self.assertTrue(set(r["scenes"]) <= set(CATALOG), name); self.assertEqual(r["scenes"], sorted(set(r["scenes"]), key=CATALOG.index), name)
    def test_the_lengths_get_longer(self):
        self.assertLess(len(recipe("short")["scenes"]), len(recipe("medium")["scenes"])); self.assertLess(len(recipe("medium")["scenes"]), len(recipe("full")["scenes"]))
    def test_only_the_short_cut_skips_the_reel(self):
        self.assertEqual([n for n, r in RECIPES.items() if not r['reel']], ['short'])
    def test_the_short_cut_carries_a_permit_and_a_refusal(self):   # enforcement shown both ways (the standard), in the shortest cut too
        self.assertTrue({"MA1", "MA3"} <= set(recipe("short")["scenes"]))
    def test_speeds_are_the_shared_ones_not_numbers_of_ours(self):
        hold = open(os.path.join(HERE, "..", "web", "src", "story", "hold.js")).read()
        names = re.search(r"SPEEDS = Object\.freeze\(\{([^}]*)\}", hold).group(1)
        for name, r in RECIPES.items(): self.assertIn(r["speed"] + ":", names.replace(" ", ""), name)
    def test_the_short_opening_slide_exists_in_captions_md_and_is_short(self):
        md = open(os.path.join(HERE, "captions.md")).read()
        key = recipe("short")["opening"]; self.assertIn(f"# Slide: {key}\n", md)
        sec = md.split(f"# Slide: {key}\n", 1)[1].split("\n---", 1)[0]
        lead = sec.split("## Lead\n", 1)[1].split("\n##", 1)[0]
        self.assertLessEqual(len(lead.split()), 14)

class Duration(unittest.TestCase):
    def test_within_ten_percent_passes_and_just_outside_fails(self):
        self.assertTrue(check_duration("short", 155, 0, False)[0]); self.assertTrue(check_duration("short", 170, 0, False)[0]); self.assertTrue(check_duration("short", 140, 0, False)[0])
        self.assertFalse(check_duration("short", 171, 0, False)[0]); self.assertFalse(check_duration("short", 139, 0, False)[0])
        self.assertFalse(check_duration("medium", 300, 0, False)[0]); self.assertTrue(check_duration("medium", 365, 0, False)[0])   # readable holds: the Mock rehearsal predicts 364.2 s
    def test_waiting_for_the_lab_is_not_counted_against_the_target(self):
        self.assertFalse(check_duration("short", 150, 0, True)[0]); self.assertTrue(check_duration("short", 150, 30, True)[0])   # the Real short target is 125 s (two scenes, readable holds)
        self.assertEqual(net_seconds(100, 130), 0.0)   # never negative
    def test_full_is_gated_only_for_a_real_take(self):
        self.assertIsNone(target_for("full", False)); self.assertEqual(target_for("full", True), 690)
        self.assertTrue(check_duration("full", 508, 0, False)[0]); self.assertFalse(check_duration("full", 508, 0, True)[0]); self.assertTrue(check_duration("full", 692, 0, True)[0])
    def test_the_message_names_the_length_and_the_window(self):
        ok, msg, tgt = check_duration("medium", 200, 0, False)
        self.assertEqual(tgt, 365); self.assertIn("328-402", msg); self.assertEqual(TOLERANCE, 0.10)
    def test_predict_is_holds_plus_the_per_scene_overhead_plus_the_tail(self):
        self.assertAlmostEqual(predict_seconds(100, 3), 100 + 3 * lengths.SCENE_OVERHEAD_S + lengths.CLIP_TAIL_S)
        self.assertLess(predict_seconds(100, 3, reel=False), predict_seconds(100, 3))   # skipping the reel saves its time

if __name__ == "__main__":
    unittest.main()

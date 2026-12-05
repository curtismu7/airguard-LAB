import sys, unittest
sys.path.insert(0, __import__("os").path.dirname(__file__))
from chapters import scene_label, clock, chapters_text, rail_label, RAIL_SHORT, RAIL_MAX

class Labels(unittest.TestCase):
    def test_strips_id_and_takes_text_before_the_dash(self):
        self.assertEqual(scene_label("MA1 · The passenger books — MCP through one front door"), "The passenger books")
    def test_colon_form(self):
        self.assertEqual(scene_label("MA10: Fleet ops: the long version"), "Fleet ops")
    def test_long_label_is_cut_at_a_word(self):
        out = scene_label("MA4 · A runaway batch job hits a wall of limits and budgets")
        self.assertLessEqual(len(out), 28); self.assertTrue(out.endswith("…")); self.assertNotIn("  ", out)
    def test_empty_and_odd_titles_do_not_crash(self):
        self.assertEqual(scene_label(""), ""); self.assertEqual(scene_label(None), ""); self.assertEqual(scene_label("MA3"), "MA3")

class ShortOpening(unittest.TestCase):
    def test_a_short_first_chapter_merges_forward_so_the_first_scene_keeps_its_name(self):
        m = [(0.0, "Intro"), (6.7, "Booking"), (31.3, "Budget"), (57.9, "Approval"), (83.0, "Close")]
        self.assertEqual(chapters_text(m, 90.5), "0:00 Booking\n0:31 Budget\n0:57 Approval\n")
    def test_a_long_opening_is_still_its_own_chapter(self):
        m = [(0.0, "Intro"), (19.7, "Booking"), (62.9, "Budget"), (107.6, "Approval")]
        self.assertEqual(chapters_text(m, 160), "0:00 Intro\n0:19 Booking\n1:02 Budget\n1:47 Approval\n")
    def test_too_few_chapters_after_merging_gives_nothing(self):
        self.assertEqual(chapters_text([(0, "Intro"), (5, "A"), (30, "B")], 60), "")

class RailLabels(unittest.TestCase):
    def test_every_short_name_fits_the_rail(self):
        for k, v in RAIL_SHORT.items(): self.assertLessEqual(len(v), RAIL_MAX, k)
    def test_every_scene_has_a_short_name(self):
        import re
        src = open(__import__("os").path.join(__import__("os").path.dirname(__file__), "take.py")).read()
        ids = re.search(r"^CATALOG = \[(.*?)\]", src, re.M).group(1)
        for sid in re.findall(r'"(MA\d+)"', ids): self.assertIn(sid, RAIL_SHORT)
    def test_a_real_take_names_its_scenes_from_the_approved_real_titles(self):
        import os, re
        from chapters import RAIL_SHORT_REAL
        here = os.path.dirname(__file__)
        md = open(os.path.join(here, "captions.md")).read()
        for sid, short in RAIL_SHORT_REAL.items():
            self.assertLessEqual(len(short), RAIL_MAX, sid)
            title = re.search(r"^# Slide: " + sid.lower() + r"-real\n+## Title\n(.+)$", md, re.M).group(1)
            self.assertIn(short.lower(), title.lower(), sid)   # the rail repeats approved words, it adds none
            self.assertEqual(rail_label(sid, title, real=True), short)
        for key in ("ma6-authorize-real", "ma6-privilege-hitl-real"):   # MA6's Real name is in every variant's approved title, and a Real MA6 rail never shows the amount
            title = re.search(r"^# Slide: " + key + r"\n+## Title\n(.+)$", md, re.M).group(1)
            self.assertIn(RAIL_SHORT_REAL["MA6"].lower(), title.lower(), key); self.assertNotIn("$", rail_label("MA6", title, real=True))
        self.assertEqual(rail_label("MA2", "x"), RAIL_SHORT["MA2"])   # Mock is unchanged
        self.assertEqual(rail_label("MA1", "MA1 · The passenger books", real=True), RAIL_SHORT["MA1"])   # a scene with no Real name keeps its own
        src = open(os.path.join(here, "take.py")).read()
        self.assertRegex(src, r"chapters\.rail_label\([^\n]*real=HEADLESS_REAL")
    def test_unknown_scene_is_cut_at_the_rail_limit_not_the_chapter_limit(self):
        out = rail_label("MA99", "MA99 · A runaway batch job hits a wall — more")
        self.assertLessEqual(len(out), RAIL_MAX); self.assertTrue(out.endswith("…"))

class Clock(unittest.TestCase):
    def test_formats(self):
        self.assertEqual([clock(x) for x in (0, 9.9, 65, 3599, 3600, 3725, -4)], ["0:00", "0:09", "1:05", "59:59", "1:00:00", "1:02:05", "0:00"])

class Chapters(unittest.TestCase):
    M = [(0.4, "Intro"), (14, "Front door"), (60, "Booking"), (140, "Tool list")]
    def test_first_chapter_is_zero_and_list_is_youtube_shaped(self):
        self.assertEqual(chapters_text(self.M, 200), "0:00 Intro\n0:14 Front door\n1:00 Booking\n2:20 Tool list\n")
    def test_a_short_chapter_is_merged_into_the_one_before(self):
        out = chapters_text([(0, "Intro"), (20, "Blip"), (25, "A"), (90, "B")], 200)
        self.assertNotIn("Blip", out); self.assertEqual(out.splitlines()[0], "0:00 Intro")
    def test_a_too_short_tail_is_dropped_so_the_last_chapter_is_long_enough(self):
        out = chapters_text(self.M + [(195, "Close")], 200)
        self.assertNotIn("Close", out)
    def test_fewer_than_three_chapters_gives_nothing(self):
        self.assertEqual(chapters_text([(0, "Intro"), (50, "A")], 100), ""); self.assertEqual(chapters_text([], 100), "")

if __name__ == "__main__":
    unittest.main()

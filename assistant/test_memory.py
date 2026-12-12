import tempfile
import unittest
from datetime import datetime, date
from pathlib import Path
from unittest import mock

import memory


class MemoryTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for target, value in (
                ("search", lambda query: []),
                ("MEMORY", Path(folder.name) / "memory.json"),
                ("now", lambda: datetime(2026, 12, 13, 8, 0)),
                ("calendar_events", lambda: [])):
            patcher = mock.patch.object(memory, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_finishing_an_exam_points_at_what_is_next(self):
        memory.add_event("ujian Machine Learning", "2026-12-14")
        memory.add_event("belajar computer vision", "2026-12-15")
        self.assertIn("belum", memory.context())
        answer = memory.finish_event("ujian machine learning")
        self.assertIn("Berikutnya: belajar computer vision", answer)
        self.assertIn("ujian Machine Learning [SELESAI]", memory.context())

    def test_past_events_are_not_assumed_done(self):
        memory.add_event("tugas PPKB", "2026-12-10")
        self.assertIn("sudah lewat, belum ditandai selesai", memory.context())

    def test_bad_dates_are_refused(self):
        with self.assertRaises(ValueError):
            memory.add_event("ujian", "besok")

    def test_forget(self):
        memory.remember("Gue suka kopi")
        memory.forget("kopi")
        self.assertNotIn("kopi", memory.context())

    def test_series_moves_to_the_next_episode(self):
        feed = [{"title": "GTA 6 part 1", "published": "1", "id": "a"},
                {"title": "Vlog", "published": "2", "id": "v"},
                {"title": "GTA VI part 2", "published": "3", "id": "b"}]
        with mock.patch.object(memory, "find_channels", return_value=["UC"]), \
                mock.patch.object(memory, "videos", return_value=feed[:2]), \
                mock.patch.object(memory.webbrowser, "open") as opened:
            memory.next_episode("Lutfi", "GTA 6")
            self.assertIn("Belum ada episode baru", memory.next_episode("Lutfi", "GTA 6"))
        with mock.patch.object(memory, "videos", return_value=feed), \
                mock.patch.object(memory.webbrowser, "open") as opened:
            self.assertIn("part 2", memory.next_episode("Lutfi", "GTA 6"))
            opened.assert_called_once_with("https://www.youtube.com/watch?v=b")

    def test_series_can_start_at_a_named_episode(self):
        feed = [{"title": f"GTA VI #{n}", "published": str(n), "id": str(n)} for n in (3, 4, 5)]
        with mock.patch.object(memory, "find_channels", return_value=["UC"]), \
                mock.patch.object(memory, "videos", return_value=feed), \
                mock.patch.object(memory.webbrowser, "open"):
            self.assertIn("#3", memory.next_episode("Lutfi", "GTA 6"))
            self.assertIn("#5", memory.next_episode("Lutfi", "GTA 6", "5"))
            self.assertIn("Belum ada episode baru", memory.next_episode("Lutfi", "GTA 6"))

    def test_older_episodes_come_from_search(self):
        def results(query):
            n = query.rsplit("#", 1)[-1]
            return [{"title": f"Orang lain #{n} GTA 6", "id": "x", "channel_id": "OTHER"},
                    {"title": f"Seru! GTA VI #{n}", "id": "e" + n, "channel_id": "UC"}]
        with mock.patch.object(memory, "find_channels", return_value=["UC"]), \
                mock.patch.object(memory, "videos", return_value=[]), \
                mock.patch.object(memory, "search", results), \
                mock.patch.object(memory.webbrowser, "open") as opened:
            memory.next_episode("Lutfi", "GTA 6")
            memory.next_episode("Lutfi", "GTA 6")
        self.assertEqual([c.args[0][-2:] for c in opened.call_args_list], ["e1", "e2"])

    def test_calendar_events_and_weekly_classes(self):
        text = "\r\n".join([
            "BEGIN:VEVENT", "SUMMARY:Ujian ML", "DTSTART;VALUE=DATE:20261214", "END:VEVENT",
            "BEGIN:VEVENT", "SUMMARY:Kuliah", "DTSTART;TZID=Asia/Jakarta:20261207T090000",
            "RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "EXDATE:20261216T090000", "END:VEVENT"])
        found = memory.parse_calendar(text, date(2026, 12, 13), date(2026, 12, 21))
        self.assertEqual(
            sorted((e["date"], e["title"]) for e in found),
            [("2026-12-14", "Kuliah"), ("2026-12-14", "Ujian ML"),
             ("2026-12-21", "Kuliah")])


if __name__ == "__main__":
    unittest.main()

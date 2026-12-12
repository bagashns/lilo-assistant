import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

import assistant
import desktop
import timer


class TimerTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for target, value in (("TIMERS", Path(folder.name) / "t.json"),
                              ("ensure_worker", lambda: None)):
            patcher = mock.patch.object(timer, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_times(self):
        now = datetime(2026, 12, 13, 22, 0)
        self.assertEqual(timer.due_time(30, now=now).strftime("%d %H:%M"), "13 22:30")
        self.assertEqual(timer.due_time(at="09:00", now=now).strftime("%d %H:%M"), "14 09:00")
        for bad in ({}, {"minutes": -1}, {"at": "jam sembilan"}, {"at": "2026-12-01 09:00"}):
            with self.assertRaises(ValueError):
                timer.due_time(now=now, **bad)

    def test_set_take_and_cancel(self):
        timer.set_timer("belajar CV", minutes="25")
        timer.set_timer(minutes=1, action="sleep")
        self.assertIn("belajar CV", timer.context())
        self.assertIn("1 timer", timer.cancel_timer("belajar"))
        self.assertEqual(timer.take_due(0), [])
        due = timer.take_due(datetime.now().timestamp() + 120)
        self.assertEqual([t["action"] for t in due], ["sleep"])
        self.assertEqual(timer.load(), [])


    def test_reminder_stays_for_the_island_then_falls_back_to_a_box(self):
        timer.set_timer("mandi", minutes=1)
        later = datetime.now().timestamp() + 120
        rang = timer.take_due(later)
        self.assertTrue(timer.load()[0]["ringing"])
        self.assertEqual(timer.take_due(later + 1), [])
        with mock.patch.object(timer.time, "sleep"), \
                mock.patch.object(timer, "box") as box, \
                mock.patch.object(timer.ctypes, "windll"):
            timer.fire(rang[0])
        box.assert_called_once()
        self.assertEqual(timer.load(), [])

    def test_sleep_can_be_cancelled(self):
        with mock.patch.object(timer, "box", return_value=2), \
                mock.patch.object(timer.ctypes, "windll") as windll:
            timer.fire({"action": "sleep", "label": "x"})
        windll.powrprof.SetSuspendState.assert_not_called()


class DesktopTest(unittest.TestCase):
    OPEN = [(1, "chrome", "Video - YouTube - Google Chrome"), (2, "spotify", "Lagu - Artis"),
            (3, "explorer", "Downloads"), (4, "code", "main.py - Visual Studio Code")]

    def test_close_matches_app_not_page_text(self):
        names = lambda name: [w[0] for w in desktop.matching(name, self.OPEN)]
        self.assertEqual(names("Google Chrome"), [1])
        self.assertEqual(names("chrome"), [1])
        self.assertEqual(names("Spotify"), [2])
        self.assertEqual(names("youtube"), [])
        self.assertEqual(names("explorer"), [])

    def test_open_file_only_documents(self):
        with tempfile.TemporaryDirectory() as folder:
            week = Path(folder) / "machine learning"
            week.mkdir()
            for name in ("Bab3 regresi.pdf", "bab 4.pdf", "bab 3.exe"):
                (week / name).write_text("x")
            with mock.patch.object(desktop.os, "startfile", create=True) as start:
                self.assertIn("Bab3", desktop.open_file("pdf machine learning bab 3", [folder]))
                self.assertIn("nggak ketemu", desktop.open_file("bab 9", [folder]))
            start.assert_called_once()


class ToolsTest(unittest.TestCase):
    def test_every_action_is_offered_to_the_model(self):
        lists = {"folders.json": {"kuliah": "x"}, "shortcuts.json": {"ipb": "y"}}
        with mock.patch.object(assistant, "load_list", lambda name: lists.get(name, {})):
            names = {tool["function"]["name"] for tool in assistant.tools()}
        self.assertEqual(set(assistant.ACTIONS) - names, {"spotify_playlist"})


class QuickTest(unittest.TestCase):
    def test_timers_skip_the_model(self):
        with mock.patch.object(timer, "set_timer", return_value="ok") as set_timer:
            assistant.quick("Ingetin gue lima menit lagi harus mandi.")
            assistant.quick("Lilo, timer 25 menit.")
            assistant.quick("ingetin gua dua puluh lima menit lagi")
            self.assertIsNone(assistant.quick("ingetin gue besok ada ujian"))
        self.assertEqual([(c.args[0], c.kwargs["minutes"]) for c in set_timer.call_args_list],
                         [("mandi", 5), ("", 25), ("", 25)])

    def test_open_known_things_directly(self):
        with mock.patch.object(assistant, "load_list", return_value={"ipb class": "u"}), \
                mock.patch.object(assistant, "open_shortcut", return_value="dibuka") as shortcut, \
                mock.patch.object(assistant, "open_app", side_effect=ValueError) as app:
            self.assertEqual(assistant.quick("Lilo, buka IPB class."), "dibuka")
            self.assertIsNone(assistant.quick("buka gitar"))
            self.assertIsNone(assistant.quick("buka episode selanjutnya"))
            self.assertIsNone(assistant.quick("buka youtube terus cari lagu"))
        shortcut.assert_called_once_with("ipb class")
        app.assert_called_once_with("gitar")

    def test_limit_falls_back_to_the_second_model(self):
        limited = assistant.urllib.error.HTTPError("u", 429, "x", {}, None)
        with mock.patch.object(assistant, "tools", return_value=[]), \
                mock.patch.object(assistant, "request_reply",
                                  side_effect=[limited, {"content": "ok"}]) as reply:
            self.assertEqual(assistant.ask("k", []), {"content": "ok"})
        self.assertEqual(reply.call_args_list[1].args[1], assistant.FALLBACK_MODEL)
        self.assertEqual(assistant.limit_message("tokens per day ... try again in 17m15.07s."),
                         "Jatah Groq harian habis. Coba lagi sekitar 17 menit lagi.")

    def test_short_commands_skip_the_model(self):
        with mock.patch.object(assistant, "window_title", return_value="x - YouTube"), \
                mock.patch.object(assistant, "chord") as chord, \
                mock.patch.object(assistant, "front_process", return_value="chrome"):
            self.assertIn("30 detik", assistant.quick("Lilo, maju 30 detik."))
            self.assertIsNotNone(assistant.quick("Tutup tab."))
            self.assertIsNone(assistant.quick("episode selanjutnya"))
            self.assertIsNone(assistant.quick("tutup mata gue bentar"))
        self.assertEqual(chord.call_count, 2)


if __name__ == "__main__":
    unittest.main()

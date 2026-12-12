"""Tes tanpa internet: jawaban Groq dan aksinya dipalsuin."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import assistant
import chat
import cleanup
import usage


def call(name, **args):
    return {"content": None, "tool_calls": [
        {"id": "1", "function": {"name": name, "arguments": json.dumps(args)}}]}


def setUpModule():
    # Riwayat asli nggak boleh kesentuh waktu tes.
    folder = tempfile.TemporaryDirectory()
    patcher = mock.patch.object(chat, "CHAT", Path(folder.name) / "chat.json")
    patcher.start()
    unittest.addModuleCleanup(folder.cleanup)
    unittest.addModuleCleanup(patcher.stop)
    log = mock.patch.object(usage, "LOG", Path(folder.name) / "usage.jsonl")
    log.start()
    unittest.addModuleCleanup(log.stop)


class AssistantTest(unittest.TestCase):
    def test_fullscreen_only_presses_the_key_on_youtube(self):
        with mock.patch.object(assistant, "ask") as ask, \
                mock.patch.object(assistant, "press") as press:
            with mock.patch.object(assistant, "window_title", return_value="Notepad"):
                assistant.run("Full screen YouTubenya.", "key")
            press.assert_not_called()
            with mock.patch.object(assistant, "window_title", return_value="x - YouTube"):
                assistant.run("Full screen YouTubenya.", "key")
        press.assert_called_once_with(0x46, 1)
        ask.assert_not_called()

    def test_volume_is_set_even_if_the_model_skips_it(self):
        media = mock.Mock(return_value="Volume jadi 60%.")
        with mock.patch.object(assistant, "ask", return_value={"content": "ok"}), \
                mock.patch.dict(assistant.ACTIONS, {"media": media}):
            assistant.run("buka youtube dan ubah volume ke 60&", "key")
            assistant.run("volume laptop gue berapa?", "key")
        media.assert_called_once_with("volume_set", 60)

    def test_runs_tools_in_order(self):
        replies = [call("open_website", url="https://www.youtube.com"),
                   call("youtube_search", query="masak"),
                   {"content": "beres"}]
        with mock.patch.object(assistant, "ask", side_effect=replies), \
                mock.patch.object(assistant.webbrowser, "open") as opened:
            self.assertIsNone(assistant.run("buka youtube cari masak", "x"))
        self.assertEqual(opened.call_count, 2)

    def test_search_opens_only_once(self):
        replies = [call("youtube_search", query="Side Men"),
                   call("youtube_search", query="Side Men YouTube channel"),
                   call("google_search", query="Side Men")]
        with mock.patch.object(assistant, "ask", side_effect=replies), \
                mock.patch.object(assistant.webbrowser, "open") as opened:
            self.assertIsNone(assistant.run("buka channel side men", "x"))
        self.assertEqual(opened.call_count, 1)

    def test_cleanup_keeps_original_when_model_goes_wrong(self):
        original = "gue lagi noba bikin aplikasi semester 5"
        fixed = "Gue lagi nyoba bikin aplikasi semester 5."
        with mock.patch.object(cleanup, "ask", return_value=fixed):
            self.assertEqual(cleanup.tidy(original, "x"), fixed)
        for bad in ("Wah keren, semoga sukses!", fixed.replace("5", "6"), ""):
            with mock.patch.object(cleanup, "ask", return_value=bad):
                self.assertEqual(cleanup.tidy(original, "x"), original)
        with mock.patch.object(cleanup, "ask", side_effect=OSError):
            self.assertEqual(cleanup.tidy(original, "x"), original)

    def test_shortcuts_folders_and_media(self):
        with mock.patch.object(assistant.webbrowser, "open") as opened, \
                mock.patch.object(assistant, "load_list",
                                  return_value={"contoh": "https://example.com"}):
            assistant.open_shortcut("contoh")
            assistant.open_shortcut("nggak ada")
        opened.assert_called_once_with("https://example.com")
        with mock.patch.object(assistant.os, "startfile") as started:
            with mock.patch.object(assistant, "load_list",
                                   return_value={"downloads": "shell:Downloads"}):
                assistant.open_folder("downloads")
            with mock.patch.object(assistant, "load_list",
                                   return_value={"x": r"C:\Windows\System32\cmd.exe"}):
                assistant.open_folder("x")
        started.assert_called_once_with("shell:Downloads")
        with mock.patch.object(assistant.ctypes.windll.user32, "keybd_event") as key:
            assistant.media("volume_up")
            assistant.media("shutdown")
        self.assertEqual(key.call_count, 10)

    def test_volume_follows_the_spoken_number(self):
        down, up = (assistant.MEDIA_KEYS[a][0] for a in ("volume_down", "volume_up"))
        for args, downs, ups in ((("volume_down", 50), 25, 0),
                                 (("volume_up", "20%"), 0, 10),
                                 (("volume_set", 50), 50, 25)):
            with mock.patch.object(assistant.ctypes.windll.user32, "keybd_event") as key:
                assistant.media(*args)
            pressed = [c.args[0] for c in key.call_args_list if c.args[2] == 0]
            self.assertEqual((pressed.count(down), pressed.count(up)), (downs, ups), args)

    def test_saved_lists_are_valid(self):
        for uri in assistant.load_playlists().values():
            self.assertIsNotNone(assistant.spotify_uri(uri))
        for path in assistant.load_list("folders.json").values():
            self.assertTrue(path.startswith("shell:") or assistant.Path(path).is_dir(), path)

    def test_screen_answer_goes_straight_to_user(self):
        replies = [call("look_at_screen", question="ini error apa")]
        with mock.patch.object(assistant, "ask", side_effect=replies) as brain, \
                mock.patch.object(assistant.screen, "capture", return_value="img"), \
                mock.patch.object(assistant.screen, "ask", return_value="buka terminal"):
            self.assertEqual(assistant.run("liat layar, ini error apa", "x"),
                             "buka terminal")
        self.assertEqual(brain.call_count, 1)

    def test_plain_answer_is_shown(self):
        with mock.patch.object(assistant, "ask", return_value={"content": "belum bisa"}):
            self.assertEqual(assistant.run("matiin laptop", "x"), "belum bisa")

    def test_unknown_tool_does_nothing(self):
        replies = [call("delete_file", path="C:/"), {"content": "ga bisa"}]
        with mock.patch.object(assistant, "ask", side_effect=replies):
            self.assertEqual(assistant.run("hapus", "x"), "ga bisa")

    def test_rejects_non_web_urls_and_unknown_apps(self):
        with mock.patch.object(assistant.webbrowser, "open") as opened, \
                mock.patch.object(assistant.apps.subprocess, "Popen") as popen, \
                mock.patch.object(assistant.apps, "installed", return_value={"Word": "x"}):
            assistant.open_website("file:///C:/Windows/System32/cmd.exe")
            with self.assertRaises(ValueError):
                assistant.open_app(r"C:\Windows\System32\shutdown.exe /s")
        opened.assert_not_called()
        popen.assert_not_called()

    def test_claude_desktop_means_the_app(self):
        for said in ("cloud desktop", "Claude app", "cloud"):
            self.assertEqual(assistant.apps.match(said, {"Claude": "x"}), "Claude")

    def test_finds_apps_by_spoken_name(self):
        installed = {n: n for n in ("Google Chrome", "Calculator", "Riot Client",
                                    "VALORANT", "Visual Studio Code",
                                    "Visual Studio Installer", "WhatsApp", "Steam",
                                    "Steam Support Center", "Word")}
        for said, expected in (("chrome", "Google Chrome"), ("kalkulator", "Calculator"),
                               ("valorant", "VALORANT"), ("riot", "Riot Client"),
                               ("vs code", "Visual Studio Code"), ("steam", "Steam"),
                               ("whats app", "WhatsApp"), ("valoran", "VALORANT")):
            self.assertEqual(assistant.apps.match(said, installed), expected, said)
        self.assertIsNone(assistant.apps.match("photoshop", installed))

    def test_overlay_gets_progress_then_the_result(self):
        sent = []

        def emit(text, done=False, answer=False):
            sent.append((text, done, answer))

        def handle(text, api_key, report):
            report("YouTube dibuka.")

        with mock.patch.object(assistant, "handle", handle):
            assistant.respond("Lilo buka youtube", "x", emit)
        self.assertEqual(sent, [("YouTube dibuka.", False, False),
                                ("YouTube dibuka.", True, False)])
        sent.clear()
        with mock.patch.object(assistant, "handle", return_value="belum bisa"):
            assistant.respond("Lilo matiin laptop", "x", emit)
        self.assertEqual(sent, [("belum bisa", True, True)])

    def test_snippets_are_explained_to_the_model(self):
        with mock.patch.object(assistant, "load_modes", return_value=[]):
            self.assertNotIn("frasa buatan", assistant.system_prompt())
        modes = [("study mode", "buka spotify dan ipb class")]
        with mock.patch.object(assistant, "load_modes", return_value=modes):
            prompt = assistant.system_prompt()
        self.assertIn('"study mode" artinya: buka spotify dan ipb class', prompt)

    def test_spotify_link_becomes_uri(self):
        self.assertEqual(
            assistant.spotify_uri("https://open.spotify.com/playlist/37i9dQZF1DX?si=abc"),
            "spotify:playlist:37i9dQZF1DX")
        self.assertIsNone(assistant.spotify_uri(""))


if __name__ == "__main__":
    unittest.main()

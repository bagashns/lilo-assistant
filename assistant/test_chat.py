import tempfile
import unittest
from pathlib import Path
from unittest import mock

import assistant
import chat


class ChatTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patcher = mock.patch.object(chat, "CHAT", Path(folder.name) / "chat.json")
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_all_kept_but_only_recent_sent(self):
        for n in range(30):
            chat.add(f"tanya {n}.", "x" * 500)
        self.assertEqual(len(chat.load()), 30)
        context = chat.context()
        self.assertIn("tanya 29.", context)
        self.assertNotIn("tanya 0.", context)
        self.assertLess(len(context), chat.BUDGET + 500)

    def test_only_a_clear_request_clears(self):
        chat.add("halo", "hai")
        self.assertIsNone(chat.clear_request("Lilo, hapus percakapan WhatsApp"))
        self.assertIn("dihapus", chat.clear_request("Lilo, clear."))
        self.assertEqual(chat.context(), "")

    def test_respond_saves_and_screen_text_is_not_replayed(self):
        emit = mock.Mock()
        with mock.patch.object(assistant, "handle", return_value="Halo juga"):
            assistant.respond("Lilo, halo", "key", emit)
        with mock.patch.object(assistant, "handle",
                               return_value=assistant.ScreenAnswer("rahasia layar")):
            assistant.respond("Lilo, liat layar", "key", emit)
        context = chat.context()
        self.assertIn("Halo juga", context)
        self.assertNotIn("rahasia layar", context)


if __name__ == "__main__":
    unittest.main()

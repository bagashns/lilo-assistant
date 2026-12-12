import tempfile
import unittest
from pathlib import Path
from unittest import mock

import usage


class UsageTest(unittest.TestCase):
    def test_report_counts_requests_tokens_and_limits(self):
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(usage, "LOG", Path(folder) / "u.jsonl"):
            self.assertIn("Belum ada", usage.report(usage.load()))
            usage.record("perintah", "m", {"prompt_tokens": 2000, "completion_tokens": 400})
            usage.record("dikte", "m", {"prompt_tokens": 500, "completion_tokens": 100})
            usage.record("perintah", "m", code=429)
            usage.record("layar", "m", code=500)
            text = usage.report(usage.load())
        self.assertIn("3000 token, 1 kali kena limit", text)


if __name__ == "__main__":
    unittest.main()

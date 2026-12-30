"""Replay the archived independent receipts, plus isolated negative controls."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import windows_baseline as baseline
from windows_payload import binding, digest, snapshot


class WindowsBaselineTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.pin = json.loads(baseline.PIN.read_bytes())

    def test_identity(self):
        baseline.check_inputs(self.pin)
        for key in ("version", "platform", "stack"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, key):
                baseline.check_inputs(dict(self.pin, reference=dict(self.pin["reference"], **{key: "wrong"})))
        for key in baseline.INPUTS:
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "inputs"):
                baseline.check_inputs(dict(self.pin, inputs={**self.pin["inputs"], key: "0" * 40}))

    def test_wrong_source_or_job_and_same_run_rejected(self):
        pin = self.root / "pin.json"
        ref = self.pin["reference"]
        with patch.object(baseline, "PIN", pin):
            for change in ({"sha": "0"*40}, {"job": "package"}, {"inventory": "0"*64}):
                pin.write_text(json.dumps(dict(self.pin, reference={**ref, **change})))
                with self.assertRaisesRegex(ValueError, "receipts"):
                    baseline.manifest(self.root / "never")
        with patch.dict(os.environ, GITHUB_RUN_ID=ref["run"]), self.assertRaisesRegex(ValueError, "receipts"):
            baseline.manifest(self.root / "never")

    def test_real_archive(self):
        out = self.root / "expanded"
        baseline.manifest(out)
        self.assertEqual(digest(out), self.pin["reference"]["inventory"])
        self.assertEqual(len(out.read_bytes().splitlines()), self.pin["reference"]["count"])
        with self.assertRaises(FileExistsError):
            baseline.manifest(out)

    def test_replay_and_failures(self):
        # The observed receipt stays internally valid even on corruption. Only the
        # separately frozen reference can catch a matching defect in both fresh builds.
        expected = self.root / "fixture"
        app = self.root / "app"
        app.mkdir()
        (app / "one").write_bytes(b"A")
        (app / "Juscite.exe").write_bytes(b"B")
        snapshot(app, expected)
        def fixture(output):
            output.write_bytes(expected.read_bytes())

        with patch.object(baseline, "manifest", fixture), patch.dict(
                os.environ, GITHUB_SHA=baseline.git("rev-parse", "HEAD").decode().strip(),
                GITHUB_RUN_ID="local-test", GITHUB_RUN_ATTEMPT="1"):
            for event in ("clean", "mismatched", "missing", "unexpected"):
                with self.subTest(event=event):
                    if event == "mismatched":
                        (app / "one").write_bytes(b"X")
                    elif event == "missing":
                        (app / "one").unlink()
                    elif event == "unexpected":
                        (app / "one").write_bytes(b"A")
                        (app / "extra").write_bytes(b"A")
                    candidate = self.root / event
                    candidate.mkdir()
                    files = snapshot(app, candidate / "payload.txt")
                    receipt = dict(**binding(), job="package", inventory=digest(candidate / "payload.txt"), count=len(files))
                    (candidate / "receipt.json").write_text(json.dumps(receipt))
                    report = candidate / "report"
                    if event == "clean":
                        baseline.review(candidate, report)
                    else:
                        with self.assertRaisesRegex(ValueError, "differs from pinned"):
                            baseline.review(candidate, report)
                    counts = json.loads((report / "counts.json").read_text())["current"]
                    for key in ("missing", "mismatched", "unexpected"):
                        self.assertEqual(counts[key], int(key == event))


if __name__ == "__main__":
    unittest.main()

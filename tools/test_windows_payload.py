import tempfile
import unittest
from pathlib import Path

from delivery_audit import audit, inventory
from windows_payload import snapshot


class PayloadTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.root = self.directory / "app"
        self.root.mkdir()
        self.file = self.root / "合同.js"
        self.file.write_bytes(b"original")
        (self.root / "keep.js").write_bytes(b"keep")
        self.expected = self.directory / "expected"
        snapshot(self.root, self.expected)

    def check_difference(self, missing=0, mismatched=0, unexpected=0):
        current = self.directory / "actual"
        snapshot(self.root, current)
        result = audit(self.expected, current, self.directory / "delta.tsv")
        self.assertEqual(result, dict(baseline=2, actual=2-missing+unexpected, hashed=2-missing,
                                      missing=missing, mismatched=mismatched, unexpected=unexpected))

    def test_clean(self):
        self.check_difference()

    def test_same_size_corruption(self):
        self.file.write_bytes(b"tampered")
        self.check_difference(mismatched=1)

    def test_missing(self):
        self.file.unlink()
        self.check_difference(missing=1)

    def test_extra(self):
        (self.root / "extra.js").write_bytes(b"original")
        self.check_difference(unexpected=1)

    def test_moved(self):
        self.file.rename(self.root / "new.js")
        self.check_difference(missing=1, unexpected=1)

    def test_duplicate_path(self):
        self.expected.write_bytes(self.expected.read_bytes() * 2)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            inventory(self.expected)


if __name__ == "__main__":
    unittest.main()

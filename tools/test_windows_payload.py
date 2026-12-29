import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from delivery_audit import audit, inventory
from windows_payload import check_zip, digest, installed, snapshot, validate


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

    def test_reference_identity(self):
        manifest = self.directory / "payload.txt"
        self.expected.rename(manifest)
        receipt = self.directory / "receipt.json"
        identity = dict(sha="a"*40, run="123", attempt="1", version="0.9.0", platform="win32-x64", stack="d"*64)
        meta = dict(**identity, job="reference", inventory=digest(manifest), count=2)
        with patch("windows_payload.binding", return_value=identity):
            receipt.write_text(json.dumps(meta))
            self.assertEqual(validate(self.directory), inventory(manifest))
            for key in meta:
                with self.subTest(key=key):
                    receipt.write_text(json.dumps({**meta, key: "other"}))
                    with self.assertRaisesRegex(ValueError, "identity"):
                        validate(self.directory)
            receipt.write_text(json.dumps(meta))
            manifest.write_text(manifest.read_text().replace("keep.js", "other.js"))
            with self.assertRaisesRegex(ValueError, "identity"):
                validate(self.directory)

    def test_zip(self):
        def package(items):
            path = self.directory / "product.zip"
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as out:
                for name, data in items.items():
                    out.writestr(name, data)
            check_zip(path, inventory(self.expected))

        files = {"合同.js": b"original", "keep.js": b"keep"}
        package(files)
        with self.assertRaisesRegex(ValueError, "ZIP missing"):
            package({"合同.js": b"original"})
        with self.assertRaisesRegex(ValueError, "Unexpected ZIP"):
            package({**files, "extra": b"extra"})
        with self.assertRaisesRegex(ValueError, "ZIP content mismatch"):
            package({**files, "合同.js": b"tampered"})

    def test_installed(self):
        self.expected.rename(self.directory / "payload.txt")
        out = self.directory / "before"
        with self.assertRaisesRegex(ValueError, "uninstaller absent"):
            installed(self.root, self.directory, out)
        (self.root / "Uninstall Juscite.exe").write_bytes(b"installer")
        installed(self.root, self.directory, self.directory / "good")
        self.file.write_bytes(b"tampered")
        with self.assertRaisesRegex(ValueError, "mismatched"):
            installed(self.root, self.directory, self.directory / "bad")

    def test_duplicate_path(self):
        self.expected.write_bytes(self.expected.read_bytes() * 2)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            inventory(self.expected)


if __name__ == "__main__":
    unittest.main()

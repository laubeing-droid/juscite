"""P10-W58 (A0919): Standalone AES-256 PDF encryption check using PyMuPDF (offline).

Tests:
1. Build synthetic 2-page PDF with CJK/English text and bookmark TOC.
2. Invoke packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py --mode encrypt
   passing password ONLY via stdin JSON (never argv).
3. Assert unauthenticated open requires password (needs_pass=True).
4. Assert wrong password fails authenticate().
5. Assert right password opens with identical page count and TOC.
6. Assert password never appears in stdout/stderr JSON receipt.
7. Assert pdfa=True is explicitly refused (pdfa_encrypt_unsupported).
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import pymupdf as fitz


def main() -> int:
    repo = Path(__file__).resolve().parent.parent
    worker = repo / "packaging" / "assets-src" / "skills" / "legal_document_formatting" / "scripts" / "pdf_worker.py"
    assert worker.exists(), f"missing worker: {worker}"

    secret_pw = "JusCite#Synthetic!2026"
    wrong_pw = "WrongPass!999999"

    with tempfile.TemporaryDirectory(prefix="p10-w58-enc-") as tmp:
        src = Path(tmp) / "src.pdf"
        dst = Path(tmp) / "enc.pdf"

        doc = fitz.open()
        p1 = doc.new_page()
        p1.insert_text((72, 72), "Page 1: Synthetic Contract (CN/EN Test)")
        p2 = doc.new_page()
        p2.insert_text((72, 72), "Page 2: Appendix and Signatures")
        doc.set_toc([[1, "Section 1 Contract", 1], [1, "Section 2 Appendix", 2]])
        doc.save(str(src))
        doc.close()

        # Encrypt via worker stdin JSON (--mode encrypt alias)
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(worker), "--mode", "encrypt", "--input", str(src), "--output", str(dst)],
            input=json.dumps({"userPw": secret_pw, "permissions": {"print": True, "copy": False, "modify": False}}),
            text=True,
            encoding="utf-8",
            capture_output=True,
            check=False,
        )
        assert proc.returncode == 0, f"encrypt failed rc={proc.returncode} stdout={proc.stdout} stderr={proc.stderr}"
        assert secret_pw not in proc.stdout, "password leaked into stdout!"
        assert secret_pw not in proc.stderr, "password leaked into stderr!"
        receipt = json.loads(proc.stdout.strip().splitlines()[-1])
        assert receipt["ok"] is True and receipt["encryption"] == "AES-256", receipt
        assert receipt["pages"] == 2 and receipt["tocPreserved"] is True and receipt["needsPassword"] is True, receipt

        # Verify reopen protection
        chk = fitz.open(str(dst))
        try:
            assert bool(chk.needs_pass) is True, f"encrypted PDF must require password, got {chk.needs_pass!r}"
            assert chk.authenticate(wrong_pw) == 0, "wrong password must fail"
            assert chk.authenticate(secret_pw) != 0, "right password must open"
            assert chk.page_count == 2, f"page count mismatch: {chk.page_count}"
            assert len(chk.get_toc()) == 2, f"TOC lost: {chk.get_toc()}"
        finally:
            chk.close()

        # Verify PDF/A + encrypt is explicitly rejected
        bad_dst = Path(tmp) / "pdfa-enc.pdf"
        proc_pdfa = subprocess.run(
            [sys.executable, "-X", "utf8", str(worker), "--mode", "encrypt", "--input", str(src), "--output", str(bad_dst)],
            input=json.dumps({"userPw": secret_pw, "pdfa": True}),
            text=True,
            encoding="utf-8",
            capture_output=True,
            check=False,
        )
        assert proc_pdfa.returncode != 0, "PDF/A + encrypt must be rejected"
        pdfa_receipt = json.loads(proc_pdfa.stdout.strip().splitlines()[-1])
        assert pdfa_receipt.get("code") == "pdfa_encrypt_unsupported", pdfa_receipt
        assert not bad_dst.exists(), "rejected PDF/A encrypt must not create output file"

    print("CHECK_PDF_ENCRYPT PASS (AES-256, wrong/no pw refused, TOC preserved, no leak, PDF/A refused)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

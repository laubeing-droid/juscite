import json
import os
import runpy
from pathlib import Path
import subprocess
import tempfile
import zipfile

repo = Path(__file__).resolve().parents[1]
worker = repo / "plugins/dsh-engine/workspace/data-provider/authority-worker.py"
python = repo / "packaging/assets-src/office-runtime/python/python.exe"


def check(root):
    def invoke(key, stage="plan", **opts):
        result = subprocess.run(
            [str(python), "-I", "-B", "-X", "utf8", str(worker)],
            input=json.dumps(dict(key=key, stage=stage, **opts)), text=True,
            encoding="utf8", cwd=root, capture_output=True, check=True, timeout=25,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            env={k: v for k, v in os.environ.items() if k.upper() in ("SYSTEMROOT", "WINDIR")} |
                {"TEMP": str(root), "TMP": str(root)},
        )
        value = json.loads(result.stdout)
        assert value["verified"] is False
        return value

    key = "usc-15:78j"
    module = runpy.run_path(str(worker))
    provider = module["_provider_for"]
    assert provider(key, ["usc-1:5"], {key:["cfr-40:261.4"]})[2] == key
    assert provider("alias:1", [key], {"alias:1":["cfr-40:261.4"]})[2] == key
    assert provider("alias:1", ["alias:2"], {"alias:2":[key]})[2] == key
    assert invoke("alias:1")["reason"] == "authority_unsupported"
    print("Direct before equivalence before rewrite; no external untrusted alias PASS")
    original = invoke(key)
    assert original["version"] == "119/95" and original["snapshot"] == "旧快照"
    assert original["fetchURL"] != original["currentURL"]
    assert invoke(key, release_point="../")["reason"] == "authority_version_invalid"
    assert invoke("https://invalid.example")["ok"] is False
    credit = '<sourceCredit><ref href="/us/pl/114/5"/></sourceCredit>'
    content = '<subsection><num>(a)</num>before<note>excluded</note>after</subsection>'
    sections = "".join(f'<section identifier="/us/usc/t15/s{n}"><num value="{n}">{n}</num>{content}{credit}</section>'
                       for n in ("78j", "78k"))
    with zipfile.ZipFile(root / "usc.zip", "w") as archive:
        archive.writestr("usc15.xml", f'<usc xmlns="http://xml.house.gov/schemas/uslm/1.0">{sections}</usc>')
    for n in ("78j", "78k"):
        item = invoke("usc-15:" + n, "parse", release_point="118/2")
        assert item["status"] == "parsed" and item["versionedKey"].endswith("@118/2")
        assert "excluded" not in item["text"] and "(a) before after" in item["text"]
        assert "excluded" in item["sourceXML"] and "subsection" in item["sourceXML"]
        assert item["relations"] == [{"key":"publ:114-5","kind":"source_or_amendment","equivalent":False}]
    assert invoke("usc-15:789","parse")["reason"] == "authority_section_missing"
    assert invoke(key,"parse")["versionedKey"] != invoke(key,"parse",release_point="118/2")["versionedKey"]
    print("USC: version, XML, note tail, subdivisions, source credit, missing section PASS")
    cfr = "cfr-40:261.4"
    section = '<DIV8 TYPE="SECTION" N="261.4"><HEAD>Synthetic</HEAD><P>one <I>two</I> three</P></DIV8>'
    for sample in (section, "<TITLE>"+section+"</TITLE>"):
        (root/"cfr.xml").write_text(sample)
        item = invoke(cfr,"parse",snapshot_date="2020-02-02")
        assert item["text"] == "one two three" and item["version"] == "2020-02-02"
        assert item["versionedKey"] != invoke(cfr)["versionedKey"]
    for source, code in (("<broken>", "authority_xml_invalid"), ("<!DOCTYPE a><a/>", "authority_xml_unsafe")):
        (root/"cfr.xml").write_text(source)
        assert invoke(cfr,"parse")["reason"] == code
    print("CFR: root, nested, snapshots, unsafe and invalid XML PASS")
    fr = "fedreg:88.1722"
    location = "/documents/2023/01/13/2023-00485/example"
    assert invoke(fr,"redirect",location="https://invalid.example"+location)["reason"] == "authority_redirect_rejected"
    assert invoke(fr,"redirect",location=location)["metadataURL"].endswith("/2023-00485.json")
    doc = dict(citation="88 FR 1722", document_number="2023-00485", title="Synthetic", abstract="SUMMARY",
               raw_text_url="https://www.federalregister.gov/documents/full_text/text/2023/01/13/2023-00485.txt")
    (root/"fr.json").write_text(json.dumps(doc))
    assert invoke(fr,"metadata",location=location)["rawURL"] == doc["raw_text_url"]
    (root/"fr.txt").write_text("BODY")
    assert invoke(fr,"parse",location=location)["text"] == "BODY"
    failed = invoke(fr,"parse",location=location,rawError="authority_http_failed")
    assert failed["status"] == "abstract_only" and failed["reason"] == "authority_http_failed"
    doc["raw_text_url"] = "http://127.0.0.1/secret"
    (root/"fr.json").write_text(json.dumps(doc))
    assert invoke(fr,"metadata",location=location)["reason"] == "authority_raw_blocked"
    print("FR: 302, JSON, raw body, fallback, forbidden URL PASS")


if __name__ == "__main__":
    (repo / "probes/out").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=repo / "probes/out", prefix="q63-worker-") as folder:
        check(Path(folder))

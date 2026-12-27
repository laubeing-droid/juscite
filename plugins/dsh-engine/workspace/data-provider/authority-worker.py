import json
import re
import sys
import zipfile
from datetime import date
from pathlib import Path
from urllib.parse import urlencode, urljoin, urlsplit
from xml.etree import ElementTree as ET

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from authority_providers import (  # noqa: E402
    AuthorityRequest,
    BaseAuthoritySourceProvider,
    CFRAuthoritySourceProvider,
    FR_API_BASE,
    FR_CITATION_RE,
    FR_DOC_JSON_URL_TEMPLATE,
    FederalRegisterAuthoritySourceProvider,
    LOCATION_DOC_NUMBER_RE,
    NS,
    PROVIDERS,
    USCodeAuthoritySourceProvider,
    USLM_NS,
    XML_MEMBER_TEMPLATE,
    collect_uslm_text,
    flatten_element_text,
    parse_sourcecredit_keys,
)


def _provider_for(canonical_key, equivalences=(), rewrites=None):
    # Only host-resolved mappings may be supplied; sourceCredit is never consulted.
    providers = sorted(((name, p) for name, p in PROVIDERS if p.enabled),
                       key=lambda pair: pair[1].priority)
    candidates = [canonical_key, *sorted(equivalences)]
    for key in candidates.copy():
        candidates.extend((rewrites or {}).get(key, ()))
    for key in dict.fromkeys(candidates):
        for name, provider in providers:
            if provider.can_handle(key):
                return name, provider, key
    raise ValueError("authority_unsupported")


def build_authority_request(request, *, equivalences=(), rewrites=None):
    key = request["key"]
    if not isinstance(key, str) or not re.fullmatch(r"[a-z0-9-]{1,40}:[a-zA-Z0-9.-]{1,32}", key):
        raise ValueError("authority_key_invalid")
    name, provider, fetch_key = _provider_for(key, equivalences, rewrites)
    opts = {}
    if "release_point" in request:
        if name != "usc" or not re.fullmatch(r"[1-9][0-9]{0,2}/[1-9][0-9]{0,4}", request["release_point"]):
            raise ValueError("authority_version_invalid")
        opts["release_point"] = request["release_point"]
    if "snapshot_date" in request:
        value = request["snapshot_date"]
        if name != "cfr" or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) or date.fromisoformat(value) > date.today():
            raise ValueError("authority_version_invalid")
        opts["snapshot_date"] = value
    plan = provider._locate_impl(fetch_key, **opts)
    extra = plan.extra
    version = extra.get("release_point") or extra.get("snapshot_date")
    return {"requestedKey": key, "fetchKey": fetch_key, "provider": name,
            "citation": plan.citation, "version": version, "snapshot": "旧快照" if version else "发布记录",
            "versionedKey": fetch_key + ("@" + version if version else ""),
            "fetchURL": plan.url + ("?" + urlencode(plan.params) if plan.params else ""),
            "currentURL": extra.get("source_url"), "extra": extra}


def xml_root(body):
    if b"\x00" in body or re.search(br"<!DOCTYPE|<!ENTITY", body, re.I):
        raise ValueError("authority_xml_unsafe")
    return ET.fromstring(body)


def parse_uslm(body, extra):
    root = xml_root(body)
    identifier = extra["identifier"]
    ET.register_namespace("", USLM_NS)
    matches = [el for el in root.iter(f"{{{USLM_NS}}}section") if el.get("identifier") == identifier]
    if len(matches) != 1:
        raise ValueError("authority_section_missing" if not matches else "authority_section_ambiguous")
    section_el = matches[0]
    num_el = section_el.find("u:num", NS)
    if num_el is not None and num_el.get("value", extra["section"]) != extra["section"]:
        raise ValueError("authority_section_mismatch")
    text = re.sub(r"\s+", " ", " ".join(collect_uslm_text(section_el))).strip()
    return {"heading": section_el.findtext("u:heading", "", NS), "text": text,
            "locator": identifier, "sourceXML": ET.tostring(section_el, encoding="unicode"),
            "relations": [{"key": key, "kind": "source_or_amendment", "equivalent": False}
                          for key in parse_sourcecredit_keys(section_el)]}


def fetch_us_code(plan):
    member = XML_MEMBER_TEMPLATE.format(padded_title=plan["extra"]["padded_title"])
    with zipfile.ZipFile("usc.zip") as archive:
        entries = [f for f in archive.infolist() if f.filename == member]
        if len(entries) != 1:
            raise ValueError("authority_zip_member")
        if entries[0].file_size > 192 * 1024 * 1024:
            raise ValueError("authority_zip_limit")
        return parse_uslm(archive.read(entries[0]), plan["extra"])


def parse_ecfr_section(body, extra):
    root = xml_root(body)
    section = extra["section"]
    matches = [el for el in root.iter() if (el.get("TYPE") == "SECTION" or el.tag == "SECTION")
               and el.get("N") == section]
    if len(matches) != 1:
        raise ValueError("authority_section_missing" if not matches else "authority_section_ambiguous")
    section_el = matches[0]
    heading = section_el.findtext("HEAD", "")
    paragraphs = [text for p in section_el.iter("P") if (text := flatten_element_text(p))]
    return {"heading": heading, "text": " ".join(paragraphs), "locator": section,
            "paragraphs": paragraphs, "sourceXML": ET.tostring(section_el, encoding="unicode")}


def fetch_cfr(plan):
    return parse_ecfr_section(Path("cfr.xml").read_bytes(), plan["extra"])


def fr_redirect(location):
    target = urljoin(FR_API_BASE, location)
    parts = urlsplit(target)
    match = LOCATION_DOC_NUMBER_RE.match(parts.path)
    if (parts.scheme != "https" or parts.netloc != "www.federalregister.gov"
            or parts.query or parts.fragment or not match
            or not re.fullmatch(r"[0-9]{4}-[0-9]{1,8}", match.group(1))
            or not re.fullmatch(r"[A-Za-z0-9-]*/?", parts.path[match.end():])):
        raise ValueError("authority_redirect_rejected")
    number = match.group(1)
    return {"documentNumber": number, "currentURL": target,
            "metadataURL": FR_DOC_JSON_URL_TEMPLATE.format(base=FR_API_BASE, document_number=number)}


def parse_fr_item(doc, plan, redirect):
    number = redirect["documentNumber"]
    match = FR_CITATION_RE.fullmatch(doc.get("citation", ""))
    if not match or doc.get("document_number") != number:
        raise ValueError("authority_fr_mismatch")
    if match.groups() != (plan["extra"]["volume"], plan["extra"]["page"]):
        raise ValueError("authority_citation_mismatch")
    publication = redirect["currentURL"].split("/documents/")[1][:10]
    if doc.get("publication_date", publication.replace("/", "-")) != publication.replace("/", "-"):
        raise ValueError("authority_date_mismatch")
    raw = doc.get("raw_text_url")
    expected = f"{FR_API_BASE}/documents/full_text/text/{publication}/{number}.txt"
    return {**redirect, "heading": doc.get("title", ""), "locator": doc["citation"],
            "version": number, "versionedKey": plan["fetchKey"] + "@" + number,
            "abstract": doc.get("abstract") or "", "rawURL": expected if raw == expected else None,
            "rawError": "" if raw == expected else "authority_raw_blocked" if raw else "authority_raw_missing"}


def fetch_federal_register(plan, request):
    redirect = fr_redirect(request["location"])
    if request["stage"] == "redirect":
        return {**redirect, "version": redirect["documentNumber"],
                "versionedKey": plan["fetchKey"] + "@" + redirect["documentNumber"]}
    doc = json.loads(Path("fr.json").read_bytes())
    if not isinstance(doc, dict):
        raise ValueError("authority_json_invalid")
    item = parse_fr_item(doc, plan, redirect)
    if request["stage"] == "metadata" and item["rawURL"]:
        return item
    if item["rawURL"] and not request.get("rawError"):
        try:
            text = Path("fr.txt").read_text(encoding="utf-8-sig").strip()
        except UnicodeError:
            text = ""
        if text and not re.match(r"(?i)<!doctype|<html|<head|<body", text):
            return {**item, "text": text}
    reason = item["rawError"] or request.get("rawError") or "authority_raw_invalid"
    return {**item, "text": item["abstract"], "reason": reason,
            "status": "abstract_only" if item["abstract"] else "unknown"}


def run(request):
    plan = build_authority_request(request)
    if request.get("stage", "plan") == "plan":
        return plan
    if plan["provider"] == "usc":
        result = fetch_us_code(plan)
    elif plan["provider"] == "cfr":
        result = fetch_cfr(plan)
    else:
        result = fetch_federal_register(plan, request)
    if "text" in result and "status" not in result:
        if not result["text"]:
            raise ValueError("authority_empty")
        result["status"] = "parsed"
    return {**plan, **result}


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        request = json.load(sys.stdin)
        response = {"ok": True, **run(request)}
    except ET.ParseError:
        response = {"ok": False, "reason": "authority_xml_invalid"}
    except zipfile.BadZipFile:
        response = {"ok": False, "reason": "authority_zip_invalid"}
    except json.JSONDecodeError:
        response = {"ok": False, "reason": "authority_json_invalid"}
    except (ValueError, TypeError, KeyError, OSError, RecursionError, RuntimeError) as error:
        reason = str(error)
        response = {"ok": False, "reason": reason if re.fullmatch("authority_[a-z_]+", reason) else "authority_invalid"}
    print(json.dumps({"status": "unknown", "verified": False, **response}, ensure_ascii=False))


if __name__ == "__main__":
    main()

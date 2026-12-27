import json
import re
import sys
import zipfile
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from urllib.parse import urlencode, urljoin, urlsplit
from xml.etree import ElementTree as ET

@dataclass
class AuthorityRequest:
    """A resolved, provider-specific fetch plan for one canonical_key.

    locate() turns a canonical_key into this; fetch() executes it. Keeping them
    separate lets tests assert URL/param derivation without any network call.

    ``params`` and ``extra`` are provider-owned mutable scratch, freshly built by
    each ``locate()`` call (never shared/aliased between callers), so a provider
    may read or mutate them in ``fetch()`` without copying.
    """

    canonical_key: str  # "usc-15:78j"
    url: str  # fully-formed endpoint
    # Always-dict (never None) so callers index them without guards.
    params: dict = field(default_factory=dict)  # query params (eCFR: part/section)
    citation: str | None = None  # human cite, "15 U.S.C. § 78j"
    extra: dict = field(default_factory=dict)  # provider scratch (title, volume)

class BaseAuthoritySourceProvider:
    enabled = True
    priority = 100

    def can_handle(self, canonical_key):
        return canonical_key.split(":", 1)[0] in self.supported_prefixes


USC_PREFIX_RE = re.compile(r"usc-[1-9][0-9]{0,2}$")
CFR_PREFIX_RE = re.compile(r"cfr-[1-9][0-9]{0,2}$")

_DEFAULT_RELEASE_POINT = "119/95"

# USLM 1.0 namespace — every element in the title XML uses this namespace.
_USLM_NS = "http://xml.house.gov/schemas/uslm/1.0"
_NS = {"u": _USLM_NS}
_ZIP_URL_TEMPLATE = (
    "https://uscode.house.gov/download/releasepoints/us/pl"
    "/{release_point}/xml_usc{padded_title}@{release_point_flat}.zip"
)

# The name of the XML file inside the ZIP archive.
_XML_MEMBER_TEMPLATE = "usc{padded_title}.xml"

# Human-readable source URL template.
_HUMAN_URL_TEMPLATE = (
    "https://uscode.house.gov/view.xhtml?req=granuleid"
    ":USC-prelim-title{title}-section{section}&num=0&edition=prelim"
)

# USLM element tags that must be EXCLUDED from the text output.
_EXCLUDED_TAGS = {
    # Citation and editorial notes
    f"{{{_USLM_NS}}}sourceCredit",
    f"{{{_USLM_NS}}}notes",
    f"{{{_USLM_NS}}}note",
}

# <ref> elements with this class are footnote markers — exclude their text.
_FOOTNOTE_REF_CLASS = "footnoteRef"

# Regex patterns for validating citation components before URL construction.
# Section: digits, optional trailing letters, hyphens — e.g. '2', '78j', '80a-1'.
_USC_SECTION_RE = re.compile(r"^[0-9]+[a-z0-9-]*$", re.IGNORECASE)
# Title must be purely numeric (e.g. '15', '7', '26').
_USC_TITLE_RE = re.compile(r"^\d+$")
_SOURCECREDIT_PL_RE = re.compile(r"^/us/pl/(?P<cong>\d+)/(?P<num>\d+)(?:/|$)")
_SOURCECREDIT_STAT_RE = re.compile(r"^/us/stat/(?P<vol>\d+)/(?P<page>\d+)(?:/|$)")
def _validate_usc_components(title: str, section: str) -> None:
    """Raise ValueError if *title* or *section* contain unexpected characters.

    Rejects values that could be injected into URLs or XPath expressions.
    Valid examples: title='15', section='78j', section='80a-1', section='2'.
    """
    if not _USC_TITLE_RE.match(title):
        raise ValueError(f"Invalid USC title component: {title!r}")
    if not _USC_SECTION_RE.match(section):
        raise ValueError(f"Invalid USC section component: {section!r}")


def _padded_title(title: str) -> str:
    """Zero-pad a title number to two digits (e.g. '5' → '05', '15' → '15')."""
    return title.zfill(2)


def _release_point_flat(release_point: str) -> str:
    """Convert '119/95' → '119-95' for use in filenames."""
    return release_point.replace("/", "-")


def _is_excluded(element: ET.Element) -> bool:
    """Return True if *element* should be skipped entirely (tag or class)."""
    if element.tag in _EXCLUDED_TAGS:
        return True
    # <ref class="footnoteRef"> — footnote markers inline in body text.
    if element.tag == f"{{{_USLM_NS}}}ref":
        cls = element.get("class", "")
        if _FOOTNOTE_REF_CLASS in cls.split():
            return True
    return False


def _collect_text(element: ET.Element) -> list[str]:
    """Recursively collect text from *element*, excluding sourceCredit/notes.

    Returns a list of non-empty strings gathered in document order.  The
    caller joins them with a single space and strips.
    """
    if _is_excluded(element):
        return []

    parts: list[str] = []

    # Leading text of this element (before any child element).
    if element.text and element.text.strip():
        parts.append(element.text.strip())

    for child in element:
        parts.extend(_collect_text(child))
        if child.tail and child.tail.strip():
            parts.append(child.tail.strip())

    return parts


def parse_sourcecredit_keys(section_el: ET.Element) -> list[str]:
    """Return the ``publ:``/``stat:`` canonical keys cited in *section_el*'s
    ``<sourceCredit>`` (sorted, de-duplicated).

    Pure (no DB): scans every ``<ref href>`` under the section's
    ``<sourceCredit>`` and maps the Public-Law / Statutes-at-Large href forms to
    the grammar's emitted key shapes. Returns ``[]`` when there is no
    ``<sourceCredit>`` or no recognised cross-reference.
    """
    sc = section_el.find("u:sourceCredit", _NS)
    if sc is None:
        return []
    keys: set[str] = set()
    for ref in sc.iter(f"{{{_USLM_NS}}}ref"):
        href = (ref.get("href") or "").strip()
        if not href:
            continue
        m = _SOURCECREDIT_PL_RE.match(href)
        if m:
            keys.add(f"publ:{m.group('cong')}-{m.group('num')}")
            continue
        m = _SOURCECREDIT_STAT_RE.match(href)
        if m:
            keys.add(f"stat:{m.group('vol')}.{m.group('page')}")
    return sorted(keys)

class USCodeAuthoritySourceProvider(BaseAuthoritySourceProvider):
    def can_handle(self, canonical_key: str) -> bool:
        """Accept any ``usc-{digits}`` prefix (not just the listed titles)."""
        prefix = canonical_key.split(":", 1)[0]
        return bool(USC_PREFIX_RE.match(prefix))

    def _locate_impl(self, canonical_key: str, **all_kwargs) -> AuthorityRequest:
        """Derive the fetch plan for *canonical_key* — pure, no I/O.

        Args:
            canonical_key: e.g. ``"usc-15:78j"``.
            **all_kwargs: merged component settings (may include
                ``release_point`` to override the module default).

        Returns:
            An :class:`AuthorityRequest` with URL, citation, and extra metadata.
        """
        release_point = all_kwargs.get("release_point", _DEFAULT_RELEASE_POINT)

        prefix, section = canonical_key.split(":", 1)
        # prefix = "usc-15", extract title digit string "15"
        title = prefix[len("usc-") :]  # e.g. "15"

        _validate_usc_components(title, section)

        padded = _padded_title(title)
        flat = _release_point_flat(release_point)

        zip_url = _ZIP_URL_TEMPLATE.format(
            release_point=release_point,
            padded_title=padded,
            release_point_flat=flat,
        )

        source_url = _HUMAN_URL_TEMPLATE.format(title=title, section=section)

        # USLM identifier for the section, e.g. "/us/usc/t15/s78j"
        identifier = f"/us/usc/t{title}/s{section}"

        return AuthorityRequest(
            canonical_key=canonical_key,
            url=zip_url,
            citation=f"{title} U.S.C. § {section}",
            extra={
                "title": title,
                "section": section,
                "identifier": identifier,
                "release_point": release_point,
                "padded_title": padded,
                "source_url": source_url,
            },
        )

_SNAPSHOT_DATE = "2024-01-01"

# Canonical-key prefix pattern for the can_handle override is imported from
# enrichment.constants (single source of truth shared with classify_prefix).

# eCFR Versioner full-text XML endpoint template.
_ECFR_FULL_URL_TEMPLATE = (
    "https://www.ecfr.gov/api/versioner/v1/full/{date}/title-{title}.xml"
)

# Human-readable eCFR URL template.
_ECFR_HUMAN_URL_TEMPLATE = (
    "https://www.ecfr.gov/current/title-{title}/section-{section}"
)

# Regex patterns for validating citation components before URL construction.
# CFR title: digits only (e.g. '40', '17').
_CFR_TITLE_RE = re.compile(r"^\d+$")
# CFR part: digits only (e.g. '261', '240').
_CFR_PART_RE = re.compile(r"^\d+$")
# CFR section: digits, dot, digits/letters/hyphens — e.g. '261.4', '240.10b-5'.
_CFR_SECTION_RE = re.compile(r"^\d+\.[0-9a-z-]+$", re.IGNORECASE)


def _validate_cfr_components(title: str, part: str, section: str) -> None:
    """Raise ValueError if CFR components contain unexpected characters.

    Rejects values that could be injected into URLs or XPath expressions.
    Valid examples: title='40', part='261', section='261.4', section='240.10b-5'.
    """
    if not _CFR_TITLE_RE.match(title):
        raise ValueError(f"Invalid CFR title component: {title!r}")
    if not _CFR_PART_RE.match(part):
        raise ValueError(f"Invalid CFR part component: {part!r}")
    if not _CFR_SECTION_RE.match(section):
        raise ValueError(f"Invalid CFR section component: {section!r}")


def _extract_part(section: str) -> str:
    """Derive CFR part number from a section string.

    The part is the integer prefix before the first '.'.  For example:
      ``"261.4"``   → ``"261"``
      ``"240.10b-5"`` → ``"240"``

    Args:
        section: CFR section string, e.g. ``"261.4"``.

    Returns:
        Part number as a string, e.g. ``"261"``.
    """
    return section.split(".")[0]


def _flatten_element_text(element: ET.Element) -> str:
    """Collect all text within *element*, flattening inline child tags.

    Concatenates ``element.text`` and the ``text``/``tail`` of every
    descendant in document order.  This flattens ``<I>``, ``<E>``, ``<a>``
    and similar inline elements that wrap emphasised or linked text within
    a ``<P>`` node.

    Args:
        element: The XML element to collect text from.

    Returns:
        A single string with all text, whitespace collapsed.
    """
    parts = element.itertext()
    return re.sub(r"\s+", " ", "".join(parts)).strip()

class CFRAuthoritySourceProvider(BaseAuthoritySourceProvider):
    def can_handle(self, canonical_key: str) -> bool:
        """Accept any ``cfr-{digits}`` prefix."""
        prefix = canonical_key.split(":", 1)[0]
        return bool(CFR_PREFIX_RE.match(prefix))

    def _locate_impl(
        self, canonical_key: str, **all_kwargs: object
    ) -> AuthorityRequest:
        """Derive the eCFR fetch plan for *canonical_key* — pure, no I/O.

        Args:
            canonical_key: e.g. ``"cfr-40:261.4"``.
            **all_kwargs: merged component settings; ``snapshot_date`` may
                override the module default.

        Returns:
            An :class:`AuthorityRequest` with URL, params, citation, and
            extra metadata.
        """
        snapshot_date: str = str(all_kwargs.get("snapshot_date", _SNAPSHOT_DATE))

        prefix, section = canonical_key.split(":", 1)
        # prefix = "cfr-40", extract title digit string "40"
        title = prefix[len("cfr-") :]

        part = _extract_part(section)
        _validate_cfr_components(title, part, section)
        url = _ECFR_FULL_URL_TEMPLATE.format(date=snapshot_date, title=title)
        source_url = _ECFR_HUMAN_URL_TEMPLATE.format(title=title, section=section)
        citation = f"{title} CFR {section}"

        return AuthorityRequest(
            canonical_key=canonical_key,
            url=url,
            params={"part": part, "section": section},
            citation=citation,
            extra={
                "title": title,
                "section": section,
                "part": part,
                "snapshot_date": snapshot_date,
                "source_url": source_url,
            },
        )

_FR_API_BASE = "https://www.federalregister.gov"

# Step-1 citation redirect URL template.
# Pattern: /citation/{volume}-FR-{page}  →  302  →  /documents/{d}/{slug}
_FR_CITATION_URL_TEMPLATE = "{base}/citation/{volume}-FR-{page}"

# Step-2 document JSON endpoint template.
_FR_DOC_JSON_URL_TEMPLATE = "{base}/api/v1/documents/{document_number}.json"

# Regex to extract the document number from the redirect Location path.
# e.g. /documents/2023/01/13/2023-00485/some-slug  →  group(1) = "2023-00485"
# The capture is restricted to digits + hyphen (real FR document numbers are
# ``YYYY-NNNNN``) so a malformed/attacker-influenced Location carrying letters,
# underscores, or URL-special characters (``?``, ``#``, …) fails to match and
# raises rather than silently interpolating them into the step-2 URL and hitting
# the wrong endpoint.
_LOCATION_DOC_NUMBER_RE = re.compile(r"/documents/\d{4}/\d{2}/\d{2}/([\d-]+)/")

# Regex for parsing a Federal Register citation to derive volume and page.
# Matches e.g. "88 FR 2371" and "88 FR 12345".
_FR_CITATION_RE = re.compile(r"(\d+)\s+FR\s+(\d+)")

# Regex patterns for validating citation components before URL construction.
# Volume and page must be purely numeric.
_FR_VOLUME_RE = re.compile(r"^\d+$")
_FR_PAGE_RE = re.compile(r"^\d+$")


def _validate_fr_components(volume: str, page: str) -> None:
    """Raise ValueError if Federal Register volume or page contain unexpected characters.

    Valid examples: volume='88', page='2371'.
    """
    if not _FR_VOLUME_RE.match(volume):
        raise ValueError(f"Invalid Federal Register volume component: {volume!r}")
    if not _FR_PAGE_RE.match(page):
        raise ValueError(f"Invalid Federal Register page component: {page!r}")

class FederalRegisterAuthoritySourceProvider(BaseAuthoritySourceProvider):
    supported_prefixes = ("fedreg",)

    def _locate_impl(
        self, canonical_key: str, **all_kwargs: object
    ) -> AuthorityRequest:
        """Derive the Federal Register fetch plan for *canonical_key* — pure, no I/O.

        Args:
            canonical_key: e.g. ``"fedreg:88.1722"``.
            **all_kwargs: merged component settings (currently unused).

        Returns:
            An :class:`AuthorityRequest` with the step-1 citation-redirect URL
            and volume/page in ``extra``.
        """
        # canonical_key = "fedreg:88.1722"  →  volume="88", page="1722"
        _, volume_page = canonical_key.split(":", 1)
        volume, page = volume_page.split(".", 1)

        _validate_fr_components(volume, page)

        citation = f"{volume} FR {page}"
        step1_url = _FR_CITATION_URL_TEMPLATE.format(
            base=_FR_API_BASE,
            volume=volume,
            page=page,
        )

        return AuthorityRequest(
            canonical_key=canonical_key,
            url=step1_url,
            citation=citation,
            extra={"volume": volume, "page": page},
        )

PROVIDERS = (
    ("usc", USCodeAuthoritySourceProvider()),
    ("cfr", CFRAuthoritySourceProvider()),
    ("fedreg", FederalRegisterAuthoritySourceProvider()),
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
    ET.register_namespace("", _USLM_NS)
    matches = [el for el in root.iter(f"{{{_USLM_NS}}}section") if el.get("identifier") == identifier]
    if len(matches) != 1:
        raise ValueError("authority_section_missing" if not matches else "authority_section_ambiguous")
    section_el = matches[0]
    num_el = section_el.find("u:num", _NS)
    if num_el is not None and num_el.get("value", extra["section"]) != extra["section"]:
        raise ValueError("authority_section_mismatch")
    text = re.sub(r"\s+", " ", " ".join(_collect_text(section_el))).strip()
    return {"heading": section_el.findtext("u:heading", "", _NS), "text": text,
            "locator": identifier, "sourceXML": ET.tostring(section_el, encoding="unicode"),
            "relations": [{"key": key, "kind": "source_or_amendment", "equivalent": False}
                          for key in parse_sourcecredit_keys(section_el)]}


def fetch_us_code(plan):
    member = _XML_MEMBER_TEMPLATE.format(padded_title=plan["extra"]["padded_title"])
    with zipfile.ZipFile("usc.zip") as archive:
        entries = [f for f in archive.infolist() if f.filename == member]
        if len(entries) != 1:
            raise ValueError("authority_zip_member")
        if entries[0].file_size > 192*1024*1024:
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
    paragraphs = [text for p in section_el.iter("P") if (text := _flatten_element_text(p))]
    return {"heading": heading, "text": " ".join(paragraphs), "locator": section,
            "paragraphs": paragraphs, "sourceXML": ET.tostring(section_el, encoding="unicode")}


def fetch_cfr(plan):
    return parse_ecfr_section(Path("cfr.xml").read_bytes(), plan["extra"])


def fr_redirect(location):
    target = urljoin(_FR_API_BASE, location)
    parts = urlsplit(target)
    match = _LOCATION_DOC_NUMBER_RE.match(parts.path)
    if (parts.scheme != "https" or parts.netloc != "www.federalregister.gov"
            or parts.query or parts.fragment or not match
            or not re.fullmatch(r"[0-9]{4}-[0-9]{1,8}", match.group(1))
            or not re.fullmatch(r"[A-Za-z0-9-]*/?", parts.path[match.end():])):
        raise ValueError("authority_redirect_rejected")
    number = match.group(1)
    return {"documentNumber": number, "currentURL": target,
            "metadataURL": _FR_DOC_JSON_URL_TEMPLATE.format(base=_FR_API_BASE, document_number=number)}


def parse_fr_item(doc, plan, redirect):
    number = redirect["documentNumber"]
    match = _FR_CITATION_RE.fullmatch(doc.get("citation", ""))
    if not match or doc.get("document_number") != number:
        raise ValueError("authority_fr_mismatch")
    if match.groups() != (plan["extra"]["volume"], plan["extra"]["page"]):
        raise ValueError("authority_citation_mismatch")
    publication = redirect["currentURL"].split("/documents/")[1][:10]
    if doc.get("publication_date", publication.replace("/", "-")) != publication.replace("/", "-"):
        raise ValueError("authority_date_mismatch")
    raw = doc.get("raw_text_url")
    expected = f"{_FR_API_BASE}/documents/full_text/text/{publication}/{number}.txt"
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

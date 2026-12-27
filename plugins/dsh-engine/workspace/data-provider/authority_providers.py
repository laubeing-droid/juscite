import re
from dataclasses import dataclass, field
from xml.etree import ElementTree as ET

USC_PREFIX_RE = re.compile(r"usc-[1-9][0-9]{0,2}$")
CFR_PREFIX_RE = re.compile(r"cfr-[1-9][0-9]{0,2}$")
DIGITS_RE = re.compile(r"^\d+$")

DEFAULT_RELEASE_POINT = "119/95"
USLM_NS = "http://xml.house.gov/schemas/uslm/1.0"
NS = {"u": USLM_NS}
XML_MEMBER_TEMPLATE = "usc{padded_title}.xml"
_ZIP_URL_TEMPLATE = (
    "https://uscode.house.gov/download/releasepoints/us/pl"
    "/{release_point}/xml_usc{padded_title}@{release_point_flat}.zip"
)
_HUMAN_URL_TEMPLATE = (
    "https://uscode.house.gov/view.xhtml?req=granuleid"
    ":USC-prelim-title{title}-section{section}&num=0&edition=prelim"
)
_EXCLUDED_TAGS = {f"{{{USLM_NS}}}sourceCredit", f"{{{USLM_NS}}}notes", f"{{{USLM_NS}}}note"}
_USC_SECTION_RE = re.compile(r"^[0-9]+[a-z0-9-]*$", re.IGNORECASE)
_SOURCECREDIT_PL_RE = re.compile(r"^/us/pl/(?P<cong>\d+)/(?P<num>\d+)(?:/|$)")
_SOURCECREDIT_STAT_RE = re.compile(r"^/us/stat/(?P<vol>\d+)/(?P<page>\d+)(?:/|$)")

_SNAPSHOT_DATE = "2024-01-01"
_ECFR_FULL_URL_TEMPLATE = "https://www.ecfr.gov/api/versioner/v1/full/{date}/title-{title}.xml"
_ECFR_HUMAN_URL_TEMPLATE = "https://www.ecfr.gov/current/title-{title}/section-{section}"
_CFR_SECTION_RE = re.compile(r"^\d+\.[0-9a-z-]+$", re.IGNORECASE)

FR_API_BASE = "https://www.federalregister.gov"
_FR_CITATION_URL_TEMPLATE = "{base}/citation/{volume}-FR-{page}"
FR_DOC_JSON_URL_TEMPLATE = "{base}/api/v1/documents/{document_number}.json"
LOCATION_DOC_NUMBER_RE = re.compile(r"/documents/\d{4}/\d{2}/\d{2}/([\d-]+)/")
FR_CITATION_RE = re.compile(r"(\d+)\s+FR\s+(\d+)")


@dataclass
class AuthorityRequest:
    """Resolved provider-specific fetch plan for one canonical_key."""

    canonical_key: str
    url: str
    params: dict = field(default_factory=dict)
    citation: str | None = None
    extra: dict = field(default_factory=dict)


class BaseAuthoritySourceProvider:
    enabled = True
    priority = 100
    supported_prefixes: tuple[str, ...] = ()

    def can_handle(self, canonical_key):
        return canonical_key.split(":", 1)[0] in self.supported_prefixes


def _is_excluded(element: ET.Element) -> bool:
    if element.tag in _EXCLUDED_TAGS:
        return True
    if element.tag == f"{{{USLM_NS}}}ref":
        return "footnoteRef" in element.get("class", "").split()
    return False


def collect_uslm_text(element: ET.Element) -> list[str]:
    """Recursively collect text from *element*, excluding sourceCredit/notes."""
    if _is_excluded(element):
        return []
    parts: list[str] = []
    if element.text and element.text.strip():
        parts.append(element.text.strip())
    for child in element:
        parts.extend(collect_uslm_text(child))
        if child.tail and child.tail.strip():
            parts.append(child.tail.strip())
    return parts


def parse_sourcecredit_keys(section_el: ET.Element) -> list[str]:
    """Return sorted, de-duplicated publ:/stat: canonical keys from <sourceCredit>."""
    sc = section_el.find("u:sourceCredit", NS)
    if sc is None:
        return []
    keys: set[str] = set()
    for ref in sc.iter(f"{{{USLM_NS}}}ref"):
        href = (ref.get("href") or "").strip()
        if not href:
            continue
        if m := _SOURCECREDIT_PL_RE.match(href):
            keys.add(f"publ:{m.group('cong')}-{m.group('num')}")
        elif m := _SOURCECREDIT_STAT_RE.match(href):
            keys.add(f"stat:{m.group('vol')}.{m.group('page')}")
    return sorted(keys)


def flatten_element_text(element: ET.Element) -> str:
    """Collect all text within *element*, flattening inline child tags."""
    return re.sub(r"\s+", " ", "".join(element.itertext())).strip()


class USCodeAuthoritySourceProvider(BaseAuthoritySourceProvider):
    def can_handle(self, canonical_key: str) -> bool:
        return bool(USC_PREFIX_RE.match(canonical_key.split(":", 1)[0]))

    def _locate_impl(self, canonical_key: str, **all_kwargs) -> AuthorityRequest:
        release_point = all_kwargs.get("release_point", DEFAULT_RELEASE_POINT)
        prefix, section = canonical_key.split(":", 1)
        title = prefix[len("usc-"):]
        if not DIGITS_RE.match(title):
            raise ValueError(f"Invalid USC title component: {title!r}")
        if not _USC_SECTION_RE.match(section):
            raise ValueError(f"Invalid USC section component: {section!r}")
        padded = title.zfill(2)
        flat = release_point.replace("/", "-")
        return AuthorityRequest(
            canonical_key=canonical_key,
            url=_ZIP_URL_TEMPLATE.format(release_point=release_point, padded_title=padded, release_point_flat=flat),
            citation=f"{title} U.S.C. § {section}",
            extra={
                "title": title,
                "section": section,
                "identifier": f"/us/usc/t{title}/s{section}",
                "release_point": release_point,
                "padded_title": padded,
                "source_url": _HUMAN_URL_TEMPLATE.format(title=title, section=section),
            },
        )


class CFRAuthoritySourceProvider(BaseAuthoritySourceProvider):
    def can_handle(self, canonical_key: str) -> bool:
        return bool(CFR_PREFIX_RE.match(canonical_key.split(":", 1)[0]))

    def _locate_impl(self, canonical_key: str, **all_kwargs: object) -> AuthorityRequest:
        snapshot_date = str(all_kwargs.get("snapshot_date", _SNAPSHOT_DATE))
        prefix, section = canonical_key.split(":", 1)
        title = prefix[len("cfr-"):]
        part = section.split(".")[0]
        if not DIGITS_RE.match(title) or not DIGITS_RE.match(part) or not _CFR_SECTION_RE.match(section):
            raise ValueError("Invalid CFR component")
        return AuthorityRequest(
            canonical_key=canonical_key,
            url=_ECFR_FULL_URL_TEMPLATE.format(date=snapshot_date, title=title),
            params={"part": part, "section": section},
            citation=f"{title} CFR {section}",
            extra={
                "title": title,
                "section": section,
                "part": part,
                "snapshot_date": snapshot_date,
                "source_url": _ECFR_HUMAN_URL_TEMPLATE.format(title=title, section=section),
            },
        )


class FederalRegisterAuthoritySourceProvider(BaseAuthoritySourceProvider):
    supported_prefixes = ("fedreg",)

    def _locate_impl(self, canonical_key: str, **all_kwargs: object) -> AuthorityRequest:
        _, volume_page = canonical_key.split(":", 1)
        volume, page = volume_page.split(".", 1)
        if not DIGITS_RE.match(volume) or not DIGITS_RE.match(page):
            raise ValueError("Invalid Federal Register component")
        return AuthorityRequest(
            canonical_key=canonical_key,
            url=_FR_CITATION_URL_TEMPLATE.format(base=FR_API_BASE, volume=volume, page=page),
            citation=f"{volume} FR {page}",
            extra={"volume": volume, "page": page},
        )


PROVIDERS = (
    ("usc", USCodeAuthoritySourceProvider()),
    ("cfr", CFRAuthoritySourceProvider()),
    ("fedreg", FederalRegisterAuthoritySourceProvider()),
)

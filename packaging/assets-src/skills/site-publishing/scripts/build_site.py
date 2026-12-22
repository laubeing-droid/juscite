#!/usr/bin/env python3
"""Static site generator for site-publishing skill (Python stdlib only).

Generates an offline-previewable personal/law-firm static site with:
- index.html (site name + section navigation + article cards + placeholder owner profile)
- section-<n>.html (1-indexed section pages with minimal Markdown rendering)
- style.css (responsive mobile-first layout)
- assets/ (relative-path image copies; rejects local absolute path leaks)
- manifest.json ({siteId, siteName, generatedAt, confirmExport, sections, articles, files, filesSha256})
- .bak backup before overwriting any existing output file
- Multi-site safety: refuses to overwrite a directory locked to a different siteId
- Zero automatic outbound requests and zero vendor deployment SDKs
- Optional explicit publish receipt check (--confirm-publish + --publish-url, loopback-only by default)
"""

from __future__ import annotations

import argparse
import hashlib
import html
import http.client
import json
import os
import re
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

ABS_PATH_PATTERNS = [
    re.compile(r"(?i)(?:src|href)=[\"'](?:[a-z]:[\\/]|file:///|/(?:Users|home|var|tmp|mnt)/)"),
]

STYLE_CSS = """\
:root {
  --bg: #f8f9fb;
  --card: #ffffff;
  --ink: #1b2430;
  --muted: #5a6573;
  --accent: #1d4ed8;
  --border: #dde3ec;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  line-height: 1.65;
  overflow-x: hidden;
}
header {
  background: var(--card);
  border-bottom: 1px solid var(--border);
  padding: 1rem;
}
.wrap {
  max-width: 960px;
  margin: 0 auto;
  padding: 0 1rem;
}
.site-title {
  margin: 0 0 0.5rem 0;
  font-size: 1.4rem;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
}
nav a {
  color: var(--accent);
  text-decoration: none;
  font-weight: 500;
  padding: 0.25rem 0.5rem;
  border-radius: 4px;
}
nav a.active {
  background: #eff6ff;
}
main {
  padding: 1.25rem 0 2rem;
}
.card, article, .profile {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem 1.25rem;
  margin-bottom: 1rem;
  overflow-wrap: anywhere;
}
.card h2, article h2 {
  margin-top: 0;
  font-size: 1.2rem;
}
.meta {
  color: var(--muted);
  font-size: 0.9rem;
}
img {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 0.75rem 0;
  border-radius: 6px;
}
footer {
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 0.85rem;
  padding: 1rem 0 2rem;
}
@media (max-width: 640px) {
  .wrap { padding: 0 0.75rem; }
  .site-title { font-size: 1.2rem; }
  .card, article, .profile { padding: 0.85rem 1rem; }
  nav { gap: 0.4rem; }
}
"""


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _atomic_write_with_backup(target: Path, data: bytes) -> None:
    """Backup existing file to .bak and atomically replace target."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        backup = target.with_name(target.name + ".bak")
        shutil.copy2(target, backup)
    fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), prefix=".tmp-", suffix=".part")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def _normalize_sections(raw_sections: list[Any]) -> list[dict[str, str]]:
    sections: list[dict[str, str]] = []
    for idx, item in enumerate(raw_sections, start=1):
        if isinstance(item, str):
            title = item.strip()
            sec_id = title
        elif isinstance(item, dict):
            title = str(item.get("title") or item.get("name") or item.get("id") or f"栏目{idx}").strip()
            sec_id = str(item.get("id") or item.get("slug") or title).strip()
        else:
            raise ValueError(f"invalid_section: 无效栏目配置 {item!r}")
        sections.append({
            "index": str(idx),
            "id": sec_id,
            "title": title,
            "file": f"section-{idx}.html",
        })
    return sections


def _inline_md_to_html(text: str, image_map: dict[str, str]) -> str:
    """Render inline Markdown images and bold text safely with HTML escaping."""
    parts: list[str] = []
    pos = 0
    pattern = re.compile(r"!\[([^\]]*)\]\(([^)]+)\)|\*\*([^*]+)\*\*")
    for m in pattern.finditer(text):
        if m.start() > pos:
            parts.append(html.escape(text[pos:m.start()]))
        if m.group(2) is not None:
            alt = html.escape(m.group(1), quote=True)
            raw_ref = m.group(2).strip()
            mapped = image_map.get(raw_ref) or image_map.get(Path(raw_ref).name)
            if mapped is None:
                # Never allow raw local absolute paths into generated HTML.
                if re.match(r"(?i)^(?:[a-z]:[\\/]|file:///|/)", raw_ref):
                    raise ValueError(f"local_abs_path_forbidden: 图片未打包进 assets/，拒绝写入绝对路径: {raw_ref}")
                mapped = raw_ref
            parts.append(f'<img src="{html.escape(mapped, quote=True)}" alt="{alt}">')
        else:
            parts.append(f"<strong>{html.escape(m.group(3))}</strong>")
        pos = m.end()
    if pos < len(text):
        parts.append(html.escape(text[pos:]))
    return "".join(parts)


def markdown_to_html(md_text: str, image_map: dict[str, str] | None = None) -> str:
    """Minimal stdlib Markdown -> HTML converter (headings, lists, paragraphs, images, bold)."""
    imap = image_map or {}
    out: list[str] = []
    in_ul = False
    in_ol = False

    def close_lists() -> None:
        nonlocal in_ul, in_ol
        if in_ul:
            out.append("</ul>")
            in_ul = False
        if in_ol:
            out.append("</ol>")
            in_ol = False

    for raw_line in md_text.replace("\r\n", "\n").splitlines():
        line = raw_line.strip()
        if not line:
            close_lists()
            continue
        heading = re.match(r"^(#{1,4})\s+(.+)$", line)
        if heading:
            close_lists()
            level = min(len(heading.group(1)) + 1, 5)
            out.append(f"<h{level}>{_inline_md_to_html(heading.group(2), imap)}</h{level}>")
            continue
        ul_match = re.match(r"^[-*]\s+(.+)$", line)
        if ul_match:
            if in_ol:
                out.append("</ol>")
                in_ol = False
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            out.append(f"<li>{_inline_md_to_html(ul_match.group(1), imap)}</li>")
            continue
        ol_match = re.match(r"^\d+\.\s+(.+)$", line)
        if ol_match:
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if not in_ol:
                out.append("<ol>")
                in_ol = True
            out.append(f"<li>{_inline_md_to_html(ol_match.group(1), imap)}</li>")
            continue
        close_lists()
        out.append(f"<p>{_inline_md_to_html(line, imap)}</p>")

    close_lists()
    return "\n".join(out)


def _render_owner_profile(profile: dict[str, Any] | None) -> tuple[str, list[str]]:
    """Render profile HTML without fabricating missing licenseNo/achievements/readCount."""
    p = profile or {}
    notes: list[str] = []
    comments: list[str] = []
    items: list[str] = []

    if p.get("lawyerName"):
        items.append(f"<li>律师：{html.escape(str(p['lawyerName']))}</li>")
    if p.get("firmName"):
        items.append(f"<li>律所：{html.escape(str(p['firmName']))}</li>")

    license_no = str(p.get("licenseNo") or "").strip()
    if license_no:
        items.append(f"<li>执业号：{html.escape(license_no)}</li>")
    else:
        comments.append("<!-- 待填：执业号 -->")
        notes.append("执业号")
        items.append("<li>执业号：待填</li>")

    achievements = str(p.get("achievements") or "").strip()
    if achievements:
        items.append(f"<li>业绩：{html.escape(achievements)}</li>")
    else:
        comments.append("<!-- 待填：业绩 -->")
        notes.append("业绩")

    read_count = p.get("readCount")
    if read_count is not None and str(read_count).strip() != "":
        items.append(f"<li>阅读量：{html.escape(str(read_count))}</li>")
    else:
        comments.append("<!-- 待填：阅读量 -->")
        notes.append("阅读量")

    block = [
        '<section class="profile">',
        "  <h2>站点信息</h2>",
        *([f"  {c}" for c in comments]),
        "  <ul>",
        *([f"    {it}" for it in items]),
        "  </ul>",
        "</section>",
    ]
    return "\n".join(block), notes


def _render_page(
    *,
    site_name: str,
    page_title: str,
    sections: list[dict[str, str]],
    active_file: str,
    body_html: str,
) -> str:
    nav_links = [
        f'<a href="index.html" class="{"active" if active_file == "index.html" else ""}">首页</a>'
    ]
    for sec in sections:
        cls = "active" if active_file == sec["file"] else ""
        nav_links.append(
            f'<a href="{html.escape(sec["file"], quote=True)}" class="{cls}">{html.escape(sec["title"])}</a>'
        )
    nav_html = "\n        ".join(nav_links)
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{html.escape(page_title)} - {html.escape(site_name)}</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header>
    <div class="wrap">
      <h1 class="site-title">{html.escape(site_name)}</h1>
      <nav aria-label="栏目导航">
        {nav_html}
      </nav>
    </div>
  </header>
  <main class="wrap">
{body_html}
  </main>
  <footer>
    <div class="wrap">
      <span>本地静态站产物（离线可预览，未自动外发）</span>
    </div>
  </footer>
</body>
</html>
"""


def _assert_no_abs_paths(html_text: str, page_name: str) -> None:
    for pat in ABS_PATH_PATTERNS:
        m = pat.search(html_text)
        if m:
            raise ValueError(f"local_abs_path_forbidden: {page_name} 含本机绝对路径: {m.group(0)}")


def _safe_asset_name(raw_name: str, used: set[str]) -> str:
    base = re.sub(r"[^A-Za-z0-9._\-\u4e00-\u9fff]+", "_", Path(raw_name).name) or "asset.bin"
    candidate = base
    stem = Path(base).stem
    suffix = Path(base).suffix
    i = 2
    while candidate in used:
        candidate = f"{stem}-{i}{suffix}"
        i += 1
    used.add(candidate)
    return candidate


def _copy_article_images(
    articles: list[dict[str, Any]],
    assets_dir: Path,
    base_dir: Path | None,
) -> tuple[dict[str, list[dict[str, str]]], list[str]]:
    """Copy images into <outputDir>/assets/ and return relative references per docId."""
    per_doc: dict[str, list[dict[str, str]]] = {}
    copied_rel_files: list[str] = []
    used_names: set[str] = set()

    for art in articles:
        doc_id = str(art.get("docId") or "").strip()
        imgs = art.get("images") or []
        entries: list[dict[str, str]] = []
        for item in imgs:
            if isinstance(item, str):
                src_raw, alt, dest_hint = item, Path(item).stem, Path(item).name
            elif isinstance(item, dict):
                src_raw = str(item.get("src") or item.get("path") or "").strip()
                alt = str(item.get("alt") or Path(src_raw).stem)
                dest_hint = str(item.get("destName") or Path(src_raw).name)
            else:
                raise ValueError(f"invalid_image_entry: {item!r}")
            src_path = Path(src_raw)
            if not src_path.is_absolute() and base_dir is not None:
                src_path = (base_dir / src_path).resolve()
            if not src_path.is_file():
                raise FileNotFoundError(f"image_not_found: 找不到图片文件 {src_raw}")
            dest_name = _safe_asset_name(dest_hint, used_names)
            assets_dir.mkdir(parents=True, exist_ok=True)
            target = assets_dir / dest_name
            data = src_path.read_bytes()
            _atomic_write_with_backup(target, data)
            rel_ref = f"assets/{dest_name}"
            copied_rel_files.append(rel_ref)
            entries.append({"src": src_raw, "name": src_path.name, "rel": rel_ref, "alt": alt})
        per_doc[doc_id] = entries
    return per_doc, copied_rel_files


def _append_log(log_path: Path, event: dict[str, Any]) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(event, ensure_ascii=False) + "\n")


def _check_output_writable(output_dir: Path) -> None:
    if output_dir.exists() and not output_dir.is_dir():
        raise PermissionError(f"output_not_writable: 输出路径不是目录: {output_dir}")
    try:
        output_dir.mkdir(parents=True, exist_ok=True)
        probe = output_dir / ".write-check.tmp"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
    except OSError as exc:
        raise PermissionError(f"output_not_writable: 输出目录不可写: {output_dir} ({exc})") from exc


def build_site(
    config: dict[str, Any],
    articles: list[dict[str, Any]],
    *,
    confirm_export: bool = False,
    config_base_dir: Path | None = None,
) -> dict[str, Any]:
    """Build static site offline with backup-before-overwrite and multi-site siteId lock."""
    site_name = str(config.get("siteName") or "").strip()
    if not site_name:
        raise ValueError("missing_site_name: 配置缺少 siteName")
    raw_sections = config.get("sections") or []
    if not isinstance(raw_sections, list) or not raw_sections:
        raise ValueError("missing_sections: 配置缺少 sections")
    sections = _normalize_sections(raw_sections)
    out_raw = str(config.get("outputDir") or "").strip()
    if not out_raw:
        raise ValueError("missing_output_dir: 配置缺少 outputDir")
    output_dir = Path(out_raw)
    site_id = str(config.get("siteId") or site_name).strip()

    # Check output directory writability before touching anything.
    _check_output_writable(output_dir)

    # Multi-site safety lock: refuse to overwrite another site's directory.
    manifest_path = output_dir / "manifest.json"
    if manifest_path.is_file():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}
        existing_id = str(existing.get("siteId") or "").strip()
        if existing_id and existing_id != site_id:
            raise ValueError(
                f"site_id_mismatch: 目标目录已锁定为站点 {existing_id!r}，拒绝被 {site_id!r} 覆盖"
            )

    # Copy images into assets/.
    assets_dir = output_dir / "assets"
    doc_images, asset_files = _copy_article_images(articles, assets_dir, config_base_dir)

    # Index articles by section id/title/index.
    by_section: dict[str, list[dict[str, Any]]] = {s["file"]: [] for s in sections}
    article_ids: list[str] = []
    for art in articles:
        doc_id = str(art.get("docId") or "").strip()
        if not doc_id:
            raise ValueError("missing_doc_id: 文章缺少 docId")
        article_ids.append(doc_id)
        sec_key = str(art.get("section") or "").strip()
        target_sec = next(
            (s for s in sections if sec_key in {s["id"], s["title"], s["index"], s["file"]}),
            sections[0],
        )
        by_section[target_sec["file"]].append(art)

    generated_files: list[str] = []
    files_sha: dict[str, str] = {}

    def emit(rel_name: str, text: str) -> None:
        raw = text.encode("utf-8")
        _atomic_write_with_backup(output_dir / rel_name, raw)
        generated_files.append(rel_name)
        files_sha[rel_name] = _sha256_bytes(raw)

    emit("style.css", STYLE_CSS)

    # Owner profile block (never fabricates omitted licenseNo/achievements/readCount).
    profile_html, missing_fields = _render_owner_profile(config.get("ownerProfile"))

    # Render index.html
    card_blocks: list[str] = []
    for sec in sections:
        sec_articles = by_section[sec["file"]]
        card_items = [
            f'<li>{html.escape(str(a.get("title") or a["docId"]))} <span class="meta">({html.escape(a["docId"])})</span></li>'
            for a in sec_articles
        ]
        items_html = "\n    ".join(card_items) if card_items else '<li class="meta">暂无文章</li>'
        card_blocks.append(
            f"""<section class="card">
  <h2><a href="{html.escape(sec['file'], quote=True)}">{html.escape(sec['title'])}</a></h2>
  <ul>
    {items_html}
  </ul>
</section>"""
        )
    index_body = profile_html + "\n" + "\n".join(card_blocks)
    index_html = _render_page(
        site_name=site_name,
        page_title="首页",
        sections=sections,
        active_file="index.html",
        body_html=index_body,
    )
    _assert_no_abs_paths(index_html, "index.html")
    emit("index.html", index_html)

    # Render section-<n>.html
    for sec in sections:
        art_blocks: list[str] = []
        for art in by_section[sec["file"]]:
            doc_id = str(art["docId"])
            title = str(art.get("title") or doc_id)
            imgs = doc_images.get(doc_id, [])
            image_map: dict[str, str] = {}
            for im in imgs:
                image_map[im["src"]] = im["rel"]
                image_map[im["name"]] = im["rel"]
                image_map[im["rel"]] = im["rel"]
            rendered_body = markdown_to_html(str(art.get("bodyMd") or ""), image_map)
            # If caller supplied images not already referenced in markdown, render them under article.
            extra_imgs = [
                f'<img src="{html.escape(im["rel"], quote=True)}" alt="{html.escape(im["alt"], quote=True)}">'
                for im in imgs
                if im["rel"] not in rendered_body
            ]
            art_blocks.append(
                f"""<article>
  <h2>{html.escape(title)}</h2>
  <p class="meta">文档编号：{html.escape(doc_id)}｜栏目：{html.escape(sec['title'])}</p>
  {rendered_body}
  {"".join(extra_imgs)}
</article>"""
            )
        sec_body = "\n".join(art_blocks) if art_blocks else '<section class="card"><p class="meta">本栏目暂无文章。</p></section>'
        sec_html = _render_page(
            site_name=site_name,
            page_title=sec["title"],
            sections=sections,
            active_file=sec["file"],
            body_html=sec_body,
        )
        _assert_no_abs_paths(sec_html, sec["file"])
        emit(sec["file"], sec_html)

    # Include copied assets in manifest sha map.
    for rel in asset_files:
        generated_files.append(rel)
        files_sha[rel] = _sha256_file(output_dir / rel)

    manifest = {
        "siteId": site_id,
        "siteName": site_name,
        "generatedAt": _utc_now_iso(),
        "confirmExport": bool(confirm_export),
        "missingPlaceholders": missing_fields,
        "sections": sections,
        "articles": article_ids,
        "files": generated_files,
        "filesSha256": files_sha,
    }
    manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    _atomic_write_with_backup(manifest_path, manifest_bytes)

    if confirm_export:
        _append_log(output_dir / "publish-log.jsonl", {
            "action": "explicit_export_confirmed",
            "confirmedByUser": True,
            "mode": "local_export",
            "siteId": site_id,
            "at": manifest["generatedAt"],
            "articles": article_ids,
            "manifestSha256": _sha256_bytes(manifest_bytes),
        })

    return manifest


def verify_manifest(output_dir: Path) -> dict[str, Any]:
    """Verify manifest.json matches current files on disk (restart/reopen consistency)."""
    manifest_path = output_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"manifest_missing: 找不到 {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    expected = manifest.get("filesSha256") or {}
    mismatches: list[dict[str, str]] = []
    for rel, digest in expected.items():
        fp = output_dir / rel
        if not fp.is_file():
            mismatches.append({"file": rel, "reason": "missing"})
            continue
        actual = _sha256_file(fp)
        if actual != digest:
            mismatches.append({"file": rel, "reason": "sha256_mismatch"})
    if mismatches:
        raise ValueError(f"manifest_mismatch: 产物与 manifest 不一致: {mismatches}")
    return {"ok": True, "siteId": manifest.get("siteId"), "filesChecked": len(expected)}


def publish_explicit(
    output_dir: Path,
    publish_url: str,
    *,
    confirm_publish: bool,
    allow_external: bool = False,
    auth_token: str | None = None,
) -> dict[str, Any]:
    """Explicit user-confirmed publish step (loopback-only by default; preserves local files on error)."""
    if not confirm_publish:
        raise ValueError("explicit_confirm_required: 发布必须是用户显式确认动作，缺少 --confirm-publish")
    parsed = urlparse(publish_url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError(f"invalid_publish_url: 无效发布地址 {publish_url!r}")
    if parsed.hostname not in LOOPBACK_HOSTS and not allow_external:
        raise ValueError(
            f"non_loopback_blocked: 默认仅允许回环合成测试端点，拒绝自动外发至 {parsed.hostname}"
        )

    manifest_path = output_dir / "manifest.json"
    manifest_bytes = manifest_path.read_bytes()
    manifest = json.loads(manifest_bytes.decode("utf-8"))
    manifest_sha = _sha256_bytes(manifest_bytes)
    payload = json.dumps({
        "siteId": manifest["siteId"],
        "siteName": manifest["siteName"],
        "articles": manifest["articles"],
        "manifestSha256": manifest_sha,
        "confirmedByUser": True,
    }, ensure_ascii=False).encode("utf-8")

    headers = {"Content-Type": "application/json; charset=utf-8"}
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    conn_cls = http.client.HTTPSConnection if parsed.scheme == "https" else http.client.HTTPConnection
    req_path = parsed.path or "/"
    if parsed.query:
        req_path = f"{req_path}?{parsed.query}"

    conn = conn_cls(parsed.hostname, port, timeout=10)
    try:
        conn.request("POST", req_path, body=payload, headers=headers)
        resp = conn.getresponse()
        raw_body = resp.read().decode("utf-8", errors="replace")
        status = resp.status
    except OSError as exc:
        _append_log(output_dir / "publish-log.jsonl", {
            "action": "publish_failed",
            "reason": "publish_offline",
            "confirmedByUser": True,
            "siteId": manifest["siteId"],
            "url": publish_url,
            "error": str(exc),
            "at": _utc_now_iso(),
        })
        raise ConnectionError(f"publish_offline: 离线或连接失败，本地文件已保留 ({exc})") from exc
    finally:
        conn.close()

    if status in {401, 403}:
        _append_log(output_dir / "publish-log.jsonl", {
            "action": "publish_failed",
            "reason": "publish_auth_failed",
            "status": status,
            "confirmedByUser": True,
            "siteId": manifest["siteId"],
            "url": publish_url,
            "at": _utc_now_iso(),
        })
        raise PermissionError(f"publish_auth_failed: 认证失败（HTTP {status}），本地文件已保留")
    if status < 200 or status >= 300:
        _append_log(output_dir / "publish-log.jsonl", {
            "action": "publish_failed",
            "reason": "publish_http_failed",
            "status": status,
            "confirmedByUser": True,
            "siteId": manifest["siteId"],
            "url": publish_url,
            "at": _utc_now_iso(),
        })
        raise RuntimeError(f"publish_http_failed: 发布失败（HTTP {status}），本地文件已保留")

    try:
        receipt_body = json.loads(raw_body) if raw_body.strip() else {}
    except json.JSONDecodeError:
        receipt_body = {"raw": raw_body}

    receipt = {
        "ok": True,
        "confirmedByUser": True,
        "siteId": manifest["siteId"],
        "url": publish_url,
        "status": status,
        "manifestSha256": manifest_sha,
        "receipt": receipt_body,
        "at": _utc_now_iso(),
    }
    _atomic_write_with_backup(
        output_dir / "publish-receipt.json",
        (json.dumps(receipt, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
    )
    _append_log(output_dir / "publish-log.jsonl", {
        "action": "publish_confirmed",
        **receipt,
    })
    return receipt


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="site-publishing offline static site generator")
    parser.add_argument("--config", help="Path to site config JSON")
    parser.add_argument("--articles", help="Optional path to articles JSON array")
    parser.add_argument("--output", help="Override output directory")
    parser.add_argument("--confirm-export", action="store_true", help="Explicit user confirmation to mark package exported")
    parser.add_argument("--publish-url", help="Optional explicit publish endpoint (loopback-only by default)")
    parser.add_argument("--confirm-publish", action="store_true", help="Explicit user confirmation required for publish")
    parser.add_argument("--allow-external-publish", action="store_true", help="Explicit user override for non-loopback endpoint")
    parser.add_argument("--auth-token", help="Optional bearer token for explicit publish endpoint")
    parser.add_argument("--verify", action="store_true", help="Verify manifest.json matches files on disk")
    args = parser.parse_args(argv)

    try:
        if args.verify:
            target = Path(args.output or ".")
            result = verify_manifest(target)
            print(json.dumps(result, ensure_ascii=False))
            return 0

        if not args.config:
            raise ValueError("missing_config: 请提供 --config")
        cfg_path = Path(args.config).resolve()
        config = json.loads(cfg_path.read_text(encoding="utf-8"))
        if args.output:
            config["outputDir"] = args.output
        if args.articles:
            articles = json.loads(Path(args.articles).read_text(encoding="utf-8"))
        else:
            articles = list(config.get("articles") or [])

        manifest = build_site(
            config,
            articles,
            confirm_export=args.confirm_export,
            config_base_dir=cfg_path.parent,
        )
        out: dict[str, Any] = {"ok": True, "manifest": manifest}

        if args.publish_url:
            out["publish"] = publish_explicit(
                Path(config["outputDir"]),
                args.publish_url,
                confirm_publish=args.confirm_publish,
                allow_external=args.allow_external_publish,
                auth_token=args.auth_token,
            )

        print(json.dumps(out, ensure_ascii=False))
        return 0
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

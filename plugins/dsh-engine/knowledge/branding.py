"""Corpus auto-branding: deterministic local monogram / AI image icon + README candidate.

Adapted from OpenContracts corpus branding (monogram fallback, don't-overwrite guard,
step statuses, OpenAI Images HTTP semantics, README candidate) to run as a standalone
Python helper for the Juscite knowledge plugin under the bundled Office Python.
No Django ORM / Celery: callers pass a plain config object (see PROVENANCE.md P09-W06).
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from io import BytesIO
from pathlib import Path
from typing import Any

BRANDING_SCHEMA = "juscite.corpus-branding/v1"
FALLBACK_SIZE = 512
FALLBACK_MAX_INITIALS = 2
FALLBACK_PALETTE = (
    "#2563EB", "#7C3AED", "#DB2777", "#DC2626", "#EA580C",
    "#16A34A", "#0891B2", "#4F46E5", "#0D9488", "#9333EA",
)
IMAGE_MODEL = "gpt-image-1"
IMAGE_SIZE = "1024x1024"
IMAGE_ENDPOINT = "https://api.openai.com/v1/images/generations"
IMAGE_TIMEOUT_SECONDS = 60.0


class BrandingError(Exception):
    """Named branding failure (code is stable for the JS caller)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _cfg(config: Any) -> dict[str, Any]:
    if isinstance(config, dict):
        return config
    out: dict[str, Any] = {}
    for key in (
        "title", "name", "description", "seed", "out_path", "icon_ref", "icon",
        "manual_summary", "readme_candidate", "auto_branding_enabled", "is_personal",
        "creator_id", "creatorId", "mode",
    ):
        if hasattr(config, key):
            out[key] = getattr(config, key)
    return out


def corpus_readme_will_be_auto_branded(config: Any) -> bool:
    """Pure eligibility predicate: kill-switch, personal corpus, opt-out, creator."""

    cfg = _cfg(config)
    if not cfg.get("auto_branding_enabled", True):
        return False
    if cfg.get("is_personal", False):
        return False
    if not str(cfg.get("title") or cfg.get("name") or "").strip():
        return False
    creator = cfg.get("creator_id", cfg.get("creatorId", "local"))
    return creator is not None


def _initials_from_text(text: str) -> str:
    """Up to N initials; CJK keeps its leading characters (never turns Chinese into '?')."""
    raw = str(text or "")
    cleaned = re.sub(r"[\s\W_]+", "", raw, flags=re.UNICODE)
    if not cleaned:
        return "库"
    if any("\u4e00" <= ch <= "\u9fff" for ch in cleaned):
        return cleaned[:FALLBACK_MAX_INITIALS].upper()
    words = re.findall(r"[0-9A-Za-z]+", raw)
    if not words:
        return cleaned[:FALLBACK_MAX_INITIALS].upper()
    if len(words) == 1:
        return words[0][:FALLBACK_MAX_INITIALS].upper()
    return "".join(word[0] for word in words[:FALLBACK_MAX_INITIALS]).upper()


def _pick_color(seed: str) -> str:
    digest = hashlib.sha256(str(seed).encode("utf-8")).digest()
    return FALLBACK_PALETTE[digest[0] % len(FALLBACK_PALETTE)]


def _font_candidates() -> list[str]:
    candidates: list[str] = []
    env_font = os.environ.get("JUSCITE_CJK_FONT", "").strip()
    if env_font:
        candidates.append(env_font)
    here = Path(__file__).resolve()
    for base in list(here.parents)[:5]:
        for rel in (
            "packaging/assets-src/office-fonts/NotoSerifSC-Bold.ttf",
            "assets/office-fonts/NotoSerifSC-Bold.ttf",
            "packaging/assets-src/office-fonts/NotoSerifSC-Regular.ttf",
            "packaging/assets-src/mcp/flint-chart-mcp/assets/fonts/DejaVuSans-Bold.ttf",
            "assets/mcp/flint-chart-mcp/assets/fonts/DejaVuSans-Bold.ttf",
        ):
            candidate = base / rel
            if candidate.exists():
                candidates.append(str(candidate))
    return candidates


def _load_font(size: int):
    from PIL import ImageFont

    for candidate in _font_candidates():
        try:
            return ImageFont.truetype(candidate, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def monogram_details(text: str, seed: str | None = None) -> dict[str, Any]:
    return {
        "initials": _initials_from_text(text),
        "color": _pick_color(seed or text or "corpus"),
    }


def generate_monogram_logo(text: str, seed: str | None = None) -> tuple[bytes, str]:
    """Render initials from ``text`` on a deterministic colored square (PIL only)."""
    from PIL import Image, ImageDraw

    details = monogram_details(text, seed)
    size = FALLBACK_SIZE
    image = Image.new("RGB", (size, size), color=details["color"])
    draw = ImageDraw.Draw(image)
    font = _load_font(int(size * 0.42))
    initials = details["initials"]
    try:
        bbox = draw.textbbox((0, 0), initials, font=font)
        text_w, text_h = bbox[2] - bbox[0], bbox[3] - bbox[1]
        x = (size - text_w) / 2 - bbox[0]
        y = (size - text_h) / 2 - bbox[1]
    except Exception:
        x = y = size / 3
    draw.text((x, y), initials, fill="white", font=font)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue(), "png"


def _images_endpoint(base_url: str | None) -> str:
    if base_url and base_url.strip():
        return f"{base_url.strip().rstrip('/')}/images/generations"
    return IMAGE_ENDPOINT


def sanitize_plaintext(value: str, max_length: int) -> str:
    cleaned = re.sub(r"[\"'`<>]", "", str(value or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:max_length]


def build_logo_prompt(config: Any) -> str:
    cfg = _cfg(config)
    title = sanitize_plaintext(str(cfg.get("title") or cfg.get("name") or "Document collection"), 200)
    description = sanitize_plaintext(str(cfg.get("description") or ""), 300)
    prompt = f'A clean, modern, minimalist vector logo icon for a document collection titled "{title}".'
    if description:
        prompt += f" The collection is about: {description}."
    prompt += (
        " Flat design, simple geometric shapes, a single focal symbol, bold solid colors,"
        " centered on a plain background, no text, no words, no letters, suitable as a small app icon/avatar."
    )
    return prompt


def _generate_ai_logo(
    prompt: str,
    api_key: str,
    endpoint: str = IMAGE_ENDPOINT,
    *,
    model: str = IMAGE_MODEL,
    size: str = IMAGE_SIZE,
    timeout: float = IMAGE_TIMEOUT_SECONDS,
) -> tuple[bytes, str]:
    """Call the OpenAI-compatible Images HTTP endpoint; return (png_bytes, 'png')."""
    payload = json.dumps({"model": model, "prompt": prompt, "size": size, "n": 1}).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read()
    except urllib.error.HTTPError as error:
        raise BrandingError("branding_ai_failed", f"图像服务返回 HTTP {error.code}") from error
    except Exception as error:  # noqa: BLE001 - network failures map to named AI failure
        raise BrandingError("branding_ai_failed", f"图像服务请求失败：{error}") from error
    try:
        data = json.loads(body.decode("utf-8"))
    except Exception as error:  # noqa: BLE001
        raise BrandingError("branding_ai_failed", "图像服务返回非 JSON") from error
    items = data.get("data") or []
    if not items:
        raise BrandingError("branding_ai_failed", "图像服务返回空 data")
    item = items[0]
    if item.get("b64_json"):
        try:
            return base64.b64decode(item["b64_json"]), "png"
        except Exception as error:  # noqa: BLE001
            raise BrandingError("branding_ai_failed", "图像服务返回的 base64 无法解码") from error
    url = item.get("url")
    if url:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, method="GET"), timeout=timeout) as response:
                return response.read(), "png"
        except Exception as error:  # noqa: BLE001
            raise BrandingError("branding_ai_failed", f"图像下载失败：{error}") from error
    raise BrandingError("branding_ai_failed", "图像服务响应缺少 b64_json 与 url")


def build_readme_candidate(config: Any) -> str:
    """Deterministic README candidate (never written to the corpus until human accept)."""
    cfg = _cfg(config)
    title = str(cfg.get("title") or cfg.get("name") or "未命名语料库").strip()
    description = str(cfg.get("description") or "").strip()
    lines = [f"# {title}", ""]
    lines.append("## 说明")
    if description:
        lines.append(description)
    else:
        lines.append(f"本候选说明根据语料库名称「{title}」生成，尚未经人工核实；采纳前请补充本库范围与用途。")
    lines.extend([
        "",
        "## 使用提示",
        "- 本说明为自动生成的候选稿，须经律师人工核对并采纳后才成为库说明。",
        "- 库内材料请以原文及来源页码为准，候选说明不构成法律意见。",
    ])
    return "\n".join(lines) + "\n"


async def run_corpus_branding_async(config: Any) -> dict[str, Any]:
    """Re-check guards and run logo + README candidate steps.

    Never overwrites an uploaded/manual icon or manual summary; an AI failure returns
    its named error while keeping the existing corpus untouched.
    """
    cfg = _cfg(config)
    if not cfg.get("auto_branding_enabled", True):
        return {"status": "skipped", "reason": "globally_disabled"}
    summary: dict[str, Any] = {"status": "completed", "logo": "skipped_icon_present", "readme": "skipped_exists"}
    title = str(cfg.get("title") or cfg.get("name") or "语料库")
    if not cfg.get("manual_summary") and not cfg.get("icon_ref"):
        summary["readme"] = "candidate"
    if not cfg.get("icon_ref") and not cfg.get("icon"):
        try:
            image_bytes, ext = generate_monogram_logo(title, str(cfg.get("seed") or title))
            out_path = cfg.get("out_path")
            if out_path:
                target = Path(str(out_path))
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(image_bytes)
            summary["logo"] = {"status": "generated", "format": ext, "sha256": hashlib.sha256(image_bytes).hexdigest()}
        except Exception as error:  # noqa: BLE001
            summary["logo"] = {"status": "error", "code": "branding_local_failed", "message": str(error)}
    else:
        summary["logo"] = "skipped_icon_present"
    return summary


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def main() -> int:
    try:
        request = json.loads(sys.stdin.read() or "{}")
    except Exception as error:  # noqa: BLE001
        _emit({"ok": False, "code": "branding_invalid_input", "message": str(error)})
        return 2
    action = str(request.get("action") or "monogram")
    try:
        if action in ("monogram", "local"):
            title = str(request.get("title") or "语料库")
            seed = request.get("seed")
            image_bytes, ext = generate_monogram_logo(title, str(seed) if seed is not None else None)
            out_path = request.get("out_path")
            if out_path:
                target = Path(str(out_path))
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(image_bytes)
            details = monogram_details(title, str(seed) if seed is not None else None)
            _emit({
                "ok": True, "source": "local", "format": ext, "initials": details["initials"],
                "color": details["color"], "bytes": len(image_bytes),
                "sha256": hashlib.sha256(image_bytes).hexdigest(), "font_candidates": len(_font_candidates()),
            })
            return 0
        if action == "logo":
            mode = str(request.get("mode") or "local")
            if mode != "ai":
                request = {**request, "action": "local"}
                return main()
            ai = request.get("ai") or {}
            api_key = str(ai.get("api_key") or "").strip()
            if not api_key:
                _emit({"ok": False, "code": "branding_ai_unconfigured", "message": "未配置图像生成密钥（无 key 态，保留本地图标）"})
                return 0
            endpoint = str(ai.get("endpoint") or _images_endpoint(ai.get("base_url")))
            timeout = float(ai.get("timeout_seconds") or IMAGE_TIMEOUT_SECONDS)
            try:
                image_bytes, ext = _generate_ai_logo(
                    build_logo_prompt(request), api_key, endpoint,
                    model=str(ai.get("model") or IMAGE_MODEL),
                    size=str(ai.get("size") or IMAGE_SIZE),
                    timeout=timeout,
                )
            except BrandingError as error:
                _emit({"ok": False, "code": error.code, "message": error.message})
                return 0
            out_path = request.get("out_path")
            if out_path:
                target = Path(str(out_path))
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(image_bytes)
            _emit({
                "ok": True, "source": "ai", "format": ext, "bytes": len(image_bytes),
                "sha256": hashlib.sha256(image_bytes).hexdigest(), "endpoint": endpoint,
            })
            return 0
        if action == "readme":
            _emit({"ok": True, "candidate": build_readme_candidate(request)})
            return 0
        if action == "eligibility":
            _emit({"ok": True, "auto_branded": corpus_readme_will_be_auto_branded(request)})
            return 0
        if action == "run":
            summary = asyncio.run(run_corpus_branding_async(request))
            _emit({"ok": True, **summary})
            return 0
        _emit({"ok": False, "code": "branding_unknown_action", "message": f"未知动作：{action}"})
        return 2
    except Exception as error:  # noqa: BLE001
        _emit({"ok": False, "code": "branding_local_failed", "message": str(error)})
        return 0


if __name__ == "__main__":
    raise SystemExit(main())

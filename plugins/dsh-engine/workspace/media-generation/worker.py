#!/usr/bin/env python3
"""
P12-W84 (A0656): Thin isolated worker entrypoint for upstream media generation providers.

Reads ONE JSON request from stdin:
  {
    "jobId": str,
    "kind": "image" | "video",
    "provider": str,
    "model": str | None,
    "prompt": str,
    "referenceImages": [str, ...],
    "params": dict,
    "keys": dict[str, str],
    "outDir": str,
    "baseUrl": str | None,
    "allowLoopback": bool,
    "pollIntervalSec": float,
    "pollDeadlineSec": float,
    "maxDownloadBytes": int
  }

Writes JSONL events to stdout:
  {"type": "progress", "jobId": ..., "phase": ..., "remoteJobId": ..., ...}
  {"type": "result", "jobId": ..., "status": "completed"|"remote_url_only", ...}
  {"type": "error", "jobId": ..., "error": "<code>", "message": ..., "provider": ..., "model": ...}

Design rules:
  - Loads ONLY the requested provider module from ./upstream/plugins/<kind>_gen/<provider>.
  - NEVER uses automatic fallback to another billing provider (e.g. fal).
  - Does NOT mutate host os.environ; secrets live in per-job memory only.
  - Redirects are disabled and private/loopback/metadata IPs are rejected before socket open
    unless explicitly permitted by caller for synthetic loopback fixtures.
  - Download failure for a returned remote URL emits status='remote_url_only' (never fakes local success).
"""
from __future__ import annotations

import base64
import importlib
import ipaddress
import json
import os
import signal
import socket
import sys
import types
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Optional

HERE = Path(__file__).resolve().parent
UPSTREAM = HERE / "upstream"
if str(UPSTREAM) not in sys.path:
    sys.path.insert(0, str(UPSTREAM))

_CANCELLED = False


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _handle_cancel(_signum: int, _frame: Any) -> None:
    global _CANCELLED
    _CANCELLED = True
    sys.exit(143)


for _sig in (signal.SIGTERM, signal.SIGINT):
    try:
        signal.signal(_sig, _handle_cancel)
    except Exception:
        pass


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> None:
        raise ValueError(f"media_redirect_blocked: HTTP {code} redirect refused")


def _validate_url(url: str, *, allow_loopback: bool = False) -> None:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"media_url_scheme_blocked: {parsed.scheme}")
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("media_url_host_missing")
    if host in ("metadata.google.internal", "metadata"):
        raise ValueError("media_url_metadata_blocked")
    if host == "localhost" and not allow_loopback:
        raise ValueError("media_url_private_blocked")
    try:
        addrs = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, None)
            addrs = [ipaddress.ip_address(item[4][0]) for item in infos]
        except OSError as exc:
            raise ValueError(f"media_url_dns_failed: {exc}") from exc
    for addr in addrs:
        if addr.is_loopback and allow_loopback:
            continue
        if (
            addr.is_private
            or addr.is_loopback
            or addr.is_link_local
            or addr.is_multicast
            or addr.is_reserved
            or addr.is_unspecified
        ):
            raise ValueError("media_url_private_blocked")


def _download_no_redirect(url: str, dest_dir: Path, *, prefix: str, default_ext: str, allow_loopback: bool, timeout_sec: float, max_bytes: int) -> Path:
    _validate_url(url, allow_loopback=allow_loopback)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": "juscite-media-worker/1"})
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            ext_map = {
                "image/png": "png",
                "image/jpeg": "jpg",
                "image/jpg": "jpg",
                "image/webp": "webp",
                "image/gif": "gif",
                "video/mp4": "mp4",
                "video/webm": "webm",
                "video/quicktime": "mov",
            }
            ext = ext_map.get(ctype) or default_ext
            dest_dir.mkdir(parents=True, exist_ok=True)
            out_path = dest_dir / f"{prefix}.{ext}"
            tmp_path = dest_dir / f"{prefix}.{ext}.tmp"
            total = 0
            try:
                with tmp_path.open("wb") as fh:
                    while True:
                        if _CANCELLED:
                            raise InterruptedError("media_cancelled")
                        chunk = resp.read(64 * 1024)
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > max_bytes:
                            raise ValueError("media_download_too_large")
                        fh.write(chunk)
                if total == 0:
                    raise ValueError("media_download_empty")
                os.replace(tmp_path, out_path)
                return out_path
            except Exception:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass
                raise
    except urllib.error.HTTPError as exc:
        if exc.code in (301, 302, 303, 307, 308):
            raise ValueError(f"media_redirect_blocked: HTTP {exc.code} redirect refused") from exc
        raise ValueError(f"media_download_http_{exc.code}") from exc


def _install_job_shims(job_keys: dict[str, str], out_dir: Path, provider_cfg: dict[str, Any], allow_loopback: bool, max_bytes: int) -> None:
    """Redirect upstream secret/config/cache hooks strictly to this job's in-memory inputs."""
    secret_mod = types.ModuleType("agent.secret_scope")
    secret_mod.get_secret = lambda name, default=None: job_keys.get(name, default)
    secret_mod.get_secret_str = lambda name, default="": str(job_keys.get(name, default) or "")
    sys.modules["agent.secret_scope"] = secret_mod

    constants_mod = types.ModuleType("hermes_constants")
    constants_mod.get_hermes_home = lambda: out_dir
    sys.modules["hermes_constants"] = constants_mod

    hermes_cli_pkg = types.ModuleType("hermes_cli")
    hermes_config = types.ModuleType("hermes_cli.config")
    hermes_config.load_config = lambda: provider_cfg
    hermes_cli_pkg.config = hermes_config
    sys.modules["hermes_cli"] = hermes_cli_pkg
    sys.modules["hermes_cli.config"] = hermes_config

    import agent.provider_media as pm

    pm.cache_dir = lambda kind: (out_dir.mkdir(parents=True, exist_ok=True) or out_dir)
    pm.save_url = lambda kind, url, *, prefix="media", timeout=60.0, max_bytes=max_bytes, chunk_size=65536, content_types=None, url_extensions=(), default_extension="bin", label="Media", empty_error="empty", headers=None, require_known_content_type=False, trusted_origin=False: _download_no_redirect(
        url,
        out_dir,
        prefix=prefix,
        default_ext=default_extension,
        allow_loopback=allow_loopback,
        timeout_sec=float(timeout),
        max_bytes=int(max_bytes),
    )


class _SingleProviderCtx:
    def __init__(self, expected_kind: str) -> None:
        self.expected_kind = expected_kind
        self.provider: Any = None

    def register_image_gen_provider(self, provider: Any) -> None:
        if self.expected_kind == "image" and self.provider is None:
            self.provider = provider

    def register_video_gen_provider(self, provider: Any) -> None:
        if self.expected_kind == "video" and self.provider is None:
            self.provider = provider


def _load_provider_exact(kind: str, provider_id: str) -> Any:
    """Strictly load ONLY the requested provider module; zero fallback."""
    safe_name = provider_id.strip()
    if not safe_name or "/" in safe_name or "\\" in safe_name or ".." in safe_name:
        raise ValueError(f"media_provider_invalid:{provider_id}")
    group = "image_gen" if kind == "image" else "video_gen"
    init_file = UPSTREAM / "plugins" / group / safe_name / "__init__.py"
    if not init_file.is_file():
        raise LookupError(f"media_provider_not_found:{safe_name}")
    mod_name = f"plugins.{group}.{safe_name}"
    mod = importlib.import_module(mod_name)
    ctx = _SingleProviderCtx(kind)
    reg = getattr(mod, "register", None)
    if not callable(reg):
        raise RuntimeError(f"media_provider_invalid:{safe_name}")
    reg(ctx)
    if ctx.provider is None:
        raise LookupError(f"media_provider_not_found:{safe_name}")
    return ctx.provider


def main() -> int:
    raw = sys.stdin.read()
    try:
        req = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        _emit({"type": "error", "jobId": "", "error": "media_invalid_request", "message": str(exc)})
        return 2

    job_id = str(req.get("jobId") or "")
    kind = str(req.get("kind") or "")
    provider_id = str(req.get("provider") or "").strip()
    model = req.get("model") or None
    prompt = str(req.get("prompt") or "").strip()
    refs = [str(r) for r in (req.get("referenceImages") or []) if isinstance(r, str) and r.strip()]
    params = req.get("params") if isinstance(req.get("params"), dict) else {}
    keys = {str(k): str(v) for k, v in (req.get("keys") or {}).items() if isinstance(v, str)}
    out_dir = Path(str(req.get("outDir") or "")).resolve()
    allow_loopback = bool(req.get("allowLoopback", False))
    max_bytes = int(req.get("maxDownloadBytes") or 200 * 1024 * 1024)

    if kind not in ("image", "video"):
        _emit({"type": "error", "jobId": job_id, "error": "media_kind_invalid", "message": f"unsupported kind: {kind}"})
        return 2
    if not provider_id:
        _emit({"type": "error", "jobId": job_id, "error": "media_provider_required", "message": "provider is required"})
        return 2
    if not prompt:
        _emit({"type": "error", "jobId": job_id, "error": "media_prompt_required", "message": "prompt is required"})
        return 2
    if not str(req.get("outDir") or "").strip():
        _emit({"type": "error", "jobId": job_id, "error": "media_outdir_required", "message": "outDir is required"})
        return 2

    out_dir.mkdir(parents=True, exist_ok=True)
    provider_cfg: dict[str, Any] = {
        "image_gen": {"provider": provider_id if kind == "image" else "", provider_id: {}},
        "video_gen": {"provider": provider_id if kind == "video" else "", provider_id: {}},
    }
    if model:
        provider_cfg[f"{kind}_gen"][provider_id]["model"] = model
    if req.get("baseUrl"):
        provider_cfg[f"{kind}_gen"][provider_id]["base_url"] = str(req["baseUrl"])

    _install_job_shims(keys, out_dir, provider_cfg, allow_loopback, max_bytes)

    _emit({"type": "progress", "jobId": job_id, "phase": "loading_provider", "provider": provider_id, "model": model})
    try:
        provider = _load_provider_exact(kind, provider_id)
    except LookupError as exc:
        _emit({"type": "error", "jobId": job_id, "error": "media_provider_unavailable", "message": str(exc), "provider": provider_id, "model": model})
        return 1
    except ImportError as exc:
        _emit({"type": "error", "jobId": job_id, "error": "media_missing_dependency", "message": str(exc), "provider": provider_id, "model": model})
        return 1
    except Exception as exc:
        _emit({"type": "error", "jobId": job_id, "error": "media_provider_invalid", "message": str(exc), "provider": provider_id, "model": model})
        return 1

    # Capability & modality gate (fail closed; never switch providers).
    caps = provider.capabilities() if callable(getattr(provider, "capabilities", None)) else {}
    modalities = caps.get("modalities") or ["text"]
    max_refs = int(caps.get("max_reference_images") or 0)
    if refs and ("image" not in modalities or (max_refs >= 0 and len(refs) > max(max_refs, 1 if "image" in modalities else 0))):
        _emit({
            "type": "error",
            "jobId": job_id,
            "error": "media_modality_unsupported",
            "message": f"provider '{provider_id}' does not support requested edit modality/reference count ({len(refs)})",
            "provider": provider_id,
            "model": model,
        })
        return 1

    kwargs: dict[str, Any] = dict(params)
    if refs:
        kwargs["image_url"] = refs[0]
        if len(refs) > 1:
            kwargs["reference_image_urls"] = refs[1:]
    if kind == "video" and model:
        kwargs["model"] = model

    _emit({"type": "progress", "jobId": job_id, "phase": "generating", "provider": provider_id, "model": model})
    try:
        res = provider.generate(prompt, **kwargs)
    except ImportError as exc:
        _emit({"type": "error", "jobId": job_id, "error": "media_missing_dependency", "message": str(exc), "provider": provider_id, "model": model})
        return 1
    except Exception as exc:
        _emit({"type": "error", "jobId": job_id, "error": "media_provider_error", "message": str(exc), "provider": provider_id, "model": model})
        return 1

    if _CANCELLED:
        return 143

    if not isinstance(res, dict) or not res.get("success"):
        err_type = str((res or {}).get("error_type") or "media_provider_error")
        err_msg = str((res or {}).get("error") or "provider returned failure")
        _emit({"type": "error", "jobId": job_id, "error": err_type, "message": err_msg, "provider": provider_id, "model": (res or {}).get("model") or model})
        return 1

    media_ref = res.get("image") if kind == "image" else res.get("video")
    if not isinstance(media_ref, str) or not media_ref.strip():
        _emit({"type": "error", "jobId": job_id, "error": "media_empty_output", "message": "provider returned no media output", "provider": provider_id, "model": res.get("model") or model})
        return 1

    remote_job_id: Optional[str] = str(res.get("job_id") or res.get("remote_job_id") or "") or None
    if media_ref.startswith(("http://", "https://")):
        # Remote URL returned without local materialization => report downloadUrl so host downloads through assertOutbound+fetchExternal, or remote_url_only on failure.
        _emit({
            "type": "result",
            "jobId": job_id,
            "status": "remote_url_pending",
            "downloadUrl": media_ref,
            "remoteJobId": remote_job_id,
            "provider": res.get("provider") or provider_id,
            "model": res.get("model") or model,
            "modality": res.get("modality") or ("image" if refs else "text"),
        })
        return 0

    local_path = Path(media_ref).resolve()
    try:
        local_path.relative_to(out_dir)
    except ValueError:
        _emit({"type": "error", "jobId": job_id, "error": "media_output_path_invalid", "message": "output escaped job directory", "provider": provider_id, "model": res.get("model") or model})
        return 1

    if not local_path.is_file():
        _emit({"type": "error", "jobId": job_id, "error": "media_empty_output", "message": "output file missing", "provider": provider_id, "model": res.get("model") or model})
        return 1

    _emit({
        "type": "result",
        "jobId": job_id,
        "status": "completed",
        "localPath": str(local_path),
        "remoteJobId": remote_job_id,
        "provider": res.get("provider") or provider_id,
        "model": res.get("model") or model,
        "modality": res.get("modality") or ("image" if refs else "text"),
    })
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
P12-W84 (A0656): Thin isolated worker entrypoint for upstream media generation providers.
Reads ONE JSON request from stdin, writes JSONL progress/result/error events to stdout.
"""
from __future__ import annotations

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
_EXT_MAP = {
    "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp",
    "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
}


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _emit_err(job_id: str, code: str, message: str, provider: str = "", model: Any = None) -> int:
    payload: dict[str, Any] = {"type": "error", "jobId": job_id, "error": code, "message": message}
    if provider:
        payload["provider"] = provider
        payload["model"] = model
    _emit(payload)
    return 1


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
            addrs = [ipaddress.ip_address(item[4][0]) for item in socket.getaddrinfo(host, None)]
        except OSError as exc:
            raise ValueError(f"media_url_dns_failed: {exc}") from exc
    for addr in addrs:
        if addr.is_loopback and allow_loopback:
            continue
        if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast or addr.is_reserved or addr.is_unspecified:
            raise ValueError("media_url_private_blocked")


def _download_no_redirect(url: str, dest_dir: Path, *, prefix: str, default_ext: str, allow_loopback: bool, timeout_sec: float, max_bytes: int) -> Path:
    _validate_url(url, allow_loopback=allow_loopback)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": "juscite-media-worker/1"})
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            ext = _EXT_MAP.get(ctype) or default_ext
            dest_dir.mkdir(parents=True, exist_ok=True)
            out_path, tmp_path = dest_dir / f"{prefix}.{ext}", dest_dir / f"{prefix}.{ext}.tmp"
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
        url, out_dir, prefix=prefix, default_ext=default_extension, allow_loopback=allow_loopback, timeout_sec=float(timeout), max_bytes=int(max_bytes),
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
    if not (UPSTREAM / "plugins" / group / safe_name / "__init__.py").is_file():
        raise LookupError(f"media_provider_not_found:{safe_name}")
    mod = importlib.import_module(f"plugins.{group}.{safe_name}")
    ctx = _SingleProviderCtx(kind)
    reg = getattr(mod, "register", None)
    if not callable(reg):
        raise RuntimeError(f"media_provider_invalid:{safe_name}")
    reg(ctx)
    if ctx.provider is None:
        raise LookupError(f"media_provider_not_found:{safe_name}")
    return ctx.provider


def _parse_job_request(raw: str) -> tuple[Optional[dict[str, Any]], int]:
    try:
        req = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        _emit({"type": "error", "jobId": "", "error": "media_invalid_request", "message": str(exc)})
        return None, 2
    job_id = str(req.get("jobId") or "")
    kind = str(req.get("kind") or "")
    provider_id = str(req.get("provider") or "").strip()
    prompt = str(req.get("prompt") or "").strip()
    out_raw = str(req.get("outDir") or "").strip()
    checks = [
        (kind not in ("image", "video"), "media_kind_invalid", f"unsupported kind: {kind}"),
        (not provider_id, "media_provider_required", "provider is required"),
        (not prompt, "media_prompt_required", "prompt is required"),
        (not out_raw, "media_outdir_required", "outDir is required"),
    ]
    for failed, code, msg in checks:
        if failed:
            _emit({"type": "error", "jobId": job_id, "error": code, "message": msg})
            return None, 2
    return {
        "job_id": job_id, "kind": kind, "provider_id": provider_id, "model": req.get("model") or None,
        "prompt": prompt, "refs": [str(r) for r in (req.get("referenceImages") or []) if isinstance(r, str) and r.strip()],
        "params": req.get("params") if isinstance(req.get("params"), dict) else {},
        "keys": {str(k): str(v) for k, v in (req.get("keys") or {}).items() if isinstance(v, str)},
        "out_dir": Path(out_raw).resolve(), "base_url": req.get("baseUrl"),
        "allow_loopback": bool(req.get("allowLoopback", False)),
        "max_bytes": int(req.get("maxDownloadBytes") or 200 * 1024 * 1024),
    }, 0


def _load_and_validate_provider(job: dict[str, Any]) -> tuple[Any, int]:
    job_id, kind, provider_id, model, refs = job["job_id"], job["kind"], job["provider_id"], job["model"], job["refs"]
    _emit({"type": "progress", "jobId": job_id, "phase": "loading_provider", "provider": provider_id, "model": model})
    try:
        provider = _load_provider_exact(kind, provider_id)
    except LookupError as exc:
        return None, _emit_err(job_id, "media_provider_unavailable", str(exc), provider_id, model)
    except ImportError as exc:
        return None, _emit_err(job_id, "media_missing_dependency", str(exc), provider_id, model)
    except Exception as exc:
        return None, _emit_err(job_id, "media_provider_invalid", str(exc), provider_id, model)
    caps = provider.capabilities() if callable(getattr(provider, "capabilities", None)) else {}
    modalities = caps.get("modalities") or ["text"]
    max_refs = int(caps.get("max_reference_images") or 0)
    if refs and ("image" not in modalities or (max_refs >= 0 and len(refs) > max(max_refs, 1 if "image" in modalities else 0))):
        msg = f"provider '{provider_id}' does not support requested edit modality/reference count ({len(refs)})"
        return None, _emit_err(job_id, "media_modality_unsupported", msg, provider_id, model)
    return provider, 0


def _emit_generation_result(job: dict[str, Any], res: Any) -> int:
    job_id, kind, provider_id, model, refs, out_dir = job["job_id"], job["kind"], job["provider_id"], job["model"], job["refs"], job["out_dir"]
    if not isinstance(res, dict) or not res.get("success"):
        return _emit_err(job_id, str((res or {}).get("error_type") or "media_provider_error"), str((res or {}).get("error") or "provider returned failure"), provider_id, (res or {}).get("model") or model)
    media_ref = res.get("image") if kind == "image" else res.get("video")
    res_model = res.get("model") or model
    if not isinstance(media_ref, str) or not media_ref.strip():
        return _emit_err(job_id, "media_empty_output", "provider returned no media output", provider_id, res_model)
    remote_job_id: Optional[str] = str(res.get("job_id") or res.get("remote_job_id") or "") or None
    base = {"type": "result", "jobId": job_id, "remoteJobId": remote_job_id, "provider": res.get("provider") or provider_id, "model": res_model, "modality": res.get("modality") or ("image" if refs else "text")}
    if media_ref.startswith(("http://", "https://")):
        _emit({**base, "status": "remote_url_pending", "downloadUrl": media_ref})
        return 0
    local_path = Path(media_ref).resolve()
    try:
        local_path.relative_to(out_dir)
    except ValueError:
        return _emit_err(job_id, "media_output_path_invalid", "output escaped job directory", provider_id, res_model)
    if not local_path.is_file():
        return _emit_err(job_id, "media_empty_output", "output file missing", provider_id, res_model)
    _emit({**base, "status": "completed", "localPath": str(local_path)})
    return 0


def main() -> int:
    job, code = _parse_job_request(sys.stdin.read())
    if job is None:
        return code
    kind, provider_id, model, refs = job["kind"], job["provider_id"], job["model"], job["refs"]
    job["out_dir"].mkdir(parents=True, exist_ok=True)
    provider_cfg: dict[str, Any] = {
        "image_gen": {"provider": provider_id if kind == "image" else "", provider_id: {}},
        "video_gen": {"provider": provider_id if kind == "video" else "", provider_id: {}},
    }
    if model:
        provider_cfg[f"{kind}_gen"][provider_id]["model"] = model
    if job["base_url"]:
        provider_cfg[f"{kind}_gen"][provider_id]["base_url"] = str(job["base_url"])
    _install_job_shims(job["keys"], job["out_dir"], provider_cfg, job["allow_loopback"], job["max_bytes"])
    provider, err_code = _load_and_validate_provider(job)
    if provider is None:
        return err_code
    kwargs: dict[str, Any] = dict(job["params"])
    if refs:
        kwargs["image_url"] = refs[0]
        if len(refs) > 1:
            kwargs["reference_image_urls"] = refs[1:]
    if kind == "video" and model:
        kwargs["model"] = model
    _emit({"type": "progress", "jobId": job["job_id"], "phase": "generating", "provider": provider_id, "model": model})
    try:
        res = provider.generate(job["prompt"], **kwargs)
    except ImportError as exc:
        return _emit_err(job["job_id"], "media_missing_dependency", str(exc), provider_id, model)
    except Exception as exc:
        return _emit_err(job["job_id"], "media_provider_error", str(exc), provider_id, model)
    return 143 if _CANCELLED else _emit_generation_result(job, res)


if __name__ == "__main__":
    raise SystemExit(main())

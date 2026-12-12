#!/usr/bin/env python3
"""Convert legacy .doc/.xls/.ppt files locally before considering Office MCP.

Uses LibreOffice/soffice headless when available. Conversion happens in a
private temporary directory so a stale output file can never be mistaken for a
successful conversion. Only exhausted local conversion may enable fallback.

来源登记（P01-W11；细目见本目录 SOURCE.md 与 plugins/dsh-engine/PROVENANCE.md）：
来源仓库 juscite-doc-heuristics-261205-v0.3.24（无许可文件=未授予复制权）；原文件
source/out/main/index.js（LibreOffice 候选枚举与 --version 探测段
:25122-25345）。本文件改动 = candidates()：就地并入doc-heuristics候选枚举算法
（注册表 App Paths / LibreOffice UNO InstallPath + ProgramFiles 环境目录 +
PATH where/which + C..Z 盘 LibreOffice* 安装目录扫描，darwin/linux 同款）
并逐候选真实执行 `--version`，记录版本串与耗时；探超时（10 秒）与探测未
成功一律 available_unverified，不凭路径含 LibreOffice 称兼容（记录卡 A0597
纠偏，覆盖doc-heuristics pathLooksLikeLibreOffice 兜底）；--version 自称 OpenOffice
的具名 incompatible。返回值改为 str 子类列表（路径本体继续可当 argv 用），
emit/cmd_convert/main 的既有 convert 行为零改动；main 仅追加只读
`candidates` 子命令（libreoffice 状态路由透传用），convert 子命令原样。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

WINDOWS_NO_CONSOLE = getattr(subprocess, "CREATE_NO_WINDOW", 0)

MARKER = "JUSCITE_DOCUMENT_UNSUPPORTED"
TARGET_EXTENSIONS = {".doc": ".docx", ".xls": ".xlsx", ".ppt": ".pptx"}

# doc-heuristics同款探测预算：辅助 probe 命令（reg/where/which）3 秒；--version 10 秒。
PROBE_COMMAND_TIMEOUT_SECONDS = 3
VERSION_TIMEOUT_SECONDS = 10

CANDIDATE_STATUS_AVAILABLE = "available"
CANDIDATE_STATUS_UNVERIFIED = "available_unverified"
CANDIDATE_STATUS_INCOMPATIBLE = "incompatible"


class Candidate(str):
    """soffice 候选路径：str 本体（cmd_convert 原样按 argv 消费），附探测定态。"""

    __slots__ = ("source", "status", "version", "elapsed_ms")

    def __new__(
        cls,
        path,
        source="",
        status=CANDIDATE_STATUS_AVAILABLE,
        version="",
        elapsed_ms=0,
    ):
        self = super().__new__(cls, path)
        self.source = source
        self.status = status
        self.version = version
        self.elapsed_ms = elapsed_ms
        return self


def emit(payload: dict[str, Any], code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    raise SystemExit(code)


def _is_windows() -> bool:
    return os.name == "nt"


def _join_path(*parts: str) -> str:
    """doc-heuristics joinPath 同款：首段去尾分隔符，其余去两端，按平台分隔符拼接。"""
    separator = "\\" if _is_windows() else "/"
    pieces = []
    for index, part in enumerate(parts):
        cleaned = part.rstrip("\\/") if index == 0 else part.strip("\\/")
        if index > 0 and not cleaned:
            continue
        pieces.append(cleaned)
    return separator.join(pieces)


def _parent_dir(path: str) -> str:
    """doc-heuristics parentDir 同款：去尾分隔符后剥掉最后一段。"""
    trimmed = re.sub(r"[\\/]+$", "", path)
    return re.sub(r"[\\/][^\\/]+$", "", trimmed)


def _probe_stdout(command: list[str]) -> str:
    """doc-heuristics runProbe 同款：失败/超时一律空串，不抛。"""
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=PROBE_COMMAND_TIMEOUT_SECONDS,
            creationflags=WINDOWS_NO_CONSOLE,
            check=False,
        )
        return completed.stdout or ""
    except Exception:
        return ""


def _parse_reg_value(stdout: str) -> str | None:
    for line in stdout.splitlines():
        index = line.find("REG_SZ")
        if index == -1:
            continue
        value = line[index + len("REG_SZ"):].strip()
        if value:
            return value
    return None


def _executables_in_program_dir(program_dir: str) -> list[str]:
    if _is_windows():
        return [_join_path(program_dir, "soffice.com"), _join_path(program_dir, "soffice.exe")]
    return [_join_path(program_dir, "soffice")]


def _collect_from_registry() -> list[tuple[str, str]]:
    if not _is_windows():
        return []
    views = ["/reg:64", "/reg:32"]
    app_path_keys = [
        r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\soffice.exe",
        r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\soffice.exe",
    ]
    uno_keys = [
        r"HKLM\SOFTWARE\LibreOffice\UNO\InstallPath",
        r"HKCU\SOFTWARE\LibreOffice\UNO\InstallPath",
    ]
    probes = []
    for key in app_path_keys:
        for view in views:
            probes.append(("appPath", key, view))
    for key in uno_keys:
        for view in views:
            probes.append(("installPath", key, view))
    out: list[tuple[str, str]] = []
    for kind, key, view in probes:
        value = _parse_reg_value(_probe_stdout(["reg", "query", key, "/ve", view]))
        if not value:
            continue
        if kind == "appPath":
            for exe in _executables_in_program_dir(_parent_dir(value)):
                out.append((exe, "registry"))
            out.append((value, "registry"))
        else:
            for exe in _executables_in_program_dir(value.rstrip("\\/")):
                out.append((exe, "registry"))
    return out


def _collect_from_env() -> list[tuple[str, str]]:
    local_app_data = os.environ.get("LOCALAPPDATA")
    roots = [
        os.environ.get("ProgramFiles"),
        os.environ.get("ProgramFiles(x86)"),
        os.environ.get("ProgramW6432"),
        _join_path(local_app_data, "Programs") if local_app_data else "",
    ]
    out: list[tuple[str, str]] = []
    for root in roots:
        if not root:
            continue
        for exe in _executables_in_program_dir(_join_path(root, "LibreOffice", "program")):
            out.append((exe, "env"))
    return out


def _collect_from_path() -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    if _is_windows():
        for name in ("soffice.com", "soffice.exe"):
            for line in _probe_stdout(["where", name]).splitlines():
                found = line.strip()
                if found:
                    out.append((found, "path"))
    else:
        first = _probe_stdout(["which", "soffice"]).strip().splitlines()
        if first and first[0].strip():
            out.append((first[0].strip(), "path"))
    return out


def _collect_from_drive_scan() -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    if not _is_windows():
        return out
    program_dir_names = ["Program Files", "Program Files (x86)"]
    for code in range(ord("C"), ord("Z") + 1):
        drive = f"{chr(code)}:\\"
        if not os.path.exists(drive):
            continue
        for program_dir_name in program_dir_names:
            base = _join_path(drive, program_dir_name)
            try:
                entries = os.listdir(base)
            except OSError:
                continue
            for name in entries:
                if not re.match(r"LibreOffice", name, re.IGNORECASE):
                    continue
                for exe in _executables_in_program_dir(_join_path(base, name, "program")):
                    out.append((exe, "scan"))
    return out


def _collect_from_mac_app_dirs() -> list[tuple[str, str]]:
    if sys.platform != "darwin":
        return []
    out: list[tuple[str, str]] = []
    home = os.path.expanduser("~")
    for root in ("/Applications", _join_path(home, "Applications")):
        out.append((_join_path(root, "LibreOffice.app", "Contents", "MacOS", "soffice"), "app-dir"))
        try:
            entries = os.listdir(root)
        except OSError:
            continue
        for name in entries:
            if name.startswith("."):
                continue
            if re.match(r"LibreOffice.*\.app$", name, re.IGNORECASE):
                out.append((_join_path(root, name, "Contents", "MacOS", "soffice"), "app-dir"))
            elif not name.endswith(".app"):
                out.append((_join_path(root, name, "LibreOffice.app", "Contents", "MacOS", "soffice"), "app-dir"))
    return out


def _collect_candidates() -> list[tuple[str, str]]:
    """doc-heuristics collectCandidates 同款：平台分派 + 大小写不敏感去重（Windows）。"""
    if _is_windows():
        raw = _collect_from_registry() + _collect_from_env() + _collect_from_path() + _collect_from_drive_scan()
    elif sys.platform == "darwin":
        raw = _collect_from_mac_app_dirs() + _collect_from_path()
    else:
        raw = [
            ("/usr/bin/soffice", "env"),
            ("/usr/local/bin/soffice", "env"),
            ("/opt/libreoffice/program/soffice", "env"),
        ] + _collect_from_path()
    seen: set[str] = set()
    unique: list[tuple[str, str]] = []
    for path, source in raw:
        key = path.lower() if _is_windows() else path
        if key in seen:
            continue
        seen.add(key)
        unique.append((path, source))
    return unique


def _classify_version_output(stdout: str) -> tuple[str, str]:
    text = stdout.strip()
    if not text:
        return ("unknown", "")
    if re.search(r"openoffice", text, re.IGNORECASE):
        return ("openoffice", text)
    if re.search(r"libreoffice", text, re.IGNORECASE):
        return ("libreoffice", text)
    return ("unknown", "")


def candidates() -> list[Candidate]:
    """枚举并逐候选探测本机 LibreOffice（doc-heuristics算法 + A0597 分态口径）。

    注册表/PATH/环境目录/全盘扫描（及 JUSCITE_SOFFICE 显式覆盖，保留既有
    逃生口）全部进入候选；对真实存在的候选逐一执行 `--version`：
    - 自称 LibreOffice → available，带真实版本串与耗时；
    - 自称 OpenOffice → incompatible（具名不兼容）；
    - 探测超时（10 秒）或输出不可识别 → available_unverified，版本留空
      （不假报版本；也不凭路径含 LibreOffice 称兼容）；
    - 根本起不来（OSError）→ 非候选，丢弃。
    返回 str 子类列表，cmd_convert 既有消费方式零改动。
    """
    raw = [
        (os.environ.get("JUSCITE_SOFFICE").strip(), "override"),
    ] if os.environ.get("JUSCITE_SOFFICE", "").strip() else []
    raw += _collect_candidates()
    out: list[Candidate] = []
    seen: set[str] = set()
    for path, source in raw:
        # Windows ships a console wrapper for CLI requests. The GUI launcher
        # can leave a soffice.bin process holding the version probe's pipes.
        executable = Path(path)
        if _is_windows() and executable.name.lower() == "soffice.exe":
            console_wrapper = executable.with_suffix(".com")
            if console_wrapper.is_file():
                path = str(console_wrapper)
        key = path.lower() if _is_windows() else path
        if key in seen:
            continue
        seen.add(key)
        if not Path(path).is_file():
            continue
        started = time.monotonic()
        try:
            completed = subprocess.run(
                [path, "--headless", "--version"],
                capture_output=True,
                text=True,
                errors="replace",
                timeout=VERSION_TIMEOUT_SECONDS,
                creationflags=WINDOWS_NO_CONSOLE,
                check=False,
            )
        except subprocess.TimeoutExpired:
            out.append(Candidate(path, source, status=CANDIDATE_STATUS_UNVERIFIED, version="", elapsed_ms=VERSION_TIMEOUT_SECONDS * 1000))
            continue
        except OSError:
            continue
        elapsed_ms = int((time.monotonic() - started) * 1000)
        kind, version_text = _classify_version_output(completed.stdout or "")
        if kind == "openoffice":
            out.append(Candidate(path, source, status=CANDIDATE_STATUS_INCOMPATIBLE, version=version_text, elapsed_ms=elapsed_ms))
        elif kind == "libreoffice":
            out.append(Candidate(path, source, status=CANDIDATE_STATUS_AVAILABLE, version=version_text, elapsed_ms=elapsed_ms))
        else:
            out.append(Candidate(path, source, status=CANDIDATE_STATUS_UNVERIFIED, version="", elapsed_ms=elapsed_ms))
    return out


def candidates_report() -> dict[str, Any]:
    rows = candidates()
    counts = {
        status: sum(1 for row in rows if row.status == status)
        for status in (CANDIDATE_STATUS_AVAILABLE, CANDIDATE_STATUS_UNVERIFIED, CANDIDATE_STATUS_INCOMPATIBLE)
    }
    return {
        "status": "ok",
        "operation": "libreoffice-candidates",
        "candidates": [
            {
                "path": str(row),
                "source": row.source,
                "status": row.status,
                "version": row.version,
                "elapsed_ms": row.elapsed_ms,
            }
            for row in rows
        ],
        "counts": counts,
    }


def cmd_candidates(args: argparse.Namespace) -> None:
    emit(candidates_report())


def cmd_convert(args: argparse.Namespace) -> None:
    src = Path(args.input).expanduser().resolve()
    if not src.is_file():
        emit({"status": "error", "operation": "legacy-convert", "error": f"file not found: {src}"}, 1)
    ext = src.suffix.lower()
    target_ext = TARGET_EXTENSIONS.get(ext)
    if not target_ext:
        emit({"status": "error", "operation": "legacy-convert", "error": f"expected .doc, .xls, or .ppt input, got {ext or 'no extension'}"}, 1)
    output = Path(args.output).expanduser().resolve() if args.output else src.with_suffix(target_ext)
    if output.suffix.lower() != target_ext:
        emit({"status": "error", "operation": "legacy-convert", "error": f"output must end with {target_ext}"}, 1)
    output.parent.mkdir(parents=True, exist_ok=True)

    office = candidates()
    if not office:
        emit({
            "status": "unsupported",
            "marker": MARKER,
            "operation": "legacy-convert",
            "reason": "legacy Office format requires local conversion but no LibreOffice/soffice executable is available",
            "detail": {"legacy_format": ext, "local_conversion_attempted": True, "converter_found": False},
        })

    last_error = ""
    for executable in office:
        try:
            with tempfile.TemporaryDirectory(prefix="juscite-office-convert-") as temp_dir:
                temp = Path(temp_dir)
                completed = subprocess.run(
                    [
                        executable, "--headless", f"-env:UserInstallation={(temp / 'lo-profile').as_uri()}",
                        "--convert-to", target_ext.lstrip("."), "--outdir", str(temp), str(src),
                    ],
                    capture_output=True,
                    text=True,
                    timeout=120,
                    creationflags=WINDOWS_NO_CONSOLE,
                    check=False,
                )
                generated = temp / f"{src.stem}{target_ext}"
                if completed.returncode == 0 and generated.is_file() and generated.stat().st_size > 0:
                    staged = output.with_name(f".{output.name}.juscite-converting")
                    if staged.exists():
                        staged.unlink()
                    shutil.copy2(generated, staged)
                    staged.replace(output)
                    emit({
                        "status": "ok",
                        "operation": "legacy-convert",
                        "input": str(src),
                        "output": str(output),
                        "converter": Path(executable).name,
                    })
                last_error = (completed.stderr or completed.stdout or f"exit code {completed.returncode}")[-1600:]
        except Exception as exc:
            last_error = str(exc)
            continue

    emit({
        "status": "unsupported",
        "marker": MARKER,
        "operation": "legacy-convert",
        "reason": "all available local LibreOffice/soffice conversion attempts failed",
        "detail": {
            "legacy_format": ext,
            "local_conversion_attempted": True,
            "converter_found": True,
            "converter_count": len(office),
            "last_error": last_error,
        },
    })


def main() -> None:
    parser = argparse.ArgumentParser(description="Juscite legacy Office converter")
    sub = parser.add_subparsers(dest="command", required=True)
    convert = sub.add_parser("convert")
    convert.add_argument("--input", required=True)
    convert.add_argument("--output")
    convert.set_defaults(func=cmd_convert)
    candidates_cmd = sub.add_parser("candidates", help="枚举并探测本机 LibreOffice 候选（JSON 报告，只读）")
    candidates_cmd.set_defaults(func=cmd_candidates)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()

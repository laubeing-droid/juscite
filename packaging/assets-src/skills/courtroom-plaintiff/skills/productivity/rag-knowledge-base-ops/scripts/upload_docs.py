#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""通用文档上传器：把任意目录/文件上传到 WeKnora 文档知识库。

用法：
    python scripts/upload_docs.py "C:/path/to/卷宗"              # 递归上传整个目录
    python scripts/upload_docs.py a.pdf b.docx                  # 上传指定文件
    python scripts/upload_docs.py "C:/path" --dry-run           # 只列出将上传的文件
    python scripts/upload_docs.py "C:/path" --replace           # 更新：先删库内同名条目再传（版本替换）
    python scripts/upload_docs.py "C:/path" --kb <知识库ID>      # 指定目标库
    python scripts/upload_docs.py "C:/path" --no-wait           # 不等待解析

环境变量：
    WEKNORA_BASE_URL   默认 http://localhost:8080/api/v1（自建实例常是 http://<host>/api/v1）
    WEKNORA_TOKEN（JWT）或 WEKNORA_API_KEY（X-API-Key）
    目标库 ID：--kb 参数，或同目录 weknora-state.json 的 doc_kb 字段

关键实测结论（决定本脚本为何长这样）：
    · 同名文件重复上传会「新增一条」而不是覆盖 ⇒ 更新文档必须用 --replace。
    · 认证：内网实例常常登录接口不返回 api_key，需走 JWT Bearer；两种认证都支持。
    · 上传成功 ≠ 解析成功：上传后要轮询解析状态，并回读条目数核对。
"""
import argparse
import json
import os
import sys
import time
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE_FILE = HERE / "weknora-state.json"
LOG_FILE = HERE / "upload-log.json"

_TOK = Path(os.environ.get("TEMP", "/tmp")) / "wk_token.txt"
BASE_URL = os.environ.get("WEKNORA_BASE_URL", "http://localhost:8080/api/v1").rstrip("/")
API_KEY = os.environ.get("WEKNORA_API_KEY", "")
TOKEN = os.environ.get("WEKNORA_TOKEN", "") or (_TOK.read_text(encoding="utf-8").strip() if _TOK.exists() else "")

EXT_OK = {".md", ".markdown", ".txt", ".pdf", ".docx", ".doc", ".xlsx", ".xls",
          ".csv", ".pptx", ".ppt", ".html", ".htm", ".png", ".jpg", ".jpeg"}
SKIP_DIRS = {"_tools", "__pycache__", ".git", ".idea", "_Word版本", "_扫描件版本"}


def auth_header():
    if API_KEY:
        return {"X-API-Key": API_KEY}
    if TOKEN:
        return {"Authorization": "Bearer " + TOKEN}
    sys.exit("错误：请设置 WEKNORA_TOKEN（JWT）或 WEKNORA_API_KEY。")


def _req(method, path, data=None, ctype=None, timeout=120):
    req = urllib.request.Request(BASE_URL + path, data=data, method=method)
    for k, v in auth_header().items():
        req.add_header(k, v)
    if ctype:
        req.add_header("Content-Type", ctype)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read().decode("utf-8", "replace")
    return json.loads(body) if body.strip().startswith(("{", "[")) else {"raw": body}


def load_kb(args):
    if args.kb:
        return args.kb
    if STATE_FILE.exists():
        st = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        if st.get("doc_kb"):
            return st["doc_kb"]
    sys.exit("错误：未指定 --kb，且 %s 中没有 doc_kb。" % STATE_FILE.name)


def collect(targets):
    out = []
    for t in targets:
        p = Path(t)
        if p.is_dir():
            for root, dirs, files in os.walk(p):
                dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
                for f in sorted(files):
                    fp = Path(root) / f
                    if fp.suffix.lower() in EXT_OK:
                        out.append(fp)
        elif p.is_file():
            out.append(p)
        else:
            print("  跳过（不存在）：%s" % t)
    return out


def list_knowledge(kb):
    """拉全量条目（列表接口常是嵌套分页，两种结构都要兼容）。"""
    items, page = [], 1
    while page <= 20:
        d = _req("GET", "/knowledge-bases/%s/knowledge?page=%d&page_size=50" % (kb, page)).get("data")
        inner = (d or {}).get("data") if isinstance(d, dict) else d
        if not inner:
            break
        items.extend(inner)
        if len(inner) < 50:
            break
        page += 1
    return items


def delete_knowledge(kb, kid):
    for path in ("/knowledge/%s" % kid, "/knowledge-bases/%s/knowledge/%s" % (kb, kid)):
        try:
            _req("DELETE", path, timeout=60)
            return True
        except Exception:  # noqa: BLE001
            continue
    return False


def post_file(kb, path, timeout=300):
    boundary = "----wk" + uuid.uuid4().hex
    meta = json.dumps({"source": "upload_docs", "dir": path.parent.name}, ensure_ascii=False)
    parts = []
    for k, v in (("metadata", meta), ("enable_multimodel", "true")):
        parts.append(("--%s\r\nContent-Disposition: form-data; name=\"%s\"\r\n\r\n%s\r\n"
                      % (boundary, k, v)).encode("utf-8"))
    parts.append(("--%s\r\nContent-Disposition: form-data; name=\"file\"; filename=\"%s\"\r\n"
                  "Content-Type: application/octet-stream\r\n\r\n" % (boundary, path.name)).encode("utf-8"))
    parts.append(path.read_bytes())
    parts.append(("\r\n--%s--\r\n" % boundary).encode("utf-8"))
    return _req("POST", "/knowledge-bases/%s/knowledge/file" % kb, data=b"".join(parts),
                ctype="multipart/form-data; boundary=%s" % boundary, timeout=timeout)


def wait_parse(items, timeout_s=1800, interval=10):
    """轮询解析状态。404 / not found 视为终态（服务端已无此条目），绝不重试。"""
    pending = {i["id"]: i["name"] for i in items if i.get("id")}
    start = time.time()
    while pending and time.time() - start < timeout_s:
        for kid, name in list(pending.items()):
            try:
                st = (_req("GET", "/knowledge/%s" % kid, timeout=60).get("data") or {}).get("parse_status")
                if st in ("completed", "failed", "cancelled"):
                    print("  [%s] %s" % (st, name))
                    pending.pop(kid)
            except Exception as e:  # noqa: BLE001
                if "404" in str(e) or "not found" in str(e).lower():
                    print("  [跳过] %s（服务端已无此条目，本地记录过期）" % name)
                    pending.pop(kid)
        if pending:
            print("  … 仍有 %d 份解析中" % len(pending))
            time.sleep(interval)
    return not pending


def main():
    ap = argparse.ArgumentParser(description="上传文档到 WeKnora 知识库")
    ap.add_argument("targets", nargs="+", help="文件或目录")
    ap.add_argument("--kb", help="知识库 ID（默认取 weknora-state.json 的 doc_kb）")
    ap.add_argument("--replace", action="store_true",
                    help="更新模式：上传前删除库内同名条目（推荐用于文档改版）")
    ap.add_argument("--force", action="store_true", help="忽略本地日志强制重传（可能产生重复条目）")
    ap.add_argument("--dry-run", action="store_true", help="只列出文件，不上传")
    ap.add_argument("--no-wait", action="store_true", help="上传后不等待解析")
    args = ap.parse_args()

    kb = load_kb(args)
    files = collect(args.targets)
    print("目标库：%s" % kb)
    print("待处理：%d 份%s" % (len(files), "（--replace 更新模式）" if args.replace else ""))
    for f in files:
        print("  %8d B  %s" % (f.stat().st_size, f))
    if args.dry_run:
        print("\n（--dry-run：未实际上传）")
        return
    if not files:
        return

    existing = {}
    if args.replace:
        all_items = list_knowledge(kb)
        for it in all_items:
            existing.setdefault(it.get("title"), []).append(it.get("id"))
        print("库内现有条目：%d（其中 %d 个标题与待传文件同名）"
              % (len(all_items), sum(1 for f in files if f.name in existing)))

    done = {}
    if LOG_FILE.exists() and not args.force and not args.replace:
        try:
            done = {x["name"]: x for x in json.loads(LOG_FILE.read_text(encoding="utf-8")).get("uploaded", [])}
        except Exception:  # noqa: BLE001
            pass

    uploaded, failed, skipped, replaced = [], [], [], []
    for i, f in enumerate(files, 1):
        if f.name in done and not args.replace and not args.force:
            skipped.append(f.name)
            print("  [%d/%d] 跳过（已传过）%s" % (i, len(files), f.name))
            continue
        if args.replace:
            for kid in existing.get(f.name, []):
                ok = delete_knowledge(kb, kid)
                print("  [替换] 删除旧条目 %s → %s" % (f.name, "成功" if ok else "失败"))
                if ok:
                    replaced.append({"name": f.name, "old_id": kid})
        try:
            data = (post_file(kb, f).get("data")) or {}
            uploaded.append({"name": f.name, "id": data.get("id"), "path": str(f),
                             "status": data.get("parse_status", "?")})
            print("  [%d/%d] OK   %s → %s" % (i, len(files), f.name, data.get("id")))
        except Exception as e:  # noqa: BLE001
            failed.append({"name": f.name, "error": str(e)})
            print("  [%d/%d] 失败 %s → %s" % (i, len(files), f.name, e))

    LOG_FILE.write_text(json.dumps({"uploaded": uploaded, "failed": failed, "skipped": skipped,
                                    "replaced": replaced}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n完成：上传 %d、替换旧版 %d、失败 %d、跳过 %d"
          % (len(uploaded), len(replaced), len(failed), len(skipped)))
    if failed:
        print("失败明细已写入 %s" % LOG_FILE.name)
    if uploaded and not args.no_wait:
        print("\n等待解析（Ctrl+C 可中断）")
        print("  全部解析结束" if wait_parse(uploaded) else "  仍有未完成，稍后用状态命令查看")


if __name__ == "__main__":
    main()

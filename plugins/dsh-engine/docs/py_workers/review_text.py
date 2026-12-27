"""Opinion markdown, contract compare, Docling import, and SaT segmentation commands."""
from datetime import datetime, timezone
import difflib
import hashlib
import importlib.util
import json
from pathlib import Path
import sys

from py_workers.review_ooxml import paragraphs, parse_xml, read_package, required_string, text_content

DOCS_DIR = Path(__file__).resolve().parents[1]
OPINION_STATUS = {
    "applied": "已在修订版正文直接修改并批注",
    "comment-only": "以批注形式提示",
    "not-found": "未在 Word 中落痕：原文未找到（缺条款无锚，首版不落稿）",
    "skipped": "未在 Word 中落痕，仅在本意见书提示",
}
OPINION_RISK = {"critical": "P0", "high": "P0", "medium": "P1", "low": "P2",
                "P0": "P0", "P1": "P1", "P2": "P2", "高风险": "P0", "中风险": "P1", "低风险": "P2"}


def _parse_opinion_rows(items):
    if not isinstance(items, list) or not items:
        raise ValueError("意见书需要非空 items 数组")
    rows = []
    for position, item in enumerate(items):
        if not isinstance(item, dict):
            raise ValueError(f"第 {position+1} 项意见必须是对象")
        status = str(item.get("status", "")).strip()
        if status not in OPINION_STATUS:
            raise ValueError(f"第 {position+1} 项 status 只允许 {'/'.join(sorted(OPINION_STATUS))}")
        rows.append({
            "clause": str(item.get("clause", "")).strip() or str(item.get("before", "")).strip() or f"第 {position+1} 项",
            "before": str(item.get("before", "")), "after": str(item.get("after", "")), "status": status,
            "reason": str(item.get("reason", "")).strip(), "risk": OPINION_RISK.get(str(item.get("risk", "")).strip()) or "P2",
        })
    return rows


def _render_opinion_md(rows, header, author, counts, risk_counts):
    md = ""
    for key, label in (("contract_type", "合同类型"), ("stance", "审查立场"), ("strictness", "审查口径")):
        val = str(header.get(key, "")).strip()
        if val:
            md += f"**{label}:**{val}\n\n"
    md += f"**出具日期:**{str(header.get('date') or datetime.now(timezone.utc).strftime('%Y-%m-%d'))}\n\n"
    md += f"**审查署名:**{author}（与修订/批注署名一致）\n\n---\n\n## 一、综合审查意见\n\n"
    summary = str(header.get("summary", "")).strip()
    if summary:
        md += summary + "\n\n"
    md += (f"本次所选 {len(rows)} 项：落稿修改 {counts['applied']} 项、仅批注 {counts['comment-only']} 项、"
           f"未找到 {counts['not-found']} 项、未落痕 {counts['skipped']} 项。"
           "未落稿项绝不写已改；接受建议与 Word 接受修订分别记录，均不表示对方同意或合同已签。\n\n")
    md += f"## 二、风险概览\n\n本次共识别 **{len(rows)}** 项意见：P0(优先处理){risk_counts['P0']} 项、P1(建议修改){risk_counts['P1']} 项、P2(优化项){risk_counts['P2']} 项。\n\n"
    md += "## 三、详细审查意见\n\n"
    for index, row in enumerate(rows, start=1):
        md += f"### {index}. [{row['risk']}] {row['clause']}\n\n"
        if row["before"]:
            md += f"- **原条款:**{row['before']}\n"
        if row["after"]:
            md += f"- **建议措辞:**{row['after']}\n"
        if row["reason"]:
            md += f"- **风险后果与依据:**{row['reason']}\n"
        md += f"- **处理方式:**{OPINION_STATUS[row['status']]}\n\n"
    pending = [r for r in rows if r["status"] in ("not-found", "skipped", "comment-only")]
    if pending:
        md += "## 四、未在 Word 中落痕、仅在本意见书提示的事项\n\n以下事项因定位限制（原文未找到/结构不支持/仅批注提示）未在修订版正文落痕，请在本意见书中查阅：\n\n"
        for index, row in enumerate(pending, start=1):
            md += f"{index}. [{row['risk']}] {row['clause']}" + (f"（{row['reason']}）" if row["reason"] else "") + "\n"
        md += "\n"
    md += ("---\n\n> **声明:** 本意见书基于所提供合同文本及现有信息出具，仅供内部决策参考，"
           "不构成对交易最终法律判断；标注「待核实」「未提及/待补充」处需另行核实。"
           f"最终接受/签章/递交由委托方律师作出，本意见书不代其决定。\n\n> 本意见书由 Juscite（{author}）合同审查辅助生成。\n")
    return md


def opinion_command(request):
    author = str(request.get("author") or "juscite").strip() or "juscite"
    rows = _parse_opinion_rows(request.get("items"))
    header = request.get("header") if isinstance(request.get("header"), dict) else {}
    counts = {s: sum(1 for r in rows if r["status"] == s) for s in OPINION_STATUS}
    risk_counts = {lvl: sum(1 for r in rows if r["risk"] == lvl) for lvl in ("P0", "P1", "P2")}
    md = _render_opinion_md(rows, header, author, counts, risk_counts)
    return {"ok": True, "operation": "opinion", "author": author, "counts": counts, "risk_counts": risk_counts, "content": md, "legal_assessment": "not_performed"}


def _diff_id(idx, before_s, after_s):
    digest = hashlib.sha1(((before_s or "")[:8] + "\x00" + (after_s or "")[:8]).encode("utf-8")).hexdigest()[:8]
    return f"d{idx + 1}_{digest}"


def compare(request):
    granularity = request.get("granularity", "line")
    if granularity not in ("line", "character"):
        raise ValueError("granularity 必须为 line 或 character")

    def content(key, path_key):
        if granularity == "character" and key in request:
            if not isinstance(request[key], str):
                raise ValueError("逐字对照需要原始文本")
            return request[key]
        if key in request:
            return required_string(request[key], key).replace("\r\n", "\n")
        _, parts = read_package(request.get(path_key))
        return "\n".join(text_content(p) for p in paragraphs(parse_xml(parts["word/document.xml"])))

    before, after = content("before_text", "before_path"), content("after_text", "after_path")
    if granularity == "character":
        changes, report = [], ["# 合同逐字对照", "按 Unicode 码点计数，从 0 起、右端不含。不判断法律效力。"]
        for kind, a, b, c, d in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
            if kind == "equal":
                continue
            b_txt, a_txt = before[a:b], after[c:d]
            changes.append(dict(kind=kind, before=b_txt, after=a_txt, diff_id=_diff_id(len(changes), b_txt, a_txt),
                                source=dict(before_line=before.count("\n", 0, a) + 1, after_line=after.count("\n", 0, c) + 1, paragraph_index=0),
                                char_offsets=dict(a_start=a, a_end=b, b_start=c, b_end=d)))
            report.append(f"{kind} · 原文 [{a},{b}) {b_txt!r} → 修订 [{c},{d}) {a_txt!r}")
        return dict(ok=True, identical=not changes, count=len(changes), changes=changes, before=before, after=after,
                    granularity="character", offset_unit="unicode_codepoint", content="\n\n".join(report), legal_assessment="not_performed")
    old, new, changes = before.split("\n"), after.split("\n"), []
    for kind, a, b, c, d in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        if kind != "equal":
            b_lines, a_lines = old[a:b], new[c:d]
            changes.append({"kind": kind, "diff_id": _diff_id(len(changes), "\n".join(b_lines), "\n".join(a_lines)),
                            "source": {"before_line": a + 1, "after_line": c + 1, "paragraph_index": a},
                            "before_range": [a + 1, b], "after_range": [c + 1, d], "before": b_lines, "after": a_lines})
    report = "# 合同比对\n\n" + f"共 {len(changes)} 处差异。\n\n" + "\n".join(
        f"## 差异 {i+1} · {row['kind']}\n\n原稿：\n\n" + "\n".join("> " + line for line in row["before"]) + "\n\n修订稿：\n\n" + "\n".join("> " + line for line in row["after"]) + "\n" for i, row in enumerate(changes))
    return {"ok": True, "identical": not changes, "count": len(changes), "changes": changes, "content": report,
            "view": "当前正文（插入可见、删除修订不计入）", "legal_assessment": "not_performed"}


def _load_upstream_module(rel_path, mod_name, err_prefix):
    path = DOCS_DIR / rel_path
    if not path.is_file():
        raise ValueError(f"模块缺失: {path}")
    spec = importlib.util.spec_from_file_location(mod_name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = module
    try:
        spec.loader.exec_module(module)
    except Exception as error:
        sys.modules.pop(mod_name, None)
        raise ValueError(f"{err_prefix}: {error}") from None
    return module


def _docling_convert(request):
    path = Path(required_string(request.get("path"), "Docling JSON 路径"))
    if not path.is_file():
        raise FileNotFoundError("Docling JSON 文件不存在")
    module = _load_upstream_module(Path("upstream/contextgem/docling.py"), "juscite_docling",
                                   "docling-core 未安装，Docling JSON 导入仅此入口不可用（其余文书/OCR 路径不受影响）")
    from docling_core.types.doc import DoclingDocument
    document = DoclingDocument.load_from_json(str(path))
    paras, images = module._convert_docling_document(document)
    return module, document, paras, images


def docling_import(request):
    module, document, paras, images = _docling_convert(request)
    paragraph_entries = [{"raw_text": p.raw_text, "additional_context": p.additional_context, "page_numbers": list(p.page_numbers),
                          "sentences": [{"raw_text": s.raw_text} for s in p.sentences], "custom_data": p.custom_data} for p in paras]
    image_entries = [{"mime_type": img.mime_type, "base64_data": img.base64_data, "custom_data": img.custom_data} for img in images]
    pictures = list(getattr(document, "pictures", []) or [])
    missing_by_reason = {}
    for pic in pictures:
        if module._image_data(pic, document) is None:
            reason = module._missing_image_source(pic)
            missing_by_reason[reason] = missing_by_reason.get(reason, 0) + 1
    return {
        "ok": True, "importer": "contextgem-docling", "paragraph_count": len(paragraph_entries), "image_count": len(image_entries),
        "paragraphs": paragraph_entries, "images": image_entries,
        "unattached": {"pictures_total": len(pictures), "images_attached": len(image_entries), "missing_by_reason": missing_by_reason,
                       "note": "未关联原 PDF 时只回 JSON/prov 定位；URL 图不请求网络；iCalendar 内容归 schedule-links，不经本转换器"},
    }


def sat_segment(request):
    _, _, paras, _ = _docling_convert(request)
    segments = []
    for p in paras:
        if p.sentences:
            segments.extend({"raw_text": s.raw_text, "additional_context": s.additional_context, "page_numbers": list(s.page_numbers), "custom_data": s.custom_data} for s in p.sentences)
        else:
            segments.append({"raw_text": p.raw_text, "additional_context": p.additional_context, "page_numbers": list(p.page_numbers), "custom_data": p.custom_data, "unsegmented": True})
    return {"ok": True, "segment_count": len(segments), "segments": segments}


def segment_sat_command(request):
    mode = str(request.get("mode") or "paragraphs").strip().lower()
    model_id = request.get("model_id") or request.get("sat_model_id")
    model_dir = request.get("model_dir") or request.get("sat_model_dir")
    module = _load_upstream_module(Path("upstream/contextgem/sentence_segmentation.py"), "juscite_sentence_segmentation", "sat_unavailable: 分段模块导入失败")
    try:
        if mode == "paragraphs":
            text = request.get("text")
            if not isinstance(text, str) or not text.strip():
                raise ValueError("segment-sat paragraphs 需要非空 text")
            paras = module.segment_paragraphs(text, model_id=model_id, model_dir=model_dir)
            return {"ok": True, "mode": "paragraphs", "paragraphs": paras, "count": len(paras)}
        if mode == "sentences":
            paras = request.get("paragraphs")
            if paras is None and isinstance(request.get("text"), str):
                paras = module._split_text_into_paragraphs(request["text"]) if request.get("split") == "newlines" else [request["text"]]
            segmented = module.segment_sentences(paras, model_id=model_id, model_dir=model_dir)
            return {"ok": True, "mode": "sentences", "paragraphs": segmented, "count": len(segmented)}
        raise ValueError("segment-sat mode 只允许 paragraphs 或 sentences")
    except module.SegmentationError as error:
        code = getattr(error, "code", "sat_unavailable")
        return {"ok": False, "code": code, "error": str(error), "status": 503 if code == "sat_unavailable" else 400}
    finally:
        try:
            module.release_sat()
        except Exception:
            pass


def segment_sat_cli(argv):
    args, positional, index = list(argv), [], 0
    flags = {"segment_sat": False, "model_dir": None, "model_id": None, "mode": None, "text": None, "input": None}
    while index < len(args):
        item = args[index]
        if item == "--segment-sat":
            flags["segment_sat"] = True
        elif item in ("--model-dir", "--model-id", "--mode", "--text", "--input"):
            if index + 1 >= len(args):
                raise ValueError(f"{item} 缺少参数值")
            flags[item[2:].replace("-", "_")] = args[index + 1]
            index += 1
        elif any(item.startswith(p) for p in ("--model-dir=", "--model-id=", "--mode=", "--text=", "--input=")):
            key, _, val = item[2:].partition("=")
            flags[key.replace("-", "_")] = val
        else:
            positional.append(item)
        index += 1
    request = json.loads(Path(positional[0]).read_text(encoding="utf-8")) if positional and Path(positional[0]).is_file() else (
        json.loads(Path(flags["input"]).read_text(encoding="utf-8")) if flags.get("input") and Path(flags["input"]).is_file() else {})
    for key in ("model_dir", "model_id", "mode", "text"):
        if flags.get(key) is not None:
            request[key] = flags[key]
    request.setdefault("operation", "segment-sat")
    try:
        result = segment_sat_command(request)
    except Exception as error:
        code = "sat_unavailable" if "sat_unavailable" in str(error) or isinstance(error, ImportError) else "segmentation_failed"
        result = {"ok": False, "code": code, "error": str(error), "status": 503 if code == "sat_unavailable" else 400}
    text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    if len(positional) > 1:
        Path(positional[1]).write_text(text, encoding="utf-8")
    else:
        print(text)
    return 0 if result.get("ok") else 1

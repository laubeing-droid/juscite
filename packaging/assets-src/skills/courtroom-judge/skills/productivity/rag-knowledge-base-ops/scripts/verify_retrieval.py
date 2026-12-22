#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""RAG 检索命中率探针（平台无关写法，默认按 WeKnora API 调）。

题库每条 = 问题 + 目标库(doc|faq) + 期望命中的关键词之一 + 期望来源说明。
按返回文本是否含期望关键词判定命中，输出逐题结果与命中率，低于阈值返回非 0（可当回归门禁）。

用法：
    export WEKNORA_BASE_URL="http://<host>/api/v1"
    export WEKNORA_TOKEN="<JWT>"         # 或 export WEKNORA_API_KEY="<key>"
    python verify_retrieval.py --doc-kb <kb-id> --faq-kb <kb-id>
    python verify_retrieval.py --questions my_questions.json --topk 5 --verbose

题库 JSON 格式（--questions）：[{"q":"…","target":"doc","expect":["6,480,000.00"],"note":"判决书"}, …]
不带 --questions 时使用内置示例题（占位，请替换成自己语料的"只有原文答得对"的数字/编号题）。
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

BASE_URL = os.environ.get("WEKNORA_BASE_URL", "http://localhost:8080/api/v1").rstrip("/")
API_KEY = os.environ.get("WEKNORA_API_KEY", "")
TOKEN = os.environ.get("WEKNORA_TOKEN", "")

# 设计要点：优先选「只有原文才答得对的数字/编号」，能同时测出检索命中与内容是否被截断
SAMPLE_QUESTIONS = [
    {"q": "本案争议金额合计是多少？", "target": "doc", "expect": ["6,480,000.00"], "note": "核心金额"},
    {"q": "该编号区间对应哪几份文件？", "target": "doc", "expect": ["QZ-009"], "note": "编号区间"},
    {"q": "合同约定的上限是多少？", "target": "doc", "expect": ["4,325,000.00"], "note": "上限条款"},
    {"q": "裁定/判决最终认定了多少？", "target": "doc", "expect": ["19,266,000.00"], "note": "裁判结果"},
    {"q": "执行阶段实际收回多少钱？", "target": "doc", "expect": ["20,156,830.55"], "note": "回款"},
    {"q": "这套资料的裁判要旨是什么？", "target": "faq", "expect": ["裁判要旨", "职务行为"], "note": "FAQ 自命中"},
]


def _headers():
    if API_KEY:
        return {"X-API-Key": API_KEY, "Content-Type": "application/json"}
    if TOKEN:
        return {"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"}
    sys.exit("错误：请设置 WEKNORA_API_KEY 或 WEKNORA_TOKEN（JWT）。")


def api_post(path, body, timeout=120):
    req = urllib.request.Request(BASE_URL + path,
                                 data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                 method="POST")
    for k, v in _headers().items():
        req.add_header(k, v)
    req.add_header("X-Request-ID", "verify-" + uuid.uuid4().hex[:10])
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def flatten(obj, acc=None):
    """把结果里所有文本抽出来做关键词判定（结构因平台而异，全量扁平化最稳）。"""
    if acc is None:
        acc = []
    if isinstance(obj, dict):
        for v in obj.values():
            flatten(v, acc)
    elif isinstance(obj, list):
        for v in obj:
            flatten(v, acc)
    elif isinstance(obj, str):
        acc.append(obj)
    return acc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--doc-kb", default=os.environ.get("WEKNORA_DOC_KB", ""))
    ap.add_argument("--faq-kb", default=os.environ.get("WEKNORA_FAQ_KB", ""))
    ap.add_argument("--questions", default="")
    ap.add_argument("--topk", type=int, default=3)
    ap.add_argument("--threshold", type=float, default=85.0)
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    if args.questions:
        with open(args.questions, encoding="utf-8") as fh:
            questions = json.load(fh)
    else:
        questions = SAMPLE_QUESTIONS
        print("提示：使用内置示例题。真实验收请用 --questions 提供自己语料的题库。")

    if not args.doc_kb and not args.faq_kb:
        sys.exit("错误：至少提供 --doc-kb 或 --faq-kb。")

    print("=" * 74)
    print("检索验收：%d 题（doc-kb=%s / faq-kb=%s，TopK=%d）"
          % (len(questions), args.doc_kb or "-", args.faq_kb or "-", args.topk))
    print("=" * 74)

    hits, misses = 0, []
    for i, item in enumerate(questions, 1):
        target = item.get("target", "doc")
        kb = args.doc_kb if target == "doc" else args.faq_kb
        path = "/knowledge-bases/%s/%s" % (kb, "hybrid-search" if target == "doc" else "faq/search")
        try:
            data = api_post(path, {"query_text": item["q"], "match_count": args.topk,
                                   "vector_threshold": 0.3})
            results = data.get("data") or []
            if isinstance(results, dict):
                results = results.get("data") or []
        except urllib.error.HTTPError as e:
            print("%2d. [接口错误 %s] %s" % (i, e.code, item["q"]))
            misses.append((i, item["q"], "HTTP %s" % e.code))
            continue
        except Exception as e:  # noqa: BLE001
            print("%2d. [异常] %s → %s" % (i, item["q"], e))
            misses.append((i, item["q"], str(e)))
            continue

        text = "\n".join(flatten(results))
        matched = [k for k in item.get("expect", []) if k in text]
        ok = bool(matched)
        hits += 1 if ok else 0
        top1 = ""
        if results:
            f = results[0]
            top1 = f.get("standard_question") or f.get("knowledge_title") or f.get("title") \
                or f.get("knowledge_id") or "-"
        print("%2d. %s %s" % (i, "[✓]" if ok else "[✗]", item["q"]))
        print("     命中词：%s ｜ Top1：%s" % ("、".join(matched) if matched else "无", str(top1)[:60]))
        if not ok:
            misses.append((i, item["q"], "期望：%s" % "、".join(item.get("expect", []))))
            if args.verbose:
                print("     返回片段：%s" % text.replace("\n", " ")[:300])

    rate = hits / len(questions) * 100 if questions else 0.0
    print("-" * 74)
    print("命中：%d/%d（%.1f%%）" % (hits, len(questions), rate))
    for i, q, why in misses:
        print("  未命中 %2d. %s（%s）" % (i, q, why))
    print("-" * 74)
    if rate >= args.threshold:
        print("✅ 验收通过（阈值 %.0f%%）" % args.threshold)
    else:
        print("❌ 未达阈值。排查顺序：embedding 维度 → 分块大小/重叠 → 解析是否全部 completed → "
              "是否设了默认 embedding 模型 → Top-K")
        sys.exit(1)


if __name__ == "__main__":
    main()

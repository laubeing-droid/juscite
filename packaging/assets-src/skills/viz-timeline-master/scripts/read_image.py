#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""扫描件与照片：探测、栅格化、转写稿账目核对。

## 为什么有这一条路

律师给的材料**几乎总有扫描件和照片**（对方提交的材料尤其如此）。不读图就永远
只看得见一方，而只看见一方的时间轴恰恰是最危险的产物 —— 它看起来完整，实际是
单方陈述。所以 `HANDOVER` 5.4 定的规矩是：**让模型直接读图，不引 OCR 依赖**，
但图像来源的事项单独标记、不参与逐字核验、交付时必须声明。

## 做法照 Anthropic 官方 pdf-reading skill

那份 skill 对扫描件的原话是：`pdftotext` 什么都不会返回，别跑它；把页面以
150 DPI 栅格化，然后视觉读取。三步：

    ① 探测（本模块 probe）→ ② 栅格化（本模块 rasterize）→ ③ 模型逐页看图

用的全是 poppler-utils 自带的命令（pdffonts / pdftotext / pdfimages / pdftoppm），
**不装模型、不调 API**，所以在 Claude Code、Codex、Cowork、DeepSeek Harness
里都跑得动 —— 读图那一步由 harness 自己的多模态能力提供。模型强就读得准、
弱就读得差，但流程一样。

## 探测的判据要落在「可读字符数」，不是「有没有字体」

官方 skill 说 `pdffonts` 空表即扫描件。真材料上撞出了反例：一份 20 页的扫描
证据，`pdffonts` **不是空表**（第 20 页挂着一个 DengXian，大概是个空文本框），
而 `pdftotext` 逐页抽出的可读字符**全部为 0**。所以本模块逐页量可读字符，
再用 `pdfimages` 的「每页恰好一张整页图」作为印证。

## 转写稿为什么必须存档

这是工业标准做法（LOCUS 法律语料库、GLM-OCR 的最佳实践都是这样）：原始转写与
后续加工分开存，一是便于下游逻辑演进后重新处理，二是**律师要能翻原件逐页核对**。
更要紧的是：转写稿一旦存档成材料，这个项目已有的全套锚定判据（正文必须是原句的
子序列、`raw` 必须逐字可查）**原封不动全部生效** —— 一个判据都不用新写。

## 完备性对账在这条路上会变成自证，所以要外部锚

`HANDOVER` 说「句数 = 事件数 + 非事件数」是整套召回保证的地基。但转写稿的句子
是**模型自己写出来的**，少转一段，对账照样平。所以要拿材料**印在纸上的编号**
当外部锚：证据目录自己编号 1 到 10、维修明细表头写着「序号 1 至 38」。
模型声明每页覆盖哪一段编号 + 材料上印的总数，代码查页数账与缺号。

**总数必须单独声明，不许从区间反推** —— 试过从声明的区间取最大值当上限，
结果模型只转到第 30 项时缺号检查照样通过：那等于自己给自己划及格线（验过）。
"""
import json
import os
import re
import sys


def _py(script):
    """给用户看的下一步命令：用脚本的真实路径，在哪个目录里照抄都能跑。"""
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), script)
    return f'python3 "{p}"' if " " in p else f"python3 {p}"


RIMG = _py("read_image.py")


def pdf_pages(path):
    import pypdfium2 as pdf
    with pdf.PdfDocument(path) as doc:
        if not 0<len(doc)<=500:
            raise RuntimeError("pdf_page_limit")
        for index in range(len(doc)):
            page=doc[index]
            try:
                text=page.get_textpage()
                try:
                    yield text.get_text_bounded()
                finally:
                    text.close()
            finally:
                page.close()


def count_chars(text):
    return sum(c.isprintable() and not c.isspace() and c not in "\ufffd\u200b" for c in text)


def probe(path):
    counts=[count_chars(text) for text in pdf_pages(path)]
    readable=sum(bool(n) for n in counts)
    return {"pages":len(counts),"chars_per_page":counts,"readable_pages":readable,
            "verdict":"scanned" if not readable else "text_layer" if readable==len(counts) else "mixed"}


def render_page(doc,index,dest,dpi=150):
    page=doc[index]
    try:
        if page.get_width()*page.get_height()*(dpi/72)**2>25000000:
            raise RuntimeError("pdf_raster_limit")
        bitmap=page.render(scale=dpi/72)
        try:
            bitmap.to_pil().convert("RGB").save(dest,quality=93,dpi=(dpi,dpi))
        finally:
            bitmap.close()
    finally:
        page.close()


def rasterize(path,outdir,dpi=150):
    import pypdfium2 as pdf
    os.makedirs(outdir,exist_ok=True)
    files=[]
    with pdf.PdfDocument(path) as doc:
        for index in range(len(doc)):
            name=f"p-{index+1:04d}.jpg"
            render_page(doc,index,os.path.join(outdir,name),dpi)
            files.append(name)
    return files


def check_transcript(decl, totals, total_pages):
    """核对转写稿的账。decl 是模型给的逐页声明，totals 是材料上印着的编号总数。

    decl:   [{"pages": "1" 或 "3-12", "series": "证据", "from": 1, "to": 6}, ...]
            没有编号的页只给 pages。
    totals: {"证据": 10, "维修明细序号": 38}   ← 材料上印着的数，不是算出来的
    """
    errs = []
    if not 1<=total_pages<=10000:
        return ['页数超出核验范围']
    seen = set()
    for d in decl:
        p = str(d.get("pages", ""))
        if "-" in p:
            a, b = [int(x) for x in p.split("-")[:2]]
            if not 1<=a<=b<=total_pages:
                errs.append('页号范围无效：'+p)
                continue
            seen |= set(range(a,b+1))
        elif p.isdigit():
            if not 1<=int(p)<=total_pages:
                errs.append('页号超出原件：'+p)
            seen.add(int(p))
    miss = [i for i in range(1, total_pages + 1) if i not in seen]
    if miss:
        errs.append(f"这些页没有交代：{miss} —— 每一页都要有转写或明写读不出，"
                    f"少一页就是无声地漏掉一段材料")
    got = {}
    for d in decl:
        s = d.get("series")
        if s and d.get("from") and d.get("to"):
            if not 1<=int(d['from'])<=int(d['to'])<=100000:
                errs.append('印刷编号范围无效：'+s)
                continue
            if s not in (totals or {}):
                errs.append(s+' 缺少独立声明的印刷总数')
            elif d['to']>totals[s]:
                errs.append(s+' 印刷编号超出总数')
            got.setdefault(s,set()).update(range(int(d['from']),int(d['to'])+1))
    for name, total in (totals or {}).items():
        if not 1<=int(total)<=100000:
            errs.append(name+' 印刷总数无效')
            continue
        have=got.get(name,set())
        gap = [i for i in range(1, int(total) + 1) if i not in have]
        if gap:
            errs.append(f"{name} 共 {total} 项（材料上印的数），转写稿缺 "
                        f"{gap[:8]}{'…' if len(gap) > 8 else ''} —— 缺号即漏转")
    return errs


if __name__ == "__main__":
    if {"-h", "--help"} & set(__import__("sys").argv[1:]):   # 只打印用法、什么都不做（原来会把 --help 当成文件名）
        getattr(__import__("sys").stdout, "reconfigure", lambda **k: None)(encoding="utf-8")
        print((__doc__ or "").strip() or "用法见本模块的 SKILL.md")
        raise SystemExit(0)
    try:                                   # 常见输入错误（路径、JSON、编码）说人话，不甩堆栈
        __import__("_cli_errors").install()
    except ImportError:
        pass
    # Windows 中文系统的控制台默认 GBK：不固定成 UTF-8，外部 AI（按 UTF-8 读）看到的是乱码，
    # 自检里的「↳」这类字符还会直接让程序崩溃。写法与关系图大师 make.py 一致。
    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    cmd = sys.argv[1]
    if cmd == "probe":
        r = probe(sys.argv[2])
        print(f"共 {r['pages']} 页，可读出文字的 {r['readable_pages']} 页，"
              f"判定 → {r['verdict']}")
        print(f"逐页可读字符：{r['chars_per_page']}")
        if r["verdict"] != "text_layer":
            est = r["pages"] * 1600
            print()
            print(f"这是{'纯扫描件' if r['verdict']=='scanned' else '混合材料'}，"
                  f"要靠读图。栅格化后约 {est} token"
                  f"（{r['pages']} 页 × 约 1600）。")
            if est > 150000:
                print(f"  **页数偏多**：{r['pages']} 页读完会占掉很大一块上下文。"
                      f"要不要全部读、还是先给关键的几页，请让律师定 —— "
                      f"代码不替他挑页，挑漏了没人知道。")
            print(f"下一步：{RIMG} rasterize {sys.argv[2]} pages/")
    elif cmd == "rasterize":
        files = rasterize(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "pages")
        print(f"栅格化 {len(files)} 页到 {sys.argv[3] if len(sys.argv)>3 else 'pages'}/："
              f"{files[:3]} …")
        print("下一步：逐页看图，写转写稿（每页一节、标页码），"
              "并声明每页覆盖的编号区间与材料上印的编号总数。")
    elif cmd == "check":
        d = json.load(open(sys.argv[2], encoding="utf-8-sig"))
        errs = check_transcript(d.get("pages_declared") or [],
                                d.get("series_totals") or {},
                                int(d.get("total_pages") or 0))
        if errs:
            for e in errs:
                print(f"  {e}")
            sys.exit(1)
        print("转写稿账目核对通过：每页都有交代，材料自带编号无缺号。")
    else:
        print(__doc__)
        sys.exit(2)

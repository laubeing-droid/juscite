#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""图与表的一致性自检：编号、板块、决定性要件三处必须对得上。
稳定要件 ID 支持多位段（P10-12），重复 ID 拒绝；无争议不伪造第一项；
强调标记与渲染最终值（含 0/1/2/3+ 分散态）核对同一份快照，辅助规范/独立抗辩例外不误跨项。"""
import json,re,sys,os
import tempfile as _tempfile
_TMP = _tempfile.gettempdir()   # 不写死 /tmp：Windows 上没有这个目录，自检一跑就找不到文件
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# 可跑任意 casefile：写死只跑示例，真案子上的图表不一致就没人查。
# 实测漏过一次——一处要件表里标了决定性、图上却不再强调，示例上看不出来。
src = sys.argv[1] if len(sys.argv)>1 else os.path.join(ROOT,"examples","matrix-input.json")
svgp= sys.argv[2] if len(sys.argv)>2 else os.path.join(_TMP, "_tcm_out", "庭审对抗图.svg")
m=json.load(open(src,encoding="utf-8-sig"))
sys.path.insert(0, os.path.join(ROOT,"scripts"))
from to_figure import convert
from layout import emphasis_state, matrix_rows
if __name__ == "__main__":
    # Windows 中文控制台默认 GBK：这个脚本由 pipeline 以子进程方式调用，
    # 不固定成 UTF-8，外部 AI（按 UTF-8 读）看到的仍是乱码。
    import sys as _sys
    for _stream in (_sys.stdout, _sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
n=convert(m)   # 图由表派生，不另存一份
svg=open(svgp,encoding="utf-8-sig").read()
errs=[]
def ck(no,cond,msg):
    print(("  OK  " if cond else "  FAIL")+f" {no}  {msg}")
    if not cond: errs.append(no)

# 图的行组单位是「有争议待证的构成要件」，所以 X1 比的是要件覆盖：
# 表里每一条有争议待证的要件都必须在图上有行组，反之图上不得出现表里没有的；无争议不出组。
mids_list=[e["id"] for p in m["parts"] for cb in p["claim_bases"] for e in cb["elements"]]
mdis={e["id"] for p in m["parts"] for cb in p["claim_bases"] for e in cb["elements"]
      if e.get("dispute")=="有争议待证"}
nk={p["id"] for p in n["parts"]}
ck("X1", mdis==nk, f"有争议待证的要件全部进图（表 {sorted(mdis)} ／ 图 {sorted(nk)}）")
ck("X2", all(re.fullmatch(r'P\d+-\d+',i) for i in mids_list) and len(mids_list)==len(set(mids_list)),
   f"要件编号为 P 字头稳定 ID 且不重复（{sorted(mids_list)}）")
text_nodes="".join(re.findall(r">([^<]*)</text>", svg))
fig=set(re.findall(r'P\d+-\d+', text_nodes))
ck("X3", fig==mdis, f"图上文字出现的要件编号与表双向一致（图 {sorted(fig)} ／ 表 {sorted(mdis)}）")
# 每个行组的标题必须以它所属对抗部分的名称起头，再接该要件名——图上看得出归属
own={e["id"]:(p["label"],e["name"]) for p in m["parts"] for cb in p["claim_bases"] for e in cb["elements"]}
bad=[p["id"] for p in n["parts"]
     if not (p["label"].startswith(own[p["id"]][0]) and p["label"].endswith(own[p["id"]][1]))]
ck("X4", not bad, f"行组标题＝对抗部分名 + 要件名（不符 {bad}）")

# X5：同一份快照的强调标记（D1 判据，逐要件自己的 claim_basis/独立抗辩例外）与渲染结果核对。
raw,flags,scattered=emphasis_state(m)
dec={e["id"] for p in m["parts"] for cb in p["claim_bases"] for e in cb["elements"] if e.get("decisive")=="是"}
ck("X5a", dec=={k for k,v in raw.items() if v},
   f"决定性要件两处判定一致（表 {sorted(dec)} ／ 快照强调 {sorted(k for k,v in raw.items() if v)}）")
active={k for k,v in flags.items() if v}
blocks=len(re.findall(r'<rect[^>]*fill="#991B1B"', svg))
want_blocks=(len(active)+(1 if active else 0))
ck("X5b", blocks==want_blocks,
   f"深红色块数与快照一致（实 {blocks} ／ 应 {want_blocks}；分散态 {scattered}）")
if scattered:
    ck("X5c", "争点分散" in text_nodes and all(i in text_nodes for i in raw if raw[i]),
       f"分散态主语不用红且明列全部命中 ID（{sorted(i for i in raw if raw[i])}）")
# 页底范围说明：未获取的文书只写在图底，图上不得凭空立框
sc=(m.get("scope") or {}).get("not_obtained") or []
txt="".join(c["body"] for p in n["parts"] for c in p["cards"])
note=n.get("scope_note","")
ck("X7", (not n["parts"] or "未获取" not in txt) and (not sc or all(x in note for x in sc)),
   f"未获取只写在图底材料范围，不在卡里立框（缺 {[x for x in sc if x not in note]}）")
# X6 索引表的「详见」同时给母表真实行号与稳定要件 ID，不用假字符串冒实际行
rows=matrix_rows(m)
bad6=[p["id"] for p in n["parts"]
      if not p.get("row") or p["row"]!=rows.get(p["id"]) or f'分析表第{p["row"]}行' not in text_nodes]
ck("X6", not bad6, f"索引「详见」指向母表真实行号且与稳定 ID 同现（不符 {bad6}）")
if not mdis:
    ck("X8", not n["parts"] and "无有争议待证" in text_nodes,
       "无争议不出组：空图给说明，不伪造第一项")
print()
print("  全部通过" if not errs else f"  未通过：{errs}")
sys.exit(1 if errs else 0)

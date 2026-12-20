#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""分析表输入 → 主图输入。表是唯一的源，图是它的渲染。
每个对抗部分取其「有争议待证」的要件作中轴（四段攻防从该要件的四个字段派生成左右两栏的卡片）。
没有「有争议待证」要件就不出组，不伪造第一项；无争议时给空图说明。
左右卡数由四段是否有内容决定，故 L1/L2 两条逻辑约束自动成立。"""
import os, json, sys, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from layout import matrix_rows, emphasis_state

BLANK  = ("—","","（无书面记载）")   # 与 check_claims 同一套，硬写的占位也走归因
NO_RECORD = "（无书面记载）"      # 该文书已在手，其中确实没写这一段
NOT_HELD  = "（未获取：{}）"       # 该文书本身没拿到，这一段无从得知
SRC_DEFAULT = {"claim":"起诉状","response":"答辩状","counter":"代理意见","second":"质证意见"}
EMPTY_NOTE = "本案无有争议待证的构成要件：不出三栏行组，不伪造第一项；详见分析表。"

def absence(key, src, scope):
    """S1 空段的归因，供分析表与图底的材料范围用。
    「对方没说」与「我没拿到对方的文书」法律含义完全不同：前者庭上可以据以主张，
    后者只是自己信息不全。图上不为空段留框（见 cards_of），但归因不能丢。"""
    name = (src or {}).get(key) or SRC_DEFAULT[key]
    return NOT_HELD.format(name) if name in (scope.get("not_obtained") or []) else NO_RECORD

CARD_SLOTS = (("claim","请求方主张","claim"),("defend","抗辩方回应","response"),
              ("claim","请求方反制","counter"),("defend","抗辩方再回应","second"))

def cards_of(e, scope=None):
    """四段 → 卡片。没有的那一段不出卡，版面结构跟着材料走。
    可能的编排只有 左2右2 / 左2右1 / 左1右1 / 左1右0（对方尚无任何回应）四种；
    左1右2 不成立——有再回应必先有反制（B2，在数据层查）。
    空段的归因（无书面记载 / 未获取某文书）不进图上的框，落在分析表与图底的
    材料范围里：图上凭空立一个未获取的框，读图的人会当成对方真有这一手。"""
    out=[]
    def add(side,title,body,edge,_blank):
        if not body or body in BLANK: return       # 没有这一段，就没有这张卡
        out.append({"side":side,"title":title,"body":body,
                    "edge":(edge if edge not in BLANK else "")})
    # 来源取自数据，不写死。庭前阶段对方常常只交证据目录而无答辩状，
    # 把它标成「答辩状」就是在图上写一个不存在的文书，违反 A4 绝不编造。
    src=e.get("src") or {}; scope=scope or {}
    for side,title,key in CARD_SLOTS:
        add(side,title,e.get(key), src.get(key) or SRC_DEFAULT[key], absence(key,src,scope))
    L=[c for c in out if c["side"]=="claim"]; R=[c for c in out if c["side"]=="defend"]
    return L+R

def attributions(e, scope=None):
    """空段也保逐段归因（旁车）：每段属于哪侧、来源文书、空段归因；不画成卡片。"""
    src=e.get("src") or {}; scope=scope or {}
    return [{"key":key,"title":title,"side":side,
             "empty": str(e.get(key,"")).strip() in BLANK,
             "attribution":absence(key,src,scope)} for side,title,key in CARD_SLOTS]

def convert(M):
    """一个「有争议待证」的构成要件占一个行组，不是一个诉请占一个行组。
    旧实现每个部分只取「有争议待证」或退而取第一条（假争点）；无争议不出组。
    每组的几何只读本要件自己的 claim_basis / independent_defense，不把同 part
    任一辅助规范套到别的要件。ref 为稳定要件 ID，row 为母表真实行号。"""
    parts=[]; rows=matrix_rows(M)
    shared=(isinstance(M.get("emphasis"),dict) or isinstance(M.get("scattered"),bool))
    _raw,_flags,_scattered=emphasis_state(M) if shared else ({}, {}, False)
    for p in M["parts"]:
        cbs=p["claim_bases"]
        dis=[]
        for cb in cbs:
            for e in cb.get("elements") or []:
                if e.get("dispute")=="有争议待证":
                    dis.append((e,cb))
        for e,cb in dis:
            parts.append({
            "id": e["id"],
            "label": f'{p["label"]}　·　{e["name"]}',
            "ref": e["id"],
            "row": rows.get(e["id"]),
            "track": p.get("track",""),
            "concl": f'{e["id"]}　{e["name"]}',        # 结论条用短名，长标题留给通栏
            "claim_bases": cbs,                        # 兼容旧读取：完整列表仍在
            "claim_basis": cb,                         # 本要件自己的请求权基础（只判本要件）
            "independent_defense": e.get("independent_defense") is True,
            "input_flag": (bool(_raw.get(e["id"])) if shared else None),
            "center": {"title": f'{e["id"]}　{e["name"]}',
                       "body": e.get("court_standard",""),
                       "disputed": e.get("dispute")=="有争议待证",
                       "burden": ("claim" if e.get("burden")=="提出请求的一方"
                                  else "defend" if e.get("burden")=="抗辩的一方" else "unknown"),
                       "prospect": e.get("prospect","—")},
            "cards": cards_of(e, M.get("scope")),
            "absent": attributions(e, M.get("scope")),
            "decisive": e.get("decisive","否"),
            "conf_law": e.get("conf_law","unknown"),
            "conf_evid": e.get("conf_evid","unknown"),
            "source": e.get("source","unknown"),
            "direction": e.get("direction","unknown")})
    # 母表的标题以「庭审对抗分析表」起头，原样搬到图上会变成图自称分析表，剥掉再用
    sub=re.sub(r'^庭审对抗分析表[\s\u3000]*[·•・\u30fb]?[\s\u3000]*', "", M["case"]["title"])
    sc=M.get("scope") or {}
    cs=M.get("case") or {}
    out={"title":"庭审对抗图","subtitle":sub,"parts":parts,
            "empty_note": EMPTY_NOTE,
            "stance":cs.get("stance"), "maturity":(M.get("scope") or {}).get("maturity"),
            "scope_note": ("本图所据材料范围：缺 " + "、".join(sc["not_obtained"])
                           if sc.get("not_obtained") else "")}
    if shared:
        out["emphasis"]=_raw
        out["scattered"]=_scattered
    return out

def _selftest():
    """--selftest：unknown 负担不默认抗辩、无争议不出组（去 els[:1] 假争点）、
    空段不画卡但保逐段归因、ref=要件 ID 且 row=母表真实行、逐要件透传
    （decisive/两置信/来源/方向/track/独立抗辩例外，辅助规范不误跨项）。全合成材料。"""
    for _stream in (sys.stdout, sys.stderr):
        try: _stream.reconfigure(encoding="utf-8")
        except Exception: pass
    import copy as _copy
    element = {
        "id": "P1-1", "name": "价款约定成立", "dispute": "有争议待证", "burden": "unknown",
        "decisive": "是", "conf_law": "低", "conf_evid": "低", "source": "合同第4条",
        "direction": "unknown", "prospect": "低", "court_standard": "合同成立与价款的认定标准。",
        "claim": "已成立", "response": "—", "counter": "—", "second": "—",
        "src": {"claim": "起诉状", "response": "答辩状"}, "independent_defense": True,
    }
    def base():
        return {
            "case": {"title": "庭审对抗分析表　·　合成件", "stance": "原告向",
                     "procedural": {"jurisdiction": "本院有管辖权", "parties": "双方适格", "res_judicata": "无重复起诉"}},
            "claims": [{"id": "C1", "type": "给付钱款"}],
            "parts": [{"label": "货款给付义务", "track": "反诉", "partyId": "p-def",
                       "claim_bases": [{"basis": "买卖合同价款请求权", "norm_type": "主要规范",
                                        "concurrence": "无竞合", "elements": [_copy.deepcopy(element)]}]},
                      {"label": "另一个本诉部分", "track": "本诉", "partyId": "",
                       "claim_bases": [{"basis": "另一份辅助规范（不得跨项套用）", "norm_type": "辅助规范",
                                        "concurrence": "不独立存在", "elements": []}]}],
            "scope": {"maturity": "L1", "obtained": ["起诉状"], "not_obtained": ["答辩状"]},
        }
    checks = []
    def expect(name, ok, got=""):
        checks.append((name, bool(ok), got))
    F = convert(base())
    expect("无争议要件不出组：只出有争议待证的 P1-1（去 els[:1] 假争点）",
           [p["id"] for p in F["parts"]] == ["P1-1"], [p["id"] for p in F["parts"]])
    expect("burden unknown 输出 unknown/待核，不默认抗辩方",
           F["parts"][0]["center"]["burden"] == "unknown", F["parts"][0]["center"]["burden"])
    expect("图中 ref 为要件 ID，row 为母表真实行号",
           F["parts"][0]["ref"] == "P1-1" and F["parts"][0]["row"] == matrix_rows(base())["P1-1"],
           (F["parts"][0]["ref"], F["parts"][0]["row"]))
    expect("逐要件透传 decisive/两置信/来源/方向/track/独立抗辩例外",
           F["parts"][0]["decisive"] == "是" and F["parts"][0]["conf_law"] == "低"
           and F["parts"][0]["conf_evid"] == "低" and F["parts"][0]["source"] == "合同第4条"
           and F["parts"][0]["direction"] == "unknown" and F["parts"][0]["track"] == "反诉"
           and F["parts"][0]["independent_defense"] is True,
           {k: F["parts"][0][k] for k in ("decisive", "conf_law", "conf_evid", "source", "direction", "track", "independent_defense")})
    expect("本要件只带自己的 claim_basis，同 part 其他辅助规范不跨项",
           F["parts"][0]["claim_basis"]["basis"] == "买卖合同价款请求权"
           and F["parts"][0]["claim_basis"]["norm_type"] == "主要规范",
           F["parts"][0]["claim_basis"]["basis"])
    absent = {row["key"]: row for row in F["parts"][0]["absent"]}
    expect("空段不画卡但保逐段归因（未获取：答辩状）",
           absent.get("response", {}).get("empty") is True
           and absent.get("response", {}).get("attribution") == "（未获取：答辩状）"
           and all(card["title"] != "抗辩方回应" for card in F["parts"][0]["cards"]),
           absent.get("response"))
    # 无争议-only：整份分析没有有争议待证要件 → 空图 + 说明，不伪造第一项
    empty = _copy.deepcopy(base())
    empty["parts"][0]["claim_bases"][0]["elements"][0]["dispute"] = "无争议"
    F2 = convert(empty)
    expect("无争议时给空图说明（EMPTY_NOTE），不出任何行组",
           F2["parts"] == [] and "无有争议待证" in F2["empty_note"],
           (len(F2["parts"]), F2["empty_note"][:20]))
    print("  to_figure --selftest（unknown 不默认抗辩／空段归因断言）")
    bad = 0
    for name, ok, got in checks:
        print(("  OK  " if ok else "  FAIL") + f"  {name}" + ("" if ok else f"（实得 {got!r}）"))
        if not ok: bad += 1
    print()
    print("  全部通过" if not bad else f"  未通过：{bad} 条")
    return 1 if bad else 0

if __name__=="__main__":
    if {"-h", "--help"} & set(__import__("sys").argv[1:]):   # 只打印用法、什么都不做（原来会把 --help 当成文件名）
        getattr(__import__("sys").stdout, "reconfigure", lambda **k: None)(encoding="utf-8")
        print((__doc__ or "").strip() or "用法见本模块的 SKILL.md")
        raise SystemExit(0)
    if "--selftest" in __import__("sys").argv[1:]:
        raise SystemExit(_selftest())
    try:                                   # 常见输入错误（路径、JSON、编码）说人话，不甩堆栈
        __import__("_cli_errors").install()
    except ImportError:
        pass
    # Windows 中文系统的控制台默认 GBK：不固定成 UTF-8，外部 AI（按 UTF-8 读）看到的是
    # 乱码。真实运行记录里，时间轴大师就因此让模型摸索了一轮编码。写法与其余 skill 一致。
    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    M=json.load(open(sys.argv[1],encoding="utf-8-sig"))
    F=convert(M)
    json.dump(F, open(sys.argv[2],"w",encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f'  图输入：{sys.argv[2]}（{len(F["parts"])} 个对抗部分，'
          f'卡片 {sum(len(p["cards"]) for p in F["parts"])} 张）')

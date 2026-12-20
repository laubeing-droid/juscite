#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""诉请固定（J）与抗辩归类（K）的机械校验。零第三方依赖。
这两件是九步法前端里少数可机验的部分：类型取自封闭表、必填项缺一即错、
举证责任由归类决定而非另判。判据见 references/intake.md。"""
import json, sys

CLAIM_TYPES = {
    "给付钱款": ["给付主体","标的种类","金额或数量","构成及计算方法"],
    "给付实物": ["给付主体","标的种类","金额或数量","构成及计算方法"],
    "履行行为": ["履行内容","履行方式","是否便于执行"],
    "多被告担责": ["责任性质","份额"],
    "确认":     ["对象"],
    "形成":     ["对象"],
}
DEFENSE_CLASSES = {
    "否认":            "claim",   # 举证责任仍在提出请求的一方
    "权利障碍":        "defend",
    "权利消灭":        "defend",
    "权利受制抗辩权":  "defend",
}
REASON_KEYS = ["一问","二问","三问"]
OUT_OF_SCOPE  = ("确认", "形成")          # 请求权基础分析的适用边界之外
COUNTERATTACK = ("反诉", "抵销", "违约金酌减", "另案主张")   # 反攻，不是抗辩
DIRECTIONS    = ("请求方有利", "抗辩方有利", "中立", "unknown")
MATURITY      = ("L0", "L1", "L2", "L3")
BLANK = ("—","","（无书面记载）")
import re as _re
from decimal import Decimal, InvalidOperation
# P07-W14（A1157）：金额精确到分（Decimal 十进制，不丢负号，识别 万元/元）；非金钱实物数量返回 None。
NUM = _re.compile(r'(-?\d[\d,]*(?:\.\d+)?)\s*(万)?\s*(元)?')
NON_MONEY_UNIT = _re.compile(r'[台件份套个吨项只辆张本册条]')

def _amount_cents(t):
    """「金额或数量」→ 分值 int（精确十进制）；取不出数或非金钱实物数量返回 None。
    优先消费 cases 已由现 calc.parseYuanToCents 核好的带币种分值（amount_check），
    未给 amount_check 时按原文精确解析，绝不改明细凑合计。
    U0031：紧跟着「年／月／日」的数字是日期成分（转账年份、几月几日），不是金额——
    跳过它继续找，后文真正的金额（如「2023年12月转账后尚欠5000元」里的 5000 元）照常取到。"""
    s=str(t).replace(" ","").replace(",","")
    for m in NUM.finditer(s):
        if s[m.end():m.end()+1] in ("年", "月", "日"): continue   # 日期成分不计数入金额
        if m.group(3) is None and NON_MONEY_UNIT.search(s): return None
        try: value=Decimal(m.group(1))
        except InvalidOperation: continue
        if m.group(2): value*=10000
        return int((value*100).to_integral_value())
    return None

def _breakdown_cents(b):
    """明细行金额→分；支持 cases/calc 的 amount_cents（整数分字符串）与 amount 数值/文本。"""
    if not isinstance(b, dict): return None
    for key in ("amount_cents","amountCents"):
        if b.get(key) is not None and str(b.get(key)).strip() != "":
            try: return int(str(b.get(key)))
            except ValueError: return None
    amount=b.get("amount")
    if amount is None or isinstance(amount,bool): return None
    if isinstance(amount,(int,float)):
        try: return int((Decimal(str(amount))*100).to_integral_value())
        except InvalidOperation: return None
    return _amount_cents(amount)

class R:
    def __init__(s): s.errs=[]
    def ck(s,no,cond,msg):
        print(("  OK  " if cond else "  FAIL")+f" {no}  {msg}")
        if not cond: s.errs.append(no)

def check(D):
    r=R()
    # ---- J 诉请固定 ----
    for c in D.get("claims", []):
        t=c.get("type")
        r.ck("J1", t in CLAIM_TYPES, f'{c.get("id","?")} 诉请类型在封闭表内（实为 {t!r}）')
        if t in CLAIM_TYPES:
            miss=[k for k in CLAIM_TYPES[t] if not str(c.get("fields",{}).get(k,"")).strip()]
            r.ck("J2", not miss, f'{c["id"]} {t} 必填项齐全（缺 {miss}）' if miss
                                  else f'{c["id"]} {t} 必填项齐全')
    # ---- J3 诉请金额与构成明细必须算得平（精确分值；消费 cases/calc 核好的分值）----
    # 模型填结构化明细，代码做算术。真案子里一抓一个准：主张损失若干，
    # 逐项加起来却是另一个数；或某一段「暂计」而无任何依据。这正是 J2 说的
    # 「构成及计算方法」是对方诉请的固定漏洞所在——只查填没填抓不住它。
    # A1157：只按已确认金额单位算分（amount_check 优先）；非金钱实物保数量原文不称元；
    # 差额列独立调整依据，不得自动改明细凑合计。
    for c in D.get("claims", []):
        if c.get("type") not in ("给付钱款","给付实物"): continue
        ac = c.get("amount_check") if isinstance(c.get("amount_check"),dict) else (
             c.get("amountCheck") if isinstance(c.get("amountCheck"),dict) else None)
        if ac is not None and (ac.get("kind") == "quantity" or ac.get("currency") == "quantity"):
            r.ck("J3", True, f'{c["id"]} 非金钱实物，保留数量原文不称元（不按钱款算分）')
            continue
        tot = None
        if ac is not None:
            claimed = ac.get("claimed_cents", ac.get("claimedCents"))
            if claimed is not None and str(claimed).strip() != "":
                try: tot = int(str(claimed))
                except ValueError: tot = None
            unit = str(ac.get("currency") or ac.get("unit") or "").strip()
            r.ck("J3d", tot is not None, f'{c["id"]} amount_check 带已确认币种分值（{unit or "未标单位"}）')
        if tot is None:
            tot=_amount_cents(c.get("fields",{}).get("金额或数量",""))
        if tot is None: continue                       # 未主张确定数额的，不核算
        bd=c.get("breakdown")
        r.ck("J3", bool(bd), f'{c["id"]} 主张 {tot} 分（{tot/100:.2f} 元），附构成明细（breakdown）')
        if bd:
            amounts=[_breakdown_cents(x) for x in bd]
            if any(a is None for a in amounts):
                r.ck("J3b", False, f'{c["id"]} 明细金额无法解析为精确分值（不得自动改明细凑合计）')
            else:
                ssum=sum(amounts)
                diff=ssum-tot
                adjust=[x for x in bd if x.get("adjustment") is True or any(k in str(x.get("item","")+str(x.get("label",""))) for k in ("差额","调整"))]
                # 差额须作为独立调整项列明并带依据；未列调整项时合计必须算得平，不得改明细。
                diff_ok = (diff == 0) or (len(adjust) > 0 and all(str(x.get("basis","")).strip() for x in adjust))
                r.ck("J3b", diff_ok,
                     f'{c["id"]} 明细合计 {ssum} 分与主张额 {tot} 分相符' if diff == 0
                     else f'{c["id"]} 明细合计 {ssum} 分与主张额 {tot} 分不符（差 {diff} 分）；差额须列独立调整依据，不得改明细凑合计')
            nob=[x.get("item") for x in bd if not str(x.get("basis","")).strip()]
            r.ck("J3c", not nob, f'{c["id"]} 每项明细都注明依据（缺 {nob}）' if nob
                                 else f'{c["id"]} 每项明细都注明依据')
    # ---- J4 claim_ref 真实匹配与反诉 track/partyId 关联（A1157）----
    claim_ids={c.get("id") for c in D.get("claims", []) if c.get("id")}
    for p in D.get("parts", []):
        ref=p.get("claim_ref")
        if ref not in (None,""):
            r.ck("J4", ref in claim_ids, f'{p.get("label","?")} claim_ref={ref!r} 指向真实诉请')
        if p.get("track") == "反诉":
            ca=[x for x in (D.get("case",{}).get("counterattacks") or []) if isinstance(x,dict) and x.get("kind")=="反诉"]
            if ca and p.get("partyId"):
                ids={str(x.get("partyId")) for x in ca if x.get("partyId") not in (None,"")}
                if ids:
                    r.ck("J5", str(p.get("partyId")) in ids, f'{p.get("label","?")} 反诉 track 与 partyId 关联（{p.get("partyId")} ∈ {sorted(ids)}）')
    # ---- K2 补充：空/unknown 负担不得被投影默认成 defend（A1157）----
    for p in D.get("parts", []):
        for cb in p.get("claim_bases", []):
            for e in cb.get("elements", []):
                burden=str(e.get("burden") or "").strip()
                cls0=str(e.get("response_class") or "").replace("【待核验】","").strip()
                if cls0 in DEFENSE_CLASSES and burden in ("", "unknown", "—"):
                    r.ck("K5", False, f'{e["id"]} 举证责任负担为空/unknown 时不得默认成 defend（须由归类确定）')
                if cls0 in DEFENSE_CLASSES:
                    want_burden = "提出请求的一方" if DEFENSE_CLASSES[cls0]=="claim" else "抗辩的一方"
                    r.ck("K5", burden in (want_burden, DEFENSE_CLASSES[cls0]), f'{e["id"]} burden={burden!r} 与归类 {cls0} 一致')
    # ---- P 程序站：防「单方材料→全胜」的闸 ----
    # 三项分列成字段来查，不在一段话里数关键词：数关键词逼人凑词，
    # 写「双方均为适格当事人」明明审过主体，却因为没出现「主体」二字而被判不过。
    proc = D.get("case", {}).get("procedural")
    if isinstance(proc, str):        # 旧写法：整段话，只作提示不拦
        r.ck("P1", bool(proc.strip()), "程序事项已填（建议改为 管辖／主体／重复起诉 三项分列）")
    else:
        proc = proc or {}
        miss = [k for k, n in (("jurisdiction", "管辖"), ("parties", "主体"),
                               ("res_judicata", "重复起诉")) if not str(proc.get(k, "")).strip()]
        r.ck("P1", not miss, f'程序站三项均已审查（缺 {miss}）' if miss else '程序站三项均已审查')

    # ---- M 材料成熟度：只改变证明前景能达到多深，不改变结构 ----
    mat = (D.get("scope") or {}).get("maturity")
    r.ck("M1", mat in MATURITY, f'材料成熟度在 L0–L3 内（实为 {mat!r}）')
    if mat in ("L0", "L1"):
        # 降级只降精确度，不降结构：决定性要件照算照标，但证据置信必须降到「低」、
        # 并列明要补什么。绝不用改写 prospect 来表达材料薄——prospect 是决定性判定的
        # 输入，改它等于篡改判定本身：实测把一处「低」改成「待定」，表里仍标决定性，
        # 图上却不再强调，图表就此不一致。
        bad = [e["id"] for p in D.get("parts", []) for cb in p.get("claim_bases", [])
               for e in cb.get("elements", [])
               if e.get("decisive") == "是"
               and (e.get("conf_evid") != "低" or not str(e.get("todo", "")).strip() or
                    str(e.get("todo", "")).strip() == "—")]
        r.ck("M2", not bad,
             f'{mat} 材料下的决定性要件均标了证据置信「低」并列明待补材料（不合 {bad}）')

    # ---- 三标之三：立场方向（前两标为法律置信与证据置信，已分列） ----
    for p in D.get("parts", []):
        for cb in p.get("claim_bases", []):
            for e in cb.get("elements", []):
                r.ck("T1", e.get("direction") in DIRECTIONS,
                     f'{e["id"]} 带立场方向标（实为 {e.get("direction")!r}）')
                # D 组：决定性要件必须落到真伪不明的标准表述上，不得软化
                if e.get("decisive") == "是":
                    # 单立一栏，只进分析表、不进图。塞进 court_standard 会把这句套话
                    # 顶到中轴卡的正文里，每个决定性要件的卡都拖一行，图先被拖垮。
                    txt = str(e.get("burden_conclusion", ""))
                    ok = "真伪不明" in txt and "不利后果" in txt
                    r.ck("D1", ok, f'{e["id"]} 决定性要件在「真伪不明的后果」栏写明由谁承担')

    r.ck("T2", D.get("case", {}).get("stance") in ("原告向", "被告向"),
         f'全案标明了立场（实为 {D.get("case", {}).get("stance")!r}）')

    # ---- E 适用边界：确认之诉／形成之诉不按要件拆 ----
    # 请求权基础分析锚定给付之诉。确认与形成之诉的规范结构不是「要件→法律效果」，
    # 硬拆要件等于把方法用在它失灵的地方，应转法律关系分析法。
    # 封闭表里留着这两个类型，但留着是为了识别边界并转派，不是为了照常推演。
    for c in D.get("claims", []):
        if c.get("type") in OUT_OF_SCOPE:
            r.ck("E1", bool(str(c.get("boundary","")).strip()),
                 f'{c["id"]} 属{c["type"]}之诉，已标出边界与转派去向')
            own=[p for p in D.get("parts",[]) if p.get("claim_ref")==c["id"]]
            bad=[p.get("label") for p in own if p.get("method")!="法律关系分析法"]
            r.ck("E2", not bad,
                 f'{c["id"]} 对应的对抗部分标了按法律关系分析法处理（未标 {bad}）' if bad
                 else f'{c["id"]} 对应的对抗部分标了按法律关系分析法处理')

    # ---- G 攻击性防御：不入四分法 ----
    # 反诉／抵销／违约金酌减／另案主张这四项是反攻，不是抗辩：
    # 它们不否认、不阻却、不消灭原告的请求权，而是另起一条独立的权利主张。
    # 硬塞进四分法必然归错——抵销会被归成「权利消灭」，可它针对的是全案而非某个要件。
    for p in D.get("parts", []):
        for cb in p.get("claim_bases", []):
            for e in cb.get("elements", []):
                for tag,cls in (("回应",e.get("response_class")),("再回应",e.get("second_class"))):
                    raw=str(cls or "").replace("【待核验】","").strip()
                    bad=[k for k in COUNTERATTACK if k in raw]
                    r.ck("G1", not bad,
                         f'{e["id"]} {tag}归类混入攻击性防御（{bad}），应移入 case.counterattacks'
                         if bad else f'{e["id"]} {tag}归类未混入攻击性防御')
    for ca in D.get("case", {}).get("counterattacks", []):
        r.ck("G2", ca.get("kind") in COUNTERATTACK,
             f'攻击性防御「{ca.get("kind")}」在封闭表内（{"／".join(COUNTERATTACK)}）')
        r.ck("G3", bool(str(ca.get("handling","")).strip()),
             f'{ca.get("kind")} 写明了处理路径（反诉／另案／本案抗辩，及费用与期限）')

    # ---- S 材料范围：空段必须归因 ----
    # 律师手上材料不全是庭前常态，允许跑；但每一处空白都要说得出为什么空。
    # 说不出，就只能写成含糊的「无书面记载」，那等于替对方说了他没说过话。
    SRC_DEFAULT={"claim":"起诉状","response":"答辩状","counter":"代理意见","second":"质证意见"}
    sc=D.get("scope") or {}
    got=set(sc.get("obtained") or []); nogot=set(sc.get("not_obtained") or [])
    r.ck("S2", not (got & nogot), f'同一文书不得既称已获取又称未获取（重复 {sorted(got&nogot)}）')
    blanks=[]
    for p in D.get("parts", []):
        for cb in p.get("claim_bases", []):
            for e in cb.get("elements", []):
                for k in ("claim","response","counter","second"):
                    if str(e.get(k,"")).strip() in BLANK:
                        nm=(e.get("src") or {}).get(k) or SRC_DEFAULT[k]
                        if nm not in got and nm not in nogot: blanks.append((e["id"],k,nm))
    r.ck("S1", not blanks,
         f'每处空段的来源都在材料范围里表了态（未表态 {blanks[:3]}）' if blanks
         else '每处空段的来源都在材料范围里表了态')
    # ---- K 抗辩归类 ----
    for p in D.get("parts", []):
        for cb in p.get("claim_bases", []):
            for e in cb.get("elements", []):
                for tag,cls0,burden_field in (("回应", e.get("response_class"), e.get("response_burden")),
                                              ("再回应", e.get("second_class"), e.get("second_burden"))):
                    if cls0 in (None,"","—"): continue
                    # 【待核验】只表示归类待律师复核，不表示可以不受机械判据约束。
                    # 剥掉标记再查：否则给归类加四个字，K2 举证责任与 K3 三问路径一起失效。
                    cls = cls0.replace("【待核验】","").strip()
                    r.ck("K1", cls in DEFENSE_CLASSES, f'{e["id"]} {tag}归类在封闭表内（实为 {cls0!r}）')
                    if cls in DEFENSE_CLASSES:
                        want=DEFENSE_CLASSES[cls]
                        r.ck("K2", burden_field==want,
                             f'{e["id"]} {tag}的举证责任由归类决定：{cls} → {want}（实为 {burden_field!r}）')
                    if cls0.endswith("【待核验】"):
                        print(f"  NOTE K4  {e['id']} {tag}归类标了【待核验】，须律师复核")
                # B2 有再回应必先有反制。卡片留位后每侧恒两张，这条只能在数据层查。
                has=lambda k: str(e.get(k,"")).strip() not in BLANK
                r.ck("B2", not (has("second") and not has("counter")),
                     f'{e["id"]} 抗辩方再回应以请求方反制为前提（反制为空而再回应有内容）')
                if str(e.get("response_class","")).replace("【待核验】","").strip() in DEFENSE_CLASSES:
                    reason=e.get("class_reason","")
                    r.ck("K3", any(k in reason for k in REASON_KEYS),
                         f'{e["id"]} 归类附三问路径（实为 {reason[:18]!r}）')
    return r

def _selftest():
    """--selftest：J/K 封闭表六改坏样例 + 转账年份不计金额（U0031），全部合成材料。
    每个坏样例只改一处，必须恰好打出点名编号；好样例必须全绿。任何一条不符即退出码 1。"""
    for _stream in (sys.stdout, sys.stderr):
        try: _stream.reconfigure(encoding="utf-8")
        except Exception: pass
    def base():
        return {
            "case": {
                "title": "合成货款纠纷庭前推演",
                "stance": "原告向",
                "procedural": {"jurisdiction": "本院有管辖权", "parties": "双方均为适格当事人", "res_judicata": "无重复起诉情形"},
                "counterattacks": [{"kind": "反诉", "partyId": "p-def", "handling": "本案反诉，费用与期限见反诉状"}],
            },
            "scope": {"maturity": "L2", "obtained": ["起诉状", "答辩状"], "not_obtained": ["质证意见"]},
            "claims": [
                {"id": "C1", "type": "给付钱款",
                 "fields": {"给付主体": "被告向原告给付", "标的种类": "货款", "金额或数量": "10元", "构成及计算方法": "本金10元"},
                 "breakdown": [{"item": "货款本金", "amount_cents": "1000", "basis": "购销合同第4条"}],
                 "amount_check": {"kind": "money", "currency": "CNY", "claimed_cents": "1000"}},
                {"id": "C2", "type": "确认", "fields": {"对象": "确认合同有效"}, "boundary": "确认之诉不按要件拆：转法律关系分析法，本图只呈现就该确认对象的攻防"},
            ],
            "parts": [
                {"label": "货款给付义务", "track": "本诉", "claim_ref": "C1",
                 "claim_bases": [{"basis": "买卖合同价款请求权", "norm_type": "主要规范", "verify": "已核",
                                  "concurrence": "无竞合", "recharacterization_risk": "法院可能定性为承揽价款",
                                  "elements": [
                                      {"id": "P1-1", "name": "价款约定成立", "dispute": "有争议待证",
                                       "burden": "提出请求的一方", "direction": "请求方有利", "prospect": "存疑",
                                       "decisive": "是", "conf_law": "高", "conf_evid": "低", "source": "合同第4条",
                                       "todo": "补交付凭证", "burden_conclusion": "该要件真伪不明时不利后果由提出请求的一方承担",
                                       "claim": "已成立", "response": "对方否认金额", "response_class": "否认",
                                       "response_burden": "claim", "counter": "书面合同优先", "second": "—",
                                       "second_class": "—", "st_plaintiff": "合同原件已提交", "st_defendant": "口头否认",
                                       "st_replik": "书面优先", "st_duplik": "—", "gap": "无", "self_defeat": "无",
                                       "triage": "真争点", "issue_kind": "事实争点", "evidence": "合同",
                                       "court_standard": "合同成立与价款认定标准",
                                       "class_reason": "一问：否认要件事实本身；二问：未引入新事实；三问：举证责任仍在请求方"}]}]},
                {"label": "质量反诉", "track": "反诉", "claim_ref": "", "partyId": "p-def", "claim_bases": []},
                {"label": "合同效力确认", "track": "本诉", "claim_ref": "C2", "method": "法律关系分析法", "claim_bases": []},
            ],
        }
    def mutate(base_, fn):
        import copy as _copy
        data = _copy.deepcopy(base_)
        fn(data)
        return data
    checks = []
    def expect(name, data, codes):
        result = check(data)
        hit = sorted(set(result.errs) & set(codes))
        ok = bool(hit) == bool(codes) and (not codes or hit == sorted(set(codes)))
        # 单改坏样例只要求点名编号出现（伴随编号如实列出）；好样例要求零错。
        ok = (sorted(set(result.errs)) == sorted(set(codes))) if codes else (not result.errs)
        checks.append((name, ok, sorted(set(result.errs)), sorted(set(codes))))
    expect("好样例全绿", base(), [])
    expect("J1 表外诉请类型具名拒绝", mutate(base(), lambda d: d["claims"][0].__setitem__("type", "返还青春损失费")), ["J1"])
    expect("J2 必填项缺「金额或数量」全列", mutate(base(), lambda d: d["claims"][0]["fields"].__setitem__("金额或数量", "")), ["J2"])
    expect("J3b 明细与主张额不符且无调整项", mutate(base(), lambda d: (
        d["claims"][0]["breakdown"].append({"item": "利息", "amount_cents": "200", "basis": "口头约定"}),)), ["J3b"])
    expect("J4 claim_ref 指向不存在的诉请", mutate(base(), lambda d: d["parts"][0].__setitem__("claim_ref", "C9")), ["J4"])
    expect("K1 表外抗辩归类具名拒绝", mutate(base(), lambda d: d["parts"][0]["claim_bases"][0]["elements"][0].__setitem__("response_class", "情有可原")), ["K1"])
    expect("K5 空/unknown 负担不得默认 defend", mutate(base(), lambda d: (
        d["parts"][0]["claim_bases"][0]["elements"][0].__setitem__("response_class", "权利消灭"),
        d["parts"][0]["claim_bases"][0]["elements"][0].__setitem__("response_burden", ""))), ["K2", "K5"])
    expect("E1 确认之诉缺边界具名报出", mutate(base(), lambda d: d["claims"][1].pop("boundary")), ["E1"])
    expect("M2 L1 决定性要件须证据置信低并列待补", mutate(base(), lambda d: (
        d["scope"].__setitem__("maturity", "L1"),
        d["parts"][0]["claim_bases"][0]["elements"][0].__setitem__("conf_evid", "高"))), ["M2"])
    # U0031：转账年份/日期成分不计数入金额（年份跳过、后文真金额照取、非金额不称元）
    year_checks = [
        ("2023年12月转账", None),
        ("2024年1月转账后尚欠5000元", 500000),
        ("5万元", 5000000),
        ("3台设备", None),
        ("拖欠货款10元", 1000),
    ]
    for text, want in year_checks:
        got = _amount_cents(text)
        checks.append((f"_amount_cents({text!r})=={want}", got == want, got, want))
    print("  check_claims --selftest（J/K 封闭表六改坏样例 + 转账年份不计金额）")
    bad = 0
    for name, ok, got, want in checks:
        print(("  OK  " if ok else "  FAIL") + f"  {name}" + ("" if ok else f"（实得 {got}，期望 {want}）"))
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
    D=json.load(open(sys.argv[1],encoding="utf-8-sig"))
    r=check(D)
    print()
    print("  全部通过" if not r.errs else f"  未通过：{sorted(set(r.errs))}")
    sys.exit(1 if r.errs else 0)

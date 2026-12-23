#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""模型产出的事实行校验器。零第三方依赖。
黄金律：模型读懂意思，代码算和验。这里只做验，一条不成立即拒绝出表。
判据编号对应 references/extraction.md 的 A/B/C/D/E/I 六组。
A1155 修复（P07-W03）：B3 缺 sources 不再跳过（具名报缺失，不冒充已核）；
D 日历改 stdlib 真日历规则（非法闰日/大小月拦下，非 regex 形状）；I 完备性对
实际选材页账与 reconcile 数字（unreadable 自填 0 但页账缺失具名拒）；A 重复
FID 检查补上；证据编号只报登记状态不定证据种类（不据编号推「有书证」）。
--selftest：内置六组改坏样例（改数字/换顺序/无 sources/重复 FID/非法闰日/
页账缺失），逐一验证具名拦截后退出。零第三方依赖不变。
"""
import json, re, sys
from datetime import date as _date
from pathlib import Path
from collections import defaultdict

REF = Path(__file__).resolve().parent.parent / "references"
VERBS = json.loads((REF/"verbs.json").read_text("utf-8"))["verbs"]
BAN   = json.loads((REF/"ban.json").read_text("utf-8"))["words"]
VERBS_BY_LEN = sorted(VERBS, key=len, reverse=True)

PUNCT = set("，。、；：？！（）《》〈〉【】…—·,.;:?!()<>[]-– \t\n\u3000"
            "\u201c\u201d\u2018\u2019\"'")
def strip_p(s): return "".join(c for c in s if c not in PUNCT)

def is_subsequence(needle, hay):
    """B3：主要内容去标点后必须是源文本去标点后的子序列。"""
    it = iter(hay)
    return all(c in it for c in needle)

def valid_calendar_day(s):
    """D：stdlib 真日历校验（含闰年与大小月；非法如 02-30、02-29 非闰年→False）。"""
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s or "")
    if not m:
        return False
    y, mo, d = (int(x) for x in m.groups())
    try:
        _date(y, mo, d)
    except ValueError:
        return False
    return True

class Report:
    def __init__(self): self.errs=[]
    def bad(self, code, fid, msg): self.errs.append((code, fid, msg))
    def dump(self):
        if not self.errs:
            print("  全部通过"); return 0
        for c,f,m in self.errs: print(f"  FAIL {c}  {f}  {m}")
        print(f"\n  共 {len(self.errs)} 处不合规，拒绝出表")
        return 1

def check(cf, sources=None):
    R=Report(); F=cf.get("facts") or []
    materials=cf.get("materials") or []
    mids={m["mid"] for m in materials}
    pids={p["pid"] for p in (cf.get("parties") or [])}
    fids=[f["fid"] for f in F]

    # A 组：重复 FID（A1155 补上）+ 切分/引用完整性
    seen=set()
    for f in F:
        if f["fid"] in seen:
            R.bad("A0",f["fid"],f"事实编号重复：{f['fid']}")
        seen.add(f["fid"])
    for f in F:
        fid=f["fid"]
        if not re.fullmatch(r"F\d+", fid or ""):
            R.bad("A0",fid,f"FID 形状不符（^F\\d+，高水号>999 允许）：{fid!r}")
        if not f.get("locator"): R.bad("A2",fid,"缺少页码或段落定位")
        if f.get("mid") not in mids: R.bad("C5",fid,f"材料编号不存在：{f.get('mid')}")
        if not set(f.get("parties") or [])<=pids: R.bad("A1",fid,"引用了主体表外的主体")
        if not set(f.get("relations") or [])<=set(fids): R.bad("E3",fid,"关联指向不存在的事实")

    for f in F:
        fid=f["fid"]; t=f.get("item","")
        # C 事项标题
        if not next((x for x in VERBS_BY_LEN if t.startswith(x)), None):
            R.bad("C2",fid,f"动词不在封闭表内：{t}（补 verbs.json，不得自行造词）")
        if len(t)>15: R.bad("C3",fid,f"标题 {len(t)} 字，超过 15 字：{t}")
        hit=[w for w in BAN if w in t]
        if hit: R.bad("C4",fid,f"标题含定性词 {hit}：{t}")
        if t.count("《")!=t.count("》"): R.bad("C5",fid,f"书名号不配对：{t}")
        # B 主要内容
        c=f.get("content","")
        if not c: R.bad("B1",fid,"主要内容为空")
        if f.get("mid") in mids:
            src=sources.get(f.get("mid")) if isinstance(sources,dict) else None
            # A1155：缺 sources 不再静默跳过——有材料无源文本即具名报缺失（不冒充已核）。
            if src is None:
                R.bad("B3",fid,f"材料 {f.get('mid')} 未提供源文本，无法核验主要内容（待补源后重验）")
            elif not is_subsequence(strip_p(c), strip_p(src)):
                R.bad("B3",fid,"主要内容不是源文本的子序列（疑似改写或概括）")
        # D 日期（A1155：stdlib 真日历，非仅 regex 形状）
        dc=f.get("date_certainty")
        if dc not in ("exact","month","year","range"):
            R.bad("D2",fid,f"日期精度缺失或非四档之一：{dc}")
        else:
            d=f.get("date","")
            pat={"exact":r"^\d{4}-\d{2}-\d{2}$","month":r"^\d{4}-\d{2}$",
                 "year":r"^\d{4}$","range":r"^\d{4}-\d{2}-\d{2}/\d{4}-\d{2}-\d{2}$"}[dc]
            if not re.fullmatch(pat,d or ""):
                R.bad("D1",fid,f"日期写法与精度不符：{dc} 档应形如 {pat}，实为 {d!r}")
            elif dc=="exact" and not valid_calendar_day(d):
                R.bad("D3",fid,f"非真实日历日（含非法闰日/大小月错位）：{d!r}")
            elif dc=="range":
                a,_,b=(d or "").partition("/")
                if not valid_calendar_day(a) or not valid_calendar_day(b):
                    R.bad("D3",fid,f"区间端点非真实日历日：{d!r}")
                elif a>b:
                    R.bad("D3",fid,f"区间起点晚于终点：{d!r}")
        # 图像来源：medium 必须与材料一致，且必须能在产物上标明
        med=f.get("medium")
        mm=next((m for m in materials if m["mid"]==f.get("mid")),None)
        if med not in (None,"text","image"):
            R.bad("I1",fid,f"medium 非法：{med}")
        if mm and med and mm.get("medium") in ("image","transcript") and med!="image":
            R.bad("I1",fid,f"材料 {mm['mid']} 是读图来源，事实的 medium 应为 image，实为 {med}")
        if not isinstance(f.get("new_evidence",False),bool):
            R.bad("E5",fid,f"new_evidence 必须是布尔值，实为 {f.get('new_evidence')!r}")
        # E 模型不作判断
        if f.get("iid") not in (None,""):
            R.bad("E2",fid,"争点归属须留空，由律师在母表内填写")
        for k in ("bold","emphasis","favourable","stance"):
            if f.get(k) not in (None,"",False):
                R.bad("E1",fid,f"模型不得填写判断字段：{k}")
        # A1155：证据编号只报登记状态，不定证据种类。状态缺失/非法值仍拦
        #（照录义务），但不再由「有无编号」机械推「有书证/仅当事人陈述」并据此拒绝。
        if f.get("evidence_status") not in ("有书证","仅当事人陈述"):
            R.bad("E4",fid,f"证据登记状态缺失或非法（只登记编号/媒介/核验状态，不推书证种类）：{f.get('evidence_status')!r}")

    # A2 同一份证据切成多条时，各条须共用同一材料编号（mid 是册子级，evidence_no 是证据级）
    by=defaultdict(set)
    for f in F:
        if f.get("evidence_no"): by[f["evidence_no"]].add(f.get("mid"))
    for no,ms in by.items():
        if len(ms)>1: R.bad("A2",no,f"同一证据编号跨了多本材料：{sorted(ms)}")
    # E4 仅当事人陈述者必须进不确定清单（照录口径下的完备性：登记为无编号状态的事实留痕）
    un={u["fid"] for u in (cf.get("uncertainties") or [])}
    for f in F:
        if f.get("evidence_status")=="仅当事人陈述" and f["fid"] not in un:
            R.bad("E4",f["fid"],"仅当事人陈述的事实未列入不确定清单")
    # 这里一度加过一条 E6：同一句 why 重复出现即判为套话。
    # 示例数据当场证伪——两次交付设备都缺交付单据，两条事实写同一句说明是正当的。
    # 重复不等于套话，判据不成立，撤回。真正的套话问题由「证据编号那一类不出注」解决。
    _completeness(cf, materials, R)
    return R

def _completeness(cf, materials, R):
    """I 组完备性（A1155）：对实际选材页账与 reconcile 数字。rec=reconcile。"""
    rec=cf.get("reconcile")
    declared=sum(m["pages"] for m in materials if isinstance(m.get("pages"),int))
    if not isinstance(rec,dict):
        R.bad("I2","","完备性对账（reconcile）缺失，无法核对页账")
        return
    pd_=rec.get("pages_declared")
    if not isinstance(pd_,int):
        R.bad("I2","",f"pages_declared 缺失或非整数：{pd_!r}")
    elif pd_!=declared:
        R.bad("I2","",f"pages_declared({pd_}) 与实际选材页合计({declared})不一致，页账不平")
    pr,un=rec.get("pages_read"),rec.get("unreadable")
    if not isinstance(pr,int) or not isinstance(un,int):
        R.bad("I2","",f"pages_read/unreadable 缺失或非整数：{pr!r}/{un!r}")
    else:
        if pd_ is not None and pr+un!=pd_:
            R.bad("I2","",f"页账不平：read({pr}) + unreadable({un}) ≠ declared({pd_})")
        if un==0 and pd_ is not None and pr<pd_:
            R.bad("I3","","unreadable 自填 0 但页账缺失（read<declared）：不冒充全案已读")
    if not (rec.get("external_anchor") or "").strip():
        R.bad("I2","","外部锚缺失：完备性对账必须有案外把手")

# ── --selftest：六组改坏样例（A1155 验收：逐组真实改坏给具体差异并拒绝出表） ──

def _base_casefile():
    source="合同约定合同金额为人民币50000.00元，大写伍万元整；2024年3月1日前交付。"
    return {
        "schema":"juscite-viz-casefile/1",
        "case":{"cid":"C01","title":"自测案","program":"一审"},
        "materials":[{"mid":"M01","name":"合同.pdf","medium":"text","pages":1}],
        "reconcile":{"pages_declared":1,"pages_read":1,"unreadable":0,"external_anchor":"selftest"},
        "parties":[{"pid":"P1","name":"甲方","roles_verbatim":["买方"]}],
        "facts":[{
            "fid":"F001","date":"2024-03-01","date_certainty":"exact",
            "item":"订立合同","content":"合同约定合同金额为人民币50000.00元，大写伍万元整；2024年3月1日前交付。",
            "parties":["P1"],"mid":"M01","locator":"第1页","evidence_no":None,"iid":None,
            "relations":[],"evidence_status":"仅当事人陈述","new_evidence":False,"medium":"text",
        }],
        "uncertainties":[{"fid":"F001","what":"未见书证","why":"材料上无对应编号书证"}],
        "arithmetic_notes":[],
    }, {"M01": source}

def _expect_fail(name, cf, sources, needle):
    r=check(cf, dict(sources) if sources else sources)
    msgs=" | ".join(m for _,_,m in r.errs)
    codes=[c for c,_,_ in r.errs]
    ok = r.errs and needle in msgs
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {len(r.errs)} 项拦截" + (f"，含「{needle}」" if ok else f"，实际={codes}"))
    return ok

def selftest():
    cf0, src0 = _base_casefile()
    ok=True
    # ① B 改一个数字（50000→60000）：子序列断裂具名拦截
    cf=json.loads(json.dumps(cf0,ensure_ascii=False)); cf["facts"][0]["content"]=cf["facts"][0]["content"].replace("50000.00","60000.00")
    ok&=_expect_fail("改原数字", cf, src0, "子序列")
    # ② B 换顺序：改写/概括同样拦
    cf=json.loads(json.dumps(cf0,ensure_ascii=False)); cf["facts"][0]["content"]="2024年3月1日前交付；合同约定合同金额为人民币50000.00元。"
    ok&=_expect_fail("换顺序", cf, src0, "子序列")
    # ③ B 无 sources：不再跳过，具名报缺失
    ok&=_expect_fail("无 sources", json.loads(json.dumps(cf0,ensure_ascii=False)), None, "未提供源文本")
    # ④ A 重复 FID
    cf=json.loads(json.dumps(cf0,ensure_ascii=False)); cf["facts"].append(dict(cf["facts"][0]))
    ok&=_expect_fail("重复 FID", cf, src0, "事实编号重复")
    # ⑤ D 非法闰日（2023-02-29）
    cf=json.loads(json.dumps(cf0,ensure_ascii=False)); cf["facts"][0]["date"]="2023-02-29"
    ok&=_expect_fail("非法闰日", cf, src0, "非法闰日")
    # ⑥ I 页账缺失（unreadable 自填 0 但 read<declared）
    cf=json.loads(json.dumps(cf0,ensure_ascii=False))
    cf["materials"][0]["pages"]=3
    cf["reconcile"]["pages_declared"]=1  # declared 与实际选材页合计不一致
    ok&=_expect_fail("页账缺失", cf, src0, "页账")
    cf=json.loads(json.dumps(cf0,ensure_ascii=False))
    cf["reconcile"]["pages_read"]=0
    ok&=_expect_fail("unreadable 自填0但未读", cf, src0, "不冒充全案已读")
    # 全好样例必须通过（防判据过严误伤）
    r=check(json.loads(json.dumps(cf0,ensure_ascii=False)), dict(src0))
    good = not r.errs
    print(f"  [{'PASS' if good else 'FAIL'}] 全好样例出表（{len(r.errs)} 项误拦）")
    if not good:
        for c,f,m in r.errs: print(f"    误拦 {c} {f} {m}")
    ok&=good
    print("selftest " + ("PASS" if ok else "FAIL"))
    return 0 if ok else 1

if __name__=="__main__":
    if {"-h", "--help"} & set(__import__("sys").argv[1:]):   # 只打印用法、什么都不做（原来会把 --help 当成文件名）
        getattr(__import__("sys").stdout, "reconfigure", lambda **k: None)(encoding="utf-8")
        print((__doc__ or "").strip() or "用法见本模块的 SKILL.md")
        raise SystemExit(0)
    if "--selftest" in sys.argv[1:]:
        for _stream in (sys.stdout, sys.stderr):
            try:
                _stream.reconfigure(encoding="utf-8")
            except Exception:
                pass
        raise SystemExit(selftest())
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
    cf=json.load(open(sys.argv[1],encoding="utf-8-sig"))
    src=json.load(open(sys.argv[2],encoding="utf-8-sig")) if len(sys.argv)>2 else None
    print(f"校验 {sys.argv[1]}（{len(cf.get('facts') or [])} 条事实）")
    sys.exit(check(cf,src).dump())

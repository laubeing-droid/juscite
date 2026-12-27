#!/usr/bin/env python3
"""lawd-civlit-preparation 庭前准备编排器完整性门禁（防缺漏 + 防假通过）。

按内容级判据（文件类型 + 产物标记 + 实质字数 + 必备小节）核验 4 份子产物：
evidence-analysis / dispute-focus / questioning / judge-simulation。
模式：--mode full | single（配 --skill）；来源：--dir | --files。
退出码：0=通过；1=拦截；2=输入错误。
"""

from __future__ import annotations

import argparse
import sys
import unicodedata
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import TEXT_SUFFIXES
from _common.validator_common import InputError, load_text_or_docx_xml

DEFAULT_MIN_CHARS = 300
TITLE_ZONE_LINES = 12
HEADING_MAX_LEN = 60
DOCX_SUFFIXES = {".docx"}
ALLOWED_SUFFIXES = TEXT_SUFFIXES | DOCX_SUFFIXES

EXCLUDE_NAME_PATTERNS = (
    "template", "knowledge-base", "knowledge_base", "example", "sample",
    "checklist", "guide", "standard", "readme", "changelog", "skill.md",
    "知识库", "模板", "示例", "样例", "规范", "指引",
)
EXCLUDE_TITLE_PATTERNS = (
    "模板", "template", "示例", "样例", "example", "知识库", "格式规范",
    "输出格式", "填写说明", "checklist",
)

SUBSKILLS: Tuple[Dict[str, object], ...] = (
    {
        "id": "evidence-analysis",
        "label": "证据分析",
        "source": "lawd-civil-evidence-enhanced 模式A",
        "title_markers": ("证据专项分析报告", "证据专项分析", "综合证据分析报告", "证据分析报告", "证据分析子报告"),
        "sections": (
            ("证明责任/举证责任分配", ("证明责任", "举证责任")),
            ("证据审查/证据链分析", ("证据链", "证据审查", "三性审查", "证据三性")),
            ("对方证据质证意见", ("质证",)),
            ("举证策略/庭审证据应对", ("举证策略", "庭审证据应对", "举证方案", "证据缺漏", "补强")),
        ),
        "min_sections": 3,
        "filename_keywords": (
            "sub-evidence-analysis", "evidence-analysis", "evidence_analysis",
            "证据分析", "证据专项", "证据清单", "证据报告", "质证", "举证",
            "lawd-civil-evidence-enhanced", "lawd-civlit-evidence",
        ),
    },
    {
        "id": "dispute-focus",
        "label": "争议焦点分析",
        "source": "lawd-complaint-analyzer 模式B",
        "title_markers": ("争议焦点专业分析报告", "争议焦点专业分析", "争议焦点分析报告", "争议焦点分析子报告"),
        "sections": (
            ("争议焦点体系/焦点清单", ("争议焦点体系", "焦点体系", "焦点清单", "核心焦点")),
            ("各焦点深度分析", ("深度分析", "焦点1", "焦点一", "焦点 1")),
            ("焦点攻防路线/应对预案", ("攻防", "应对路线", "应对预案", "攻防路线")),
            ("法庭辩论推演", ("辩论推演", "法庭辩论", "辩论")),
        ),
        "min_sections": 3,
        "filename_keywords": (
            "sub-dispute-focus", "dispute-focus", "dispute_focus", "争议焦点", "争点",
            "lawd-complaint-analyzer", "complaint-analyzer", "lawd-civlit-dispute-focus",
        ),
    },
    {
        "id": "questioning",
        "label": "庭审发问策略",
        "source": "lawd-civlit-preparation 内部模式B",
        "title_markers": ("庭审发问策略报告", "庭审发问策略", "发问策略报告", "发问策略子报告"),
        "sections": (
            ("向对方发问设计", ("向对方发问", "发问设计", "发问提纲")),
            ("法官/仲裁员发问预判", ("法官发问", "仲裁员发问", "发问预判")),
            ("对方策略预判", ("对方策略预判", "对方策略", "对方预判")),
            ("应答准备与风险防控", ("应答准备", "风险防控", "应答口径")),
        ),
        "min_sections": 3,
        "filename_keywords": (
            "sub-questioning", "questioning", "庭审发问", "发问策略", "发问提纲",
            "发问设计", "courtroom-questioning", "lawd-civlit-courtroom-questioning",
        ),
    },
    {
        "id": "judge-simulation",
        "label": "模拟裁判报告",
        "source": "lawd-civlit-judge-simulation",
        "title_markers": ("模拟裁判报告", "模拟裁判子报告", "裁判预判报告", "模拟裁判分析"),
        "sections": (
            ("事实法庭认定模拟", ("法庭认定", "事实认定", "认定模拟")),
            ("争议焦点法庭归纳", ("焦点法庭归纳", "争议焦点归纳", "法庭归纳", "争议焦点")),
            ("模拟裁判文书/结果预判", ("模拟裁判文书", "裁判结果预判", "裁判文书", "判决预测")),
            ("弱点识别与补强建议", ("弱点识别", "补强建议", "弱点")),
        ),
        "min_sections": 3,
        "filename_keywords": (
            "sub-judge-simulation", "judge-simulation", "judge_simulation",
            "模拟裁判", "裁判预判", "法官视角", "lawd-civlit-judge-simulation",
        ),
    },
)

ALIASES = {
    "evidence": "evidence-analysis",
    "lawd-civlit-evidence": "evidence-analysis",
    "lawd-civil-evidence-enhanced": "evidence-analysis",
    "lawd-civlit-dispute-focus": "dispute-focus",
    "lawd-complaint-analyzer": "dispute-focus",
    "courtroom-questioning": "questioning",
    "lawd-civlit-courtroom-questioning": "questioning",
    "lawd-civlit-judge-simulation": "judge-simulation",
}
SKILL_BY_ID = {s["id"]: s for s in SUBSKILLS}
_REASON_PRIORITY = ("sections", "short", "no-marker", "unreadable", "unsupported", "excluded")
_REASON_TAG = {
    "sections": "缺必备小节", "short": "内容过短", "no-marker": "格式无法识别",
    "unreadable": "读取失败", "unsupported": "格式不支持", "excluded": "非产物文件",
}
_REASON_FIX = {
    "sections": "补齐缺失小节后重跑该子工作",
    "short": "该文件基本是空壳，请重跑子工作生成完整报告",
    "no-marker": "这看起来是原始输入材料或草稿，不是子产物；请重跑子工作并让报告首行带上产物标记",
    "unreadable": "文件损坏或编码异常，请重新落盘",
    "unsupported": "pdf/png 等原始材料不能当子产物，请落盘为 .md/.txt/.docx 报告",
    "excluded": "该文件是模板/知识库/示例，不是本次子产物",
}


def extract_text(path: Path) -> str:
    return load_text_or_docx_xml(path)


def substantive_length(text: str) -> int:
    return sum(
        1 for ch in text
        if not ch.isspace() and ch != "\ufffd"
        and unicodedata.category(ch) not in {"Cc", "Cf", "Cs", "Co", "Cn"}
    )


def heading_lines(text: str) -> List[str]:
    return [ln.strip() for ln in text.splitlines() if ln.strip() and len(ln.strip()) <= HEADING_MAX_LEN]


class Verdict:
    __slots__ = ("status", "title_hit", "detail", "missing")

    def __init__(self, status: str, title_hit: bool = False, detail: str = "", missing: Sequence[str] = ()) -> None:
        self.status = status
        self.title_hit = title_hit
        self.detail = detail
        self.missing = list(missing)


class FileInfo:
    """一份候选文件的完整分析结果。"""

    def __init__(self, path: Path, min_chars: int) -> None:
        self.path = path
        self.excluded_reason: Optional[str] = None
        self.text = ""
        self.length = 0
        self.read_error: Optional[str] = None
        self.verdicts: Dict[str, Verdict] = {}
        self._analyze(min_chars)

    def _analyze(self, min_chars: int) -> None:
        name, suffix = self.path.name.lower(), self.path.suffix.lower()
        if any(p in name for p in EXCLUDE_NAME_PATTERNS):
            self.excluded_reason = "模板/知识库/示例类文件，不作为子产物"
        if suffix not in ALLOWED_SUFFIXES:
            for s in SUBSKILLS:
                if self.filename_hits(s):
                    self.verdicts[str(s["id"])] = Verdict("unsupported", detail=f"扩展名 {suffix or '(无)'} 不是文本类，无法核验内容")
            return
        try:
            self.text = extract_text(self.path)
        except (InputError, OSError, zipfile.BadZipFile, KeyError, ValueError) as exc:
            self.read_error = f"{type(exc).__name__}: {exc}"
            for s in SUBSKILLS:
                if self.filename_hits(s):
                    self.verdicts[str(s["id"])] = Verdict("unreadable", detail=self.read_error)
            return

        self.length = substantive_length(self.text)
        headings = heading_lines(self.text)
        title_zone = headings[:TITLE_ZONE_LINES]
        if self.excluded_reason is None and any(p in ln.lower() for ln in title_zone for p in EXCLUDE_TITLE_PATTERNS):
            self.excluded_reason = "标题标明为模板/示例/知识库，不作为子产物"
        for s in SUBSKILLS:
            verdict = self._evaluate_skill(s, title_zone, headings, min_chars)
            if verdict is not None:
                self.verdicts[str(s["id"])] = verdict

    def _evaluate_skill(
        self, s: Dict[str, object], title_zone: Sequence[str], headings: Sequence[str], min_chars: int
    ) -> Optional[Verdict]:
        markers = tuple(s["title_markers"])  # type: ignore[arg-type]
        title_hit = any(m in ln for ln in title_zone for m in markers)
        anchor_hit = title_hit or any(m in ln for ln in headings for m in markers)
        if self.excluded_reason is not None:
            return Verdict("excluded", detail=self.excluded_reason) if (anchor_hit or self.filename_hits(s)) else None
        if not anchor_hit:
            if not self.filename_hits(s):
                return None
            extra = "" if self.length >= min_chars else f"，且实质内容仅 {self.length} 字"
            return Verdict("no-marker", detail=f"内容里找不到产物标记（应有标题含：{markers[0]}）{extra}")
        if self.length < min_chars:
            return Verdict("short", title_hit=title_hit, detail=f"实质内容仅 {self.length} 字（阈值 {min_chars} 字）")
        sections = s["sections"]  # type: ignore[assignment]
        missing = [label for label, alts in sections if not any(a in self.text for a in alts)]  # type: ignore[misc]
        present = len(sections) - len(missing)  # type: ignore[arg-type]
        if present < int(s["min_sections"]):  # type: ignore[arg-type]
            return Verdict(
                "sections", title_hit=title_hit,
                detail=f"必备小节仅命中 {present}/{len(sections)} 项（至少 {s['min_sections']} 项）",
                missing=missing,
            )
        return Verdict("ok", title_hit=title_hit, detail=f"实质内容 {self.length} 字，必备小节 {present}/{len(sections)} 项")

    def filename_hits(self, skill: Dict[str, object]) -> bool:
        name = self.path.name.lower()
        return any(str(k).lower() in name for k in skill["filename_keywords"])  # type: ignore[union-attr]


def gather_files(args: argparse.Namespace) -> List[Path]:
    if args.files:
        files = [Path(f) for f in args.files]
        if (missing := [str(f) for f in files if not f.exists()]):
            raise InputError("以下文件不存在：" + "、".join(missing))
        if (not_file := [str(f) for f in files if not f.is_file()]):
            raise InputError("以下路径不是文件：" + "、".join(not_file))
        return files
    return sorted(p for p in args.dir.rglob("*") if p.is_file() and not p.name.startswith("."))


def assign(infos: List[FileInfo], targets: Sequence[str]) -> Dict[str, FileInfo]:
    ok: Dict[str, List[FileInfo]] = {
        sid: [i for i in infos if (v := i.verdicts.get(sid)) is not None and v.status == "ok"]
        for sid in targets
    }
    assigned: Dict[str, FileInfo] = {}
    used: set = set()
    for sid in targets:
        cands = [i for i in ok[sid] if i.verdicts[sid].title_hit and i.path not in used]
        if cands:
            assigned[sid] = cands[0]
            used.add(cands[0].path)
    for sid in targets:
        if sid not in assigned and (cands := [i for i in ok[sid] if i.path not in used]):
            assigned[sid] = cands[0]
            used.add(cands[0].path)
    for sid in targets:
        if sid not in assigned and ok[sid]:
            assigned[sid] = ok[sid][0]
    return assigned


def failure_message(skill: Dict[str, object], infos: List[FileInfo]) -> str:
    sid = str(skill["id"])
    head = f"{skill['label']}（{sid} ← {skill['source']}）"
    candidates: Dict[str, List[FileInfo]] = {}
    for info in infos:
        if (v := info.verdicts.get(sid)) is not None and v.status != "ok":
            candidates.setdefault(v.status, []).append(info)
    for status in _REASON_PRIORITY:
        if not (hits := candidates.get(status)):
            continue
        parts = []
        for info in hits[:3]:
            v = info.verdicts[sid]
            note = v.detail + ("；缺：" + "、".join(v.missing) if v.missing else "")
            parts.append(f"{info.path}（{note}）")
        return f"[{_REASON_TAG[status]}] {head}：" + "；".join(parts) + f" → 处理：{_REASON_FIX[status]}"
    markers = "/".join(str(m) for m in list(skill["title_markers"])[:2])  # type: ignore[arg-type]
    return (
        f"[缺失] {head} 产物缺失：目录/列表内无任何候选文件"
        f" → 处理：重跑该子工作，落盘 .md 报告（推荐文件名 sub-{sid}.md，标题行需含「{markers}」）"
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="庭前准备编排器完整性门禁：按内容核验 4 份子产物是否真的做完",
        epilog=(
            "子产物名：" + "、".join(str(s["id"]) for s in SUBSKILLS)
            + "；single 模式亦接受别名 evidence 及已合并的旧技能名"
              "（lawd-civlit-evidence / lawd-civlit-dispute-focus /"
              " lawd-civlit-courtroom-questioning / lawd-civlit-judge-simulation）。"
              " 判据=内容级产物标记 + 实质字数 + 必备小节；文件名仅作辅助。"
        ),
    )
    parser.add_argument("--mode", required=True, choices=["full", "single"], help="full=检查全部 4 份产物；single=配合 --skill 只查 1 份")
    parser.add_argument("--dir", type=Path, help="产物目录（递归扫描）")
    parser.add_argument("--files", nargs="+", help="产物文件列表（显式给出，推荐）")
    parser.add_argument("--skill", choices=[str(s["id"]) for s in SUBSKILLS] + list(ALIASES), help="single 模式下要检查的子产物（含历史别名）")
    parser.add_argument("--min-chars", type=int, default=DEFAULT_MIN_CHARS, metavar="N", help=f"单份子产物的最小实质字符数（默认 {DEFAULT_MIN_CHARS}）")
    return parser


def _validate_args(args: argparse.Namespace) -> Optional[str]:
    if bool(args.dir) == bool(args.files):
        return "--dir 与 --files 必须且只能指定其一"
    if args.dir is not None and not args.dir.is_dir():
        return f"目录不存在：{args.dir}"
    if args.mode == "single" and not args.skill:
        return "single 模式必须指定 --skill"
    if args.mode == "full" and args.skill:
        return "full 模式不接受 --skill"
    if args.min_chars < 0:
        return "--min-chars 不能为负数"
    return None


def _print_summary(args: argparse.Namespace, file_count: int, checks: Sequence[str], errors: Sequence[str], target_count: int) -> int:
    print(f"== 庭前准备产物完整性门禁（mode={args.mode}，候选文件 {file_count} 个，最小实质字数 {args.min_chars}）：通过清单 ==")
    for item in checks:
        print(f"- {item}")
    if not checks:
        print("-（无）")
    if errors:
        print("== 拦截清单 ==", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        print(f"门禁不通过：共拦截 {len(errors)} 项", file=sys.stderr)
        return 1
    print(f"门禁通过：{target_count} 份子产物齐全，且内容级校验（产物标记 + 实质字数 + 必备小节）全部通过")
    return 0


def main() -> int:
    args = build_parser().parse_args()
    if (err := _validate_args(args)):
        print(f"输入错误：{err}", file=sys.stderr)
        return 2
    try:
        files = gather_files(args)
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2

    targets = [ALIASES.get(args.skill, args.skill)] if args.mode == "single" else [str(s["id"]) for s in SUBSKILLS]
    infos = [FileInfo(p, args.min_chars) for p in files]
    assigned = assign(infos, targets)
    counts: Dict[Path, int] = {}
    for sid in targets:
        if sid in assigned:
            counts[assigned[sid].path] = counts.get(assigned[sid].path, 0) + 1

    checks, errors = [], []
    for sid in targets:
        s = SKILL_BY_ID[sid]
        if sid in assigned:
            info = assigned[sid]
            merged = "（合并型产物，同时覆盖多个子技能）" if counts.get(info.path, 0) > 1 else ""
            checks.append(f"[齐备] {s['label']}（{sid} ← {s['source']}）→ {info.path}{merged}｜{info.verdicts[sid].detail}")
        else:
            errors.append(failure_message(s, infos))
    return _print_summary(args, len(files), checks, errors, len(targets))


if __name__ == "__main__":
    raise SystemExit(main())

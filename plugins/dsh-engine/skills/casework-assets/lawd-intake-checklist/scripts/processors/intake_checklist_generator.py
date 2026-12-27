"""
咨询信息采集清单生成器 v1.4
============================

来源技能: intake_checklist
用途: 根据法律问题类型生成定制化的信息采集清单
适用范围: 中国大陆法律服务场景（不含港澳台地区）

⚠️ 重要提示:
- 问题类型识别基于关键词匹配
- 清单内容仅供参考，需根据实际情况调整
- 复杂案件建议人工判断
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, TypedDict

_THIS_DIR = str(Path(__file__).resolve().parent)
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

from intake_templates_data import (  # noqa: E402
    CONTRACT_SUBTYPES,
    LEGAL_BASIS,
    MATERIAL_TEMPLATES,
    QUESTION_TEMPLATES,
    SPECIAL_DOMAIN_KEYWORDS,
    TYPE_COLLECTION_TIPS,
    TYPE_KEYWORDS,
    Importance,
    MaterialImportance,
    ProblemType,
)


class ChecklistInput(TypedDict, total=False):
    """清单生成输入"""
    problem_type: str
    brief_description: str
    detail_level: str
    focus_areas: List[str]
    client_type: str
    urgency: str


class QuestionItem(TypedDict):
    """问题项"""
    id: str
    category: str
    question: str
    importance: str
    order: int
    purpose: str
    follow_up: str
    depends_on: List[str]


class MaterialItem(TypedDict):
    """材料项"""
    id: str
    category: str
    material: str
    importance: str
    order: int
    purpose: str
    source_hint: str
    related_to: List[str]


class ChecklistOutput(TypedDict):
    """清单生成输出"""
    checklist_id: str
    problem_type: str
    problem_type_code: str
    contract_subtype: Optional[str]
    confidence: str
    generated_at: str
    jurisdiction: str
    questions: List[QuestionItem]
    materials: List[MaterialItem]
    collection_tips: List[str]
    upgrade_alert: List[str]
    legal_basis: List[str]
    disclaimer: str


def _keyword_scores(text: str) -> Dict[ProblemType, int]:
    """计算文本对各问题类型的关键词命中得分"""
    scores: Dict[ProblemType, int] = {}
    for pt, keywords in TYPE_KEYWORDS.items():
        score = sum(1 for kw in keywords if kw in text)
        if score > 0:
            scores[pt] = score
    return scores


def identify_problem_type(problem_type: str, description: str = "") -> tuple:
    """识别问题类型，返回 (问题类型枚举, 置信度: high/medium/low)。"""
    for pt in ProblemType:
        if problem_type == pt.value:
            return pt, "high"
    for pt in ProblemType:
        if pt.value in problem_type or problem_type in pt.value:
            return pt, "medium"
    if description:
        match_scores = _keyword_scores(problem_type + description)
        if match_scores:
            best_type = max(match_scores, key=match_scores.get)
            return best_type, ("high" if match_scores[best_type] >= 3 else "medium")
    return ProblemType.GENERAL, "low"


def identify_contract_subtype(text: str) -> Optional[str]:
    """识别合同子类（construction_engineering/sales/lease/service 或 None）。"""
    best_code, best_score = None, 0
    for code, sub in CONTRACT_SUBTYPES.items():
        score = sum(1 for kw in sub["keywords"] if kw in text)
        if score > best_score:
            best_code, best_score = code, score
    return best_code if best_score > 0 else None


def _build_questions(
    problem_type: ProblemType,
    subtype_info: Optional[Dict[str, Any]],
    detail_level: str,
) -> List[QuestionItem]:
    merged = list(QUESTION_TEMPLATES.get(problem_type, QUESTION_TEMPLATES[ProblemType.GENERAL]))
    if subtype_info:
        merged += subtype_info["questions"]
    kept = [
        (tidx, t) for tidx, t in enumerate(merged, 1)
        if not (detail_level == "standard" and t["importance"] == Importance.OPTIONAL)
    ]
    id_map = {tidx: f"Q{i + 1:03d}" for i, (tidx, _) in enumerate(kept)}
    return [
        {
            "id": f"Q{i:03d}",
            "category": t["category"],
            "question": t["question"],
            "importance": t["importance"].value,
            "order": i,
            "purpose": t["purpose"],
            "follow_up": t["follow_up"],
            "depends_on": [id_map[d] for d in t.get("depends_on", []) if d in id_map],
        }
        for i, (_, t) in enumerate(kept, 1)
    ]


def _build_materials(
    problem_type: ProblemType,
    subtype_info: Optional[Dict[str, Any]],
    detail_level: str,
) -> List[MaterialItem]:
    merged = list(MATERIAL_TEMPLATES.get(problem_type, MATERIAL_TEMPLATES[ProblemType.GENERAL]))
    if subtype_info:
        merged += subtype_info["materials"]
    kept = [
        (tidx, t) for tidx, t in enumerate(merged, 1)
        if not (detail_level == "standard" and t["importance"] == MaterialImportance.OPTIONAL)
    ]
    id_map = {tidx: f"M{i + 1:03d}" for i, (tidx, _) in enumerate(kept)}
    return [
        {
            "id": f"M{i:03d}",
            "category": t["category"],
            "material": t["material"],
            "importance": t["importance"].value,
            "order": i,
            "purpose": t["purpose"],
            "source_hint": t["source_hint"],
            "related_to": [id_map[r] for r in t.get("related_to", []) if r in id_map],
        }
        for i, (_, t) in enumerate(kept, 1)
    ]


def _build_collection_tips(
    problem_type: ProblemType, subtype_info: Optional[Dict[str, Any]]
) -> List[str]:
    tips = [
        "建议优先采集「必问」问题和「必备」材料",
        "采集过程中注意记录信息来源",
    ]
    if problem_type in TYPE_COLLECTION_TIPS:
        tips.append(TYPE_COLLECTION_TIPS[problem_type])
    if subtype_info:
        tips.extend(subtype_info["collection_tips"])
    return tips


def _detect_upgrade_alerts(
    problem_type: ProblemType,
    confidence: str,
    subtype_info: Optional[Dict[str, Any]],
    text_for_cross: str,
) -> List[str]:
    alerts: List[str] = []
    if confidence == "low":
        alerts.append("问题类型未能明确识别，已使用通用清单，建议律师根据经验制定个性化采集方案")
    cross_scores = _keyword_scores(text_for_cross)
    if len(cross_scores) >= 2:
        top2 = sorted(cross_scores.values(), reverse=True)[:2]
        if top2[0] >= 2 and top2[0] - top2[1] <= 1:
            alerts.append("案件涉及多类型交叉，建议律师综合判断")
    for domain, kws in SPECIAL_DOMAIN_KEYWORDS.items():
        if any(kw in text_for_cross for kw in kws):
            alerts.append(f"案件涉及{domain}领域，暂无专用采集模板，建议律师根据经验补充")
    if problem_type == ProblemType.CONTRACT_DISPUTE and not subtype_info:
        alerts.append("未识别到合同子类专用模板，已使用通用合同清单，建议律师根据合同类型补充子类专项问题")
    return alerts


def process(payload: ChecklistInput) -> ChecklistOutput:
    """咨询信息采集清单生成主处理器。"""
    problem_type_input = payload.get("problem_type", "")
    brief_description = payload.get("brief_description", "")
    detail_level = payload.get("detail_level", "standard")

    problem_type, confidence = identify_problem_type(problem_type_input, brief_description)
    subtype_info = None
    if problem_type == ProblemType.CONTRACT_DISPUTE:
        subtype_code = identify_contract_subtype(problem_type_input + " " + brief_description)
        if subtype_code:
            subtype_info = CONTRACT_SUBTYPES[subtype_code]

    legal_basis = list(LEGAL_BASIS.get(problem_type, []))
    if subtype_info:
        legal_basis.extend(subtype_info.get("legal_basis", []))

    now = datetime.now()
    return {
        "checklist_id": f"CL-{now.strftime('%Y%m%d')}-{now.strftime('%H%M%S')}",
        "problem_type": problem_type.value,
        "problem_type_code": problem_type.name.lower(),
        "contract_subtype": subtype_info["name"] if subtype_info else None,
        "confidence": confidence,
        "generated_at": now.isoformat(),
        "jurisdiction": "中国大陆",
        "questions": _build_questions(problem_type, subtype_info, detail_level),
        "materials": _build_materials(problem_type, subtype_info, detail_level),
        "collection_tips": _build_collection_tips(problem_type, subtype_info),
        "upgrade_alert": _detect_upgrade_alerts(
            problem_type, confidence, subtype_info, problem_type_input + brief_description
        ),
        "legal_basis": legal_basis,
        "disclaimer": "本清单仅供参考，具体案件需根据实际情况调整。",
    }


def _run_demos() -> None:
    demos = [
        ("测试用例1：劳动争议", {"problem_type": "劳动争议", "detail_level": "standard"}),
        ("测试用例2：婚姻家事", {"problem_type": "离婚", "brief_description": "结婚5年，有一个孩子，想离婚", "detail_level": "detailed"}),
        ("测试用例3：通用类型", {"problem_type": "其他", "detail_level": "standard"}),
        ("测试用例4：建设工程设计合同（子类模板）", {
            "problem_type": "建设工程合同纠纷",
            "brief_description": "建设工程设计合同纠纷，客户是设计方，被发包人拖欠设计费300万元",
            "detail_level": "detailed", "client_type": "enterprise", "urgency": "normal",
            "focus_areas": ["设计费追讨", "合同履行", "违约责任"],
        }),
    ]
    for title, payload in demos:
        print("=" * 60 + f"\n{title}\n" + "=" * 60)
        res = process(payload)
        sub = f"（子类: {res['contract_subtype']}）" if res["contract_subtype"] else ""
        print(f"问题类型: {res['problem_type']}{sub} | 置信度: {res['confidence']} | 问题: {len(res['questions'])} | 材料: {len(res['materials'])}")


def main() -> None:
    parser = argparse.ArgumentParser(description="咨询信息采集清单生成器 v1.4（直接运行执行内置演示用例）")
    parser.parse_args()
    _run_demos()


if __name__ == "__main__":
    main()

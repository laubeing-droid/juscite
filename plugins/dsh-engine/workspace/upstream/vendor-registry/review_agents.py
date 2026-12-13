"""Source-bound handoffs and deterministic cross-checks for review specialists.

These checks establish agreement with the frozen retrieval context, never
semantic entailment, independent corroboration, or a lawyer's approval.
"""
from __future__ import annotations

import hashlib
import json
from copy import deepcopy
from typing import Any, cast

GROUNDING_VERSION = "case-findings-v1"
REVIEW_VERSION = "specialist-review-v1"
MAX_HANDOFF_CHARS = 40_000


def source_reference(contexts: list[dict[str, Any]], index: int) -> dict[str, Any]:
    if type(index) is not int or not 1 <= index <= len(contexts):
        raise ValueError("specialist source index is outside the frozen context")
    item = contexts[index - 1]
    if any(type(item.get(key)) is not int or item[key] <= 0 for key in ("document_id", "page_no")):
        raise ValueError("specialist source requires a document and page identity")
    quote = item.get("quote")
    if not isinstance(quote, str) or not quote.strip():
        raise ValueError("specialist source requires a nonempty quote")
    snapshot = {"document_id": item["document_id"], "page_no": item["page_no"],
                "quote": quote, "text": item.get("text", quote)}
    if "page_text_sha256" in item:
        snapshot["page_text_sha256"] = item["page_text_sha256"]
    encoded = json.dumps(snapshot, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return {"source_index": index, "document_id": item["document_id"], "page_no": item["page_no"],
            "quote": quote, "context_sha256": hashlib.sha256(encoded).hexdigest()}


def validate_grounding(output: dict[str, Any], contexts: list[dict[str, Any]]) -> None:
    """Legacy checkpoints remain readable; new handoffs require exact bindings."""
    if "grounding_version" not in output:
        return
    if output["grounding_version"] != GROUNDING_VERSION:
        raise ValueError("unsupported specialist grounding version")

    def check(reference: Any) -> None:
        if not isinstance(reference, dict):
            raise ValueError("specialist citation must be an object")
        expected = source_reference(contexts, cast(int, reference.get("source_index")))
        if reference != expected:
            raise ValueError("specialist citation differs from the frozen source")

    for key in ("facts", "sources", "conflicts"):
        items = output.get(key, [])
        if not isinstance(items, list) or len(items) > 100:
            raise ValueError("specialist findings must be a bounded list")
        ids = set()
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("specialist finding must be an object")
            if key == "sources":
                check(item.get("citation"))
                continue
            identity = item.get("finding_id")
            if not isinstance(identity, str) or not identity or identity in ids:
                raise ValueError("specialist finding requires a unique identity")
            ids.add(identity)
            if item.get("review_status") != "needs_lawyer_review":
                raise ValueError("specialist findings cannot assert lawyer approval")
            if key == "facts":
                if item.get("kind") != "source_excerpt" or not isinstance(item.get("statement"), str) or not item["statement"].strip():
                    raise ValueError("fact finding must be a source excerpt")
                check(item.get("citation"))
            else:
                references = item.get("citations")
                if item.get("kind") != "candidate_conflict" or not isinstance(references, list) or len(references) != 2:
                    raise ValueError("candidate conflict requires two source references")
                for reference in references:
                    check(reference)
                if len({(ref["document_id"], ref["page_no"]) for ref in references}) != 2:
                    raise ValueError("candidate conflict requires different source pages")


def build_collaboration(
    contexts: list[dict[str, Any]], specialists: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    """Join complete findings, retaining disagreements and incomplete branches."""
    outputs = {name: deepcopy(specialists[name]) for name in sorted(specialists)}
    issues = []
    for name, output in outputs.items():
        validate_grounding(output, contexts)
        if output.get("status", "ok") != "ok":
            issues.append({"agent": name, "code": "specialist_needs_review"})
    for name, field in (("facts", "facts"), ("evidence", "sources")):
        output = outputs.get(name, {})
        if not output.get(field):
            issues.append({"agent": name, "code": "missing_findings"})
        elif output.get("grounding_version") != GROUNDING_VERSION:
            issues.append({"agent": name, "code": "legacy_unbound_findings"})

    evidence = outputs.get("evidence", {}).get("sources", [])
    source_checks = []
    for fact in outputs.get("facts", {}).get("facts", []):
        reference = fact.get("citation")
        # An old checkpoint must not gain a source binding by guessing one from
        # display strings such as "资料1".
        matches = [item for item in evidence if reference is not None and item.get("citation") == reference]
        matched = bool(matches)
        source_checks.append({
            "finding_id": fact.get("finding_id"), "citation": deepcopy(reference),
            "source_matched": matched,
            "evidence_types": sorted({str(item.get("type", "其他材料")) for item in matches}),
            "semantic_support": "not_checked", "independent_corroboration": "not_checked",
        })
        if not matched:
            issues.append({"agent": "evidence", "finding_id": fact.get("finding_id"), "code": "fact_source_not_matched"})
    review = {
        "schema_version": REVIEW_VERSION,
        "status": "needs_review" if issues else "ready_for_lawyer_review",
        "specialists": outputs, "source_checks": source_checks, "issues": issues,
        "semantic_entailment_checked": False, "amount_calculations_checked": False,
        "lawyer_review_required": True,
    }
    # Reject oversize handoffs explicitly rather than silently truncating a
    # conflicting branch or turning a partial report into a complete one.
    if len(json.dumps(review, ensure_ascii=False)) > MAX_HANDOFF_CHARS:
        raise ValueError("specialist handoff exceeds the review input bound")
    return review



import re
from dataclasses import dataclass, asdict
from typing import Callable

def concise(text: str, limit: int = 180) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[:limit]
    for marker in ("。", "；", ";", "！", "？"):
        pos = cut.rfind(marker)
        if pos > limit // 2:
            return cut[: pos + 1]
    return cut + "…"

@dataclass(frozen=True)
class PlanNode:
    name: str
    role: str
    depends_on: tuple[str, ...]
    objective: str
    input_scope: str = "case_context"
    output_schema: str = "specialist-v1"


@dataclass(frozen=True)
class SubAgentSpec:
    name: str
    role: str
    input_scope: str
    output_schema: str
    depends_on: tuple[str, ...]
    runner: Callable[[str, list[dict[str, Any]]], dict[str, Any]]


def validate_specialist_output(
    output: dict[str, Any], contexts: list[dict[str, Any]], *, schema: str = "specialist-v1"
) -> dict[str, Any]:
    """Validate specialist structure and bound source indexes to retrieval context."""
    if not isinstance(output, dict):
        raise ValueError("specialist output must be an object")
    normalized = dict(output)
    normalized.setdefault("schema_version", schema)
    normalized.setdefault("status", "ok")
    normalized.setdefault("summary", "")
    # ``candidate`` marks unverified lexical matches (discovery), which are never a
    # legal citation and must not be promoted to one downstream.
    if normalized["status"] not in {"ok", "candidate", "needs_review", "failed"}:
        raise ValueError("invalid specialist status")
    max_index = len(contexts)
    for key in ("facts", "sources", "conflicts", "gaps", "items"):
        values = normalized.get(key)
        if values is None:
            continue
        if not isinstance(values, list):
            raise ValueError(f"specialist field {key} must be a list")
        for item in values:
            if not isinstance(item, dict):
                raise ValueError(f"specialist field {key} contains a non-object")
            source_index = item.get("source_index", item.get("index"))
            if source_index is not None and (type(source_index) is not int or not 1 <= source_index <= max_index):
                raise ValueError(f"specialist source index out of bounds: {source_index}")
    validate_grounding(normalized, contexts)
    return normalized


def specialist_specs(coordinator: Any) -> dict[str, SubAgentSpec]:
    return {
        "facts": SubAgentSpec("facts", "事实 Agent", "retrieved_case_pages", "facts-v1", ("retrieve",), coordinator.fact_agent.run),
        "evidence": SubAgentSpec("evidence", "证据 Agent", "retrieved_case_pages", "evidence-v1", ("retrieve",), coordinator.evidence_agent.run),
        "contradiction": SubAgentSpec("contradiction", "矛盾 Agent", "retrieved_case_pages", "contradiction-v1", ("retrieve",), coordinator.contradiction_agent.run),
        "gap_detection": SubAgentSpec("gap_detection", "疏漏 Agent", "retrieved_pages_and_specialist_findings", "gap-v1", ("retrieve", "facts", "evidence"), coordinator.gap_detection_agent.run),
    }


def run_specialist(
    spec: SubAgentSpec, question: str, contexts: list[dict[str, Any]],
    upstream: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """One shared handoff path for native, LangGraph and framework adapters."""
    output = spec.runner(question, deepcopy(contexts))
    output = validate_specialist_output(output, contexts, schema=spec.output_schema)
    if spec.name == "gap_detection":
        inputs = {name: (upstream or {})[name] for name in ("facts", "evidence") if name in (upstream or {})}
        review = build_collaboration(contexts, inputs)
        output["upstream_review"] = {
            "schema_version": review["schema_version"], "status": review["status"],
            "source_checks": review["source_checks"], "issues": review["issues"],
        }
        if review["issues"]:
            output.setdefault("gaps", []).append({
                "type": "专家来源核对待补", "severity": "高",
                "description": "事实或证据专家结果缺失、未绑定来源或尚待复核，无法完成逐项来源对照。",
                "suggestion": "补齐相关专家结果并回看原文，不能将当前分析视为完整证据链。",
                "affected_evidence_ids": [],
            })
            distribution = output.get("severity_distribution")
            if distribution is not None:
                distribution["high"] = distribution.get("high", 0) + 1
            output["summary"] = f"识别 {len(output['gaps'])} 处证据疏漏或待补证事项"
    return output


class PlannerAgent:
    def build_plan(self, question: str) -> tuple[str, list[PlanNode]]:
        route = "多文档对比"
        nodes = [
            PlanNode("retrieve", "检索 Agent", (), "读取本案已选材料"),
            PlanNode("facts", "事实 Agent", ("retrieve",), "整理绑定原文出处的事实摘录", "retrieved_case_pages", "facts-v1"),
            PlanNode("evidence", "证据 Agent", ("retrieve",), "整理证据来源与材料类型，供逐项交叉核对", "retrieved_case_pages", "evidence-v1"),
        ]
        if route == "多文档对比" or any(term in question for term in ("口供", "陈述", "审批")):
            nodes.append(PlanNode("contradiction", "矛盾 Agent", ("retrieve",), "跨文件比对否认、确认与客观记录"))

        if any(term in question for term in ("法律", "法规", "构成要件", "规定", "法条")):
            nodes.append(PlanNode("statutory_conflict", "法条核验 Agent", ("retrieve",), "检索指定版本法条并提示证据与法条核验事项", "legal_corpus", "statutory-v1"))

        # 自动添加疏漏检测节点
        if any(term in question for term in ("疏漏", "完整性", "缺失", "遗漏", "缺少", "待补")):
            nodes.append(PlanNode("gap_detection", "疏漏 Agent", ("retrieve", "facts", "evidence"), "检测证据链疏漏与待补证事项"))

        nodes.extend(
            [
                PlanNode(
                    "critic",
                    "审校 Agent",
                    tuple(node.name for node in nodes if node.name != "retrieve"),
                    "交叉核对完整专家结果，保留分歧与待补事项并检查引用覆盖",
                ),
                PlanNode("memory", "记忆 Agent", ("critic",), "沉淀可语义召回的案件长期记忆"),
            ]
        )
        return route, nodes


class FactAgent:
    role = "事实 Agent"

    def run(self, question: str, contexts: list[dict[str, Any]]) -> dict[str, Any]:
        facts = []
        for index, item in enumerate(contexts[:5], 1):
            facts.append(
                {
                    "statement": concise(item["quote"], 180),
                    "source": f"资料{index}",
                    "document": item["name"],
                    "page": item["page_no"],
                    "finding_id": f"fact-{index}", "kind": "source_excerpt",
                    "review_status": "needs_lawyer_review",
                    "citation": source_reference(contexts, index),
                }
            )
        return {"summary": f"整理 {len(facts)} 条待律师复核的事实摘录", "facts": facts,
                "grounding_version": GROUNDING_VERSION}


class EvidenceAgent:
    role = "证据 Agent"

    def run(self, question: str, contexts: list[dict[str, Any]]) -> dict[str, Any]:
        type_weights = {"银行流水": 0.95, "电子数据": 0.88, "审计报告": 0.9, "询问笔录": 0.68}
        sources = []
        for index, item in enumerate(contexts, 1):
            sources.append(
                {
                    "source": f"资料{index}",
                    "type": item.get("doc_type", "其他材料"),
                    "independence": "客观记录" if item.get("doc_type") in {"银行流水", "电子数据", "审计报告"} else "言词/书面材料",
                    "initial_weight": type_weights.get(item.get("doc_type", ""), 0.62),
                    "citation": source_reference(contexts, index),
                }
            )
        objective = sum(1 for item in sources if item["independence"] == "客观记录")
        return {
            "summary": f"{len({p['document_id'] for p in contexts})} 份材料，{len(sources)} 处摘录（客观记录摘录 {objective} 处）",
            "sources": sources,
            "grounding_version": GROUNDING_VERSION,
            "warning": "权重仅用于检索排序解释，不替代律师对证据能力与证明力的判断。",
        }


class ContradictionAgent:
    role = "矛盾 Agent"
    NEGATIONS = ("不知道", "不清楚", "没有", "未参与", "没看到", "否认")
    ASSERTIONS = ("确认", "执行", "要求", "回复", "决定", "审批", "固定回报")

    def run(self, question: str, contexts: list[dict[str, Any]]) -> dict[str, Any]:
        denials = []
        assertions = []
        for index, item in enumerate(contexts, 1):
            text = item["quote"]
            if any(term in text for term in self.NEGATIONS):
                denials.append((index, item))
            if any(term in text for term in self.ASSERTIONS):
                assertions.append((index, item))
        conflicts: list[dict[str, Any]] = []
        for left_index, left in denials:
            for right_index, right in assertions:
                if left["document_id"] == right["document_id"] and left["page_no"] == right["page_no"]:
                    continue
                conflicts.append(
                    {
                        "denial": f"资料{left_index}：{concise(left['quote'], 130)}",
                        "counter": f"资料{right_index}：{concise(right['quote'], 130)}",
                        "verification": "核对形成时间、陈述主体、原始载体及上下文。",
                        "finding_id": f"conflict-{len(conflicts) + 1}", "kind": "candidate_conflict",
                        "review_status": "needs_lawyer_review",
                        "citations": [source_reference(contexts, left_index), source_reference(contexts, right_index)],
                    }
                )
                if len(conflicts) >= 3:
                    break
            if len(conflicts) >= 3:
                break
        return {
            "summary": f"识别 {len(conflicts)} 组关键词对照候选，需由律师回看原页确认",
            "conflicts": conflicts,
            "grounding_version": GROUNDING_VERSION,
        }


class GapDetectionAgent:
    """证据疏漏检测 Agent

    自动检测证据链中的疏漏、缺陷和待补证事项。
    """
    role = "疏漏 Agent"

    # 不同案件类型所需的证据类型
    EVIDENCE_REQUIREMENTS = {
        "金融犯罪": ["银行流水", "审计报告", "询问笔录", "电子数据"],
        "刑事": ["询问笔录", "物证", "书证"],
        "经济纠纷": ["合同", "银行流水", "书证"],
    }

    def __init__(self, case_id: int):
        self.case_id = case_id

    def run(self, question: str, contexts: list[dict[str, Any]]) -> dict[str, Any]:
        """
        检测证据链疏漏

        返回:
            {
                "summary": str,
                "gaps": list[dict],
                "severity_distribution": dict
            }
        """
        gaps = []

        # 1. 检测证据类型缺失
        gaps.extend(self._detect_missing_evidence_types(contexts))

        # 2. 检测时间线缺口
        gaps.extend(self._detect_timeline_gaps(contexts))

        # 3. 检测逻辑链断点
        gaps.extend(self._detect_logic_gaps(contexts))

        # 4. 检测单一来源证据
        gaps.extend(self._detect_single_source_evidence(contexts))

        # 5. 检测金额不匹配
        gaps.extend(self._detect_amount_mismatches(contexts))

        severity_dist = {
            "high": len([g for g in gaps if g["severity"] == "高"]),
            "medium": len([g for g in gaps if g["severity"] == "中"]),
            "low": len([g for g in gaps if g["severity"] == "低"]),
        }

        return {
            "summary": f"识别 {len(gaps)} 处证据疏漏或待补证事项",
            "gaps": gaps,
            "severity_distribution": severity_dist
        }

    def _detect_missing_evidence_types(self, contexts: list[dict]) -> list[dict]:
        """检测缺失的证据类型"""
        gaps: list[dict] = []

        # 统计现有证据类型
        present_types = set(item.get("doc_type", "其他材料") for item in contexts)

        # 只使用宿主在本案授权范围内读取的案型
        case_type = self.case_id
        required = self.EVIDENCE_REQUIREMENTS.get(case_type, [])
        missing = [t for t in required if t not in present_types]

        if missing:
            gaps.append({
                "type": "证据类型缺失",
                "severity": "高" if len(missing) >= 2 else "中",
                "description": f"缺少关键证据类型：{', '.join(missing)}",
                "suggestion": f"建议补充{', '.join(missing)}以支撑案件事实",
                "affected_evidence_ids": []
            })

        return gaps

    def _detect_timeline_gaps(self, contexts: list[dict]) -> list[dict]:
        """检测时间线缺口（超过30天空白期）"""
        gaps: list[dict] = []

        # 提取所有日期范围
        import re
        from datetime import datetime

        dates = []
        for item in contexts:
            date_range = item.get("date_range", "")
            if not date_range:
                continue

            match = re.search(r"(\d{4})-(\d{2})", date_range)
            if match:
                try:
                    date = datetime.strptime(match.group(), "%Y-%m")
                    dates.append(date)
                except ValueError:
                    continue

        if len(dates) < 2:
            return gaps

        dates.sort()

        # 检查相邻日期间隔
        for i in range(len(dates) - 1):
            delta_days = (dates[i + 1] - dates[i]).days
            if delta_days > 60:  # 超过60天认为是较大缺口
                gaps.append({
                    "type": "月份间隔待核",
                    "severity": "中",
                    "description": f"{dates[i].strftime('%Y-%m')} 至 {dates[i+1].strftime('%Y-%m')} 之间仅按月份提示，事件日期未知",
                    "suggestion": "核实该时间段是否有关键事件或证据遗漏",
                    "affected_evidence_ids": []
                })

        return gaps

    def _detect_logic_gaps(self, contexts: list[dict]) -> list[dict]:
        """检测逻辑链断点（当事人陈述缺少客观证据印证）"""
        gaps = []

        # 检查是否有否认陈述
        denials = [
            item for item in contexts
            if any(term in item.get("text", "") for term in ContradictionAgent.NEGATIONS)
        ]

        # 检查是否有客观证据
        objective_types = {"银行流水", "电子数据", "审计报告", "鉴定意见"}
        objective_evidence = [
            item for item in contexts
            if item.get("doc_type") in objective_types
        ]

        if denials and not objective_evidence:
            gaps.append({
                "type": "逻辑链断点",
                "severity": "高",
                "description": "存在当事人否认陈述，但缺少客观证据印证",
                "suggestion": "需补充银行流水、电子邮件、通话记录等客观记录",
                "affected_evidence_ids": []
            })

        return gaps

    def _detect_single_source_evidence(self, contexts: list[dict]) -> list[dict]:
        """检测单一来源证据（可能需要印证）"""
        gaps = []

        # 统计各类型证据的数量
        from collections import defaultdict
        type_counts: defaultdict[str, set] = defaultdict(set)
        for item in contexts:
            doc_type = item.get("doc_type", "其他材料")
            type_counts[doc_type].add(item["document_id"])

        # 关键证据类型只有一份时提示。顺序固定为元组：集合的迭代顺序随进程
        # 哈希种子变化，会让同一批冻结输入的专家发现与提示摘要不稳定。
        critical_types = ("询问笔录", "银行流水", "合同")
        for doc_type in critical_types:
            if doc_type in type_counts and len(type_counts[doc_type]) == 1:
                gaps.append({
                    "type": "单一来源",
                    "severity": "低",
                    "description": f"{doc_type}仅有一份，可能需要其他证据印证",
                    "suggestion": "核实是否有其他相关证据可补充",
                    "affected_evidence_ids": []
                })

        return gaps

    def _detect_amount_mismatches(self, contexts: list[dict]) -> list[dict]:
        """检测金额不匹配"""
        gaps = []

        import re

        # 提取所有金额
        amounts = []
        for item in contexts:
            text = item.get("text", "")
            # 匹配形如 "2,860万元" "28,600,000元" 的金额
            matches = re.findall(r"(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*万?\s*元", text)
            for match in matches:
                try:
                    value = float(match.replace(",", ""))
                    amounts.append({
                        "value": value,
                        "text": match,
                        "doc_type": item.get("doc_type"),
                        "source": item.get("name")
                    })
                except ValueError:
                    continue

        # 简单检查：如果笔录和流水中的金额差异较大
        if len(amounts) >= 2:
            transcript_amounts = [a for a in amounts if "笔录" in a.get("doc_type", "")]
            flow_amounts = [a for a in amounts if "流水" in a.get("doc_type", "")]

            if transcript_amounts and flow_amounts:
                # 检查是否有显著差异（示例逻辑，实际需要更精细）
                gaps.append({
                    "type": "金额核对",
                    "severity": "中",
                    "description": "笔录与银行流水中均提及金额，建议核对一致性",
                    "suggestion": "逐笔比对笔录陈述金额与银行流水实际金额",
                    "affected_evidence_ids": []
                })

        return gaps


class LawReviewCoordinator:
    # Job, retrieval and Critic are owned by the JS host.
    def __init__(self, case_type):
        self.planner_agent = PlannerAgent()
        self.fact_agent = FactAgent()
        self.evidence_agent = EvidenceAgent()
        self.contradiction_agent = ContradictionAgent()
        self.gap_detection_agent = GapDetectionAgent(case_type)

    def run(self, request):
        name, question = request["node"], request["question"]
        if name == "planner":
            _, plan = self.planner_agent.build_plan(question + " 陈述 完整性")
            return {"plan": [asdict(node) for node in plan if node.name != "memory"]}
        output = run_specialist(specialist_specs(self)[name], question,
                                request["contexts"], request.get("upstream"))
        output.update(status="needs_review", warning="规则启发待核，权重不代表证明力")
        return output

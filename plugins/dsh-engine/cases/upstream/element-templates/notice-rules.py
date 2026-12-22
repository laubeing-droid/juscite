"""法院送达短信编排纯规则与常量表（抽取自 element-templatesHybridSystem）。

来源仓库：element-templatesHybridSystem（MIT + 附加限制条款 · ADDITIONAL RESTRICTIONS，2026-11-29 起适用，见同目录 LICENSE.txt）
原路径：
  - backend/apps/automation/models/court_sms.py
  - backend/apps/automation/services/sms/court_sms_delivery_dedup.py
  - backend/apps/automation/services/sms/case_matcher.py
  - backend/apps/message_hub/services/inbox_sms_bridge.py
  - backend/apps/message_hub/services/transfer_notice.py

适配：仅保留纯函数与常量表，零 Django/ORM 依赖；多候选一律全量返回并附理由，不自动取最大 ID 或首个。
"""

from __future__ import annotations

import hashlib
import re
from typing import Any

# 10 态状态机（原 CourtSMSStatus）
COURT_SMS_STATUS: tuple[str, ...] = (
    "pending",
    "parsing",
    "downloading",
    "download_failed",
    "matching",
    "pending_manual",
    "renaming",
    "notifying",
    "completed",
    "failed",
)

# 幂等去重窗口（秒）
DUPLICATE_WINDOW_SECONDS = 600

# 收件箱桥接允许来源类型与附件白名单
BRIDGE_SOURCE_TYPES: frozenset[str] = frozenset({"court_inbox", "court_schedule", "imap", "manual_sms"})
ATTACHMENT_ALLOWED_EXTENSIONS: tuple[str, ...] = (".pdf", ".doc", ".docx", ".jpg", ".jpeg", ".png", ".bmp")
DELIVERY_EVENT_ID_MAX_LENGTH = 128


def normalize_case_number(raw: str) -> str:
    """案号归一化：移除全部空白并把全角括号转为半角括号。"""
    text = str(raw or "")
    text = re.sub(r"\s+", "", text)
    return text.replace("（", "(").replace("）", ")")


def bucket_index(received_ts_seconds: float) -> int:
    """把接收时间戳（秒）映射到 600 秒去重桶。"""
    return int(received_ts_seconds) // DUPLICATE_WINDOW_SECONDS


def hash_bucket_content(bucket: int, content: str) -> str:
    """sha256(bucket|content) 十六进制摘要（64 字符）。"""
    return hashlib.sha256(f"{bucket}|{content}".encode("utf-8")).hexdigest()


def build_delivery_event_key(content: str, received_ts_seconds: float) -> str:
    return hash_bucket_content(bucket_index(received_ts_seconds), content)


def build_lookup_keys(content: str, received_ts_seconds: float) -> list[str]:
    """返回当前桶 + 上一桶，覆盖跨 600 秒边界重复提交。"""
    bucket = bucket_index(received_ts_seconds)
    return [hash_bucket_content(bucket, content), hash_bucket_content(bucket - 1, content)]


def normalize_delivery_event_id(raw_id: str | None) -> str | None:
    """超长 message_id 改存 sha256 摘要，避免截断碰撞。"""
    val = str(raw_id or "").strip()
    if not val:
        return None
    if len(val) <= DELIVERY_EVENT_ID_MAX_LENGTH:
        return val
    digest = hashlib.sha256(val.encode("utf-8")).hexdigest()
    return f"sha256:{digest}"


def detect_case_type_from_number(case_number: str) -> str | None:
    """从案号提取案件类型：criminal / administrative / civil（破产另判）。"""
    if not case_number:
        return None
    if "刑" in case_number:
        return "criminal"
    if "行" in case_number:
        return "administrative"
    if "民" in case_number:
        return "civil"
    return None


def is_bankruptcy_case_number(case_number: str) -> bool:
    return bool(case_number and "破" in case_number)


def detect_case_stage_from_number(case_number: str) -> str | None:
    """从案号提取审级/阶段：enforcement / second_trial / first_trial。"""
    if not case_number:
        return None
    if "执" in case_number and "执保" not in case_number:
        return "enforcement"
    if "终" in case_number:
        return "second_trial"
    if "初" in case_number:
        return "first_trial"
    return None


def rank_case_candidates(
    case_numbers: list[str],
    party_names: list[str],
    cases: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """根据案号精确匹配 + 当事人双向匹配 + 审级/类型特征返回全部候选（不自动选最大 ID）。

    每条候选带 ``reasons`` 列表与 ``match_level``，由律师最终确认。
    """
    norm_nums = {normalize_case_number(n) for n in (case_numbers or []) if str(n or "").strip()}
    input_parties = {str(p or "").strip() for p in (party_names or []) if str(p or "").strip()}

    case_type = None
    case_stage = None
    bankruptcy = False
    for num in norm_nums:
        case_type = case_type or detect_case_type_from_number(num)
        case_stage = case_stage or detect_case_stage_from_number(num)
        bankruptcy = bankruptcy or is_bankruptcy_case_number(num)

    candidates: list[dict[str, Any]] = []
    for c in cases or []:
        cid = str(c.get("id") or "")
        cno = normalize_case_number(c.get("case_no") or c.get("caseNo") or "")
        c_parties = {str(p or "").strip() for p in (c.get("parties") or []) if str(p or "").strip()}
        c_status = str(c.get("status") or "active").lower()
        c_type = str(c.get("case_type") or c.get("caseType") or "")
        c_stage = str(c.get("stage") or c.get("current_stage") or "")
        c_name = str(c.get("name") or c.get("title") or "")

        reasons: list[str] = []
        score = 0

        if cno and cno in norm_nums:
            reasons.append("case_number_exact")
            score += 100
        if input_parties and c_parties:
            if c_parties.issubset(input_parties) and input_parties.issubset(c_parties):
                reasons.append("parties_exact_bidirectional")
                score += 60
            elif input_parties.intersection(c_parties):
                reasons.append("parties_partial_overlap")
                score += 30
        if bankruptcy and "破产" in c_name:
            reasons.append("bankruptcy_feature")
            score += 15
        if case_type and c_type and case_type == c_type:
            reasons.append(f"type_match:{case_type}")
            score += 10
        if case_stage and c_stage and case_stage == c_stage:
            reasons.append(f"stage_match:{case_stage}")
            score += 10

        if not reasons:
            continue

        if c_status == "closed":
            reasons.append("case_closed_requires_manual")

        candidates.append(
            {
                "case_id": cid,
                "title": c_name,
                "case_no": c.get("case_no") or c.get("caseNo") or "",
                "status": c_status,
                "stage": c_stage,
                "case_type": c_type,
                "score": score,
                "reasons": reasons,
                "auto_selectable": False,
            }
        )

    candidates.sort(key=lambda item: (-item["score"], item["case_id"]))
    return candidates

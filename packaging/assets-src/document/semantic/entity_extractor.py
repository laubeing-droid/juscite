"""
Legal Entity Extractor - 法律实体提取

从法律文档中自动提取关键实体（当事人/金额/期限/标的/日期/比例/地点），
支持规则匹配与可选 LLM 补充提取。
"""

from dataclasses import dataclass, field
import json
import re
from typing import Any, Dict, List, Optional

from ._patterns import CN_OR_DIGIT


@dataclass
class LegalEntity:
    """法律实体"""
    entity_id: str
    type: str  # party | amount | term | subject | date | ratio | location | other
    text: str
    normalized: str
    unit: str = ""
    confidence: float = 0.0
    source_chunk_id: str = ""
    position: Dict[str, Any] = field(default_factory=dict)
    attributes: Dict[str, Any] = field(default_factory=dict)


@dataclass
class _ChatMsg:
    role: str
    content: str


_PARTY_NOISE_PREFIXES = sorted((
    "：", ":", "；", ";", "，", ",",
    "起诉", "诉", "控告", "起诉至", "上诉至", "向", "对", "与", "和", "及", "同",
    "被", "将", "因", "就", "由", "自", "至", "在", "位于", "地处",
    "作为", "为", "系", "属于",
), key=len, reverse=True)

_LLM_PROMPT_TEMPLATE = (
    "请从以下法律文本中提取关键实体，严格按 JSON 格式输出：\n\n文本：\n```\n{excerpt}\n```\n\n"
    "提取类型：party（当事人）、amount（金额）、term（期限）、date（日期）、ratio（比例）、subject（标的）、location（地点）。\n"
    '输出格式：{{"entities": [{{"type": "party|amount|term|date|ratio|subject|location", "text": "原文", '
    '"normalized": "规范化值", "unit": "单位（如有）", "attributes": {{"key": "value"}}}}]}}\n'
)


class LegalEntityExtractor:
    """法律实体提取器"""

    AMOUNT_PATTERN = re.compile(
        r'(?:人民币|￥|¥|RMB|USD|\$|EUR|€)\s*([\d,\.]+)\s*(万元|亿元|元|万美元|欧元|万| thousand| million| billion)?'
    )
    AMOUNT_KEYWORDS = re.compile(r'(合同金额|总价款|报酬|费用|违约金|赔偿金|定金|预付款|尾款|标的额|律师费|诉讼费)')
    DATE_PATTERN = re.compile(
        r'(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?|(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(自|于|在)\s*(\d{4})\s*年\s*(\d{1,2})\s*月'
    )
    DATE_KEYWORDS = re.compile(r'(签署日期|签订日期|生效日期|到期日期|终止日期|履行期限|有效期|宽限期|起算日|届满日)')
    TERM_PATTERN = re.compile(r'(\d+)\s*(年|个月|月|日|天|个工作日|工作日|周|星期)')
    TERM_KEYWORDS = re.compile(r'(期限为|有效期为|履行期为|租赁期为|承包期为|保修期为|质保期为|合作期为)')
    RATIO_PATTERN = re.compile(rf'(\d+(?:\.\d+)?)\s*%|百分之({CN_OR_DIGIT})')
    RATIO_KEYWORDS = re.compile(r'(违约金比例|违约金为|违约金按|年利率|月利率|日利率|利率|股权比例|持股比例|出资比例)')
    PARTY_PATTERN = re.compile(
        r'(甲方|乙方|丙方|丁方|出卖人|买受人|出租人|承租人|委托人|受托人|发包人|承包人|'
        r'转让方|受让方|债权人|债务人|保证人|被保证人|抵押权人|抵押人|出质人|质权人|'
        r'寄售人|代销人|保险人|投保人|被保险人|受益人)'
    )
    COMPANY_PATTERN = re.compile(
        r'([^，。；、\n 起被将因就由于自至在对向和及同诉控告上诉位于地处作为系属于甲乙丙丁方之]{2,20}'
        r'(?:公司|集团|事务所|中心|研究院|学会|协会|委员会|有限责任公司|股份有限公司|合伙企业|工作室))'
    )
    LOCATION_PATTERN = re.compile(
        r'(北京市|上海市|广州市|深圳市|杭州市|南京市|成都市|武汉市|西安市|重庆市|'
        r'天津市|苏州市|长沙市|郑州市|东莞市|青岛市|宁波市|昆明市|厦门市|大连市|'
        r'沈阳市|济南市|哈尔滨市|长春市|石家庄市|太原市|合肥市|南昌市|福州市|'
        r'南宁市|贵阳市|兰州市|海口市|银川市|西宁市|拉萨市|乌鲁木齐市|呼和浩特市)'
    )
    COURT_PATTERN = re.compile(r'([一-鿿]+(?:人民法院|人民检察院|仲裁委员会|公证处))')

    def __init__(self, model_router: Optional[Any] = None):
        self.model_router = model_router

    def extract(self, text: str, chunk_id: str = "", use_llm: bool = True) -> List[LegalEntity]:
        entities: List[LegalEntity] = []
        for fn in (self._extract_amounts, self._extract_dates, self._extract_terms,
                   self._extract_ratios, self._extract_parties, self._extract_locations):
            entities.extend(fn(text, chunk_id))
        entities = self._deduplicate(entities)
        if use_llm and self.model_router and len(text) > 50:
            entities = self._merge_with_llm(entities, self._extract_by_llm(text, chunk_id))
        return entities

    @staticmethod
    def _context_label(text: str, pos: int, pattern: re.Pattern, default: str, window: int = 30) -> str:
        match = pattern.search(text[max(0, pos - window):pos])
        return match.group(1) if match else default

    def _extract_amounts(self, text: str, chunk_id: str) -> List[LegalEntity]:
        entities = []
        for m in self.AMOUNT_PATTERN.finditer(text):
            try:
                amount = float(m.group(1).replace(',', ''))
            except ValueError:
                continue
            unit = m.group(2) or "元"
            amount_type = self._context_label(text, m.start(), self.AMOUNT_KEYWORDS, "金额", window=20)
            entities.append(LegalEntity(
                f"e{len(entities):04d}", "amount", m.group(0), f"{amount}{unit}", unit, 0.9, chunk_id,
                {"start": m.start(), "end": m.end()}, {"amount_type": amount_type, "numeric_value": amount},
            ))
        return entities

    def _extract_dates(self, text: str, chunk_id: str) -> List[LegalEntity]:
        entities = []
        for m in self.DATE_PATTERN.finditer(text):
            g = m.groups()
            year, month, day = g[0] or g[3] or g[6], g[1] or g[4] or g[7], g[2] or g[5] or ""
            if not year:
                continue
            normalized = f"{year}年" + (f"{month}月" if month else "") + (f"{day}日" if day else "")
            date_type = self._context_label(text, m.start(), self.DATE_KEYWORDS, "日期")
            entities.append(LegalEntity(
                f"e{len(entities):04d}", "date", m.group(0), normalized, "", 0.85, chunk_id,
                {"start": m.start(), "end": m.end()}, {"date_type": date_type, "year": year, "month": month, "day": day},
            ))
        return entities

    def _extract_terms(self, text: str, chunk_id: str) -> List[LegalEntity]:
        entities = []
        for m in self.TERM_PATTERN.finditer(text):
            val, unit = m.group(1), m.group(2)
            raw_kw = self._context_label(text, m.start(), self.TERM_KEYWORDS, "")
            term_type = raw_kw.replace("为", "").replace("期", "期限") if raw_kw else "期限"
            entities.append(LegalEntity(
                f"e{len(entities):04d}", "term", m.group(0), f"{val}{unit}", unit, 0.85, chunk_id,
                {"start": m.start(), "end": m.end()}, {"term_type": term_type, "value": val, "unit": unit},
            ))
        return entities

    def _extract_ratios(self, text: str, chunk_id: str) -> List[LegalEntity]:
        entities = []
        for m in self.RATIO_PATTERN.finditer(text):
            val = m.group(1) or m.group(2)
            ratio_type = self._context_label(text, m.start(), self.RATIO_KEYWORDS, "比例")
            entities.append(LegalEntity(
                f"e{len(entities):04d}", "ratio", m.group(0), f"{val}%", "%", 0.9, chunk_id,
                {"start": m.start(), "end": m.end()}, {"ratio_type": ratio_type, "value": val},
            ))
        return entities

    def _extract_parties(self, text: str, chunk_id: str) -> List[LegalEntity]:
        entities = []
        for m in self.PARTY_PATTERN.finditer(text):
            role = m.group(1)
            name_match = re.search(r'[：:]\s*([^\n，。；]{2,20})', text[m.end():m.end() + 50])
            name = name_match.group(1).strip() if name_match else role
            if len(name) < 2 or "___" in name or "签字" in name or "盖章" in name:
                continue
            entities.append(LegalEntity(
                f"e{len(entities):04d}", "party", f"{role}：{name}" if name_match else m.group(0),
                name, "", 0.8, chunk_id,
                {"start": m.start(), "end": m.end() + (len(name_match.group(0)) if name_match else 0)},
                {"role": role},
            ))
        for m in self.COMPANY_PATTERN.finditer(text):
            matched, start = m.group(0), m.start()
            stripped = self._strip_party_noise_prefix(matched)
            if not stripped or len(stripped) < 4:
                continue
            if stripped != matched:
                start += len(matched) - len(stripped)
                matched = stripped
            if not any(e.position.get("start") == start for e in entities):
                entities.append(LegalEntity(
                    f"e{len(entities):04d}", "party", matched, matched, "", 0.75, chunk_id,
                    {"start": start, "end": start + len(matched)}, {"role": "公司"},
                ))
        return entities

    def _strip_party_noise_prefix(self, text: str) -> str:
        changed = True
        while changed:
            changed = False
            for prefix in _PARTY_NOISE_PREFIXES:
                if text.startswith(prefix):
                    text = text[len(prefix):]
                    changed = True
                    break
        return text

    def _extract_locations(self, text: str, chunk_id: str) -> List[LegalEntity]:
        entities = [
            LegalEntity(f"e{i:04d}", "location", m.group(0), m.group(1), "", 0.8, chunk_id, {"start": m.start(), "end": m.end()})
            for i, m in enumerate(self.LOCATION_PATTERN.finditer(text))
        ]
        for m in self.COURT_PATTERN.finditer(text):
            entities.append(LegalEntity(
                f"e{len(entities):04d}", "location", m.group(0), m.group(1), "", 0.85, chunk_id,
                {"start": m.start(), "end": m.end()}, {"location_type": "司法机构"},
            ))
        return entities

    def _deduplicate(self, entities: List[LegalEntity]) -> List[LegalEntity]:
        seen: Dict[tuple, LegalEntity] = {}
        for e in entities:
            key = (e.type, e.position.get("start"), e.position.get("end"))
            if key not in seen or seen[key].confidence < e.confidence:
                seen[key] = e
        return list(seen.values())

    def _extract_by_llm(self, text: str, chunk_id: str) -> List[LegalEntity]:
        if not self.model_router:
            return []
        try:
            messages = [
                _ChatMsg("system", "你是一名法律信息提取专家，擅长从法律文本中提取结构化信息。"),
                _ChatMsg("user", _LLM_PROMPT_TEMPLATE.format(excerpt=text[:3000])),
            ]
            response = self.model_router.chat(messages=messages, temperature=0.1, max_tokens=2000)
            result = self._parse_llm_response(response.content)
            return [
                LegalEntity(
                    f"llm_{i:04d}", e.get("type", "other"), e.get("text", ""),
                    e.get("normalized", ""), e.get("unit", ""), 0.75, chunk_id,
                    attributes=e.get("attributes", {}),
                )
                for i, e in enumerate(result.get("entities", []))
            ]
        except Exception as exc:
            print(f"[EntityExtractor] LLM 提取失败: {exc}")
            return []

    def _parse_llm_response(self, content: str) -> Dict[str, Any]:
        for pat in (r'```json\s*(.*?)\s*```', r'```\s*(.*?)\s*```'):
            if match := re.search(pat, content, re.DOTALL):
                return json.loads(match.group(1))
        for match in re.finditer(r'\{', content):
            start, depth = match.start(), 0
            for end, ch in enumerate(content[start:], start):
                depth += (1 if ch == '{' else -1 if ch == '}' else 0)
                if depth == 0:
                    try:
                        return json.loads(content[start:end + 1])
                    except json.JSONDecodeError:
                        break
        return {}

    def _merge_with_llm(self, rule_entities: List[LegalEntity], llm_entities: List[LegalEntity]) -> List[LegalEntity]:
        rule_positions = {(e.type, e.position.get("start")) for e in rule_entities if e.position.get("start") is not None}
        return list(rule_entities) + [e for e in llm_entities if (e.type, e.position.get("start")) not in rule_positions]

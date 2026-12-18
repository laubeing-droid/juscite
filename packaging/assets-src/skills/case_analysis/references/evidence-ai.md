# 证据 AI 辅助方法（证明目的建议与三性审查）

> 来源（登记见 `packaging/assets-src/skills/case_analysis/SOURCE.md` 与
> `plugins/dsh-engine/PROVENANCE.md` P07-W07 节）：element-templates `evidence_ai_service.py`
> （无许可文件，未授予复制权；业主 2026-12-08 授权照搬后适配）的 `PURPOSE_PROMPT`
> 与 `CROSS_EXAM_PROMPT` 及三维 JSON 契约。改了什么：整理为方法资产；补边界校验
> 口径（候选待律师采纳），接入现 Pi 空侧会话结构输出。

## 适用边界

- 输出一律是 **候选建议**（`candidate:true`, `adopted:false`），须律师采纳后才写入证据记录；
  不自动改写已定稿意见，不判真伪。
- 无摘要、坏 JSON、缺任一维度（真实性/合法性/关联性）、捏造 FID 均视为失败，显示
  具体缺口（如 `legality：缺少合法性维度`），**不得以空对象冒充已审**。
- 模型未采纳前不进入定稿；采纳一条证明目的只改证据的 `purpose` 字段，原 OCR 文本/
  客观 content/quote 不变；同一 FID 的多方意见按作者与版本分别留痕。

## 一、证明目的建议（原 PURPOSE_PROMPT）

输入固定：案由、证据类型、证据名称、证据内容摘要（≤1500 字，超长显式截断标记）、
精确 FID、页码范围、我方主张与审查立场。

```
你是一位资深诉讼律师。根据以下信息，为这份证据生成2-3个证明目的建议。

案由: {cause_of_action}
证据类型: {evidence_type}
证据名称: {evidence_name}
证据内容摘要: {content_summary}

要求:
1. 每个建议独立成行
2. 语言精准、专业，避免"证明案件事实"等空泛表述
3. 直接说明该证据能证明什么具体事实
4. 只返回建议列表，不要其他内容

格式:
1. xxx
2. xxx
3. xxx
```

本产品输出统一为 JSON，不采用编号列表文本：

```json
{
  "summary": "证据摘要（必填）",
  "purposeSuggestions": ["精确的证明目的建议（至少1条）"],
  "authenticity": {"opinion": "认可|不认可|部分认可", "reason": "具体理由"},
  "legality": {"opinion": "认可|不认可|部分认可", "reason": "具体理由"},
  "relevance": {"opinion": "认可|不认可|部分认可", "reason": "具体理由"}
}
```

## 二、质证意见三性（原 CROSS_EXAM_PROMPT）

```
你是一位资深诉讼律师。请对以下对方证据生成质证意见。

案由: {cause_of_action}
我方主张: {our_claim}
对方证据名称: {evidence_name}
对方证据内容摘要: {content_summary}

请从真实性、合法性、关联性三个维度分析，返回JSON格式:
{
  "authenticity": {"opinion": "认可/不认可/部分认可", "reason": "具体理由"},
  "legality": {"opinion": "认可/不认可/部分认可", "reason": "具体理由"},
  "relevance": {"opinion": "认可/不认可/部分认可", "reason": "具体理由"}
}

只返回JSON，不要其他内容。
```

三性判断与证明目的分别可见、各自留字段；引用原文时只可引用本次实际回读到的材料页块，
引用必须逐字命中，否则标记 `unverified`（未核验），不得标绿。

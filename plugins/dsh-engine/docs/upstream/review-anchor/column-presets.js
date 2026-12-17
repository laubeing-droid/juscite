// 来源登记（P06-W51 / A0050；细目见 plugins/dsh-engine/PROVENANCE.md 本包节，
// 许可见本目录 LICENSE.txt = review-anchor 仓库根 AGPL-3.0 全文原样复制）：
// 来源仓库 review-anchor @ c49b6d09c28b374b915fd0753b74d3d6b6b69caf（AGPL-3.0）；
// 原文件 frontend/src/app/components/tabular/columnPresets.ts（104 行）。
// 本文件改动 = 去 TypeScript 类型标注改 ESM 导出；原 13 预设名称/正则/prompt/format
// 逐字保留；文末追加 COLUMN_PRESETS_ZH_ALIASES 中文别名表，getPresetConfig /
// getPresetPrompt 在不改英文正则语义的前提下扩中文别名匹配，并在命中时附
// matched_by/matched_alias/name 供界面显示「命中了哪一列预设」可人工修改。
// 不新增/删改原 13 列含义。

export const PROMPT_PRESETS = [
    {
        name: "Parties",
        matches: /\bpart(y|ies)\b/i,
        format: "bulleted_list",
        prompt: 'List all parties to this agreement. For each party, state their full legal name, entity type, and defined role, e.g.:\n• ABC Corp, a Delaware corporation ("Company")\n• John Smith ("Shareholder")\nOne party per bullet. No additional commentary.',
    },
    {
        name: "Governing Law",
        matches: /\bgoverning law\b|\bjurisdiction\b/i,
        format: "text",
        prompt: 'State only the governing law of this agreement using the short-form jurisdiction name, e.g. "New York Law", "English Law", "Indian Law", "PRC Law". No other text.',
    },
    {
        name: "Effective Date",
        matches: /\beffective date\b/i,
        format: "date",
        prompt: 'State only the effective date of this agreement in DD Mon YYYY format, e.g. "2 Jan 2026". If not explicitly stated, write "Not specified".',
    },
    {
        name: "Term",
        matches: /\bterm\b|\bduration\b/i,
        format: "text",
        prompt: 'State only the duration or term of this agreement in a concise form, e.g. "3 years", "24 months", "perpetual". No other text.',
    },
    {
        name: "Termination",
        matches: /\bterminat(e|ion|ing)\b/i,
        format: "text",
        prompt: "Extract the termination provisions. State who may terminate, the trigger events, required notice period, any cure period, and the key consequences of termination. Be concise.",
    },
    {
        name: "Change of Control",
        matches: /\bchange of control\b/i,
        format: "text",
        prompt: "Identify any change of control provisions. Summarize the trigger events, consequences, consent requirements, and any related termination or acceleration rights. Be concise.",
    },
    {
        name: "Confidentiality",
        matches: /\bconfidential(ity)?\b|\bnon-?disclosure\b/i,
        format: "text",
        prompt: "Summarize the confidentiality obligations: scope of confidential information, permitted disclosures, use restrictions, duration, and key carve-outs or exceptions.",
    },
    {
        name: "Assignment",
        matches: /\bassign(ment|ability)?\b/i,
        format: "yes_no",
        prompt: "Is assignment of this agreement permitted without the other party's consent?",
    },
    {
        name: "Payment & Fees",
        matches: /\bpayment\b|\bfees?\b/i,
        format: "text",
        prompt: 'State the key payment obligations concisely: amount, timing, and currency, e.g. "USD 10,000 payable within 30 days of invoice". Note any late payment consequences.',
    },
    {
        name: "Amendment",
        matches: /\bamendment\b|\bvariation\b/i,
        format: "text",
        prompt: "Summarize the amendment provisions: how amendments may be made, who must consent, and any formality requirements such as writing or signature.",
    },
    {
        name: "Indemnity",
        matches: /\bindemni(ty|ties|fication)\b/i,
        format: "text",
        prompt: "Summarize the indemnity provisions: who indemnifies whom, the scope of indemnified losses, any liability caps or exclusions, and key claims procedures.",
    },
    {
        name: "Warranties",
        matches: /\bwarrant(y|ies|ing)\b|\brepresentations?\b/i,
        format: "text",
        prompt: "Identify and describe key representations and warranties provided by any party, including the scope of such assurances and any specific time periods or conditions applicable to them. In particular highlight any non-standard warranties.",
    },
    {
        name: "Force Majeure",
        matches: /\bforce majeure\b/i,
        format: "yes_no",
        prompt: "Does this agreement contain a force majeure clause?",
    },
];

// 中文别名表（P06-W51 追加，仅扩展匹配，不改原 13 列 name/matches/prompt/format）。
export const COLUMN_PRESETS_ZH_ALIASES = {
    "Parties": ["当事人", "缔约方", "合同各方", "各方"],
    "Governing Law": ["适用法律", "准据法", "管辖法律", "法律适用"],
    "Effective Date": ["生效日期", "生效日", "生效时间"],
    "Term": ["期限", "合同期限", "有效期", "存续期"],
    "Termination": ["终止", "解除", "终止条款", "终止权"],
    "Change of Control": ["控制权变更", "控制权变化", "实际控制人变更"],
    "Confidentiality": ["保密", "保密条款", "保密义务", "不披露"],
    "Assignment": ["转让", "可转让性", "转让条款", "权利义务转让"],
    "Payment & Fees": ["付款", "支付", "费用", "付款条款", "价款"],
    "Amendment": ["修订", "修改", "变更", "修订条款"],
    "Indemnity": ["赔偿", "补偿", "赔偿条款", "赔偿责任"],
    "Warranties": ["陈述与保证", "保证", "陈述保证", "承诺与保证"],
    "Force Majeure": ["不可抗力", "不可抗力条款"],
};

export function getPresetConfig(title) {
    const trimmed = String(title ?? "").trim();
    if (!trimmed) return null;
    for (const preset of PROMPT_PRESETS) {
        if (preset.matches.test(trimmed)) {
            return {
                prompt: preset.prompt,
                format: preset.format,
                tags: preset.tags,
                name: preset.name,
                matched_by: "title",
            };
        }
        const aliases = COLUMN_PRESETS_ZH_ALIASES[preset.name] || [];
        const alias = aliases.find((value) => trimmed.includes(value));
        if (alias) {
            return {
                prompt: preset.prompt,
                format: preset.format,
                tags: preset.tags,
                name: preset.name,
                matched_by: "zh_alias",
                matched_alias: alias,
            };
        }
    }
    return null;
}

export function getPresetPrompt(title) {
    const config = getPresetConfig(title);
    return config ? config.prompt : null;
}

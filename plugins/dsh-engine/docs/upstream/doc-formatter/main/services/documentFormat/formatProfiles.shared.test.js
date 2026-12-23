/**
 * formatProfiles.shared 测试（Story fmt-1-1 §5.1）
 *
 * A. 六档结构与数值直译（1:1 format-profiles.md FR-2 与审计常量）
 * B. 数据驱动位姿（结构同构 + 审计映射）
 * C. resolveProfileId 用例（命中 / 优先序 / 回退）
 * D. resolveEffectiveProfile 用例（显式恒优先）
 * E. listFormatProfileOptions（枚举派生自规则数据）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_TYPE_PROFILE_MAP, AUDIT_PROFILE_MAP, FOOTNOTE_MIN_FONT_PT, FORMAT_PROFILE_IDS, FANGSONG_CJK, HEI_CJK, KAI_CJK, KEYWORD_PROFILE_RULES, MARGIN_TOLERANCE_CM, PROFILE_RULES, SERIF_CJK, SERIF_LATIN, SIZE_TOLERANCE_PT, SKILL_PROFILE_MAP, TABLE_MIN_FONT_PT, XIAOBIAOSONG_CJK, listFormatProfileOptions, resolveEffectiveProfile, resolveProfileId } from './formatProfiles.shared.js';
// ── A. 六档结构与数值直译 ──────────────────────────────────────
test('A. FORMAT_PROFILE_IDS 顺序 = UI 展示顺序', () => {
    assert.deepEqual(FORMAT_PROFILE_IDS, [
        'litigation',
        'report',
        'contract',
        'evidence',
        'academic',
        'govdoc'
    ]);
});
test('A. 六档 paper 均为 A4 纵向（twip）', () => {
    for (const id of FORMAT_PROFILE_IDS) {
        assert.deepEqual(PROFILE_RULES[id].paper, { widthTwip: 11906, heightTwip: 16838, orientation: 'portrait' }, `${id} paper`);
    }
});
test('A. margins 逐档直译', () => {
    const base = { topCm: 2.54, bottomCm: 2.54, leftCm: 3.18, rightCm: 3.18 };
    for (const id of ['litigation', 'report', 'evidence', 'academic']) {
        assert.deepEqual(PROFILE_RULES[id].margins, base, `${id} margins`);
    }
    assert.deepEqual(PROFILE_RULES.contract.margins, {
        topCm: 2.5,
        bottomCm: 2.5,
        leftCm: 2.75,
        rightCm: 2.75
    });
    assert.deepEqual(PROFILE_RULES.govdoc.margins, {
        topCm: 3.7,
        bottomCm: 3.5,
        leftCm: 2.8,
        rightCm: 2.6
    });
});
test('A. bodySizePt 逐档直译', () => {
    assert.equal(PROFILE_RULES.litigation.bodySizePt, 12);
    assert.equal(PROFILE_RULES.report.bodySizePt, 12);
    assert.equal(PROFILE_RULES.contract.bodySizePt, 12);
    assert.equal(PROFILE_RULES.evidence.bodySizePt, 10.5);
    assert.equal(PROFILE_RULES.academic.bodySizePt, 10.5);
    assert.equal(PROFILE_RULES.govdoc.bodySizePt, 16);
});
test('A. bodyFont：五法律档宋体，govdoc 仿宋_GB2312（latin 六档一致）', () => {
    for (const id of ['litigation', 'report', 'contract', 'evidence', 'academic']) {
        assert.deepEqual(PROFILE_RULES[id].bodyFont, { eastAsia: '宋体', latin: 'Times New Roman' }, `${id} bodyFont`);
    }
    assert.deepEqual(PROFILE_RULES.govdoc.bodyFont, {
        eastAsia: '仿宋_GB2312',
        latin: 'Times New Roman'
    });
});
test('A. lineSpacing 逐档直译', () => {
    assert.deepEqual(PROFILE_RULES.litigation.lineSpacing, {
        mode: 'multiple',
        multiple: 1.5,
        fixedVariant: { fixedPt: 28, minPt: 24 }
    });
    assert.deepEqual(PROFILE_RULES.report.lineSpacing, { mode: 'multiple', multiple: 1.5 });
    assert.deepEqual(PROFILE_RULES.contract.lineSpacing, {
        mode: 'multiple',
        multiple: { min: 1.35, max: 1.5, preferred: 1.5 }
    });
    assert.deepEqual(PROFILE_RULES.evidence.lineSpacing, { mode: 'multiple', multiple: 1.5 });
    assert.deepEqual(PROFILE_RULES.academic.lineSpacing, { mode: 'multiple', multiple: 1.5 });
    assert.deepEqual(PROFILE_RULES.govdoc.lineSpacing, { mode: 'fixed', fixedPt: 28 });
});
test('A. firstLineIndentChars：contract 为 null，其余五档为 2', () => {
    assert.equal(PROFILE_RULES.contract.firstLineIndentChars, null);
    for (const id of ['litigation', 'report', 'evidence', 'academic', 'govdoc']) {
        assert.equal(PROFILE_RULES[id].firstLineIndentChars, 2, `${id} firstLineIndentChars`);
    }
});
test('A. 标题体系抽查：litigation documentTitle（区间值 + 居中）', () => {
    const title = PROFILE_RULES.litigation.headings.documentTitle;
    assert.deepEqual(title.sizePt, { min: 18, max: 22, preferred: 18 });
    assert.equal(title.align, 'center');
    assert.deepEqual(title.spaceAfterPt, { min: 12, max: 18, preferred: 18 });
    assert.equal(title.fontEastAsia, '宋体');
    assert.equal(title.bold, true);
});
test('A. 标题体系抽查：report 黑体 / govdoc 方正小标宋简体 22', () => {
    assert.equal(PROFILE_RULES.report.headings.documentTitle.fontEastAsia, '黑体');
    const govdocTitle = PROFILE_RULES.govdoc.headings.documentTitle;
    assert.equal(govdocTitle.fontEastAsia, '方正小标宋简体');
    assert.equal(govdocTitle.sizePt, 22);
});
test('A. 标题体系抽查：h1–h3 逐档字形与字号', () => {
    // litigation / report：黑体 14 / 楷体 12 / 宋体加粗 12
    for (const id of ['litigation', 'report']) {
        const h = PROFILE_RULES[id].headings;
        assert.equal(h.h1.fontEastAsia, '黑体', `${id} h1`);
        assert.equal(h.h1.sizePt, 14);
        assert.equal(h.h2.fontEastAsia, '楷体', `${id} h2`);
        assert.equal(h.h2.sizePt, 12);
        assert.equal(h.h3.fontEastAsia, '宋体', `${id} h3`);
        assert.equal(h.h3.bold, true);
        assert.equal(h.h3.sizePt, 12);
    }
    // govdoc 三号系：黑体 / 楷体_GB2312 / 仿宋_GB2312 加粗，均 16pt
    const gov = PROFILE_RULES.govdoc.headings;
    assert.equal(gov.h1.fontEastAsia, '黑体');
    assert.equal(gov.h1.sizePt, 16);
    assert.equal(gov.h2.fontEastAsia, '楷体_GB2312');
    assert.equal(gov.h2.sizePt, 16);
    assert.equal(gov.h3.fontEastAsia, '仿宋_GB2312');
    assert.equal(gov.h3.bold, true);
    assert.equal(gov.h3.sizePt, 16);
});
test('A. 容差与下限常量 1:1 审计口径', () => {
    assert.equal(MARGIN_TOLERANCE_CM, 0.65);
    assert.equal(SIZE_TOLERANCE_PT, 1.6);
    assert.equal(TABLE_MIN_FONT_PT, 10.5);
    assert.equal(FOOTNOTE_MIN_FONT_PT, 9);
});
test('A. 字体白名单 1:1（审计常量 + §2 白名单表，小写存储）', () => {
    assert.deepEqual(SERIF_CJK, [
        '宋体',
        'simsun',
        'songti sc',
        'songti sc regular',
        'noto serif cjk sc',
        'source han serif sc'
    ]);
    assert.deepEqual(SERIF_LATIN, ['times new roman', 'times', 'liberation serif']);
    assert.deepEqual(HEI_CJK, ['黑体', 'simhei', 'microsoft yahei', 'noto sans cjk sc']);
    assert.deepEqual(KAI_CJK, ['楷体_gb2312', '楷体', 'kaiti', 'kaiti sc']);
    assert.deepEqual(FANGSONG_CJK, ['仿宋_gb2312', '仿宋', 'fangsong']);
    assert.deepEqual(XIAOBIAOSONG_CJK, ['方正小标宋简体', '小标宋', '华文中宋']);
});
test('A. 段落角色：六键全档存在、noFirstLineIndent / 落款右对齐 / 悬挂缩进', () => {
    const roleKeys = ['partyInfo', 'caseNumber', 'heading', 'signature', 'tableCell', 'toc'];
    for (const id of FORMAT_PROFILE_IDS) {
        const roles = PROFILE_RULES[id].paragraphRoles;
        assert.deepEqual(Object.keys(roles).sort(), [...roleKeys].sort(), `${id} 段落角色六键`);
        for (const key of roleKeys) {
            assert.equal(roles[key].noFirstLineIndent, true, `${id}.${key} 不首行缩进`);
        }
        assert.equal(roles.signature.align, 'right', `${id} 落款右对齐`);
    }
    assert.deepEqual(PROFILE_RULES.litigation.paragraphRoles.partyInfo.hangingIndentChars, {
        min: 4,
        max: 5,
        preferred: 4
    });
});
// ── B. 数据驱动位姿（FR-3） ────────────────────────────────────
test('B. 六档键集合全等（规则对象结构同构）', () => {
    const baseKeys = Object.keys(PROFILE_RULES.litigation).sort();
    for (const id of FORMAT_PROFILE_IDS) {
        assert.deepEqual(Object.keys(PROFILE_RULES[id]).sort(), baseKeys, `${id} 键集合`);
    }
});
test('B. AUDIT_PROFILE_MAP：report ↔ professional，其余五档 id 恒等', () => {
    assert.equal(AUDIT_PROFILE_MAP.report, 'professional');
    for (const id of ['litigation', 'contract', 'evidence', 'academic', 'govdoc']) {
        assert.equal(AUDIT_PROFILE_MAP[id], id, `${id} 恒等`);
    }
});
// ── C. resolveProfileId 用例 ──────────────────────────────────
test('C. 8 模板 skillId 逐项命中（含 evidence-catalog；历史 snake 口径兼容）', () => {
    const litigationSkills = [
        'complaint-draft',
        'defense-draft',
        'representation-outline',
        'trial-outline'
    ];
    for (const skillId of litigationSkills) {
        assert.deepEqual(resolveProfileId({ skillId }), { profileId: 'litigation', autoMatched: true }, skillId);
    }
    const reportSkills = [
        'lawyer-letter',
        'contract-review-opinion',
        'due-diligence-report',
        'legal-risk-alert'
    ];
    for (const skillId of reportSkills) {
        assert.deepEqual(resolveProfileId({ skillId }), { profileId: 'report', autoMatched: true }, skillId);
    }
    assert.deepEqual(resolveProfileId({ skillId: 'evidence-catalog' }), {
        profileId: 'evidence',
        autoMatched: true
    });
    // 历史 draft frontmatter capabilityId 为 snake 口径：入口归一化后仍命中
    assert.deepEqual(resolveProfileId({ skillId: 'evidence_catalog' }), {
        profileId: 'evidence',
        autoMatched: true
    });
    // 映射表数据形态完整性：逐行值域合法
    for (const [skillId, profileId] of Object.entries(SKILL_PROFILE_MAP)) {
        assert.ok(FORMAT_PROFILE_IDS.includes(profileId), `${skillId} 值域`);
    }
});
test('C. 关键词命中（含「合同审查意见书」防「合同」误判回归用例）', () => {
    assert.deepEqual(resolveProfileId({ title: '民事起诉状' }), {
        profileId: 'litigation',
        autoMatched: true
    });
    // report 先于 contract：「合同审查意见书」含「合同」但属报告与意见书档
    assert.deepEqual(resolveProfileId({ title: '合同审查意见书' }), {
        profileId: 'report',
        autoMatched: true
    });
    assert.deepEqual(resolveProfileId({ title: '证据目录' }), {
        profileId: 'evidence',
        autoMatched: true
    });
    assert.deepEqual(resolveProfileId({ title: '文献综述' }), {
        profileId: 'academic',
        autoMatched: true
    });
    assert.deepEqual(resolveProfileId({ title: '关于××的请示' }), {
        profileId: 'govdoc',
        autoMatched: true
    });
});
test('C. 「待补材料清单」双词防误伤回归（不命中 evidence，注释承诺固化）', () => {
    // evidence 仅认「证据目录 / 证据清单」双词：「待补材料清单」含「清单」但不含「证据」，应回退
    assert.deepEqual(resolveProfileId({ title: '待补材料清单' }), {
        profileId: 'report',
        autoMatched: false
    });
});
test('C. assetType 命中与不命中（无专属档不制动匹配）', () => {
    assert.deepEqual(resolveProfileId({ assetType: 'evidence_catalog' }), {
        profileId: 'evidence',
        autoMatched: true
    });
    assert.deepEqual(ASSET_TYPE_PROFILE_MAP, { evidence_catalog: 'evidence' });
    assert.deepEqual(resolveProfileId({ assetType: 'case_summary' }), {
        profileId: 'report',
        autoMatched: false
    });
});
test('C. 空输入与未知 skillId 回退 report（autoMatched: false）', () => {
    assert.deepEqual(resolveProfileId({}), { profileId: 'report', autoMatched: false });
    assert.deepEqual(resolveProfileId({ skillId: 'unknown_skill' }), {
        profileId: 'report',
        autoMatched: false
    });
});
test('C. 优先序：skillId 优先于关键词、关键词优先于 assetType', () => {
    assert.deepEqual(resolveProfileId({ skillId: 'lawyer-letter', title: '起诉状' }), {
        profileId: 'report',
        autoMatched: true
    });
    assert.deepEqual(resolveProfileId({ title: '证据目录', assetType: 'case_summary' }), {
        profileId: 'evidence',
        autoMatched: true
    });
});
test('C. title + fileName 合并检测（任一命中即命中）', () => {
    assert.deepEqual(resolveProfileId({ title: '无关键词标题', fileName: '答辩状_v2.docx' }), {
        profileId: 'litigation',
        autoMatched: true
    });
    // 换行分隔防跨字段拼接伪关键词：「合」结尾 + 「同」开头不合成「合同」
    assert.deepEqual(resolveProfileId({ title: '甲乙双方合', fileName: '同附件说明.txt' }), {
        profileId: 'report',
        autoMatched: false
    });
});
test('C. 关键词规则表顺序（report 先于 contract、先命中先得）', () => {
    const order = KEYWORD_PROFILE_RULES.map((rule) => rule.profileId);
    assert.ok(order.indexOf('report') < order.indexOf('contract'), 'report 必须先于 contract');
    assert.ok(order.indexOf('litigation') < order.indexOf('contract'), 'litigation 先于 contract');
});
test('C. 关键词规则表数据形态：六条正则 1:1 §3.2（防分支笔误，AS-1 校准期只改数据行）', () => {
    assert.deepEqual(KEYWORD_PROFILE_RULES.map((rule) => [rule.profileId, rule.pattern.source]), [
        ['litigation', '起诉状|起诉书|答辩状|上诉状|代理词|辩护词|质证|庭审'],
        ['report', '意见书|律师函|尽调报告|尽职调查报告|风险提示|备忘录|检索报告'],
        ['contract', '合同|协议'],
        ['evidence', '证据目录|证据清单'],
        ['academic', '论文|文献综述|学术'],
        ['govdoc', '公文|请示|批复|通报']
    ]);
});
// ── D. resolveEffectiveProfile 用例 ───────────────────────────
test('D. 显式 profileId 恒优先（手选 = 用户明确要求）', () => {
    assert.deepEqual(resolveEffectiveProfile({ explicitProfileId: 'contract', skillId: 'complaint_draft' }), { profileId: 'contract', autoMatched: false });
});
test('D. 不传 explicitProfileId → 与 resolveProfileId 同输入全等（含回退）', () => {
    const inputs = [
        { skillId: 'complaint_draft' },
        { title: '证据目录' },
        { assetType: 'case_summary' },
        {}
    ];
    for (const input of inputs) {
        assert.deepEqual(resolveEffectiveProfile(input), resolveProfileId(input), JSON.stringify(input));
    }
});
// ── E. listFormatProfileOptions ───────────────────────────────
test('E. 返回 6 项、顺序 = FORMAT_PROFILE_IDS、文案 1:1（id 集合派生自规则数据）', () => {
    const options = listFormatProfileOptions();
    assert.equal(options.length, 6);
    assert.deepEqual(options.map((o) => o.id), [...FORMAT_PROFILE_IDS]);
    assert.deepEqual(options, [
        {
            id: 'litigation',
            name: '诉讼文书档',
            description: '起诉状、答辩状、代理词等提交司法机关的文书'
        },
        {
            id: 'report',
            name: '报告与意见书档',
            description: '合同审查意见书、法律意见书、律师函等交付客户类文书'
        },
        { id: 'contract', name: '合同档', description: '各类合同与协议' },
        { id: 'evidence', name: '证据目录档', description: '证据清单与目录' },
        { id: 'academic', name: '学术档', description: '论文与文献综述' },
        {
            id: 'govdoc',
            name: '党政机关公文档（GB/T 9704）',
            description: '仅适用公文，不与法律文书混用'
        }
    ]);
    // 枚举派生自规则数据，无硬编码分支
    assert.deepEqual(new Set(options.map((o) => o.id)), new Set(Object.keys(PROFILE_RULES)));
});

/**
 * 规范档规则单源（Story fmt-1-1；AD-1 规则单源；FR-1 ~ FR-4）
 *
 * 六档中文法律文书规范档：litigation / report / contract / evidence / academic / govdoc。
 * 数值 1:1 直译 `format-profiles.md` FR-2 与 upstream-doc-tools 审计常量
 * （`audit_docx_format.py` PROFILE_RULES / 字体白名单 / 容差），不自创数值。
 *
 * 单位约定（与来源文档原生单位一致，不预换算、不发明第二套单位）：
 * - 页边距 cm（语义顺序 top/bottom/left/right，同审计 margins_cm 元组）
 * - 字号 / 行距 / 间距 pt
 * - 纸张 twip（A4 = 11906×16838）
 * XML / docx 库换算（cm→twip 等）属 2.1 渲染层职责。
 *
 * 来源标记：【编】format-profiles.md FR-2 各表；【审】audit_docx_format.py；
 * 【核】core-style-system.md；【模】mockup；【派】派生值；【校准】实现期校准项。
 *
 * 纯模块纪律：不 import electron / node 内建 / 任何 main 运行期依赖，
 * 必须可被 node:test 直接加载（tsconfig.tests.json 白名单登记）。
 */
/** 六档展示顺序 = UI 顺序（弹层选项依此渲染） */
export const FORMAT_PROFILE_IDS = [
    'litigation',
    'report',
    'contract',
    'evidence',
    'academic',
    'govdoc'
];
// ─────────────────────────────────────────────────────────────
// §2 审计容差与字体白名单常量（1:1 audit_docx_format.py；导出即测试基准）
// ─────────────────────────────────────────────────────────────
/** 页边距判定容差（cm）【审 margin 判定】 */
export const MARGIN_TOLERANCE_CM = 0.65;
/** 字号判定容差（pt）【审 size 判定】 */
export const SIZE_TOLERANCE_PT = 1.6;
/** 表格文字下限（pt）【编 2d】【核 §3.2】 */
export const TABLE_MIN_FONT_PT = 10.5;
/** 脚注文字下限（pt）【编 2d】【核 §3.2】 */
export const FOOTNOTE_MIN_FONT_PT = 9;
/** 正文 serif 宋体白名单【审 1:1】【编 2d 回退链】 */
export const SERIF_CJK = [
    '宋体',
    'simsun',
    'songti sc',
    'songti sc regular',
    'noto serif cjk sc',
    'source han serif sc'
];
/** 西文 serif 白名单【审 1:1】 */
export const SERIF_LATIN = ['times new roman', 'times', 'liberation serif'];
/** 标题黑体白名单（小写存储）【编 2d 标题字形】【核 §3.1 兼容替代】 */
export const HEI_CJK = ['黑体', 'simhei', 'microsoft yahei', 'noto sans cjk sc'];
/** 标题楷体白名单（小写存储）【编 2d 标题字形】【核 §3.1 兼容替代】 */
export const KAI_CJK = ['楷体_gb2312', '楷体', 'kaiti', 'kaiti sc'];
/** 公文正文仿宋白名单（小写存储）【核 §3.1 公文档】 */
export const FANGSONG_CJK = ['仿宋_gb2312', '仿宋', 'fangsong'];
/** 公文大标题小标宋白名单（小写存储）【核 §3.1 公文档】 */
export const XIAOBIAOSONG_CJK = ['方正小标宋简体', '小标宋', '华文中宋'];
// ─────────────────────────────────────────────────────────────
// §3 六档规则数据单源（Dev Notes §2 填值表，逐项来源标注）
// ─────────────────────────────────────────────────────────────
/** A4 纵向（twip）；六档一致【编 FR-1】【审 non-a4 判定 21×29.7 cm】 */
const A4_PORTRAIT = { widthTwip: 11906, heightTwip: 16838, orientation: 'portrait' };
/** 共享基底页边距 T/B/L/R（cm）【编 2a 共享基底】【审 litigation/professional/academic 同值】 */
const BASE_MARGINS = { topCm: 2.54, bottomCm: 2.54, leftCm: 3.18, rightCm: 3.18 };
/** 正文中 / 西字体共享基底【编 2a】【审 SERIF_CJK 白名单】 */
const BASE_BODY_FONT = { eastAsia: '宋体', latin: 'Times New Roman' };
/** 列表体系六档一致【核 §6.1 编号】【核 §6.3 项目符号】 */
const BASE_LIST_RULE = {
    numberingSystem: ['一、', '（一）', '1.', '（1）'],
    bulletChars: ['-', '●', '○'],
    bulletMaxLevels: 2
};
/** 表格规则基底【编 2a/2d】；headerShading / structuredRequired 逐档覆盖 */
const BASE_TABLE_RULE = {
    headerBold: true,
    repeatHeader: true,
    fullWidth: true,
    minFontPt: TABLE_MIN_FONT_PT,
    headerShading: false,
    structuredRequired: false
};
/** 页码基底：页脚居中 10.5pt【编 2a】【派 contract/evidence/academic 沿用主档惯例】 */
const BASE_PAGE_NUMBER_RULE = {
    position: 'footer-center',
    fontPt: 10.5,
    omitSinglePage: false
};
/** 段落角色豁免基底：六键全档同构【编 2a】【核 §4.2】；partyInfo 逐档可覆盖 */
const BASE_PARAGRAPH_ROLES = {
    partyInfo: { noFirstLineIndent: true },
    caseNumber: { noFirstLineIndent: true },
    heading: { noFirstLineIndent: true },
    signature: { noFirstLineIndent: true, align: 'right' },
    tableCell: { noFirstLineIndent: true },
    toc: { noFirstLineIndent: true }
};
/**
 * 六档规范档规则表 — 全应用唯一规则单源（AD-1）
 * 数值校准只改本表数据行；导出与检查管线不得内嵌平行数值。
 */
export const PROFILE_RULES = {
    // ── 诉讼文书档：起诉状 / 答辩状 / 代理词等提交司法机关的文书【编 2a】 ──
    litigation: {
        id: 'litigation',
        displayName: '诉讼文书档',
        description: '起诉状、答辩状、代理词等提交司法机关的文书',
        auditProfile: 'litigation',
        paper: { ...A4_PORTRAIT },
        margins: { ...BASE_MARGINS },
        bodyFont: { ...BASE_BODY_FONT },
        bodySizePt: 12, // 【审 font_size_pt 12.0】
        // 1.5 倍行距 + 紧凑提交件可选固定 28pt（最低不小于 24pt）【编 2a 行距变体】
        lineSpacing: { mode: 'multiple', multiple: 1.5, fixedVariant: { fixedPt: 28, minPt: 24 } },
        firstLineIndentChars: 2,
        headings: {
            // 大标题 18–22pt 宋体加粗（或小标宋 / 黑体）居中，段后 12–18pt；短文优先 18pt【编 2a】
            documentTitle: {
                fontEastAsia: '宋体',
                bold: true,
                alternates: [
                    { fontEastAsia: '小标宋', bold: false },
                    { fontEastAsia: '黑体', bold: false }
                ],
                sizePt: { min: 18, max: 22, preferred: 18 },
                align: 'center',
                spaceAfterPt: { min: 12, max: 18, preferred: 18 },
                note: '短文优先 18pt；机关/模板指定时照模板'
            },
            // 段间距 前 12/后 6【核 §5.1 通用】
            h1: {
                fontEastAsia: '黑体',
                bold: false,
                sizePt: 14,
                align: 'left',
                spaceBeforePt: 12,
                spaceAfterPt: 6,
                note: '短文可 12pt'
            },
            h2: {
                fontEastAsia: '楷体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 9,
                spaceAfterPt: 3
            },
            h3: {
                fontEastAsia: '宋体',
                bold: true,
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 6,
                spaceAfterPt: 0
            }
        },
        list: { ...BASE_LIST_RULE },
        table: { ...BASE_TABLE_RULE },
        // 页脚居中 10.5pt，一页文书可省略【编 2a】
        pageNumber: { ...BASE_PAGE_NUMBER_RULE, omitSinglePage: true, note: '一页文书可省略' },
        // 页眉：无；工作稿可标注案号 / 保密【编 2a】
        header: { mode: 'none', note: '无；工作稿可标注案号/保密' },
        paragraphRoles: {
            ...BASE_PARAGRAPH_ROLES,
            // 当事人信息悬挂缩进 4–5 字符【编 2a】
            partyInfo: {
                noFirstLineIndent: true,
                hangingIndentChars: { min: 4, max: 5, preferred: 4 }
            }
        }
    },
    // ── 报告与意见书档：合同审查意见书 / 律师函 / 尽调报告等交付客户类文书【编 2a】 ──
    report: {
        id: 'report',
        displayName: '报告与意见书档',
        description: '合同审查意见书、法律意见书、律师函等交付客户类文书',
        auditProfile: 'professional', // 【审 professional 档】
        paper: { ...A4_PORTRAIT },
        margins: { ...BASE_MARGINS },
        bodyFont: { ...BASE_BODY_FONT },
        bodySizePt: 12, // 【审 font_size_pt 12.0】
        lineSpacing: { mode: 'multiple', multiple: 1.5 },
        firstLineIndentChars: 2,
        headings: {
            // 大标题 16–18pt 黑体或宋体加粗居中（或按模板左对齐）【编 2a】
            documentTitle: {
                fontEastAsia: '黑体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: { min: 16, max: 18, preferred: 18 },
                align: 'center',
                spaceAfterPt: 18,
                note: '或按模板左对齐'
            },
            h1: {
                fontEastAsia: '黑体',
                bold: false,
                sizePt: 14,
                align: 'left',
                spaceBeforePt: 12,
                spaceAfterPt: 6
            },
            h2: {
                fontEastAsia: '楷体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 9,
                spaceAfterPt: 3
            },
            h3: {
                fontEastAsia: '宋体',
                bold: true,
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 6,
                spaceAfterPt: 0
            }
        },
        list: { ...BASE_LIST_RULE },
        // 表头底纹：仅报告档含【编 FR-9】
        table: { ...BASE_TABLE_RULE, headerShading: true },
        // 页脚居中或右侧 10.5pt【编 2a】
        pageNumber: { ...BASE_PAGE_NUMBER_RULE, note: '或页脚右侧（按模板）' },
        // 页眉：机构名 / 项目简称 / 保密提示（按模板）【编 2a】
        header: { mode: 'template', note: '机构名/项目简称/保密提示（按模板）' },
        paragraphRoles: {
            ...BASE_PARAGRAPH_ROLES,
            // 元数据区无边框两列表格；核心结论可用加粗引导【编 2a】
            partyInfo: { noFirstLineIndent: true, note: '元数据区可按无边框两列表格呈现' }
        }
    },
    // ── 合同档：各类合同与协议【编 2b】 ──
    contract: {
        id: 'contract',
        displayName: '合同档',
        description: '各类合同与协议',
        auditProfile: 'contract',
        paper: { ...A4_PORTRAIT },
        // 上 / 下 2.5 / 左 / 右 2.75 cm【审 margins_cm 同值】
        margins: { topCm: 2.5, bottomCm: 2.5, leftCm: 2.75, rightCm: 2.75 },
        bodyFont: { ...BASE_BODY_FONT },
        bodySizePt: 12, // 【审 font_size_pt 12.0】
        // 行距 1.35–1.5 倍【编 2b】
        lineSpacing: { mode: 'multiple', multiple: { min: 1.35, max: 1.5, preferred: 1.5 } },
        // 首行缩进不强制（条款按角色：当事人 / 鉴于 / 定义 / 条款正文分别设置）【编 2b】
        firstLineIndentChars: null,
        headings: {
            documentTitle: {
                fontEastAsia: '黑体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 18,
                align: 'center',
                spaceBeforePt: 0,
                spaceAfterPt: 18
            },
            h1: {
                fontEastAsia: '黑体',
                bold: false,
                sizePt: 14,
                align: 'left',
                spaceBeforePt: 12,
                spaceAfterPt: 6
            },
            h2: {
                fontEastAsia: '楷体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 9,
                spaceAfterPt: 3
            },
            h3: {
                fontEastAsia: '宋体',
                bold: true,
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 6,
                spaceAfterPt: 0
            }
        },
        // 条款编号全篇统一（第一条 / 1.1 /（1））【编 2b 特色】
        list: { ...BASE_LIST_RULE, note: '条款编号全篇统一（第一条/1.1/（1））' },
        table: { ...BASE_TABLE_RULE },
        pageNumber: { ...BASE_PAGE_NUMBER_RULE },
        header: { mode: 'none' },
        paragraphRoles: { ...BASE_PARAGRAPH_ROLES }
    },
    // ── 证据目录档：证据清单与目录【编 2b】 ──
    evidence: {
        id: 'evidence',
        displayName: '证据目录档',
        description: '证据清单与目录',
        auditProfile: 'evidence',
        paper: { ...A4_PORTRAIT },
        margins: { ...BASE_MARGINS }, // 同共享基底【编 2b】
        bodyFont: { ...BASE_BODY_FONT },
        bodySizePt: 10.5, // 【审 font_size_pt 10.5】
        lineSpacing: { mode: 'multiple', multiple: 1.5 }, // 同共享基底【编 2b】
        firstLineIndentChars: 2,
        headings: {
            documentTitle: {
                fontEastAsia: '黑体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 18,
                align: 'center',
                spaceBeforePt: 0,
                spaceAfterPt: 18
            },
            h1: {
                fontEastAsia: '黑体',
                bold: false,
                sizePt: 14,
                align: 'left',
                spaceBeforePt: 12,
                spaceAfterPt: 6
            },
            h2: {
                fontEastAsia: '楷体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 9,
                spaceAfterPt: 3
            },
            h3: {
                fontEastAsia: '宋体',
                bold: true,
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 6,
                spaceAfterPt: 0
            }
        },
        list: { ...BASE_LIST_RULE },
        // 必含结构化表格：重复表头、页码列、证明目的列【编 2b 特色】【审 table_required】
        table: { ...BASE_TABLE_RULE, structuredRequired: true },
        pageNumber: { ...BASE_PAGE_NUMBER_RULE },
        header: { mode: 'none' },
        paragraphRoles: { ...BASE_PARAGRAPH_ROLES }
    },
    // ── 学术档：论文与文献综述【编 2b】 ──
    academic: {
        id: 'academic',
        displayName: '学术档',
        description: '论文与文献综述',
        auditProfile: 'academic',
        paper: { ...A4_PORTRAIT },
        margins: { ...BASE_MARGINS }, // 上 / 下 2.54 / 左 / 右 3.18 cm【编 2b】
        bodyFont: { ...BASE_BODY_FONT },
        bodySizePt: 10.5, // 【审 font_size_pt 10.5】
        lineSpacing: { mode: 'multiple', multiple: 1.5 }, // 论文惯例 1.5 倍【编 2b】
        firstLineIndentChars: 2, // 按论文惯例【编 2b】
        headings: {
            documentTitle: {
                fontEastAsia: '黑体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 18,
                align: 'center',
                spaceBeforePt: 0,
                spaceAfterPt: 18,
                // 独立封面 / 摘要 / 目录分区页码；模板优先【编 2b 特色】
                note: '模板优先（独立封面/摘要/目录分区页码）'
            },
            h1: {
                fontEastAsia: '黑体',
                bold: false,
                sizePt: 14,
                align: 'left',
                spaceBeforePt: 12,
                spaceAfterPt: 6
            },
            h2: {
                fontEastAsia: '楷体',
                bold: false,
                alternates: [{ fontEastAsia: '宋体', bold: true }],
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 9,
                spaceAfterPt: 3
            },
            h3: {
                fontEastAsia: '宋体',
                bold: true,
                sizePt: 12,
                align: 'left',
                spaceBeforePt: 6,
                spaceAfterPt: 0
            }
        },
        list: { ...BASE_LIST_RULE },
        table: { ...BASE_TABLE_RULE },
        pageNumber: { ...BASE_PAGE_NUMBER_RULE },
        header: { mode: 'template', note: '模板优先' },
        paragraphRoles: { ...BASE_PARAGRAPH_ROLES }
    },
    // ── 党政机关公文档（GB/T 9704）【编 2c】【核 §2.1-§4.1】；govdoc 数值为【校准】先行值 ──
    govdoc: {
        id: 'govdoc',
        displayName: '党政机关公文档（GB/T 9704）',
        description: '仅适用公文，不与法律文书混用',
        auditProfile: 'govdoc', // upstream-doc-tools 审计无此档【校准：1.2 校准期扩展审计】
        paper: { ...A4_PORTRAIT },
        // 版心为上 3.7 / 下 3.5 / 左 2.8 / 右 2.6 cm【编 2c】【核 §2.1】
        margins: { topCm: 3.7, bottomCm: 3.5, leftCm: 2.8, rightCm: 2.6 },
        // 正文仿宋_GB2312【核 §3.1 字体映射】【模 正文行】【校准】
        bodyFont: { eastAsia: '仿宋_GB2312', latin: 'Times New Roman' },
        bodySizePt: 16, // 三号【核 §3.2】【模】【校准】
        // 固定行距 28pt【核 §4.1】【模 固定值 28pt】【校准】
        lineSpacing: { mode: 'fixed', fixedPt: 28 },
        firstLineIndentChars: 2, // 【模 首行 2 字符】
        headings: {
            // 二号方正小标宋简体居中；备选 小标宋 / 华文中宋 / 宋体加粗【核 §3.1/§3.2】【模 Title 行】
            documentTitle: {
                fontEastAsia: '方正小标宋简体',
                bold: false,
                alternates: [
                    { fontEastAsia: '小标宋', bold: false },
                    { fontEastAsia: '华文中宋', bold: false },
                    { fontEastAsia: '宋体', bold: true }
                ],
                sizePt: 22,
                align: 'center',
                spaceAfterPt: 18
            },
            // 段间距【校准】同值先行（前 12/后 6；前 9/后 3；前 6/后 0）
            h1: {
                fontEastAsia: '黑体',
                bold: false,
                sizePt: 16, // 三号【模 Heading 1 行】【校准】
                align: 'left',
                spaceBeforePt: 12,
                spaceAfterPt: 6
            },
            h2: {
                fontEastAsia: '楷体_GB2312',
                bold: false,
                sizePt: 16, // 三号【模 Heading 2 行】【校准】
                align: 'left',
                spaceBeforePt: 9,
                spaceAfterPt: 3
            },
            h3: {
                fontEastAsia: '仿宋_GB2312',
                bold: true,
                sizePt: 16, // 三号【模 Heading 3 行】【校准】
                align: 'left',
                spaceBeforePt: 6,
                spaceAfterPt: 0
            }
        },
        list: { ...BASE_LIST_RULE },
        table: { ...BASE_TABLE_RULE },
        // 页码【校准：GB/T 9704 页码细则】先行沿用主档惯例
        pageNumber: { ...BASE_PAGE_NUMBER_RULE },
        // 页眉：公文版头 / 版记按 GB/T 9704【校准】
        header: { mode: 'template', note: '公文版头/版记按 GB/T 9704' },
        paragraphRoles: { ...BASE_PARAGRAPH_ROLES }
    }
};
/**
 * 档位 → upstream-doc-tools 审计 profile 映射（单源派生自各档 auditProfile）。
 * report 对应审计 'professional'；govdoc 审计无此档（1.2 校准期扩展）。
 */
export const AUDIT_PROFILE_MAP = Object.fromEntries(FORMAT_PROFILE_IDS.map((id) => [id, PROFILE_RULES[id].auditProfile]));
/**
 * skillId → 档位映射（AS-1 验收假设，数据形态，随技能清单维护；校准期只增删数据行）。
 * 键口径 = 技能目录名（kebab）= CAPABILITY_MAPPING 值 = draft frontmatter `capabilityId`
 * （= result.resultType；2026-11 技能 id 从 snake_case 迁移 kebab，历史 snake 值在
 * resolveProfileId 入口归一化）。覆盖「8 类内置模板 + 证据目录技能」；
 * 未入表技能（case-summary / timeline / missing-materials 等）不制动匹配，进入回退。
 */
export const SKILL_PROFILE_MAP = {
    'complaint-draft': 'litigation',
    'defense-draft': 'litigation',
    'representation-outline': 'litigation',
    'trial-outline': 'litigation',
    'lawyer-letter': 'report',
    'contract-review-opinion': 'report',
    'due-diligence-report': 'report',
    'legal-risk-alert': 'report',
    'evidence-catalog': 'evidence'
};
/**
 * 关键词规则（有序数组：先命中先得）。检测文本 = title + fileName 合并。
 * 顺序要点：report 必须先于 contract ——「合同审查意见书」含「合同」但按 glossary
 * 属报告与意见书档，靠序号 2 优先命中修正；evidence 用「证据目录 / 证据清单」双词
 * 防误伤「待补材料清单」。AS-1 校准项：只调整本表数据。
 */
export const KEYWORD_PROFILE_RULES = [
    { profileId: 'litigation', pattern: /起诉状|起诉书|答辩状|上诉状|代理词|辩护词|质证|庭审/ },
    {
        profileId: 'report',
        pattern: /意见书|律师函|尽调报告|尽职调查报告|风险提示|备忘录|检索报告/
    },
    { profileId: 'contract', pattern: /合同|协议/ },
    { profileId: 'evidence', pattern: /证据目录|证据清单/ },
    { profileId: 'academic', pattern: /论文|文献综述|学术/ },
    { profileId: 'govdoc', pattern: /公文|请示|批复|通报/ }
];
/**
 * assetType → 档位映射。DraftAssetType 六值（case_summary / timeline /
 * evidence_catalog / missing_materials / freeform_note / chat_answer）中唯一
 * 与映射表某行（证据目录 / 清单类）直合者；其余无专属档，不制动匹配（进入回退）。
 */
export const ASSET_TYPE_PROFILE_MAP = {
    evidence_catalog: 'evidence'
};
/** 回退档：报告与意见书档（无法判断时，界面注明「自动匹配（回退）」） */
const FALLBACK_PROFILE_ID = 'report';
/**
 * 自动匹配（FR-4）：依次判定，首个命中即返回 autoMatched: true。
 * 优先序 = skillId 精确 > title / fileName 关键词 > assetType > 回退。
 * 语义 profile（fact-memo / legal-research / engagement-agreement / case-notes /
 * case-tables）不属本模块（AD-1.4）。
 */
export function resolveProfileId(input) {
    // 1. skillId 精确（未知 skillId 不中止，继续后续信号）
    // 历史 draft frontmatter capabilityId / 旧会话留存 snake 口径，统一转 kebab 后查表
    const normalizedSkillId = input.skillId?.replace(/_/g, '-');
    if (normalizedSkillId && Object.hasOwn(SKILL_PROFILE_MAP, normalizedSkillId)) {
        return { profileId: SKILL_PROFILE_MAP[normalizedSkillId], autoMatched: true };
    }
    // 2. title + fileName 合并关键词（换行分隔，防跨字段拼接出伪关键词）
    const mergedText = `${input.title ?? ''}\n${input.fileName ?? ''}`;
    for (const rule of KEYWORD_PROFILE_RULES) {
        if (rule.pattern.test(mergedText)) {
            return { profileId: rule.profileId, autoMatched: true };
        }
    }
    // 3. assetType
    if (input.assetType && Object.hasOwn(ASSET_TYPE_PROFILE_MAP, input.assetType)) {
        return { profileId: ASSET_TYPE_PROFILE_MAP[input.assetType], autoMatched: true };
    }
    // 4. 回退：不静默冒充专属匹配（空输入同此）
    return { profileId: FALLBACK_PROFILE_ID, autoMatched: false };
}
/**
 * 生效档解析：显式选择恒优先于自动匹配（手选 = 用户明确要求，FR-4 / AD-1.3）；
 * 显式命中时 autoMatched 恒为 false。
 * 消费者区分「已手动」与「回退」= 是否传入 explicitProfileId（两者 autoMatched 同为 false）。
 * 模板排版优先级属 Story 2.4，不在本模块。
 */
export function resolveEffectiveProfile(input) {
    if (input.explicitProfileId) {
        return { profileId: input.explicitProfileId, autoMatched: false };
    }
    return resolveProfileId(input);
}
/**
 * 六档选项（顺序 = FORMAT_PROFILE_IDS；1:1 mockup 文案）。
 * name / description 派生自规则数据（单一来源，不写第二份）；
 * 供 1.2 / 2.1 经 tRPC 出口消费（本 story 不建路由）。
 */
export function listFormatProfileOptions() {
    return FORMAT_PROFILE_IDS.map((id) => {
        const rule = PROFILE_RULES[id];
        return { id, name: rule.displayName, description: rule.description };
    });
}

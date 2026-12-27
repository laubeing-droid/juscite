/**
 * 法律期限预设表（JC 14 槽 D01-D14 + 产品补位 S 前缀预设）。
 * 规则源引文与冻结状态保持原样。
 */
export type PeriodType = 'natural_days' | 'work_days' | 'months' | 'years';

export interface DeadlinePreset {
  preset_id: string;
  name: string;
  jc_slot: string | null;
  status: 'RULE_MAPPED' | 'PARTIAL' | 'UNKNOWN' | 'CONTRACT_UNKNOWN';
  supplement?: boolean;
  period_type?: PeriodType;
  length?: number;
  subject_param?: string;
  direction?: 'after' | 'before_until';
  boundary_inclusive?: boolean;
  no_postpone?: boolean;
  within?: string;
  anchor_secondary?: boolean;
  source?: { statute: string; article: string; quote: string; via: string };
  notes?: string[];
  refusal?: { code: string; reason: string; candidates?: string[] };
}

export const FROZEN_STATUSES = ['RULE_MAPPED', 'PARTIAL', 'UNKNOWN', 'CONTRACT_UNKNOWN'] as const;

export const DEADLINE_PRESETS: DeadlinePreset[] = [
  {
    preset_id: 'D02', name: '民事裁定上诉期', jc_slot: 'D02', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 10, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百七十一条第二款', quote: '当事人不服地方人民法院第一审裁定的，有权在裁定书送达之日起十日内向上一级人民法院提起上诉', via: 'JC w2b-u55 deadline_presets._OFFICIAL（逐字核验 2026-10-17）+ 蒸馏件 cn-appeal-deadline（10 日）' },
    notes: ['起算=裁定书送达次日；届满日为节假日顺延（民法典 204 条）', '可上诉裁定范围（不予受理/管辖异议/驳回起诉）须人工核对'],
  },
  {
    preset_id: 'D05', name: '答辩期（一审）', jc_slot: 'D05', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 15, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百二十八条', quote: '被告应当在收到之日起十五日内提出答辩状', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['境内被告 15 日；涉外无住所被告另有 30 日规则（不在本预设，列 UNKNOWN）', '上传日不替代送达日（锚点须为实际送达日）'],
  },
  {
    preset_id: 'D06', name: '管辖权异议（答辩期内）', jc_slot: 'D06', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 15, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百三十条', quote: '人民法院受理案件后，当事人对管辖权有异议的，应当在提交答辩状期间提出', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['非无条件独立 15 日：届满日=答辩期届满日（与 D05 同锚同口径）', '应诉管辖与级别/专属管辖限制另核'],
  },
  {
    preset_id: 'D08', name: '诉前保全后起诉/仲裁窗口', jc_slot: 'D08', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 30, direction: 'after', boundary_inclusive: true,
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百零四条第三款', quote: '申请人在人民法院采取保全措施后三十日内不依法提起诉讼或者申请仲裁的，人民法院应当解除保全', via: 'JC w2b-u55 _OFFICIAL（规则合同 boundaryInclusive=true：30 日届满含当日）' },
    notes: ['锚点=保全措施采取之日；本预设届满含当日（boundaryInclusive，JC 规则合同原样）', '措施采取时点与诉前保全裁定送达须人工核对'],
  },
  {
    preset_id: 'D09', name: '行政复议申请期', jc_slot: 'D09', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 60, direction: 'after',
    source: { statute: '中华人民共和国行政复议法（2024-01-01）', article: '第二十条第一款', quote: '可以自知道或者应当知道该行政行为之日起六十日内提出行政复议申请', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['法律规定申请期限超 60 日的除外条款不在本预设', '不可抗力/正当理由自障碍消除之日继续计算（中止）不在本预设，列 UNKNOWN'],
  },
  {
    preset_id: 'D10', name: '行政诉讼起诉期（直接起诉）', jc_slot: 'D10', status: 'RULE_MAPPED',
    period_type: 'months', length: 6, direction: 'after',
    source: { statute: '中华人民共和国行政诉讼法（2017-07-01）', article: '第四十六条第一款', quote: '公民、法人或者其他组织直接向人民法院提起诉讼的，应当自知道或者应当知道作出行政行为之日起六个月内提出', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['6 个月=对应日（月末夹取）', '复议后起诉 15 日（行诉法 45 条）不在本预设自动覆盖；不动产 20 年/其他 5 年最长保护期另核'],
  },
  {
    preset_id: 'D11', name: '申请再审期', jc_slot: 'D11', status: 'RULE_MAPPED',
    period_type: 'months', length: 6, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第二百一十六条', quote: '当事人申请再审，应当在判决、裁定发生法律效力后六个月内提出', via: 'JC w2b-u55 _OFFICIAL（2023 修正后条号 216）' },
    notes: ['锚点=判决裁定生效日（不以送达日自动替代）', '特定事由（民诉法 211 条第一/三/十二/十三项）自知悉日起算的分支不在本预设，列 UNKNOWN'],
  },
  {
    preset_id: 'D12', name: '劳动仲裁申请时效（一般）', jc_slot: 'D12', status: 'RULE_MAPPED',
    period_type: 'years', length: 1, direction: 'after', subject_param: 'wage_arrears_exception',
    source: { statute: '中华人民共和国劳动争议调解仲裁法（2008-05-01 施行至今未修正）', article: '第二十七条第一款/第四款', quote: '劳动争议申请仲裁的时效期间为一年。仲裁时效期间从当事人知道或者应当知道其权利被侵害之日起计算', via: 'JC w2b-u55 _OFFICIAL + 蒸馏件 cn-labor-arbitration-deadline（时效 1 年+拖欠报酬例外）' },
    notes: [
      '在职拖欠劳动报酬不受 1 年限制（27 条 4 款）：subject=wage_arrears_employment_ongoing → 具名输出「无普通截止候选」（零日期，非拒算）',
      '劳动关系终止的，应自终止之日起 1 年内提出（subject=wage_arrears_after_termination → 锚点=终止日）',
      '中止/中断不套民事统一规则（劳动时效另计），本预设不含中断重算',
    ],
  },
  {
    preset_id: 'D13', name: '申请执行时效', jc_slot: 'D13', status: 'RULE_MAPPED',
    period_type: 'years', length: 2, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第二百五十条', quote: '申请执行的期间为二年', via: 'JC w2b-u55 _OFFICIAL（起算三分支：规定履行期最后一日/分期最后一期届满日/未规定履行期的文书生效日）' },
    notes: ['三种起算类型须人工选锚点；中止中断适用诉讼时效规定（中断重算面本轮未实现，列 UNKNOWN）', '时效届满不等同权利消灭'],
  },
  {
    preset_id: 'D01', name: '民事／行政判决上诉期（JC 槽，捆绑语义）', jc_slot: 'D01', status: 'PARTIAL',
    refusal: {
      code: 'DEADLINE_PRESET_PARTIAL',
      reason: 'JC 槽捆绑民事+行政判决上诉期；行政判决上诉专属规则未在 JC 注册表定位（W2b-U19 冻结），涉外无住所另有 30 日规则。',
      candidates: ['民事判决上诉 15 日可走补位预设 S-APPEAL-CIVIL-J（双源互证：民诉法 171 条第一款引文+蒸馏件）', '行政判决上诉期仍 UNKNOWN（蒸馏件 15 日候选自注未附法条出处，单源不采）'],
    },
  },
  {
    preset_id: 'D03', name: '刑事判决上诉／抗诉期（JC 槽，捆绑语义）', jc_slot: 'D03', status: 'PARTIAL',
    refusal: { code: 'DEADLINE_PRESET_PARTIAL', reason: '被害人请求抗诉 5 日（刑诉法 229 条）与被告人/检察机关分主体覆盖未独立核（W2b-U19 冻结）。', candidates: ['被告人上诉 10 日可走补位预设 S-APPEAL-CRI-J（刑诉法 230 条引文+蒸馏件 10 日）'] },
  },
  {
    preset_id: 'D04', name: '刑事裁定上诉／抗诉期（JC 槽，捆绑语义）', jc_slot: 'D04', status: 'PARTIAL',
    refusal: { code: 'DEADLINE_PRESET_PARTIAL', reason: '检察机关抗诉覆盖未独立核、在押被告人上诉期无顺延分支（W2b-U19 冻结）。', candidates: ['裁定上诉 5 日可走补位预设 S-APPEAL-CRI-R（刑诉法 230 条引文+蒸馏件 5 日）'] },
  },
  {
    preset_id: 'D07', name: '劳动仲裁裁决不服起诉期（JC 槽）', jc_slot: 'D07', status: 'UNKNOWN',
    refusal: { code: 'DEADLINE_PRESET_UNKNOWN', reason: 'JC 版本化注册表无专属劳动裁决起诉 rule（W2b-U19 冻结 UNKNOWN 维持）。', candidates: ['产品补位预设 S-LAB-SUE（15 日起诉，按主体分叉）与 S-LAB-REVOKE（用人单位终局裁决 30 日撤销）承载该期间；JC 解挂后以 JC 面同形替换'] },
  },
  {
    preset_id: 'D14', name: '自定义期间（JC 槽）', jc_slot: 'D14', status: 'CONTRACT_UNKNOWN',
    refusal: { code: 'DEADLINE_PRESET_CONTRACT_UNKNOWN', reason: '任意用户自定义 preset 的 JC 合同未定位（W2b-U19 冻结 CONTRACT_UNKNOWN）。', candidates: ['纯日期排期走「通用期间计算」面（owner=product，回执明确标注非法律期限认定）'] },
  },
  {
    preset_id: 'S-APPEAL-CIVIL-J', name: '民事一审判决上诉期（境内当事人）', jc_slot: 'D01', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 15, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百七十一条第一款', quote: '当事人不服地方人民法院第一审判决的，有权在判决书送达之日起十五日内向上一级人民法院提起上诉', via: 'JC w2b-u55 _OFFICIAL 逐字引文 + 蒸馏件 cn-appeal-deadline（民事一审判决 15 天）双源互证' },
    notes: ['起算=送达次日；届满节假日顺延', '涉外无住所当事人上诉期为另一 30 日规则（不在本预设）；行政判决上诉期仍 UNKNOWN（蒸馏件单源未附条号不采）', '是否上诉属法律判断，工具只算期间'],
  },
  {
    preset_id: 'S-APPEAL-CRI-J', name: '刑事判决上诉期（被告人/当事人）', jc_slot: 'D03', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 10, direction: 'after', no_postpone: true,
    source: { statute: '中华人民共和国刑事诉讼法（2018-10-26）', article: '第二百三十条', quote: '不服判决的上诉和抗诉的期限为十日，不服裁定的上诉和抗诉的期限为五日，从接到判决书、裁定书的第二日起算', via: 'JC w2b-u55 _OFFICIAL 逐字引文 + 蒸馏件 cn-appeal-deadline（刑事判决 10 天）双源互证' },
    notes: ['接到判决书之第二日起算（条文明示次日起算）', '在押被告人上诉期无节假日顺延分支（inCustody）须人工核——本预设默认按通则顺延，no_postpone 参数可显式关闭顺延', '被害人请求抗诉 5 日（229 条）/检察机关抗诉分主体不在本预设，列 UNKNOWN'],
  },
  {
    preset_id: 'S-APPEAL-CRI-R', name: '刑事裁定上诉期（被告人/当事人）', jc_slot: 'D04', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 5, direction: 'after', no_postpone: true,
    source: { statute: '中华人民共和国刑事诉讼法（2018-10-26）', article: '第二百三十条', quote: '不服判决的上诉和抗诉的期限为十日，不服裁定的上诉和抗诉的期限为五日，从接到判决书、裁定书的第二日起算', via: 'JC w2b-u55 _OFFICIAL 逐字引文 + 蒸馏件 cn-appeal-deadline（刑事裁定 5 天）双源互证' },
    notes: ['接到裁定书之第二日起算', '检察机关抗诉覆盖未独立核，列 UNKNOWN；no_postpone 参数可显式关闭顺延'],
  },
  {
    preset_id: 'S-LAB-SUE', name: '劳动仲裁裁决不服起诉期（劳动者 15 日）', jc_slot: 'D07', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 15, direction: 'after', subject_param: 'labor_sue_subject',
    source: { statute: '中华人民共和国劳动法（2018 修正）第八十三条 / 劳动争议调解仲裁法第四十八条、第五十条', article: '劳动法 83 条（15 日起诉）+调解仲裁法 48 条（劳动者对终局裁决 15 日起诉）/50 条（其他裁决各方 15 日起诉）', quote: '当事人对本法第四十七条规定以外的其他劳动争议案件的仲裁裁决不服的，可以自收到仲裁裁决书之日起十五日内向人民法院提起诉讼（调解仲裁法 50 条，JC _OFFICIAL 逐字引文）', via: '蒸馏件 cn-labor-arbitration-deadline（15 日起诉期按主体分叉，SUPPORTED）+ JC w2b-u55 _OFFICIAL 官方时点引文' },
    notes: [
      '主体分叉：劳动者对终局裁决不服→15 日内起诉（48 条）；非终局裁决双方均可 15 日内起诉（50 条）',
      '用人单位对终局裁决不得起诉，仅可 30 日内向中院申请撤销（49 条）→ subject=employer_final 时本预设具名改指 S-LAB-REVOKE，拒出日期',
    ],
  },
  {
    preset_id: 'S-LAB-REVOKE', name: '用人单位申请撤销终局裁决期（30 日向中院）', jc_slot: 'D07', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 30, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第四十九条', quote: '（用人单位有证据证明本法第四十七条规定的仲裁裁决有法定情形之一的）可以自收到仲裁裁决书之日起三十日内向劳动争议仲裁委员会所在地的中级人民法院申请撤销裁决', via: '蒸馏件 cn-labor-arbitration-deadline（用人单位终局裁决不得起诉仅 30 日撤销，SUPPORTED）；49 条引文系蒸馏件转述口径' },
    notes: ['仅用人单位可走此预设；49 条法定情形清单（六项）是否成立属法律判断，工具只算期间', '49 条引文为蒸馏件转述（非逐字），条号与转述口径已标明'],
  },
  {
    preset_id: 'S-LAB-ACCEPT', name: '仲裁受理决定期（5 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 5, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第二十九条', quote: '仲裁委员会收到仲裁申请之日起五日内，认为符合受理条件的，应当受理（办案规则 80 条口径：五日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（审查受理收到申请后 5 日内决定，29 条；口径=工作日）' },
    notes: ['五日按工作日计（办案规则 80 条：三日五日十日指工作日）', '29 条引文为转述口径，已标明'],
  },
  {
    preset_id: 'S-LAB-ANSWER', name: '仲裁答辩期（10 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 10, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第三十条', quote: '被申请人收到仲裁申请书副本后十日内向劳动争议仲裁委员会提交答辩书（办案规则 80 条口径：十日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（答辩期收到副本后 10 日，30 条；口径=工作日）' },
    notes: ['十日按工作日计；锚点=收到仲裁申请书副本送达日', '管辖权异议/反申请均须在答辩期满前提出（办案规则 10 条/36 条）→ 同锚出 S-LAB-JURIS/S-LAB-COUNTER 同日届满'],
  },
  {
    preset_id: 'S-LAB-JURIS', name: '仲裁管辖权异议（答辩期满前）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 10, direction: 'after', within: 'S-LAB-ANSWER',
    source: { statute: '劳动人事争议仲裁办案规则（2017 施行）', article: '第十条', quote: '管辖权异议应以书面形式在答辩期满前提出', via: '蒸馏件 cn-labor-arbitration-deadline（办案规则 10 条）' },
    notes: ['届满日=答辩期届满日（与 S-LAB-ANSWER 同锚同值）', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-COUNTER', name: '仲裁反申请（答辩期内，受理决定 5 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 10, direction: 'after', within: 'S-LAB-ANSWER',
    source: { statute: '劳动人事争议仲裁办案规则', article: '第三十六条', quote: '反申请在答辩期内提出、5 日内决定是否受理', via: '蒸馏件 cn-labor-arbitration-deadline（办案规则 36 条）' },
    notes: ['届满日=答辩期届满日；反申请受理决定另按 5 工作日（同 S-LAB-ACCEPT 口径）', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-HEAR-NOTICE', name: '开庭通知最迟送达日（开庭前 5 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 5, direction: 'before_until',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第三十五条', quote: '仲裁庭应当在开庭五日前，将开庭日期、地点书面通知双方当事人（办案规则 80 条口径：五日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（开庭通知应于开庭前 5 日送达双方，35 条）' },
    notes: ['本预设方向为回溯：锚点=开庭日，届满日=开庭日前第 5 个工作日（开庭日本身不计入）', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-POSTPONE', name: '延期开庭申请最迟日（开庭前 3 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 3, direction: 'before_until',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第三十五条第二款', quote: '当事人有正当理由的，可以在开庭三日前请求延期开庭（办案规则 80 条口径：三日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（延期开庭申请应在开庭前 3 日提出，35 条 2 款；蒸馏件并纠正源文表格 38 条误写）' },
    notes: ['回溯：届满日=开庭日前第 3 个工作日', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-TRIAL', name: '仲裁审理期限（受理后 45 自然日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 45, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第四十三条', quote: '仲裁庭裁决劳动争议案件，应当自劳动争议仲裁委员会受理仲裁申请之日起四十五日内结束（办案规则 80 条口径：四十五日=自然日）', via: '蒸馏件 cn-labor-arbitration-deadline（审限受理后 45 日、43 条；蒸馏件并纠正源文 45 条误写）' },
    notes: ['四十五日=自然日（口径表）', '案情复杂经批准可延长不超过 15 日（同条）→ 延长上限另出 S-LAB-TRIAL-EXT'],
  },
  {
    preset_id: 'S-LAB-TRIAL-EXT', name: '仲裁审限延长上限（+15 自然日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 15, direction: 'after', anchor_secondary: true,
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第四十三条', quote: '案情复杂需要延期的，经劳动争议仲裁委员会主任批准，可以延期并书面通知当事人，但是延长期限不得超过十五日', via: '蒸馏件 cn-labor-arbitration-deadline（43 条）' },
    notes: ['锚点=审限届满日（二级锚：请求须先算出 S-LAB-TRIAL 届满日作为本预设锚点）', '延长是"不得超过 15 日"的上限口径，非自动顺延'],
  },
];

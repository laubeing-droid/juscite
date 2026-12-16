// 来源：juscite-doc-worker-261205-v1.3.7 source/out-tests/main/services/complaintService.js
// （仓库无许可文件=NONE，按业主 2026-12-08 取材方式照搬；来源登记见 PROVENANCE.md
// P02-W05 节与本目录 SOURCE.md）。P02-W05 复制为 ESM：仅替换三处宿主依赖——
// ① Electron app 资源路径 → 模板路径注入参数；② caseService → 调用方注入
// （现 cases 公开取数）；③ Drizzle 每案知识库 → 注入 node:sqlite（docs 同库履历）。
// complaintTypeOptions/complaintElements 与预填/表单→模板数据/导出算法保原。
// 模板标签是 Docxtemplater {x} 语法，与现 Python docxtpl（Jinja）不兼容——按记录
// 保 PizZip+Docxtemplater 窄导出函数（两个依赖钉原已安装版本，本目录 vendor/），
// 不为去依赖硬改模板。原 nullGetter 静默空串会丢缺项：改为映射【待核实】并收集
// missingFields 清单（A0991）。预填按当事人角色映射：委托人≠必然原告，角色未知
// 留待核，不从材料猜（A0726/K0265）。
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import PizZip from '../../vendor/pizzip/js/index.js';
import Docxtemplater from '../../vendor/docxtemplater/js/docxtemplater.js';

const complaintTypeOptions = [
    {
        id: 'private-lending',
        label: '民间借贷纠纷起诉状',
        description: '适用于自然人之间或自然人与企业之间的借贷纠纷。'
    }
];
const complaintElements = [
    {
        key: 'plaintiffName',
        label: '原告姓名/名称',
        required: true,
        placeholder: '请输入原告姓名或单位名称',
        legalHint: '与身份证件或营业执照一致，避免简称。'
    },
    {
        key: 'plaintiffGender',
        label: '原告性别',
        required: false,
        placeholder: '如：男 / 女',
        legalHint: '自然人建议填写，单位原告可留空。'
    },
    {
        key: 'plaintiffIdNumber',
        label: '原告证件号',
        required: true,
        placeholder: '请输入原告身份证号/统一社会信用代码',
        legalHint: '用于准确识别主体身份，建议与证据材料一致。'
    },
    {
        key: 'plaintiffAddress',
        label: '原告住址/住所地',
        required: true,
        placeholder: '请输入原告详细住址或住所地',
        legalHint: '用于送达和管辖判断，建议精确到门牌号。'
    },
    {
        key: 'plaintiffPhone',
        label: '原告联系方式',
        required: false,
        placeholder: '请输入联系电话',
        legalHint: '建议填写常用手机号，便于法院联系。'
    },
    {
        key: 'defendantName',
        label: '被告姓名/名称',
        required: true,
        placeholder: '请输入被告姓名或单位名称',
        legalHint: '名称应与借条、转账记录等证据保持一致。'
    },
    {
        key: 'defendantGender',
        label: '被告性别',
        required: false,
        placeholder: '如：男 / 女',
        legalHint: '自然人建议填写，单位被告可留空。'
    },
    {
        key: 'defendantIdNumber',
        label: '被告证件号',
        required: false,
        placeholder: '请输入被告身份证号/统一社会信用代码',
        legalHint: '如未知可先留空，并在事实理由中说明。'
    },
    {
        key: 'defendantAddress',
        label: '被告住址/住所地',
        required: true,
        placeholder: '请输入被告详细住址或住所地',
        legalHint: '与法院送达、管辖紧密相关，尽量准确。'
    },
    {
        key: 'defendantPhone',
        label: '被告联系方式',
        required: false,
        placeholder: '请输入联系电话（如有）',
        legalHint: '有助于法院联系被告，未知可留空。'
    },
    {
        key: 'loanPrincipal',
        label: '借款本金',
        required: true,
        placeholder: '请输入借款本金（元）',
        legalHint: '建议与借条、转账金额保持一致，并注明币种。'
    },
    {
        key: 'loanDate',
        label: '借款发生日期',
        required: true,
        placeholder: '如：2025-03-10',
        legalHint: '用于确定借贷关系形成时间和诉讼时效起算。'
    },
    {
        key: 'loanPurpose',
        label: '借款用途',
        required: false,
        placeholder: '如：经营周转 / 个人消费',
        legalHint: '可辅助说明借贷真实背景。'
    },
    {
        key: 'interestRate',
        label: '约定利率',
        required: false,
        placeholder: '如：年利率 10%',
        legalHint: '注意利率主张需符合当期司法保护上限。'
    },
    {
        key: 'repaymentDeadline',
        label: '约定还款日期',
        required: true,
        placeholder: '如：2025-06-30',
        legalHint: '与逾期责任起算密切相关。'
    },
    {
        key: 'overdueStartDate',
        label: '逾期起算日期',
        required: true,
        placeholder: '如：2025-07-01',
        legalHint: '通常为约定还款日次日。'
    },
    {
        key: 'factsAndReasons',
        label: '事实与理由',
        required: true,
        placeholder: '请描述借款经过、履行情况、违约情况等',
        legalHint: '按时间线描述关键事实，避免情绪化表述。'
    },
    {
        key: 'evidenceSummary',
        label: '证据清单摘要',
        required: true,
        placeholder: '如：借条、转账记录、催款记录、聊天记录等',
        legalHint: '先列证据名称与证明目的，后续可细化证据目录。'
    }
];
function toDateText(input) {
    if (!input) return '';
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) return String(input);
    return date.toISOString().slice(0, 10);
}
function trimOrEmpty(input) {
    return String(input ?? '').trim();
}
function sanitizeFileName(name) {
    return name.replace(/[\\/:*?"<>|]/g, '-').trim() || '民事起诉状';
}
function escapeHtml(input) {
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
export function buildComplaintExportHtml(documentText) {
    const body = documentText
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
        .map((line, index) => {
        const safe = escapeHtml(line);
        if (index === 0)
            return `<h1>${safe}</h1>`;
        return `<p>${safe}</p>`;
    })
        .join('');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>民事起诉状</title>
  <style>
    body {
      font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
      color: #111827;
      margin: 40px 48px;
      line-height: 1.85;
      font-size: 14px;
    }
    h1 {
      font-size: 22px;
      text-align: center;
      margin: 0 0 28px;
    }
    p {
      margin: 0 0 12px;
      white-space: pre-wrap;
      word-break: break-word;
      text-indent: 2em;
    }
    .notice {
      margin-top: 36px;
      font-size: 12px;
      color: #6b7280;
      font-style: italic;
      text-indent: 0;
    }
  </style>
</head>
<body>
  ${body}
  <p class="notice">本起诉状为律师工作底稿导出版本，请在提交前再次审阅并确认内容。</p>
</body>
</html>`;
}
// 角色感知预填（A0991：委托人字段不得默认变原告）：clientRole 由现 cases 当事人
// 角色映射而来（'原告'→plaintiff，'被告'→defendant，其余/缺省→unknown 待核）。
// 被告时只把委托人写入被告相关字段提示，不预填 plaintiffName；未知角色列为缺项
// 提示，不从材料猜（A0726）。
export function buildCasePrefillSuggestion(caseInfo) {
    const values = {};
    const sourceByField = {};
    const missingFieldHints = [
        '被告姓名/名称',
        '借款本金',
        '借款发生日期',
        '约定还款日期',
        '逾期起算日期',
        '证据清单摘要'
    ];
    const client = trimOrEmpty(caseInfo.client);
    const caseName = trimOrEmpty(caseInfo.name);
    const role = trimOrEmpty(caseInfo.clientRole ?? caseInfo.role);
    if (client && (role === '原告' || role === 'plaintiff')) {
        values.plaintiffName = client;
        sourceByField.plaintiffName = 'cases.client';
    } else if (client && (role === '被告' || role === 'defendant')) {
        // 委托人为被告：不得预填为原告；先列待核，角色材料齐后由律师改表。
        missingFieldHints.unshift('原告姓名/名称（我方委托人为被告，不能预填原告，请明确原告主体）');
    } else if (client) {
        // 角色不明：留待核，不猜原告/被告。
        missingFieldHints.unshift('我方当事人诉讼角色（原告/被告待核，不预填）');
    }
    if (caseName) {
        values.factsAndReasons = `案件：${caseName}`;
        sourceByField.factsAndReasons = 'cases.name';
    }
    const missingInfoMessage = missingFieldHints.length > 0
        ? `当前案件档案缺少以下信息，请补充：${missingFieldHints.join('、')}`
        : null;
    return {
        caseId: caseInfo.id,
        values,
        sourceByField,
        missingFieldHints,
        missingInfoMessage
    };
}
// 宿主依赖注入：caseService 由调用方给 { getCase(id), listCases(scope) }。
export function listRefillableCases(caseService) {
    const allCases = caseService.listCases('all');
    return allCases.map((item) => ({
        id: item.id,
        name: item.name,
        client: item.client,
        clientRole: item.clientRole ?? '',
        filedAt: toDateText(item.filedAt)
    }));
}
export function getCasePrefillSuggestion(caseId, caseService) {
    const caseInfo = caseService.getCase(caseId);
    if (!caseInfo)
        return null;
    return buildCasePrefillSuggestion(caseInfo);
}
export function listComplaintTypeOptions() {
    return complaintTypeOptions;
}
export function listComplaintElementsByType(typeId) {
    if (typeId !== 'private-lending')
        return [];
    return complaintElements;
}
export function getComplaintFormConfig() {
    return {
        complaintTypes: listComplaintTypeOptions(),
        elementsByType: {
            'private-lending': listComplaintElementsByType('private-lending')
        }
    };
}
export function getComplaintExportBaseName(caseName) {
    const dateText = new Date().toISOString().slice(0, 10);
    const prefix = sanitizeFileName(caseName ?? '未关联案件');
    return `${prefix}-民事起诉状-${dateText}`;
}
// ── 履历（Drizzle 每案库 → 注入 node:sqlite，docs 同库表 complaint_documents）──
export function ensureComplaintSchema(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS complaint_documents (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      document_text TEXT NOT NULL DEFAULT '',
      claim_amounts TEXT NOT NULL DEFAULT '{}',
      elements_snapshot TEXT NOT NULL DEFAULT '{}',
      missing_fields TEXT NOT NULL DEFAULT '[]',
      template_id TEXT NOT NULL DEFAULT '',
      template_revision INTEGER NOT NULL DEFAULT 0,
      template_name TEXT NOT NULL DEFAULT '',
      last_export_document_id TEXT NOT NULL DEFAULT '',
      last_export_revision INTEGER,
      reviewed_at TEXT,
      last_exported_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
}
const rowToDto = (row) => row && ({
    id: row.id,
    caseId: row.case_id,
    documentText: row.document_text,
    claimAmounts: JSON.parse(row.claim_amounts || '{}'),
    elementsSnapshot: JSON.parse(row.elements_snapshot || '{}'),
    missingFields: JSON.parse(row.missing_fields || '[]'),
    templateId: row.template_id,
    templateRevision: row.template_revision,
    templateName: row.template_name,
    lastExportedDocxDocumentId: row.last_export_document_id || null,
    lastExportedRevision: row.last_export_revision ?? null,
    reviewedAt: row.reviewed_at,
    lastExportedAt: row.last_exported_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
});
export function saveComplaintDocument(db, input) {
    if (!input.caseId) {
        throw new Error('起诉状文档必须关联案件后才能保存到案件工作空间');
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO complaint_documents
      (id, case_id, document_text, claim_amounts, elements_snapshot, missing_fields, template_id, template_revision, template_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, input.caseId, input.documentText ?? '', JSON.stringify(input.claimAmounts ?? {}),
        JSON.stringify(input.elementsSnapshot ?? {}), JSON.stringify(input.missingFields ?? []),
        input.templateId ?? '', input.templateRevision ?? 0, input.templateName ?? '', now, now);
    return getComplaintDocument(db, id);
}
export function getComplaintDocument(db, id) {
    const row = db.prepare('SELECT * FROM complaint_documents WHERE id = ?').get(id);
    return rowToDto(row);
}
export function listComplaintDocumentsByCase(db, caseId) {
    return db.prepare('SELECT * FROM complaint_documents WHERE case_id = ? ORDER BY created_at DESC LIMIT 100')
        .all(caseId).map(rowToDto);
}
export function updateComplaintDocument(db, id, fields) {
    const located = db.prepare('SELECT * FROM complaint_documents WHERE id = ?').get(id);
    if (!located)
        throw new Error('起诉状文档不存在');
    if (fields.caseId && fields.caseId !== located.case_id) {
        throw new Error('起诉状文档不支持跨案件工作空间迁移');
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE complaint_documents SET document_text=?, claim_amounts=?, elements_snapshot=?,
      missing_fields=?, template_id=?, template_revision=?, template_name=?, updated_at=? WHERE id=?`)
        .run(fields.documentText ?? located.document_text,
        JSON.stringify(fields.claimAmounts ?? JSON.parse(located.claim_amounts || '{}')),
        JSON.stringify(fields.elementsSnapshot ?? JSON.parse(located.elements_snapshot || '{}')),
        JSON.stringify(fields.missingFields ?? JSON.parse(located.missing_fields || '[]')),
        fields.templateId ?? located.template_id, fields.templateRevision ?? located.template_revision,
        fields.templateName ?? located.template_name, now, id);
    const updated = db.prepare('SELECT * FROM complaint_documents WHERE id = ?').get(id);
    if (!updated)
        throw new Error('起诉状文档更新后读取失败');
    return rowToDto(updated);
}
// reviewedAt 仅记录用户点击复核的时间戳，不当法律正确性证书。
export function markComplaintDocumentReviewed(db, id) {
    const located = db.prepare('SELECT * FROM complaint_documents WHERE id = ?').get(id);
    if (!located)
        throw new Error('起诉状文档不存在');
    const now = new Date().toISOString();
    db.prepare('UPDATE complaint_documents SET reviewed_at=?, updated_at=? WHERE id=?').run(now, now, id);
    return getComplaintDocument(db, id);
}
export function recordComplaintExport(db, input) {
    if (!input.documentId)
        return null;
    const existing = db.prepare('SELECT * FROM complaint_documents WHERE id = ?').get(input.documentId);
    if (!existing)
        throw new Error('起诉状文档不存在，无法记录导出结果');
    const now = new Date().toISOString();
    // 成稿走现 docs documents/doc_versions：这里只记录成稿 docId 与 revision 和导出时间。
    db.prepare(`UPDATE complaint_documents SET last_export_document_id=?, last_export_revision=?,
      last_exported_at=?, updated_at=? WHERE id=?`)
        .run(input.documentId ?? existing.last_export_document_id ?? '',
        input.revision ?? existing.last_export_revision ?? null, now, now, input.documentId);
    return getComplaintDocument(db, input.documentId);
}
// 纯文本整稿导出（原 buildComplaintParagraphs 用 docx 包；此窄路径按原版式生成
// DOCX 字节，由调用方登记现 docs documents，不直接写盘）。
export async function exportComplaintToDocx(documentText) {
    const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx');
    const lines = documentText
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter((line, index, arr) => line.length > 0 || (index > 0 && arr[index - 1]?.length > 0));
    const children = lines.map((line, index) => {
        if (index === 0) {
            return new Paragraph({ text: line, heading: HeadingLevel.TITLE });
        }
        return new Paragraph({
            children: [new TextRun({ text: line, size: 24 })],
            spacing: { after: 180 }
        });
    });
    children.push(new Paragraph({ text: '' }), new Paragraph({
        children: [
            new TextRun({
                text: '本起诉状为律师工作底稿导出版本，请在提交前再次审阅并确认内容。',
                size: 18,
                color: '888888',
                italics: true
            })
        ]
    }));
    const doc = new Document({ sections: [{ children }] });
    return Buffer.from(await Packer.toBuffer(doc));
}
// ── Word 模板导出（PizZip + Docxtemplater 窄导出；宿主路径 → templatePath 注入）──
// 将表单数据转换为模板变量（对数组字段取第一个元素填充模板，原算法保原）。
export function formToTemplateData(form) {
    const pn = form.plaintiffNaturalList[0] || {
        name: '', gender: '', birthDate: '', ethnicity: '', idType: '', idNumber: '',
        workUnit: '', position: '', phone: '', address: '', currentAddress: ''
    };
    const pl = form.plaintiffLegalList[0] || {
        name: '', address: '', registeredAddress: '', legalRep: '', legalRepPosition: '',
        phone: '', creditCode: '', entityType: ''
    };
    const att = form.attorneyList[0] || { has: '', name: '', unit: '', position: '', phone: '', authScope: '' };
    const delivery = form.deliveryAddressList[0] || { address: '', contact: '', phone: '' };
    const dn = form.defendantNaturalList[0] || {
        name: '', gender: '', birthDate: '', ethnicity: '', idType: '', idNumber: '',
        workUnit: '', position: '', phone: '', address: '', currentAddress: ''
    };
    const dl = form.defendantLegalList[0] || {
        name: '', address: '', registeredAddress: '', legalRep: '', legalRepPosition: '',
        phone: '', creditCode: '', entityType: ''
    };
    const tn = form.thirdPartyNaturalList[0] || {
        name: '', gender: '', birthDate: '', ethnicity: '', idType: '', idNumber: '',
        workUnit: '', position: '', phone: '', address: '', currentAddress: ''
    };
    const principal = form.principal;
    const interest = form.interest;
    const j = form.jurisdiction;
    const f = form.facts;
    const m = f.mortgageList[0] || {
        hasContract: '', signDate: '', guarantor: '', collateral: '', isMaxAmount: '',
        determinationDate: '', amount: '', registered: ''
    };
    const g = f.guaranteeList[0] || { has: '', signDate: '', guarantor: '', mainContent: '', method: '' };
    const earlyRepayment = form.earlyRepaymentList[0] || { hasEarlyRepayment: '', type: '' };
    const preservationMeasure = form.preservationMeasureList[0] || {
        hasPreservation: '', preservationCourt: '', preservationDate: ''
    };
    const lenderBorrower = f.lenderBorrowerList[0] || { lender: '', borrower: '' };
    const loanAmount = f.loanAmountList[0] || { agreedAmount: '', actualAmount: '' };
    const loanTerm = f.loanTermList[0] || { isOverdue: '', agreedTermStart: '', agreedTermEnd: '' };
    const interestRate = f.interestRateList[0] || {
        interestRate: '', interestRatePeriod: '', interestRateClause: ''
    };
    const loanProvide = f.loanProvideList[0] || { loanProvideDate: '', loanProvideAmount: '' };
    const repaymentStatus = f.repaymentStatusList[0] || {
        repaidPrincipal: '', repaidInterest: '', paidInterestUntil: ''
    };
    const overdueStatus = f.overdueStatusList[0] || { hasOverdue: '', overdueDate: '', overdueTotal: '' };
    return {
        pn_name: pn.name || '',
        pn_gender: pn.gender || '',
        pn_birthDate: pn.birthDate ? pn.birthDate.replace(/年|月|日/g, '').split(/[-/]/)[0] || '' : '',
        pn_birthMonth: pn.birthDate ? pn.birthDate.replace(/年|月|日/g, '').split(/[-/]/)[1] || '' : '',
        pn_birthDay: pn.birthDate ? pn.birthDate.replace(/年|月|日/g, '').split(/[-/]/)[2] || '' : '',
        pn_ethnicity: pn.ethnicity || '',
        pn_workUnit: pn.workUnit || '',
        pn_position: pn.position || '',
        pn_phone: pn.phone || '',
        pn_address: pn.address || '',
        pn_currentAddress: pn.currentAddress || '',
        pl_name: pl.name || '',
        pl_address: pl.address || '',
        pl_registeredAddress: pl.registeredAddress || '',
        pl_legalRep: pl.legalRep || '',
        pl_legalRepPosition: pl.legalRepPosition || '',
        pl_phone: pl.phone || '',
        pl_creditCode: pl.creditCode || '',
        pl_entityType: pl.entityType || '',
        att_has: att.has === '有' ? '☑' : '☐',
        att_name: att.name || '',
        att_unit: att.unit || '',
        att_position: att.position || '',
        att_phone: att.phone || '',
        att_authScope: att.authScope || '',
        delivery_address: delivery.address || '',
        delivery_contact: delivery.contact || '',
        delivery_phone: delivery.phone || '',
        dn_name: dn.name || '',
        dn_gender: dn.gender || '',
        dn_birthDate: dn.birthDate || '',
        dl_name: dl.name || '',
        dl_address: dl.address || '',
        dl_legalRep: dl.legalRep || '',
        dl_creditCode: dl.creditCode || '',
        tn_name: tn.name || '',
        tn_gender: tn.gender || '',
        principal_untilDate: principal.untilDate || '',
        principal_content: principal.content || '',
        principal_calcMethod: principal.calcMethod || '',
        principal_untilActualRepayment: principal.untilActualRepayment ? '☑' : '☐',
        interest_untilDate: interest.untilDate || '',
        interest_amount: interest.amount || '',
        interest_calcMethod: interest.calcMethod || '',
        interest_untilActualRepayment: interest.untilActualRepayment ? '☑' : '☐',
        earlyRepayment_has: earlyRepayment.hasEarlyRepayment === '是' ? '☑' : '☐',
        earlyRepayment_type: earlyRepayment.type || '',
        guaranteeRights_has: form.guaranteeRightsHas === '是' ? '☑' : '☐',
        guaranteeRights_content: form.guaranteeRights || '',
        debtCosts_has: form.debtCostsHas === '是' ? '☑' : '☐',
        debtCosts_detail: form.debtCosts || '',
        otherRequests: form.otherRequests || '',
        totalAmount: form.totalAmount || '',
        legalBasis_contract: form.legalBasisContract || '',
        legalBasis_law: form.legalBasisLaw || '',
        jurisdiction_has: j.hasArbitrationClause === '有' ? '☑' : '☐',
        jurisdiction_clause: j.arbitrationClauseContent || '',
        preservation_has: preservationMeasure.hasPreservation === '是' ? '☑' : '☐',
        preservation_court1: preservationMeasure.preservationCourt || '',
        preservation_date1: preservationMeasure.preservationDate || '',
        preservation_court2: j.preservationCourt2 || '',
        preservation_date2: j.preservationDate2 || '',
        preservation_seeking: j.seekingPreservation === '是' ? '☑' : '☐',
        facts_contractInfo: f.contractInfoList[0] || '',
        facts_lender: lenderBorrower.lender || '',
        facts_borrower: lenderBorrower.borrower || '',
        facts_agreedAmount: loanAmount.agreedAmount || '',
        facts_actualAmount: loanAmount.actualAmount || '',
        facts_isOverdue: loanTerm.isOverdue === '是' ? '☑' : '☐',
        facts_termStart: loanTerm.agreedTermStart || '',
        facts_termEnd: loanTerm.agreedTermEnd || '',
        facts_interestRate: interestRate.interestRate || '',
        facts_interestRatePeriod: interestRate.interestRatePeriod || '',
        facts_interestRateClause: interestRate.interestRateClause || '',
        facts_loanProvideDate: loanProvide.loanProvideDate || '',
        facts_loanProvideAmount: loanProvide.loanProvideAmount || '',
        facts_repaidPrincipal: repaymentStatus.repaidPrincipal || '',
        facts_repaidInterest: repaymentStatus.repaidInterest || '',
        facts_paidInterestUntil: repaymentStatus.paidInterestUntil || '',
        facts_hasOverdue: overdueStatus.hasOverdue === '是' ? '☑' : '☐',
        facts_overdueDate: overdueStatus.overdueDate || '',
        facts_overdueDays: overdueStatus.overdueTotal || '',
        mortgage_has: m.hasContract === '是' ? '☑' : '☐',
        mortgage_signDate: m.signDate || '',
        mortgage_guarantor: m.guarantor || '',
        mortgage_collateral: m.collateral || '',
        mortgage_isMaxAmount: m.isMaxAmount === '是' ? '☑' : '☐',
        mortgage_determinationDate: m.determinationDate || '',
        mortgage_amount: m.amount || '',
        mortgage_registered: m.registered === '是' ? '☑' : '☐',
        guarantee_has: g.has === '是' ? '☑' : '☐',
        guarantee_signDate: g.signDate || '',
        guarantee_guarantor: g.guarantor || '',
        guarantee_mainContent: g.mainContent || '',
        guarantee_method: g.method || '',
        facts_otherNotes: f.otherNotes || '',
        facts_evidenceList: f.evidenceList || '',
        current_date: new Date().toLocaleDateString('zh-CN', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        })
    };
}
// 使用模板导出起诉状（填表式）。返回 { bytes, missingFields }：未提供的模板变量
// 映射为【待核实】（A0991：原 nullGetter 空串静默丢缺项）并逐项列 missingFields，
// 不静默空白；输出字节由调用方经现 docs documents/doc_versions 登记。
// deps.templatePath 缺失时具名拒绝（不再走 Electron app 资源路径）。
export function exportComplaintFromTemplate(form, deps = {}) {
    const templatePath = deps.templatePath;
    if (!templatePath) {
        throw new Error('缺少模板路径（deps.templatePath）');
    }
    let templateContent;
    try {
        templateContent = readFileSync(templatePath, 'binary');
    } catch (error) {
        throw new Error(`模板文件不存在: ${templatePath}`);
    }
    const zip = new PizZip(templateContent);
    const missingFields = [];
    const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
        // 缺变量不静默空串：占位【待核实】并记入 missingFields（原 nullGetter 改造）。
        nullGetter: (part) => {
            const tag = typeof part === 'string' ? part : (part?.value ?? part?.mod ?? '?');
            const name = String(tag || '').trim();
            if (name && !missingFields.includes(name)) missingFields.push(name);
            return '【待核实】';
        }
    });
    // 空字符串同样不静默（Docxtemplater 对 '' 不走 nullGetter）：映射统一改为
    // 【待核实】并逐项列缺（A0991：缺借款日期/利率不静默空白，正文保留待核并列缺项）。
    const templateData = Object.fromEntries(Object.entries(formToTemplateData(form)).map(([key, value]) => {
        if (typeof value === 'string' && value.trim() === '') {
            if (!missingFields.includes(key)) missingFields.push(key);
            return [key, '【待核实】'];
        }
        return [key, value];
    }));
    doc.render(templateData);
    const output = doc.getZip().generate({
        type: 'nodebuffer',
        compression: 'DEFLATE'
    });
    return { bytes: output, missingFields };
}

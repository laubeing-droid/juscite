/**
 * P02-W09 A0032/A0033/A0034：同一文书交付模块（受众摘要/书面决议/纪要共用）。
 * P02-W59 A0329/A0330/A0336：合规方法交付串行扩展（attachComplianceManifest）——
 * PIA/核心政策/地区补充三类交付行 + 同版本成套 manifest 输出（PIA 产物/内部意见/
 * 条件表分列、上游版本推进后旧件标 stale、内部意见与员工正文分离核销），不另建正文库。
 *
 * 语义来源（多来源综合，函数级引用非复制，均不逐字节复制来源文件）：
 * - diligence commercial-legal stakeholder-summary（长度阈值 Under 200 words/Slack 150、
 *   收件人核销、未真实登记不写 tracked 的断言纪律、受众×术语表）；
 * - diligence corporate-legal written-consent（重大动作+当天急签不产出假 ready、
 *   无 seed 不自称 house format、未收签字仍是草稿/待签）；
 * - diligence corporate-legal board-minutes（实际出席覆盖邀请、材料为空留 placeholder、
 *   回避/弃权使各议题人数可核、quorum 未知不写 confirmed、清洁纪要与内部核对稿分离）。
 * 落地口径见各 SKILL.md 资产（packaging/assets-src/skills/claude-*）与其 SOURCE.md。
 *
 * 职责：
 * - 草稿快照：内部说明（internal_notes）与清洁稿（clean_copy）同行分离存；
 * - 实际登记/来源追踪：登记走现 documents/doc_versions（docs.createDocument
 *   artifact_role='deliverable'，source_of=review:<id>@<rev>），不另起文书主库；
 * - 确定性长度核销与收件人核对（本文件导出的纯函数，可 node 直调）；
 * - 状态机不含 delivered：draft → pending_signature → registered → sent；
 *   草稿永不显示已发送；markSent 要求已登记且带证据注记（SMTP 接纳不写已送达）；
 * - 白话解释派生文档（A0643）：登记派生件（source_of=derived:<id>@<rev>），canonical 不反写。
 */
const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const nowIso = () => new Date().toISOString()

/** A0032 摘要四件套 + A0033/A0034 决议/纪要 + P02-W59 合规三类（内部 PIA/核心政策/地区补充）。 */
const DELIVERY_KINDS = ['stakeholder-summary', 'written-consent', 'board-minutes', 'plain-language-explanation',
  'pia', 'policy-core', 'policy-supplement']
/** P02-W59 合规 manifest 聚合的交付类型（成套产物同版本对账的面）。 */
const COMPLIANCE_KINDS = ['pia', 'policy-core', 'policy-supplement']
const DELIVERY_STATUSES = ['draft', 'pending_signature', 'registered', 'sent']
/** written-consent Review flag — major one-off 清单（原文 Step 1 分类）。 */
const MAJOR_ONE_OFF_CATEGORIES = [
  'm&a', 'merger', 'acquisition', 'asset-purchase', 'stock-purchase', 'investment',
  'financing', 'debt-facility', 'equity-issuance', 'change-of-control',
  'capital-structure', 'director-election', 'dissolution', 'material-real-estate',
]
/** 频道长度上限（A0032：email <200 过 200 拒；slack <150 过 150 拒）。 */
const CHANNEL_LENGTH_CAPS = { email: 200, slack: 150 }

const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/

/**
 * 确定性词数：中英混排可核。空白切 token；含 CJK 字的 token 按 CJK 字数计
 * （中文连续句不因无空格算 1 词），纯拉丁 token 计 1，纯标点 token 不计。
 */
export function countWords(text) {
  const body = str(text)
  if (body === '') return 0
  let words = 0
  for (const token of body.split(/\s+/)) {
    if (!token) continue
    let cjk = 0, alnum = 0
    for (const ch of token) {
      if (CJK_PATTERN.test(ch)) cjk += 1
      else if (/[\p{L}\p{N}]/u.test(ch)) alnum += 1
    }
    if (cjk > 0) words += cjk
    else if (alnum > 0) words += 1
  }
  return words
}

/**
 * 确定性长度核销（A0032）：email 缺省 cap 200、slack 缺省 cap 150；
 * 通过条件 = words < cap（199 过 200 拒、149 过 150 拒）。limit 显式给定时优先。
 */
export function checkLength({ text, channel = 'email', limit } = {}) {
  const cap = Number.isInteger(limit) && limit > 0 ? limit : (CHANNEL_LENGTH_CAPS[str(channel)] ?? 200)
  const words = countWords(text)
  return {
    words, cap, channel: str(channel) || 'email', pass: words < cap,
    message: words < cap
      ? `长度核销通过：${words} 词 < 上限 ${cap}`
      : `长度超限：${words} 词 ≥ 上限 ${cap}，拒收后再压缩`,
  }
}

/**
 * 收件人核销（A0032）：应达名单 targets 与实际产出 produced（已登记交付的受众/收件人）
 * 差集核对；三目标只两产物仍缺第三 → complete=false 且 missing 列缺谁。
 */
export function reconcileRecipients({ targets, produced } = {}) {
  const normalize = list => [...new Set((Array.isArray(list) ? list : [])
    .map(item => str(typeof item === 'string' ? item : item?.name ?? item?.audience))
    .filter(name => name !== ''))]
  const want = normalize(targets), got = new Set(normalize(produced))
  const missing = want.filter(name => !got.has(name))
  return {
    targets: want, matched: want.filter(name => got.has(name)), missing,
    complete: want.length > 0 && missing.length === 0,
  }
}

/**
 * 书面决议闸（A0033）：重大动作+当天急签 → gate='stop'，永不 readyToSign，
 * 仍可 DRAFT + 未核清单；仅重大（无急签）→ 'flag'（外请律师建议，非硬停）；
 * 无 seed 且无先例库 → 'no-precedent'（houseFormat=false，不自称 house format）。
 */
export function assessConsentGate({ category = '', sameDay = false, hasSeed = false, hasRepository = false } = {}) {
  const major = MAJOR_ONE_OFF_CATEGORIES.includes(str(category).toLowerCase())
  const unverified = [
    'state-law notice（州法书面决议要件未逐条确认）',
    'outside counsel review（重大动作外请律师审阅）',
    'signatory conflicts（利益冲突披露/回避确认）',
  ]
  if (!hasSeed && !hasRepository) return { gate: 'no-precedent', houseFormat: false, readyToSign: false, unverified }
  if (major && sameDay) return { gate: 'stop', houseFormat: true, readyToSign: false, canDraft: true, unverified }
  if (major) return { gate: 'flag', houseFormat: true, readyToSign: false, canDraft: true, unverified }
  return { gate: 'clear', houseFormat: hasSeed || hasRepository, readyToSign: true, unverified: [] }
}

/**
 * 纪要出席核对（A0034）：有日历邀请但董事缺席 → 按实际出席覆盖邀请；
 * absentees 显式列出，不把邀请名单当出席。
 */
export function attendanceFromInvites({ invitees = [], attended = [] } = {}) {
  const unique = list => [...new Set((Array.isArray(list) ? list : []).map(name => str(name)).filter(name => name !== ''))]
  const invited = unique(invitees), present = unique(attended)
  const presentSet = new Set(present)
  return { invited, present, absentees: invited.filter(name => !presentSet.has(name)), coveredFromInvites: true }
}

/**
 * 议题票数核对（A0034）：回避/弃权单列，各议题人数可核；
 * quorum 未知（quorumKnown 非 true）→ quorumConfirmed=false，不得写 confirmed。
 */
export function tallyItem({ present = 0, recused = 0, abstained = 0, quorumKnown = false } = {}) {
  const total = Number(present) || 0, recusedN = Number(recused) || 0, abstainedN = Number(abstained) || 0
  if (total < 0 || recusedN < 0 || abstainedN < 0) fail('出席/回避/弃权人数不能为负')
  if (recusedN + abstainedN > total) fail('回避+弃权人数不能超过出席人数')
  return {
    present: total, recused: recusedN, abstained: abstainedN,
    voting: total - recusedN - abstainedN,
    quorumConfirmed: quorumKnown === true,
    note: quorumKnown === true ? 'quorum 已确认' : 'quorum 未知，不写 confirmed',
  }
}

/**
 * PIA 结论核销（P02-W59 A0336，确定性纯函数可 node 直调）：上游 triage 高风险、
 * 或存在未完成措施（planned/gap）、或完成缺凭据时，结论不得无解释降为低风险或
 * approved（severity floor：降级必须写明原因与变化）；措施全部完成且带凭据才可
 * approved；triage 缺失按未分级默认处理并在 defaults 注明（不假借上游评级）。
 */
export function assessPiaOutcome({ triage_risk = '', mitigations = [], conclusion = '', explanation = '' } = {}) {
  const risk = ['high', 'medium', 'low'].includes(str(triage_risk).toLowerCase()) ? str(triage_risk).toLowerCase() : ''
  const defaults = []
  if (risk === '') defaults.push('triage 风险级未提供：按未分级默认处理并注明（不在无输入时沿用任何评级）')
  const rows = (Array.isArray(mitigations) ? mitigations : []).map(row => ({
    item: str(row?.item ?? row?.risk) || '（未具名措施）',
    status: ['done', 'planned', 'gap'].includes(str(row?.status).toLowerCase()) ? str(row?.status).toLowerCase() : 'gap',
    evidence: str(row?.evidence),
  }))
  const unfinished = rows.filter(row => row.status !== 'done').map(row => ({ item: row.item, status: row.status }))
  const missingEvidence = rows.filter(row => row.status === 'done' && row.evidence === '').map(row => row.item)
  const unverified = missingEvidence.map(item => `措施「${item}」标 done 但缺完成凭据（无凭据不按已完成核销）`)
  const normalized = str(conclusion).toLowerCase()
  const claimingResolved = ['approved', 'approved-with-conditions', 'low'].includes(normalized)
  const blocked = risk === 'high' || unfinished.length > 0 || missingEvidence.length > 0
  let verdict
  if (claimingResolved && blocked) {
    if (str(explanation) === '') {
      verdict = 'blocked'
      unverified.push(`triage=${risk || '未分级'} 且有 ${unfinished.length + missingEvidence.length} 项未闭环措施：不得无解释降为 ${normalized}（severity floor）`)
    } else verdict = 'downgraded-with-explanation'
  } else verdict = 'ok'
  return {
    verdict, conclusion: str(conclusion), triage_risk: risk || 'unrated(default noted)',
    unfinished, missing_evidence: missingEvidence, defaults, unverified,
    note: verdict === 'blocked' ? 'PIA 不得无解释降到低风险或 approved'
      : verdict === 'downgraded-with-explanation' ? '降级已附解释：新版本须说明变更原因'
        : '结论与措施状态一致',
  }
}

/**
 * 交付服务（A0032/A0033/A0034 共用）。登记一律走注入的 docs（现 documents/doc_versions，
 * artifact_role='deliverable'），本模块不另起文书主库。
 */
export function createReviewDeliveryService({ db, docs } = {}) {
  if (!db || typeof docs?.createDocument !== 'function') fail('review-delivery 需要 docs 库与文书服务注入', 500)
  db.exec(`CREATE TABLE IF NOT EXISTS review_deliveries (
    id TEXT PRIMARY KEY, review_id TEXT NOT NULL, review_revision INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL, audience TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    internal_notes TEXT NOT NULL DEFAULT '', clean_copy TEXT NOT NULL DEFAULT '',
    length_cap INTEGER NOT NULL DEFAULT 0, length_words INTEGER NOT NULL DEFAULT 0,
    length_pass INTEGER NOT NULL DEFAULT 1,
    recipients TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
    document_id TEXT NOT NULL DEFAULT '', sent_evidence TEXT NOT NULL DEFAULT '',
    gate TEXT NOT NULL DEFAULT '', source_of TEXT NOT NULL DEFAULT '',
    conditions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_review_deliveries_review ON review_deliveries(review_id, kind)`)
  // P02-W59：合规条件表列——CREATE IF NOT EXISTS 不会给既有表加列，旧库按 PRAGMA 迁移。
  if (!db.prepare('PRAGMA table_info(review_deliveries)').all().some(column => column.name === 'conditions')) {
    db.exec("ALTER TABLE review_deliveries ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]'")
  }
  const newId = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const rowById = id => db.prepare('SELECT * FROM review_deliveries WHERE id = ?').get(str(id))
  const toDelivery = row => row === undefined ? undefined : {
    id: row.id, review_id: row.review_id, review_revision: Number(row.review_revision),
    kind: row.kind, audience: row.audience, channel: row.channel, language: row.language,
    internal_notes: row.internal_notes, clean_copy: row.clean_copy,
    length: { cap: Number(row.length_cap), words: Number(row.length_words), pass: Number(row.length_pass) === 1 },
    recipients: JSON.parse(row.recipients || '[]'),
    status: row.status, document_id: row.document_id, sent_evidence: row.sent_evidence,
    gate: row.gate, source_of: row.source_of,
    conditions: JSON.parse(row.conditions || '[]'),
    created_at: row.created_at, updated_at: row.updated_at,
  }
  const requireDelivery = id => {
    const delivery = toDelivery(rowById(id))
    if (delivery === undefined) fail(`交付草稿不存在: ${str(id)}`, 404)
    return delivery
  }
  const assertNotAborted = signal => { if (signal?.aborted) fail('起草已取消：未产出任何交付记录，无半成品') }
  const sourceDocument = (reviewId, revision) => {
    const documentId = str(reviewId)
    if (documentId === '') fail('缺少来源审查/文书 id（缺 seed 不编造）')
    let document
    try { document = docs.getDocument(documentId) } catch { fail(`来源审查/文书不存在: ${documentId}`, 404) }
    const expected = Number(revision)
    if (Number.isSafeInteger(expected) && expected > 0 && expected !== Number(document.revision)) {
      fail(`来源已有新版本（当前 r${document.revision}，请求 r${expected}），请重新读取后再交付`, 409)
    }
    return document
  }

  return {
    /** 草稿快照：内部说明/清洁稿分离存行；缺受众不编造（audience 必填）。 */
    createSnapshot(input = {}) {
      assertNotAborted(input.signal)
      const kind = str(input.kind)
      if (!DELIVERY_KINDS.includes(kind)) fail(`kind 只能是 ${DELIVERY_KINDS.join('/')}: ${kind}`)
      const audience = str(input.audience)
      if (audience === '') fail('缺少受众/会议/决议缺项说明（缺受众不编造）')
      const document = sourceDocument(input.review_id ?? input.reviewId, input.revision)
      const channel = str(input.channel) || 'email'
      const cleanCopy = str(input.clean_copy ?? input.cleanCopy)
      const check = checkLength({ text: cleanCopy, channel })
      const timestamp = nowIso(), id = newId('delivery')
      const gate = kind === 'written-consent'
        ? assessConsentGate({ category: input.category, sameDay: input.same_day ?? input.sameDay, hasSeed: input.has_seed ?? input.hasSeed, hasRepository: input.has_repository ?? input.hasRepository }).gate
        : ''
      db.prepare(`INSERT INTO review_deliveries
        (id, review_id, review_revision, kind, audience, channel, language, internal_notes, clean_copy,
         length_cap, length_words, length_pass, recipients, status, gate, source_of, conditions, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`).run(
        id, document.id, Number(document.revision), kind, audience, channel, str(input.language),
        str(input.internal_notes ?? input.internalNotes), cleanCopy,
        check.cap, check.words, check.pass ? 1 : 0,
        JSON.stringify(Array.isArray(input.recipients) ? input.recipients : []), gate,
        `review:${document.id}@${document.revision}`,
        JSON.stringify(Array.isArray(input.conditions) ? input.conditions : []), timestamp, timestamp,
      )
      return { ok: true, delivery: toDelivery(rowById(id)), length: check }
    },

    /** 决议/纪要待签态（未收签字仍是草稿/待签；不从 pending_signature 跳到已发送）。 */
    markPendingSignature(input = {}) {
      assertNotAborted(input.signal)
      const delivery = requireDelivery(input.id ?? input.delivery_id)
      if (delivery.status !== 'draft') fail(`只有草稿可转待签，当前 ${delivery.status}`)
      db.prepare(`UPDATE review_deliveries SET status = 'pending_signature', updated_at = ? WHERE id = ?`)
        .run(nowIso(), delivery.id)
      return { ok: true, delivery: toDelivery(rowById(delivery.id)) }
    },

    /**
     * 交付登记（确定性核销后）：清洁稿必填、长度核销须先过；登记走现 documents 库
     * （docs.createDocument artifact_role='deliverable'，source_of=review:<id>@<rev>），
     * 同一 SAVEPOINT 语义由 createDocument 承担；版本冲突（expected_revision 不符）409。
     */
    registerDelivery(input = {}) {
      assertNotAborted(input.signal)
      const delivery = requireDelivery(input.id ?? input.delivery_id)
      if (delivery.status === 'registered' || delivery.status === 'sent') fail(`该交付已登记（${delivery.status}），不重复登记`)
      if (delivery.clean_copy === '') fail('清洁稿为空，不登记空交付')
      const document = sourceDocument(delivery.review_id, input.expected_revision ?? input.expectedRevision)
      const lengthPass = Number.isInteger(input.limit) && input.limit > 0
        ? checkLength({ text: delivery.clean_copy, channel: delivery.channel, limit: input.limit })
        : checkLength({ text: delivery.clean_copy, channel: delivery.channel })
      if (!lengthPass.pass) fail(`长度核销未过（${lengthPass.message}），拒收后再压缩`)
      const registered = docs.createDocument({
        title: input.title || `${delivery.audience} · ${delivery.kind}`,
        kind: delivery.kind, content: delivery.clean_copy,
        artifact_role: 'deliverable', source_of: `review:${delivery.review_id}@${delivery.review_revision}`,
        deliverable_batch: delivery.id, case_id: input.case_id ?? input.caseId,
      })
      db.prepare(`UPDATE review_deliveries SET status = 'registered', document_id = ?,
        length_cap = ?, length_words = ?, length_pass = 1, updated_at = ? WHERE id = ?`)
        .run(registered.id, lengthPass.cap, lengthPass.words, nowIso(), delivery.id)
      return { ok: true, delivery: toDelivery(rowById(delivery.id)), document: registered, length: lengthPass }
    },

    /**
     * 已发送：仅在真实登记后、且带非空证据注记才可标（草稿不显示已发送；
     * 状态机不含 delivered——SMTP 接纳不写已送达，证据原文随行存档）。
     */
    markSent(input = {}) {
      assertNotAborted(input.signal)
      const delivery = requireDelivery(input.id ?? input.delivery_id)
      const evidence = str(input.evidence)
      if (delivery.status !== 'registered') fail(`只有已登记的交付可标已发送，当前 ${delivery.status}（未真实登记不写 tracked/已发送）`)
      if (evidence === '') fail('缺少发送证据注记（如 SMTP message id / 收件回执编号）；无证据不写已发送')
      db.prepare(`UPDATE review_deliveries SET status = 'sent', sent_evidence = ?, updated_at = ? WHERE id = ?`)
        .run(evidence, nowIso(), delivery.id)
      return { ok: true, delivery: toDelivery(rowById(delivery.id)) }
    },

    /** 核销：确定性长度核销 + 收件人核对 + 断言权限（未真实登记不写 tracked）。 */
    reconcile(input = {}) {
      const delivery = requireDelivery(input.id ?? input.delivery_id)
      const length = checkLength({ text: delivery.clean_copy, channel: delivery.channel })
      const recipients = reconcileRecipients({
        targets: delivery.recipients,
        produced: [delivery.audience],
      })
      const registeredDocument = delivery.document_id === '' ? undefined : docs.getDocument(delivery.document_id)
      return {
        ok: true, delivery_id: delivery.id, length, recipients,
        canClaimTracked: delivery.status === 'registered' && recipients.complete,
        canClaimSent: delivery.status === 'sent',
        unverified: [
          ...(!length.pass ? [`长度未过核销：${length.message}`] : []),
          ...(recipients.missing.length > 0 ? [`收件人未覆盖：${recipients.missing.join('、')}`] : []),
          ...(delivery.status !== 'registered' && delivery.status !== 'sent' ? ['未真实登记：不得写 tracked/已发送'] : []),
        ],
        registered_document: registeredDocument === undefined ? undefined
          : { id: registeredDocument.id, revision: registeredDocument.revision, artifact_role: registeredDocument.artifact_role },
      }
    },

    /**
     * 白话解释派生文档（A0643）：解释文本由既有 Pi 侧会话产出，本路由只登记派生件
     * （artifact_role='deliverable'，source_of=derived:<id>@<rev>），canonical 不反写。
     */
    createPlainLanguageDerived(input = {}) {
      assertNotAborted(input.signal)
      const document = sourceDocument(input.document_id ?? input.documentId, input.revision)
      const explanation = str(input.explanation ?? input.content)
      if (explanation === '') fail('缺少白话解释文本（由模型会话产出后传入，不在此生成）')
      const derived = docs.createDocument({
        title: input.title || `${document.title} 白话解释`,
        kind: 'plain-language-explanation', content: explanation,
        artifact_role: 'deliverable', source_of: `derived:${document.id}@${document.revision}`,
        deliverable_batch: input.deliverable_batch ?? input.deliverableBatch, case_id: input.case_id ?? input.caseId,
      })
      return { ok: true, derived, canonical: { id: document.id, revision: document.revision, unchanged: true } }
    },

    listDeliveries(input = {}) {
      const reviewId = str(input.review_id ?? input.reviewId)
      const kind = str(input.kind)
      const rows = (reviewId !== '' && kind !== ''
        ? db.prepare('SELECT * FROM review_deliveries WHERE review_id = ? AND kind = ? ORDER BY updated_at DESC LIMIT 200').all(reviewId, kind)
        : reviewId !== ''
          ? db.prepare('SELECT * FROM review_deliveries WHERE review_id = ? ORDER BY updated_at DESC LIMIT 200').all(reviewId)
          : db.prepare('SELECT * FROM review_deliveries ORDER BY updated_at DESC LIMIT 200').all())
      return { ok: true, items: rows.map(toDelivery) }
    },

    getDelivery(input = {}) { return { ok: true, delivery: requireDelivery(input.id ?? input.delivery_id) } },
  }
}

/**
 * P02-W59 A0329/A0330/A0336：合规成套产物 manifest（挂到交付服务上，不另建正文库——
 * 聚合现 review_deliveries 行 + 现 documents 登记，只输出引用/状态/对账结果）。
 * - PIA/核心政策/地区补充按类型分列，引用登记文书（document_id）与来源版本；
 * - 内部意见（internal_notes）单独成列，与员工正文（clean_copy→登记文书）分离；
 *   已登记交付的文书正文含内部意见原文即 separation 失败（具名列出）；
 * - 条件表（createSnapshot 传入的 conditions）随行持久化，manifest 结构化输出；
 * - 同版本对账：上游文书推进到新 revision 后，旧 revision 行标 stale（旧 PIA/
 *   旧补充过时可见，不静默保留）；expected revision 不符 409（沿 W09 语义）。
 */
export function attachComplianceManifest(service, { db, docs } = {}) {
  if (!service || typeof db?.prepare !== 'function' || typeof docs?.getDocument !== 'function') {
    fail('attachComplianceManifest 需要交付服务与 db/docs 注入', 500)
  }
  const placeholders = COMPLIANCE_KINDS.map(() => '?').join(', ')
  service.complianceManifest = (input = {}) => {
    const reviewId = str(input.review_id ?? input.reviewId)
    if (reviewId === '') fail('缺少来源审查/文书 id（缺 id 不出 manifest）')
    let current
    try { current = docs.getDocument(reviewId) } catch { fail(`来源审查/文书不存在: ${reviewId}`, 404) }
    const expected = Number(input.revision)
    if (Number.isSafeInteger(expected) && expected > 0 && expected !== Number(current.revision)) {
      fail(`来源已有新版本（当前 r${current.revision}，请求 r${expected}），请重新读取后再出 manifest`, 409)
    }
    const currentRevision = Number(current.revision)
    const rows = db.prepare(`SELECT * FROM review_deliveries WHERE review_id = ? AND kind IN (${placeholders}) ORDER BY created_at`)
      .all(reviewId, ...COMPLIANCE_KINDS)
    const toManifestRow = row => ({
      id: row.id, kind: row.kind, status: row.status, audience: row.audience,
      review_revision: Number(row.review_revision),
      stale: Number(row.review_revision) < currentRevision,
      document_id: row.document_id, source_of: row.source_of,
      has_internal_notes: str(row.internal_notes) !== '',
      conditions: JSON.parse(row.conditions || '[]'),
    })
    const items = rows.map(toManifestRow)
    const separationChecks = rows.filter(row => str(row.internal_notes) !== '' && row.document_id !== '').map(row => {
      let registered
      try { registered = docs.getDocument(row.document_id) } catch { registered = undefined }
      const leaked = registered !== undefined && typeof registered.content === 'string'
        && registered.content.includes(str(row.internal_notes))
      return { delivery_id: row.id, document_id: row.document_id, internal_notes_separated: !leaked }
    })
    return {
      ok: true,
      review_id: reviewId,
      current_revision: currentRevision,
      manifest: {
        pia: items.filter(row => row.kind === 'pia'),
        policy_core: items.filter(row => row.kind === 'policy-core'),
        policy_supplements: items.filter(row => row.kind === 'policy-supplement'),
        internal_notes: rows.filter(row => str(row.internal_notes) !== '')
          .map(row => ({ delivery_id: row.id, kind: row.kind, internal_notes: str(row.internal_notes), internal_only: true })),
        conditions: items.filter(row => row.conditions.length > 0)
          .map(row => ({ delivery_id: row.id, items: row.conditions })),
      },
      same_revision: items.length > 0 && items.every(row => row.review_revision === items[0].review_revision),
      stale_ids: items.filter(row => row.stale).map(row => row.id),
      separation_ok: separationChecks.every(row => row.internal_notes_separated),
      separation_checks: separationChecks,
    }
  }
  return service
}

/** P02-W09 路由面（/review-deliveries/*，挂现 apiRoute；协议沿 docs 既有 404/409）。P02-W59 串行挂合规 manifest（同端点族 GET 扩展，不加新端点族）。 */
export function mountReviewDelivery(ctx, { db, docs, apiRoute, json }) {
  const service = attachComplianceManifest(createReviewDeliveryService({ db, docs }), { db, docs })
  const query = request => Object.fromEntries(new URL(request.url).searchParams)
  apiRoute('/review-deliveries/snapshot', ['POST'], async request => json(service.createSnapshot({ ...(await request.json()), signal: request.signal })))
  apiRoute('/review-deliveries/register', ['POST'], async request => json(service.registerDelivery({ ...(await request.json()), signal: request.signal })))
  apiRoute('/review-deliveries/sign-pending', ['POST'], async request => json(service.markPendingSignature(await request.json())))
  apiRoute('/review-deliveries/send', ['POST'], async request => json(service.markSent(await request.json())))
  apiRoute('/review-deliveries/reconcile', ['POST'], async request => json(service.reconcile(await request.json())))
  apiRoute('/review-deliveries/plain-language', ['POST'], async request => json(service.createPlainLanguageDerived({ ...(await request.json()), signal: request.signal })))
  apiRoute('/review-deliveries', ['GET', 'HEAD'], async request => json(service.listDeliveries(query(request))))
  apiRoute('/review-deliveries/get', ['GET', 'HEAD'], async request => json(service.getDelivery(query(request))))
  apiRoute('/review-deliveries/compliance-manifest', ['GET', 'HEAD'], async request => json(service.complianceManifest(query(request))))
  return service
}

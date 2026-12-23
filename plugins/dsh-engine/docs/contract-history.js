// P03-W10（A0094/INH-15）：合同修订条款级追溯——输入组装与确定性 trace。方法母本：
// diligence-schema（Apache-2.0）commercial-legal/skills/amendment-history/SKILL.md
// （299 行双模式：全变更摘要 / 单条款逐修订 trace；已整取为
// packaging/assets-src/skills/contract_review_playbook/references/amendment-history.md
// 方法参考，本文件只做输入组装与 trace 数据结构，不把方法指令当已执行自动化）。
// A0094 差异落地：从现 docs 读取选定材料版本组输入；每处双引可定位原文件和段落；
// 未改条款 trace 跳过但 summary 覆盖；试改已删除条款/两份同日无先后证明并列原文
// 明确未知，不按 mtime/文件名自动宣称最后一份控制。登记见
// plugins/dsh-engine/PROVENANCE.md「docs 包 P03-W10」节。

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const invalid = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

// 归一化（去全部空白）后的逐字比较辅助——quote 双引定位一律用原始文本。
const compact = text => String(text ?? '').replace(/\s+/g, '')

// 确定性配对：新段与前版哪一段构成「修改对」。公共前缀（归一后）≥12 字符且长度比
// >0.4 视为同条款改写；否则视为新增。不猜语义，只做字符级判断（改写通常保留条款头）。
function bestMatch(text, candidates) {
  const a = compact(text)
  let best = null, bestLen = 0
  for (const candidate of candidates) {
    const b = compact(candidate.text)
    let shared = 0
    const limit = Math.min(a.length, b.length)
    while (shared < limit && a[shared] === b[shared]) shared++
    if (shared > bestLen) { bestLen = shared; best = candidate }
  }
  const ratio = best && Math.min(a.length, compact(best.text).length) > 0 ? bestLen / Math.min(a.length, compact(best.text).length) : 0
  return bestLen >= 12 && ratio > 0.4 ? { candidate: best, shared: bestLen, ratio } : null
}

export function createContractHistoryService({ db, docs }) {
  // 输入组装：contractIds（材料顺序即链条顺序）+ revisionMap（缺省各文书当前版）+
  // orderDates（{id:'YYYY-MM-DD'} 签署/生效日期，缺省未知）。日期只认显式输入；
  // 无日期的按输入顺序排并标 input_order——不按 mtime/文件名推法律顺位（A0094）。
  // 两份同日无先后证明 → orderConflicts 并列（controlling 未知，不自动断控制）。
  const buildAmendmentInput = input => {
    const contractIds = Array.isArray(input.contractIds) ? input.contractIds.map(value => str(value)).filter(Boolean) : []
    if (contractIds.length < 1) invalid('请给出合同文件清单（contractIds，按链条顺序）')
    const revisionMap = input.revisionMap && typeof input.revisionMap === 'object' ? input.revisionMap : {}
    const orderDates = input.orderDates && typeof input.orderDates === 'object' ? input.orderDates : {}
    const documents = contractIds.map(contractId => {
      const document = docs.getDocument(contractId)
      if (!document) invalid(`合同文件不存在：${contractId}`, 404)
      const revision = revisionMap[contractId] === undefined || revisionMap[contractId] === null ? document.revision : Number(revisionMap[contractId])
      if (!Number.isSafeInteger(revision) || revision < 1) invalid(`文件 ${contractId} 的版本无效`)
      // 文本来源：历史版本读 doc_versions 快照；当前版本（无快照行）读 documents.content
      //（createDocument 只写现行行，doc_versions 是 updateDocument 的前状态快照）。
      const version = db.prepare('SELECT content FROM doc_versions WHERE document_id=? AND revision=? ORDER BY revision DESC LIMIT 1').get(contractId, revision)
      const text = str(version?.content) || str(db.prepare('SELECT content FROM documents WHERE id=?').get(contractId)?.content)
      if (!text) invalid(`文件 ${contractId}（r${revision}）没有可追溯的文本内容`, 409)
      const paragraphs = text.split(/\n+/).map(paragraph => paragraph.trim()).filter(Boolean)
      const date = str(orderDates[contractId])
      return { contractId, title: document.title, revision, date: date || null, text, paragraphs }
    })
    // 排序：显式日期升序（同日并列记冲突）；无日期的保持输入顺序并如实标注依据。
    const dated = documents.filter(document => document.date)
    const undated = documents.filter(document => !document.date)
    dated.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
    const ordered = [...dated, ...undated]
    const orderConflicts = []
    const byDate = new Map()
    for (const document of dated) {
      const group = byDate.get(document.date) ?? []
      group.push(document); byDate.set(document.date, group)
    }
    for (const [date, group] of byDate) if (group.length > 1) orderConflicts.push({
      date, documents: group.map(document => ({ contractId: document.contractId, title: document.title, revision: document.revision })),
      note: `两份文件同为 ${date} 且无先后证明：并列原文、控制文件未知，不自动断最后一份控制`,
    })
    const orderBasis = dated.length === documents.length ? 'stated_dates'
      : dated.length ? 'stated_dates_plus_input_order' : 'input_order'
    return { documents: ordered, orderBasis, orderConflicts,
      dateUnknown: undated.map(document => ({ contractId: document.contractId, note: '无签署/生效日期：顺位按输入顺序，待人工复核，不按文件名或修改时间推' })) }
  }

  // 相邻版本确定性 diff：modified/added/deleted/unchanged 全量盘点（summary 覆盖全部
  // 文件与改增删未改）。before/after 逐字引用 + {file,revision,paragraph} 双引定位。
  const diffChain = input => {
    const chain = []
    for (let index = 1; index < input.documents.length; index++) {
      const prior = input.documents[index - 1], current = input.documents[index]
      const priorByText = new Map(prior.paragraphs.map((text, position) => [compact(text), { text, position }]))
      const seen = new Set()
      const modified = [], added = []
      for (let position = 0; position < current.paragraphs.length; position++) {
        const text = current.paragraphs[position]
        const key = compact(text)
        if (priorByText.has(key)) { seen.add(key); continue }
        const match = bestMatch(text, [...priorByText.values()].filter(item => !seen.has(compact(item.text))))
        if (match) {
          seen.add(compact(match.candidate.text))
          modified.push({ before: { quote: match.candidate.text, file: prior.contractId, revision: prior.revision, paragraph: match.candidate.position + 1 },
            after: { quote: text, file: current.contractId, revision: current.revision, paragraph: position + 1 } })
        } else {
          added.push({ quote: text, file: current.contractId, revision: current.revision, paragraph: position + 1 })
        }
      }
      const deleted = []
      for (const [key, item] of priorByText) if (!seen.has(key)) deleted.push({ quote: item.text, file: prior.contractId, revision: prior.revision, paragraph: item.position + 1 })
      const unchangedCount = prior.paragraphs.length - modified.length - deleted.length
      chain.push({ from: { contractId: prior.contractId, revision: prior.revision, date: prior.date },
        to: { contractId: current.contractId, revision: current.revision, date: current.date },
        modified, added, deleted, unchangedCount })
    }
    return chain
  }

  // A0094 watch items：试改已删除条款——某版新增/修改后的段与前两版之间已被删除的
  // 段构成改写对（第三份试改第二份已删内容）。确定性：新段 bestMatch 只在「紧邻前版」
  // 找；另在「再前版」补一轮匹配，命中即 watch（不串读为正常修改）。
  const watchOf = (input, chain) => {
    const watch = []
    for (let index = 1; index < chain.length; index++) {
      const priorTexts = input.documents[index - 1].paragraphs.map((text, position) => ({ text, position }))
      const step = chain[index]
      for (const item of [...step.modified.map(entry => entry.after), ...step.added]) {
        const match = bestMatch(item.quote, priorTexts)
        const touchedEarlier = chain.slice(0, index).some(earlier => earlier.deleted.some(deleted => compact(deleted.quote) === compact(match?.candidate?.text ?? '')))
        if (match && touchedEarlier) watch.push({
          kind: 'revive_deleted_provision',
          quote: item.quote, file: item.file, revision: item.revision, paragraph: item.paragraph,
          priorDeleted: { quote: match.candidate.text, file: input.documents[index - 1].contractId, revision: input.documents[index - 1].revision, paragraph: match.candidate.position + 1 },
          note: '该内容在链条中曾被删除，本文件又出现近似文本：试改已删除条款，待律师确认是否复活旧条款',
        })
      }
    }
    return watch
  }

  // Mode 1 summary / Mode 2 provision trace（A0094 双模式）。provision 给出时只列触及
  // 目标条款（含 provision 关键词的段）的修订，未触及版本跳过——但 summary 计数始终
  // 覆盖全部文件（跳过不等于未盘点）。conflict 未知并列不自动断控制。
  const indexTrace = input => {
    const source = input.input && input.input.documents ? input.input : buildAmendmentInput(input)
    const chain = diffChain(source)
    const provision = str(input.provision)
    const matches = document => provision ? document.paragraphs.some(text => text.includes(provision)) : true
    const touchedSteps = chain.filter(step => step.modified.some(entry => entry.before.quote.includes(provision || '') || entry.after.quote.includes(provision || ''))
      || (!provision && (step.modified.length || step.added.length || step.deleted.length)))
    const trace = provision ? {
      mode: 'provision_trace', provision,
      changes: touchedSteps.flatMap(step => [
        ...step.modified.filter(entry => entry.before.quote.includes(provision || '') || entry.after.quote.includes(provision || ''))
          .map(entry => ({ kind: 'modified', was: entry.before, now: entry.after, from: step.from.contractId + '@r' + step.from.revision, to: step.to.contractId + '@r' + step.to.revision })),
        ...step.added.filter(item => item.quote.includes(provision || ''))
          .map(item => ({ kind: 'added', now: item, from: step.from.contractId + '@r' + step.from.revision, to: step.to.contractId + '@r' + step.to.revision })),
        ...step.deleted.filter(item => item.quote.includes(provision || ''))
          .map(item => ({ kind: 'deleted', was: item, from: step.from.contractId + '@r' + step.from.revision, to: step.to.contractId + '@r' + step.to.revision })),
      ]),
    } : { mode: 'summary', steps: chain.map(step => ({ from: step.from, to: step.to,
      counts: { modified: step.modified.length, added: step.added.length, deleted: step.deleted.length, unchanged: step.unchangedCount },
      modified: step.modified, added: step.added, deleted: step.deleted })) }
    const untouchedDocuments = source.documents.filter(document => {
      const position = source.documents.indexOf(document)
      return position > 0 && !chain[position - 1].modified.some(entry => entry.after.file === document.contractId)
        && !chain[position - 1].added.length && !chain[position - 1].deleted.length
    })
    const lastTouch = provision ? (() => {
      const hits = []
      for (const document of source.documents) document.paragraphs.forEach((text, position) => { if (text.includes(provision)) hits.push({ quote: text, file: document.contractId, revision: document.revision, paragraph: position + 1 }) })
      if (!hits.length) return null
      return { ...hits.at(-1), note: source.orderConflicts.length ? '存在同日/顺位未知并列：控制语言未知，不自动断最后一份控制' : '链条内最后一次出现的该条款文本（按输入/日期顺位）' }
    })() : null
    return {
      input: { orderBasis: source.orderBasis, documents: source.documents.map(document => ({ contractId: document.contractId, title: document.title, revision: document.revision, date: document.date, paragraphs: document.paragraphs.length })) },
      ...trace,
      summary: {
        documents: source.documents.length,
        counts: chain.reduce((totals, step) => ({ modified: totals.modified + step.modified.length, added: totals.added + step.added.length,
          deleted: totals.deleted + step.deleted.length, unchanged: totals.unchanged + step.unchangedCount }), { modified: 0, added: 0, deleted: 0, unchanged: 0 }),
        // 未改条款 trace 跳过但 summary 覆盖：unchanged 计数 + 未触文件清单。
        unchangedCovered: true,
        skippedUnchanged: untouchedDocuments.map(document => ({ contractId: document.contractId, revision: document.revision, note: '该文件未触及目标条款：trace 跳过，summary 已覆盖盘点' })),
      },
      orderConflicts: source.orderConflicts,
      dateUnknown: source.dateUnknown,
      watch: watchOf(source, chain),
      controlling: lastTouch,
      privilegeNote: '输出继承来源文件的保密状态；对外分发前按工作台交付范围显式选择，内部保密标记不进外发副本',
    }
  }

  return { buildAmendmentInput, indexTrace }
}

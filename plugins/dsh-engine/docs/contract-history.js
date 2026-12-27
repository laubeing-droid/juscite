// P03-W10（A0094/INH-15）：合同修订条款级追溯——输入组装与确定性 trace。
import { fail, str } from './shared/utils.js'

const compact = (text) => String(text ?? '').replace(/\s+/g, '')

function bestMatch(text, candidates) {
  const a = compact(text)
  let best = null, bestLen = 0
  for (const candidate of candidates) {
    const b = compact(candidate.text)
    let shared = 0
    for (const limit = Math.min(a.length, b.length); shared < limit && a[shared] === b[shared];) shared++
    if (shared > bestLen) { bestLen = shared; best = candidate }
  }
  const minLen = best ? Math.min(a.length, compact(best.text).length) : 0
  const ratio = minLen > 0 ? bestLen / minLen : 0
  return bestLen >= 12 && ratio > 0.4 ? { candidate: best, shared: bestLen, ratio } : null
}

function buildAmendmentInput(db, docs, input) {
  const contractIds = Array.isArray(input.contractIds) ? input.contractIds.map((v) => str(v)).filter(Boolean) : []
  if (contractIds.length < 1) fail('请给出合同文件清单（contractIds，按链条顺序）')
  const revisionMap = input.revisionMap && typeof input.revisionMap === 'object' ? input.revisionMap : {}
  const orderDates = input.orderDates && typeof input.orderDates === 'object' ? input.orderDates : {}
  const documents = contractIds.map((contractId) => {
    const document = docs.getDocument(contractId)
    if (!document) fail(`合同文件不存在：${contractId}`, 404)
    const rev = revisionMap[contractId] === undefined || revisionMap[contractId] === null ? document.revision : Number(revisionMap[contractId])
    if (!Number.isSafeInteger(rev) || rev < 1) fail(`文件 ${contractId} 的版本无效`)
    const ver = db.prepare('SELECT content FROM doc_versions WHERE document_id=? AND revision=? ORDER BY revision DESC LIMIT 1').get(contractId, rev)
    const text = str(ver?.content) || str(db.prepare('SELECT content FROM documents WHERE id=?').get(contractId)?.content)
    if (!text) fail(`文件 ${contractId}（r${rev}）没有可追溯的文本内容`, 409)
    return { contractId, title: document.title, revision: rev, date: str(orderDates[contractId]) || null, text, paragraphs: text.split(/\n+/).map((p) => p.trim()).filter(Boolean) }
  })
  const dated = documents.filter((d) => d.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const undated = documents.filter((d) => !d.date), byDate = new Map(), orderConflicts = []
  for (const d of dated) { const g = byDate.get(d.date) ?? []; g.push(d); byDate.set(d.date, g) }
  for (const [date, group] of byDate) if (group.length > 1) {
    orderConflicts.push({ date, documents: group.map((d) => ({ contractId: d.contractId, title: d.title, revision: d.revision })), note: `两份文件同为 ${date} 且无先后证明：并列原文、控制文件未知，不自动断最后一份控制` })
  }
  const orderBasis = dated.length === documents.length ? 'stated_dates' : dated.length ? 'stated_dates_plus_input_order' : 'input_order'
  return {
    documents: [...dated, ...undated], orderBasis, orderConflicts,
    dateUnknown: undated.map((d) => ({ contractId: d.contractId, note: '无签署/生效日期：顺位按输入顺序，待人工复核，不按文件名或修改时间推' })),
  }
}

function diffChain(input) {
  const chain = []
  for (let i = 1; i < input.documents.length; i++) {
    const prior = input.documents[i - 1], current = input.documents[i]
    const priorByText = new Map(prior.paragraphs.map((text, pos) => [compact(text), { text, position: pos }]))
    const seen = new Set(), modified = [], added = [], deleted = []
    current.paragraphs.forEach((text, pos) => {
      const key = compact(text)
      if (priorByText.has(key)) { seen.add(key); return }
      const match = bestMatch(text, [...priorByText.values()].filter((it) => !seen.has(compact(it.text))))
      if (match) {
        seen.add(compact(match.candidate.text))
        modified.push({
          before: { quote: match.candidate.text, file: prior.contractId, revision: prior.revision, paragraph: match.candidate.position + 1 },
          after: { quote: text, file: current.contractId, revision: current.revision, paragraph: pos + 1 },
        })
      } else added.push({ quote: text, file: current.contractId, revision: current.revision, paragraph: pos + 1 })
    })
    for (const [key, it] of priorByText) if (!seen.has(key)) deleted.push({ quote: it.text, file: prior.contractId, revision: prior.revision, paragraph: it.position + 1 })
    chain.push({
      from: { contractId: prior.contractId, revision: prior.revision, date: prior.date },
      to: { contractId: current.contractId, revision: current.revision, date: current.date },
      modified, added, deleted, unchangedCount: prior.paragraphs.length - modified.length - deleted.length,
    })
  }
  return chain
}

function watchOf(input, chain) {
  const watch = []
  for (let i = 1; i < chain.length; i++) {
    const priorTexts = input.documents[i - 1].paragraphs.map((text, pos) => ({ text, position: pos })), step = chain[i]
    for (const item of [...step.modified.map((e) => e.after), ...step.added]) {
      const match = bestMatch(item.quote, priorTexts)
      const touched = chain.slice(0, i).some((earlier) => earlier.deleted.some((d) => compact(d.quote) === compact(match?.candidate?.text ?? '')))
      if (match && touched) watch.push({
        kind: 'revive_deleted_provision', quote: item.quote, file: item.file, revision: item.revision, paragraph: item.paragraph,
        priorDeleted: { quote: match.candidate.text, file: input.documents[i - 1].contractId, revision: input.documents[i - 1].revision, paragraph: match.candidate.position + 1 },
        note: '该内容在链条中曾被删除，本文件又出现近似文本：试改已删除条款，待律师确认是否复活旧条款',
      })
    }
  }
  return watch
}

function indexTrace(db, docs, input) {
  const source = input.input?.documents ? input.input : buildAmendmentInput(db, docs, input)
  const chain = diffChain(source), provision = str(input.provision)
  const touchedSteps = chain.filter((s) => s.modified.some((e) => e.before.quote.includes(provision) || e.after.quote.includes(provision)) || (!provision && (s.modified.length || s.added.length || s.deleted.length)))
  const tag = (s) => ({ from: `${s.from.contractId}@r${s.from.revision}`, to: `${s.to.contractId}@r${s.to.revision}` })
  const trace = provision ? {
    mode: 'provision_trace', provision,
    changes: touchedSteps.flatMap((s) => [
      ...s.modified.filter((e) => e.before.quote.includes(provision) || e.after.quote.includes(provision)).map((e) => ({ kind: 'modified', was: e.before, now: e.after, ...tag(s) })),
      ...s.added.filter((it) => it.quote.includes(provision)).map((it) => ({ kind: 'added', now: it, ...tag(s) })),
      ...s.deleted.filter((it) => it.quote.includes(provision)).map((it) => ({ kind: 'deleted', was: it, ...tag(s) })),
    ]),
  } : { mode: 'summary', steps: chain.map((s) => ({ from: s.from, to: s.to, counts: { modified: s.modified.length, added: s.added.length, deleted: s.deleted.length, unchanged: s.unchangedCount }, modified: s.modified, added: s.added, deleted: s.deleted })) }
  const untouched = source.documents.filter((d, pos) => pos > 0 && !chain[pos - 1].modified.some((e) => e.after.file === d.contractId) && !chain[pos - 1].added.length && !chain[pos - 1].deleted.length)
  const hits = provision ? source.documents.flatMap((d) => d.paragraphs.flatMap((text, pos) => (text.includes(provision) ? [{ quote: text, file: d.contractId, revision: d.revision, paragraph: pos + 1 }] : []))) : []
  const lastTouch = hits.length ? { ...hits.at(-1), note: source.orderConflicts.length ? '存在同日/顺位未知并列：控制语言未知，不自动断最后一份控制' : '链条内最后一次出现的该条款文本（按输入/日期顺位）' } : null
  return {
    input: { orderBasis: source.orderBasis, documents: source.documents.map((d) => ({ contractId: d.contractId, title: d.title, revision: d.revision, date: d.date, paragraphs: d.paragraphs.length })) },
    ...trace,
    summary: {
      documents: source.documents.length,
      counts: chain.reduce((t, s) => ({ modified: t.modified + s.modified.length, added: t.added + s.added.length, deleted: t.deleted + s.deleted.length, unchanged: t.unchanged + s.unchangedCount }), { modified: 0, added: 0, deleted: 0, unchanged: 0 }),
      unchangedCovered: true,
      skippedUnchanged: untouched.map((d) => ({ contractId: d.contractId, revision: d.revision, note: '该文件未触及目标条款：trace 跳过，summary 已覆盖盘点' })),
    },
    orderConflicts: source.orderConflicts, dateUnknown: source.dateUnknown, watch: watchOf(source, chain),
    controlling: lastTouch,
    privilegeNote: '输出继承来源文件的保密状态；对外分发前按工作台交付范围显式选择，内部保密标记不进外发副本',
  }
}

export function createContractHistoryService({ db, docs }) {
  return {
    buildAmendmentInput: (input) => buildAmendmentInput(db, docs, input),
    indexTrace: (input) => indexTrace(db, docs, input),
  }
}

import { randomUUID } from 'node:crypto'
import { reject } from './communication.js'
import { assembleDocx, publishWord, originalWord } from './case-output.js'

const money = (s) => /^\d+$/.test(s) ? String(BigInt(s) / 100n) + '.' + String(BigInt(s) % 100n).padStart(2, '0') + ' 元' : '待补'
const escapeHtml = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const currentClosing = (db, caseId) =>
  JSON.parse(db.prepare('SELECT product FROM case_closing_versions WHERE case_id=? ORDER BY version DESC LIMIT 1').get(caseId)?.product ?? 'null')

async function prepareClosing({ comms, workbench, materialPages }, q, actor, signal) {
  const { caseId, partyId, opponentId, followups = [], paper = '', final = null } = q
  const { case: c, parties, nodes, notes, fees } = await workbench.closingMaterialsPrepare(caseId, comms, signal)
  const nodeRefs = nodes.map((n) => n.name + ' · ' + (n.status === 'done' ? '已完成' : '继续跟进') + ' [' + n.id + ']').join('\n')
  const feeRefs = fees?.map((r) => r.name + ' · ' + money(r.amount_cents) + ' ' + r.status + ' [' + r.id + ']').join('\n')
  const person = (id, label) => {
    const p = parties.find((r) => r.id === id)
    if (id && !p) reject('closing_party', '请选择本案当事人')
    const client = p?.client
    const ref = p ? ' [当事人 ' + p.id + ' · ' + p.role + (client ? ' / 主体 ' + client.id + ' v' + client.revision : '') + ']' : ''
    return [[label + '当事人', p?.name, ref], [label + '联系人', client?.contact, ref], [label + '地址', client?.profile.address, ref], [label + '电话', client?.profile.phone, ref]]
  }
  if (partyId && partyId === opponentId) reject('closing_party', '双方不能为同一当事人记录')
  if (typeof paper !== 'string' || paper.length > 500 || !Array.isArray(followups) || followups.length > 100) reject('closing_input', '请检查交接资料')
  const sources = []
  for (const { volume, page, text } of followups) {
    if (typeof text !== 'string' || !text.trim() || text.length > 4000 || !Number.isSafeInteger(page) || page < 1) reject('closing_clause', '请核对原件、页号与原文')
    const state = await materialPages.read({ caseId, volumeId: volume }, actor, signal, 'view')
    const src = materialPages.range(state, { page_start: page, page_end: page }).rows[0]
    if (src.status !== 'ok' || !src.layers.transcript.text.includes(text)) reject('closing_clause', '未在原页找到该条款', 409)
    sources.push({ volume, page, text, sha: state.sha, revision: src.layers.transcript.revision, name: state.file.name })
  }
  if (final) await comms.document(caseId, final.id, final.revision, 'view')
  const info = [...person(partyId, '委托方'), ...person(opponentId, '对方'), ['案由', c.cause], ['收案日期', c.opened_on], ['结案日期', c.closed_on],
    ['应收代理费（约定）', money(c.agency_fee_cents)], ['预收费'], ['费用台账（按记录列出，不推定已收）', feeRefs], ['费用备注']]
  const logs = notes.slice(-5).map((n) => n.body + ' [日志 ' + n.id + ']').join('\n')
  const sections = [
    ['案件受理登记表', [['委托的法律事务名称', c.title], ['案号', c.caseNo], ['案情简介', c.summary], ['诉讼标的', c.amount_cents ? money(c.amount_cents) : null], ['目的要求'], ['受案机构/审判机关', c.court], ['律师意见与备注']]],
    ['办案小结', [['起诉日期'], ['阅卷日期'], ['初次会见日期'], ['首次开庭日期'], ['案情和工作概况', c.summary], ['最近五条办案记录（待核）', logs], ['节点登记', nodeRefs], ['原材料陈述'], ['裁判认定'], ['律师意见'], ['处理结果'], ['律师办案体会'], ['保管期限']]],
    ['结案卷宗呈批表', [['案卷名称', c.title], ['承办律师', c.owner], ['审理机关', c.court], ['案件结果'], ['卷宗册数'], ['归档日期'], ['保管期限'], ['主任审查意见']]],
    ['可复制文本块', [['案情简介', c.summary], ['简要案情和工作概况', logs], ['处理结果'], ['终稿', final ? final.id + ' v' + final.revision : null], ['纸本原件位置（人工登记）', paper.trim()], ...sources.map((s) => ['继续跟进', s.text, ' [' + s.volume + ' 第' + s.page + '页 v' + s.revision + ']'])]],
  ]
  const markdown = sections.map(([title, pairs]) => '## ' + title + '\n' + [...info, ...pairs].map(([k, v, ref]) => k + '：' + (v || '待补') + (v ? (ref ?? ' [案件 ' + caseId + ' v' + c.revision + ']') : '')).join('\n')).join('\n\n')
  await comms.recheck(actor, caseId, 'view', signal)
  return { markdown, sources, partyId, opponentId, final: final && { id: final.id, revision: final.revision }, paper, caseRevision: c.revision }
}

function buildIndexHtml(prior, revision) {
  const html = '<!doctype html><meta charset="utf-8"><title>可接手索引</title><h1>闭项交接清单 · v' + revision + '</h1><p>人工核对，缺项待补。点击查看留存条款，实时原页请回到本案核验。</p>' +
    prior.sources.map((s, i) => '<a href="#s' + i + '">继续跟进 ' + (i + 1) + '</a> ').join('') +
    prior.sources.map((s, i) => '<section id="s' + i + '"><h3>' + escapeHtml(s.name) + ' 第' + s.page + '页</h3>' + escapeHtml(s.text) + '<p>' + escapeHtml(s.volume) + ' · ' + s.sha + ' v' + s.revision + '</p></section>').join('') +
    '<pre style="white-space:pre-wrap">' + escapeHtml(prior.markdown) + '</pre>'
  return { filename: '可接手索引.html', contentBase64: Buffer.from(html).toString('base64') }
}

async function handleClosingRoute(deps, lock, q, actor, signal) {
  const { comms } = deps, { cases, access, db } = comms, { caseId, action } = q
  await access.must(caseId, 'view')
  const prior = currentClosing(db, caseId), revision = prior?.document.revision || 0
  const history = db.prepare('SELECT * FROM case_closing_actions WHERE case_id=? ORDER BY rowid').all(caseId)
  if (action === 'read') return { prior, history, parties: cases.listParties(caseId) }
  if (action === 'preview') return prepareClosing(deps, q, actor, signal)
  if (q.expectedRevision !== revision || lock.has(caseId)) reject('closing_conflict', '请刷新当前结案稿', 409)
  if (action === 'download' && prior) { await access.must(caseId, 'export'); return originalWord(comms, caseId, prior.document) }
  if (action === 'index' && prior) { await access.must(caseId, 'export'); return buildIndexHtml(prior, revision) }
  await access.must(caseId, 'edit')
  if (lock.has(caseId) || revision !== (currentClosing(db, caseId)?.document.revision || 0)) reject('closing_conflict', '已有新版或正在生成', 409)
  lock.add(caseId)
  try {
    let value = prior
    if (action === 'generate') {
      await access.must(caseId, 'export')
      const source = await prepareClosing(deps, q, actor, signal)
      const blocks = source.markdown.split('\n').filter(Boolean).map((text) => ({ kind: text.startsWith('## ') ? 'heading' : 'text', text: text.replace(/^## /, '') }))
      const content = await assembleDocx({ blocks, template: 'legal-default' }, signal)
      if (JSON.stringify(source) !== JSON.stringify(await prepareClosing(deps, q, actor, signal))) reject('closing_changed', '结案依据已更新', 409)
      const document = await publishWord(comms, actor, signal, caseId, '闭项交接清单.docx', content, prior?.document)
      value = { ...source, document, id: prior?.id || randomUUID() }
      db.prepare('INSERT INTO case_closing_versions VALUES(?,?,?)').run(caseId, document.revision, JSON.stringify(value))
    } else if (!prior || action !== (history.at(-1)?.action === 'archive' ? 'restore' : 'archive') || q.expectedActions !== history.length) {
      reject('closing_action', '请刷新后确认归档索引操作', 409)
    }
    db.prepare('INSERT INTO case_closing_actions VALUES(?,?,?,?,?)').run(caseId, value.document.revision, action, actor.principalId, Date.now())
    cases.appendAudit('case.closing.' + action, caseId, { caseId, revision: value.document.revision })
    return { prior: value }
  } finally { lock.delete(caseId) }
}

export function mountClosing(deps) {
  const { comms } = deps
  comms.db.exec(`CREATE TABLE IF NOT EXISTS case_closing_versions(case_id TEXT,version INTEGER,product TEXT,PRIMARY KEY(case_id,version));
    CREATE TABLE IF NOT EXISTS case_closing_actions(case_id TEXT,version INTEGER,action TEXT,principal TEXT,at INTEGER)`)
  const lock = new Set()
  comms.route('/cases/closing-materials', 'POST', (q, actor, signal) => handleClosingRoute(deps, lock, q, actor, signal))
}

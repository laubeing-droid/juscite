import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {businessRequest} from './materials-owner.mjs'
import {identity,catalog,details} from './qa/groups.js'
import {compileCapsule,verifyCapsule,capsuleDigest} from './capsules.mjs'
import {locateWiki} from './tools.mjs'

// ---------------------------------------------------------------------------
// P05-W50 追加（A0193）：知识检索回执三件——legal_sidecar 分区 receipt 构形
// （{query_plan, query_plan_sha256, audit_head, gaps}）转写：query_plan 只给
// 实际计算的计划（canonical_json 稳定序列化后 sha256）；source_bindings 逐源
// 保 sourceId/revision/object 哈希（context_compiler.py content_sha256/
// legacy_source_id/object_sha256 字段构形）；audit_head 绑定 KS raw-store
// 源历史事件链（不拿时间戳填假摘要，没有事件就 unavailable）；gaps 区分
// 未接法源与零命中；origin 用户原件/Agent 派生/wiki 提炼分标，legal_authority
// 恒 false（本仓无已核法源分区，不借 official 标签变政府法源）；普通源搜索
// 不强塞不存在的 vault audit_head。
// ---------------------------------------------------------------------------

/** 稳定序列化（键排序递归；数组保序）——canonical_json 语义。 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(item => canonicalJson(item)).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}

const planDigest = plan => createHash('sha256').update(canonicalJson(plan)).digest('hex');

/** wiki 库原文清单头（每 (filename,updated_at) 排序链哈希）：源文件增改即变
 * → 旧回执可判 stale。 */
async function wikiRawLsHead(ks, wikiId) {
  const originals = await ks.call('/wiki/raw/ls', { team_id: 'local', wiki_id: wikiId });
  const entries = (originals.items ?? []).map(item => [item.filename, item.updated_at]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

/**
 * 构造检索回执（knowledge_search / /search 侧调用）。
 * @param {object} ks KsHost 柄（raw scope 取源历史事件）。
 * @param {{plan:object, hits:Array, scope:'wiki'|'raw', caseId?:string, wikiId?:string}} input
 *   plan=实际计算的计划（query/wiki_id/limit/hop/scope，raw 另含 caseId）；
 *   hits=检索结果项（raw: source_id/source_revision/quote；wiki: path）。
 * @returns {object} receipt 三件分区 + origin/legal_authority 标注。
 */
export async function buildQueryReceipt(ks, { plan, hits, scope = 'wiki', caseId, wikiId } = {}) {
  if (!plan || typeof plan.query !== 'string') throw Error('receipt_plan_required');
  const bindings = [];
  let auditHead;
  if (scope === 'raw') {
    // 原件/派生分区：逐源保 sourceId/revision/object 哈希 + 真实事件链头；
    // source_kind=deliverable（Agent 派生交付物）与用户原件分标 origin。
    for (const hit of hits ?? []) {
      const hitOrigin = hit.source_kind === 'deliverable' ? 'agent_derived' : 'user_original';
      bindings.push({ sourceId: hit.source_id ?? hit.sourceId, revision: hit.source_revision ?? hit.revision,
        objectSha256: createHash('sha256').update(String(hit.quote ?? '')).digest('hex'),
        origin: hitOrigin, legal_authority: false });
    }
    let head = null, events = 0;
    if (caseId && bindings.length) {
      try {
        const data = await ks.call('/raw/chunk/events', { caseId, wiki_id: wikiId,
          items: bindings.map(row => ({ documentId: row.sourceId, revision: row.revision })) });
        const bound = new Set(bindings.map(row => row.sourceId + '@' + row.revision));
        const matched = (data.items ?? []).filter(row => bound.has(row.documentId + '@' + row.revision));
        events = matched.reduce((sum, row) => sum + row.events, 0);
        if (events > 0) head = createHash('sha256').update(matched.map(row => row.documentId + '@' + row.revision + '=' + row.head).sort().join('|')).digest('hex');
      } catch { /* KS 不可达时不伪造事件头——走 unavailable 分支 */ }
    }
    auditHead = head
      ? { kind: 'ks_raw_source_events', digest: head, events }
      : { kind: 'unavailable', reason: 'no_source_events（事件链缺位不伪造摘要）' };
  } else {
    // wiki 提炼分区：页路径 + 库原文清单头（源文件增改即 stale）；无 vault
    // audit_head 可绑——普通源搜索不强塞。
    for (const hit of hits ?? []) {
      bindings.push({ path: hit.path, origin: 'wiki_distilled', legal_authority: false });
    }
    let head = null;
    try {
      head = await wikiRawLsHead(ks, wikiId ?? plan.wiki_id);
    } catch { /* 库不可读时不伪造 */ }
    auditHead = head
      ? { kind: 'wiki_raw_ls', digest: head }
      : { kind: 'unavailable', reason: 'wiki_raw_ls_unavailable（不伪造摘要）' };
  }
  // gaps 区分：未接法源分区（本仓检索不接已核法源）恒在；零命中按次判
  const gaps = ['legal_source_partition_not_connected'];
  if (!bindings.length) gaps.push('search_no_hits');
  const origins = new Set(bindings.map(row => row.origin));
  const origin = scope === 'raw'
    ? (origins.size === 0 ? 'user_original' : origins.size === 1 ? [...origins][0] : 'mixed')
    : 'wiki_distilled';
  return {
    schema: 'juscite.query-receipt/v1',
    query_plan: plan,
    query_plan_sha256: planDigest(plan),
    source_bindings: bindings,
    audit_head: auditHead,
    gaps,
    origin,
    legal_authority: false,
    issuedAt: new Date().toISOString(),
  };
}

/**
 * 复验回执：同源同计划可复验（valid）；改查询/源 revision 后旧回执标 stale。
 * @param {object} ks KsHost 柄。
 * @param {object} receipt 待验回执。
 * @param {{plan?:object}} [current] 当前检索上下文（改查询判 stale 用；缺省只
 *   验回执自洽与来源现状）。
 * @returns {{valid:boolean, stale:boolean, reasons:string[]}}
 */
export async function verifyQueryReceipt(ks, receipt, current = {}) {
  const reasons = [];
  if (!receipt || receipt.schema !== 'juscite.query-receipt/v1') return { valid: false, stale: false, reasons: ['receipt_schema_unknown'] };
  if (planDigest(receipt.query_plan) !== receipt.query_plan_sha256) reasons.push('receipt_digest_mismatch');
  if (current.plan && canonicalJson(current.plan) !== canonicalJson(receipt.query_plan)) reasons.push('query_plan_changed');
  const scope = receipt.query_plan.scope === 'raw' ? 'raw' : 'wiki';
  if (!reasons.includes('receipt_digest_mismatch')) {
    if (scope === 'raw') {
      const bindings = receipt.source_bindings ?? [];
      if (receipt.audit_head?.kind === 'ks_raw_source_events') {
        try {
          const data = await ks.call('/raw/chunk/events', { caseId: receipt.query_plan.caseId, wiki_id: receipt.query_plan.wiki_id,
            items: bindings.map(row => ({ documentId: row.sourceId, revision: row.revision })) });
          const bound = new Set(bindings.map(row => row.sourceId + '@' + row.revision));
          const matched = (data.items ?? []).filter(row => bound.has(row.documentId + '@' + row.revision));
          const head = matched.some(row => row.events > 0)
            ? createHash('sha256').update(matched.map(row => row.documentId + '@' + row.revision + '=' + row.head).sort().join('|')).digest('hex')
            : null;
          if (head !== receipt.audit_head.digest) reasons.push('source_events_changed');
        } catch (error) {
          reasons.push('source_state_unavailable:' + String(error?.message ?? error).slice(0, 60));
        }
      }
    } else if (receipt.audit_head?.kind === 'wiki_raw_ls') {
      try {
        const head = await wikiRawLsHead(ks, receipt.query_plan.wiki_id);
        if (head !== receipt.audit_head.digest) reasons.push('source_revision_changed');
      } catch (error) {
        reasons.push('source_state_unavailable:' + String(error?.message ?? error).slice(0, 60));
      }
    }
  }
  const drift = reasons.filter(reason => reason !== 'receipt_digest_mismatch');
  return { valid: reasons.length === 0, stale: drift.length > 0 || reasons.includes('receipt_digest_mismatch'), reasons };
}

function text(value){
  if(typeof value!=='string'||!value.trim())throw Error('capsule_input_invalid')
  return value
}
const outcomeHash=value=>createHash('sha256').update(text(value)).digest('hex')
const scopeOf=actor=>JSON.stringify([actor.tenant,actor.principal])

async function readSources(ks,actor,refs,hook){
  if(!Array.isArray(refs)||!refs.length||refs.length>100)throw Error('capsule_selection_invalid')
  const allowed=await catalog(ks,actor,hook)
  const sources=[]
  for(const wiki_id of new Set(refs.map(r=>text(r.wiki_id)))){
    const library=allowed.find(w=>w.wiki_id===wiki_id)
    if(!library)throw Error('capsule_wiki_denied')
    const base={team_id:'local',wiki_id}
    const paths=[...new Set(refs.filter(r=>r.wiki_id===wiki_id).map(r=>text(r.path)))]
    const originals=(await ks.call('/wiki/raw/ls',base)).items
    for(let i=0;i<paths.length;i+=10){
      hook.signal?.throwIfAborted()
      const pages=await ks.call('/wiki/page/read',{...base,refs:paths.slice(i,i+10)})
      for(const page of pages.items){
        if(!page.content)continue
        const references=details(page.content).sources.map(name=>({
          name,version:originals.find(entry=>entry.filename===name)?.updated_at??null
        }))
        sources.push({path:page.ref,wiki_id,content:page.content,references,
          revision:capsuleDigest([library.version,page.content,references])})
      }
    }
  }
  const current=await catalog(ks,actor,hook)
  if(refs.some(ref=>!current.some(w=>w.wiki_id===ref.wiki_id&&w.version===allowed.find(a=>a.wiki_id===ref.wiki_id).version)))
    throw Error('capsule_wiki_changed')
  return refs.map(r=>sources.find(row=>row.path===r.path&&row.wiki_id===r.wiki_id)||{path:r.path,wiki_id:r.wiki_id})
}

async function readTurn(threadId,turnId,hook){
  const url='/v1/threads/'+encodeURIComponent(text(threadId))+'/turns/'+encodeURIComponent(text(turnId))
  const turn=await businessRequest(url,undefined,hook.headers,hook.signal)
  if(turn.threadId!==threadId||turn.id!==turnId)throw Error('receipt_turn_mismatch')
  return {threadId,turnId,status:turn.status??'unknown',start:turn.createdAt??null,
    end:turn.completedAt??null,usage:turn.usage??null}
}

async function runReceiptAction(ks, db, action, input, hook) {
  const actor = await identity(hook);
  const owner = scopeOf(actor);
  if (action === 'capsules/compile') {
    if (!Array.isArray(input.sources)) throw Error('capsule_selection_invalid');
    const wiki_id = await locateWiki(ks, input.wiki_id);
    const refs = input.sources.map((s) => ({ wiki_id, path: text(typeof s === 'string' ? s : s?.path) }));
    const { capsule, gaps } = compileCapsule({ sources: await readSources(ks, actor, refs, hook), budget: input.budget, providerBytesLimit: input.providerBytesLimit });
    if (capsule.items.length) db.prepare('INSERT OR IGNORE INTO context_capsules VALUES(?,?,?)').run(owner, capsule.digest, JSON.stringify(capsule));
    return { capsule, gaps };
  }
  if (action === 'receipts/list') {
    return { receipts: db.prepare('SELECT id,created_at,thread_id,turn_id,capsule_digest FROM context_receipts WHERE owner=? ORDER BY created_at DESC,id').all(owner) };
  }
  const saved = ['receipts/show', 'receipts/verify'].includes(action);
  const receipt = saved ? db.prepare('SELECT * FROM context_receipts WHERE owner=? AND id=?').get(owner, text(input.id)) : null;
  if (saved && !receipt) throw Error('receipt_not_found');
  const digest = receipt?.capsule_digest ?? input.capsule?.digest ?? input.capsuleDigest;
  const record = typeof digest === 'string' ? db.prepare('SELECT body FROM context_capsules WHERE owner=? AND digest=?').get(owner, digest) : null;
  if (!record || (input.capsule && JSON.stringify(input.capsule) !== record.body)) {
    if (action === 'receipts/register') throw Error('capsule_not_verified');
    return { record_valid: false, stale: false, reasons: ['capsule_mismatch'] };
  }
  const capsule = JSON.parse(record.body);
  const verified = verifyCapsule(capsule, { sources: await readSources(ks, actor, capsule.items.map((item) => item.source_ref), hook) });
  if (action === 'capsules/verify') return verified;
  const threadId = receipt?.thread_id ?? input.threadId;
  const turnId = receipt?.turn_id ?? input.turnId;
  const turn = await readTurn(threadId, turnId, hook);
  if (!saved) {
    if (!verified.record_valid) throw Error('capsule_not_verified');
    const outcome = outcomeHash(input.outcome);
    const id = capsuleDigest([owner, digest, threadId, turnId, outcome]);
    const created = new Date().toISOString();
    const snapshot = JSON.stringify(turn);
    db.prepare('INSERT OR IGNORE INTO context_receipts VALUES(?,?,?,?,?,?,?,?,?)').run(owner, id, digest, threadId, turnId, outcome, snapshot, created, capsuleDigest([id, snapshot, created]));
    return { id, turn, record_valid: true };
  }
  if (capsuleDigest([owner, digest, threadId, turnId, receipt.outcome_digest]) !== receipt.id || (input.outcome !== undefined && outcomeHash(input.outcome) !== receipt.outcome_digest)) {
    verified.record_valid = false; verified.reasons.push('outcome_mismatch');
  }
  const intact = capsuleDigest([receipt.id, receipt.turn_snapshot, receipt.created_at]) === receipt.snapshot_digest;
  if (!intact) { verified.record_valid = false; verified.reasons.push('turn_snapshot_mismatch'); }
  return { ...verified, current_source_stale: verified.stale, id: receipt.id, turn, createdAt: receipt.created_at, capsuleDigest: digest, outcomeDigest: receipt.outcome_digest, registeredTurn: intact ? JSON.parse(receipt.turn_snapshot) : null };
}

export function createReceiptService(ks, dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE IF NOT EXISTS context_capsules(owner TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(owner,digest));
    CREATE TABLE IF NOT EXISTS context_receipts(owner TEXT NOT NULL,id TEXT NOT NULL,capsule_digest TEXT NOT NULL,thread_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,outcome_digest TEXT NOT NULL,turn_snapshot TEXT NOT NULL,created_at TEXT NOT NULL, snapshot_digest TEXT NOT NULL,
    PRIMARY KEY(owner,id),UNIQUE(owner,capsule_digest,thread_id,turn_id,outcome_digest))`);
  return { run: (action, input, hook) => runReceiptAction(ks, db, action, input, hook), close: () => db.close() };
}

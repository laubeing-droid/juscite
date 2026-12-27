import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { fail, transact, version } from './governance.js'

const distinct = values => [...new Set(values)]
const conflict = (row, message = '该复核已变更或完成，请刷新') => fail('approval_conflict', message, 409, row?.state)

function compile(policy) {
  const { roles, rules } = policy
  if (!Array.isArray(roles) || !Array.isArray(rules) || roles.length > 60 || rules.length > 100) fail('invalid_policy', '请配置角色和规则')
  if (distinct(roles.map(r => r.key)).length !== roles.length || distinct(rules.map(r => r.key)).length !== rules.length) fail('duplicate_rule', '角色和规则标识须唯一')
  for (const r of roles) {
    if (typeof r.key !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/.test(r.key) || !Array.isArray(r.approvers)) fail('unknown_role', '角色名或审批人配置无效')
  }
  const active = roles.filter(r => r.enabled !== false).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.key.localeCompare(b.key))
  const expressions = rules.filter(r => r.enabled !== false).map(r => {
    if (!roles.some(role => role.key === r.roleKey)) fail('unknown_role', '规则指向未定义的角色')
    if (typeof r.key !== 'string' || !/^[a-z][a-z0-9_.-]{0,119}$/.test(r.key) || typeof r.pattern !== 'string' || !r.pattern || r.pattern.length > 2000 || !/^[imsu]*$/.test(r.flags || '')) fail('invalid_regex', '规则名称、表达式或标记不合法')
    try { new RegExp(r.pattern, r.flags || '') } catch { fail('invalid_regex', '正则表达式无法编译') }
    return r
  }).filter(r => active.some(role => role.key === r.roleKey)).sort((a, b) => (a.priority || 0) - (b.priority || 0) || a.key.localeCompare(b.key))
  return { active, expressions }
}

export function evaluateRules(policy, changes) {
  const { active, expressions } = compile(policy)
  const rows = changes.filter(c => c.decision !== 'rejected').map(c => ({ section: String(c.sectionName || ''), text: [c.sectionName, c.originalText, c.newText, c.aiSummary].filter(Boolean).join(' ') }))
  let matched
  try {
    // 仅运行固定脚本，用户表达式作为数据传入，限制回溯时间。
    matched = runInNewContext(`expressions.map(r=>{
      const regex=new RegExp(r.pattern,r.flags||'')
      return rows.some(c=>regex.test(r.matchTarget==='section'?c.section:c.text))
    })`, { expressions, rows }, { timeout: 250, contextCodeGeneration: { strings: false, wasm: false } })
  } catch { fail('rule_timeout', '规则计算超时，请简化表达式') }
  const rules = expressions.filter((_, i) => matched[i]), required = active.filter(role => rules.some(r => r.roleKey === role.key))
  return { matches: rules.map(r => r.key), required_roles: required.map(r => r.key), missing_roles: required.filter(r => !r.approvers.length).map(r => r.key) }
}

function initApprovalsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS approval_flows(id TEXT PRIMARY KEY,document_id TEXT,name TEXT,nodes_json TEXT,created_by TEXT,revision INTEGER);
    CREATE TABLE IF NOT EXISTS approval_instances(id TEXT PRIMARY KEY,flow_id TEXT,document_id TEXT,document_revision INTEGER,current_node INTEGER,state TEXT,source_revision INTEGER,created_by TEXT,revision INTEGER,nodes_json TEXT,request_id TEXT UNIQUE);
    CREATE UNIQUE INDEX IF NOT EXISTS single_pending_review ON approval_instances(document_id,document_revision) WHERE state='pending';
    CREATE TABLE IF NOT EXISTS approval_logs(id INTEGER PRIMARY KEY,instance_id TEXT,from_node TEXT,to_node TEXT,decision TEXT,reviewer_principal TEXT,comment TEXT,acted_at INTEGER,identity_basis TEXT);
    CREATE TABLE IF NOT EXISTS approval_rules(document_id TEXT PRIMARY KEY,policy_json TEXT,created_by TEXT,revision INTEGER);
    CREATE TABLE IF NOT EXISTS approval_matches(id TEXT PRIMARY KEY,document_id TEXT,document_revision INTEGER,policy_revision INTEGER,result TEXT,created_by TEXT,UNIQUE(document_id,document_revision,policy_revision));
    CREATE TABLE IF NOT EXISTS approval_requests(id TEXT PRIMARY KEY,document_id TEXT,document_revision INTEGER,requested_by TEXT,state TEXT,error_code TEXT,revision INTEGER,reason TEXT,source TEXT);`)
}

function saveFlowOp(c, id, a, q) {
  return transact(c.db, () => {
    c.check(id, a, q, 'manage')
    const old = q.flowId && c.db.prepare('SELECT * FROM approval_flows WHERE document_id=? AND id=?').get(id, q.flowId)
    if (q.flowId) version(old, q.flowRevision)
    if (!q.name?.trim() || !Array.isArray(q.nodes) || !q.nodes.length || q.nodes.length > 50) fail('invalid_flow', '请填写流程和节点')
    const nodes = q.nodes.map(n => {
      c.validate(id, a, n.approvers)
      if (!n.name?.trim()) fail('invalid_node', '节点须有名称')
      return { name: n.name, approvers: distinct(n.approvers) }
    })
    const key = old?.id || randomUUID()
    if (old) {
      if (c.rows('approval_instances', id).some(i => i.flow_id === key && i.state === 'pending' && i.document_revision === q.revision)) fail('flow_in_use', '正在复核，请先取消旧实例', 409)
      c.db.prepare('UPDATE approval_flows SET name=?,nodes_json=?,revision=revision+1 WHERE id=?').run(q.name, JSON.stringify(nodes), key)
    } else c.db.prepare('INSERT INTO approval_flows VALUES(?,?,?,?,?,1)').run(key, id, q.name, JSON.stringify(nodes), a.id)
    c.governance.event(id, a, 'flow', key, { nodes })
    return { flowId: key }
  })
}

function saveRulesOp(c, id, a, q) {
  c.check(id, a, q, 'manage')
  const old = c.rows('approval_rules', id)[0]
  if (old) version(old, q.policyRevision)
  compile(q.policy)
  for (const role of q.policy.roles) if (role.approvers.length) c.validate(id, a, role.approvers)
  c.db.prepare(`INSERT INTO approval_rules VALUES(?,?,?,1) ON CONFLICT(document_id)
    DO UPDATE SET policy_json=excluded.policy_json,created_by=excluded.created_by,revision=revision+1`).run(id, JSON.stringify(q.policy), a.id)
  return { saved: true }
}

function evaluateOp(c, id, a, q) {
  const doc = c.check(id, a, q, 'view')
  const policy = c.rows('approval_rules', id)[0]
  if (!policy) fail('matrix_required', '请先配置审批规则')
  const data = JSON.parse(policy.policy_json), allow = c.eligible(id, a)
  for (const role of data.roles) role.approvers = role.approvers.filter(u => allow.includes(u))
  const result = { subjectType: 'document', documentId: id, version: doc.revision, policyRevision: policy.revision, ...evaluateRules(data, [{ sectionName: doc.title, newText: doc.content }]) }
  c.db.prepare(`INSERT INTO approval_matches VALUES(?,?,?,?,?,?) ON CONFLICT(document_id,document_revision,policy_revision)
    DO UPDATE SET result=excluded.result`).run(randomUUID(), id, doc.revision, policy.revision, JSON.stringify(result), a.id)
  return result
}

function createRequestOp(c, id, a, q) {
  const doc = c.check(id, a, q, 'edit')
  const key = randomUUID()
  c.db.prepare("INSERT INTO approval_requests VALUES(?,?,?,?,'draft','',1,?,?)").run(key, id, doc.revision, a.id, q.reason || '', JSON.stringify({ id, title: doc.title, revision: doc.revision, caseId: doc.case_id }))
  return { requestId: key, state: 'draft' }
}

function startOp(c, id, a, q) {
  return transact(c.db, () => {
    c.check(id, a, q, 'manage')
    const request = c.db.prepare('SELECT * FROM approval_requests WHERE document_id=? AND id=?').get(id, q.requestId)
    version(request, q.requestRevision)
    if (request.document_revision !== q.revision || request.state !== 'draft') conflict(request)
    if (a.local && !q.localReview) fail('team_acl_unavailable', '未接通团队权限，只能保存草稿或选择本机自查', 409, 'draft')
    if (c.rows('approval_instances', id).some(i => i.document_revision === q.revision && i.state === 'pending')) conflict(request, '当前版本已有在途复核')
    let nodes, revision, source
    if (q.flowId) {
      const flow = c.rows('approval_flows', id).find(r => r.id === q.flowId)
      version(flow, q.flowRevision)
      nodes = JSON.parse(flow.nodes_json); revision = flow.revision; source = flow.id
    } else {
      const result = evaluateOp(c, id, a, q)
      if (result.policyRevision !== q.policyRevision) conflict(request, '规则版本已变')
      if (!result.required_roles.length || result.missing_roles.length) fail('roles_missing', '无命中规则或缺审批人', 409, 'draft')
      const policy = JSON.parse(c.rows('approval_rules', id)[0].policy_json)
      nodes = result.required_roles.map(key => ({ name: key, approvers: policy.roles.find(r => r.key === key).approvers }))
      revision = result.policyRevision; source = 'rules'
    }
    for (const n of nodes) c.validate(id, a, n.approvers)
    const key = randomUUID()
    c.db.prepare("INSERT INTO approval_instances VALUES(?,?,?,?,0,'pending',?,?,1,?,?)").run(key, source, id, q.revision, revision, a.id, JSON.stringify(nodes), q.requestId)
    c.db.prepare("UPDATE approval_requests SET state='awaiting',revision=revision+1 WHERE id=?").run(q.requestId)
    c.governance.event(id, a, 'start_review', key, { revision: q.revision, basis: a.basis })
    return { instanceId: key, state: 'pending', identity_basis: a.basis }
  })
}

function decideOp(c, id, a, q) {
  return transact(c.db, () => {
    const cancel = q.decision === 'cancel'
    c.check(id, a, q, cancel ? 'manage' : 'approve')
    const row = c.db.prepare('SELECT * FROM approval_instances WHERE document_id=? AND id=?').get(id, q.instanceId)
    if (!row || row.revision !== q.instanceRevision || row.state !== 'pending' || row.document_revision !== q.revision) conflict(row)
    const nodes = JSON.parse(row.nodes_json), index = row.current_node
    if (!cancel && !nodes[index].approvers.includes(a.id)) fail('no_permission', '非当前节点审批人', 403, row.state)
    if (!['approve', 'reject', 'cancel'].includes(q.decision)) fail('invalid_decision', '仅支持通过、退回或取消', 400, row.state)
    const next = cancel ? index : q.decision === 'reject' ? Math.max(0, index - 1) : Math.min(index + 1, nodes.length - 1)
    const state = cancel ? 'cancelled' : q.decision === 'reject' ? (index === 0 ? 'rejected' : 'pending') : index === nodes.length - 1 ? 'approved' : 'pending'
    if (!c.db.prepare('UPDATE approval_instances SET current_node=?,state=?,revision=revision+1 WHERE id=? AND revision=?').run(next, state, row.id, row.revision).changes) conflict(row)
    c.db.prepare('INSERT INTO approval_logs(instance_id,from_node,to_node,decision,reviewer_principal,comment,acted_at,identity_basis) VALUES(?,?,?,?,?,?,?,?)')
      .run(row.id, nodes[index].name, nodes[next].name, q.decision, a.id, q.comment || '', Date.now(), a.basis)
    c.db.prepare('UPDATE approval_requests SET state=?,revision=revision+1 WHERE id=?').run(state === 'pending' ? 'awaiting' : state, row.request_id)
    return { state, node: nodes[next].name, revision: row.revision + 1, identity_basis: a.basis }
  })
}

function summaryOp(c, id, a) {
  c.governance.requireRole(id, a, 'view')
  const doc = c.docs.getDocument(id)
  const instances = c.rows('approval_instances', id).map(({ nodes_json, ...v }) => {
    const node = JSON.parse(nodes_json)[v.current_node]
    const current = v.document_revision === doc.revision
    return { ...v, node, current, canDecide: current && v.state === 'pending' && c.eligible(id, a).includes(a.id) && node.approvers.includes(a.id) }
  })
  const logs = c.db.prepare('SELECT l.*,i.document_revision FROM approval_logs l JOIN approval_instances i ON l.instance_id=i.id WHERE i.document_id=? ORDER BY l.id DESC').all(id)
  return {
    instances, logs, requests: c.rows('approval_requests', id), flows: c.rows('approval_flows', id), policy: c.rows('approval_rules', id)[0], matches: c.rows('approval_matches', id),
    status: instances.find(r => r.current)?.state || 'needs_review', title: doc.title, revision: doc.revision, content: doc.content,
  }
}

export function createApprovalsService(db, docs, governance) {
  initApprovalsSchema(db)
  const rows = (table, id) => db.prepare('SELECT * FROM ' + table + ' WHERE document_id=? ORDER BY rowid DESC').all(id)
  const check = (id, a, q, action) => { governance.requireRole(id, a, action); const doc = docs.getDocument(id); version(doc, q.revision); return doc }
  const eligible = (id, a) => governance.listMembers(id, a).filter(r => ['owner', 'approver'].includes(r.role)).map(r => r.principal)
  const validate = (id, a, people) => {
    if (!Array.isArray(people) || !people.length) fail('last_approver', '每个节点至少保留一名审批人', 409)
    if (people.some(user => !eligible(id, a).includes(user))) fail('invalid_approver', '请选择仍然有效的审批人')
  }
  const c = { db, docs, governance, rows, check, eligible, validate }
  return {
    summary: (id, a) => summaryOp(c, id, a),
    saveFlow: (id, a, q) => saveFlowOp(c, id, a, q),
    saveRules: (id, a, q) => saveRulesOp(c, id, a, q),
    evaluate: (id, a, q) => evaluateOp(c, id, a, q),
    createRequest: (id, a, q) => createRequestOp(c, id, a, q),
    start: (id, a, q) => startOp(c, id, a, q),
    decide: (id, a, q) => decideOp(c, id, a, q),
  }
}

export function mountApprovals(ctx, { db, docs, governance }) {
  const s = createApprovalsService(db, docs, governance)
  const route = (name, methods, action, fn) => governance.route('/approvals/' + name, methods, action, fn)
  const config = (_, get) => get ? 'view' : 'manage'
  route('flows', ['GET', 'POST'], config, (id, a, q, get) => get ? { flows: s.summary(id, a).flows } : s.saveFlow(id, a, q))
  route('rules', ['GET', 'POST'], config, (id, a, q, get) => get ? { policy: s.summary(id, a).policy } : s.saveRules(id, a, q))
  route('rules/evaluate', ['POST'], 'view', s.evaluate)
  route('instances', ['GET'], 'view', s.summary)
  route('instances/create', ['POST'], 'manage', s.start)
  route('instances/decide', ['POST'], q => q.decision === 'cancel' ? 'manage' : 'approve', s.decide)
  route('instances/logs', ['GET'], 'view', (id, a) => ({ logs: s.summary(id, a).logs }))
  route('requests', ['GET'], 'view', (id, a) => ({ requests: s.summary(id, a).requests }))
  route('requests/create', ['POST'], 'edit', s.createRequest)
  return s
}

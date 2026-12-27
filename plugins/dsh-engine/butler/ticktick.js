// P14-W72（A0493）：滴答清单双向同步（个人、非案件待办）。
import { randomUUID } from 'node:crypto'
import { atomicTx, validDateString } from './lib/shared.js'

const AUTH_ERROR = 'tick_session_changed'
const fail = (code, status = 400) => { throw Object.assign(new Error(code), { code, status }) }
const idOf = (value) => (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : fail('tick_invalid_id'))
const titleOf = (value) => (typeof value === 'string' && value.trim() && value.length <= 1000 ? value.trim() : fail('tick_invalid_title'))
const dayOf = (value) => {
  if (!value) return null
  const date = String(value).slice(0, 10)
  if (!validDateString(date)) fail('tick_invalid_due')
  return date
}
const remoteValue = (task) => {
  if (![0, 2].includes(task.status ?? 0)) fail('tick_invalid_status')
  return { title: titleOf(task.title), due: dayOf(task.dueDate), done: task.status === 2 }
}
const localValue = (t) => ({ title: titleOf(t.title), due: dayOf(t.due), done: t.status === 'done' })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const eligible = (t) => t && !t.caseId && !t.threadId && !t.origin && ['manual', 'ticktick'].includes(t.source) && ['queued', 'done'].includes(t.status)
const slot = (a) => 'ticktick.' + a.id

function ensureTickSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tick_accounts (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, label TEXT NOT NULL, active INTEGER DEFAULT 0,
      project TEXT, inbox TEXT, probe TEXT, UNIQUE(owner, label)
    );
    CREATE TABLE IF NOT EXISTS tick_lists (
      account TEXT, project TEXT, baseline TEXT, auto INTEGER DEFAULT 0,
      last_sync INTEGER, error TEXT, PRIMARY KEY(account, project)
    );
    CREATE TABLE IF NOT EXISTS tick_links (
      account TEXT, project TEXT, local TEXT UNIQUE NOT NULL, remote TEXT, base TEXT,
      state TEXT, observed TEXT, PRIMARY KEY(account, project, local), UNIQUE(account, project, remote)
    );
  `)
}

function buildStatus(env, owner) {
  const a = env.account(owner), list = a && env.profile(a)
  return {
    accounts: env.all('SELECT id, label FROM tick_accounts WHERE owner = ?', owner),
    account: a?.id, label: a?.label, project: a?.project, inbox: a?.inbox, probe: a?.probe,
    auto: !!list?.auto, baseline: list?.baseline != null,
    history: JSON.parse(list?.baseline ?? '[]').length,
    lastSync: list?.last_sync, error: list?.error,
    items: !list ? [] : env.links(a).map((x) => {
      const task = env.svc.get(x.local)
      return {
        local: x.local, remote: x.remote,
        state: task && !eligible(task) ? 'out_of_scope' : !task ? (x.remote ? 'tombstone' : x.state) : x.state,
        localValue: eligible(task) ? localValue(task) : null,
        observed: task && !eligible(task) ? null : JSON.parse(x.observed || 'null'),
      }
    }),
  }
}

function makeTickRequester(env, a, token, guard, epoch) {
  return async (path, method = 'GET', body, before) => {
    await guard()
    if (await env.keychain.get(slot(a)) !== token || env.closed || env.generation !== epoch) fail(AUTH_ERROR, 403)
    await guard()
    const host = 'api.dida365.com'
    try { env.ctx.connection.assertOutbound(host) } catch { fail('tick_offline', 403) }
    before?.()
    env.controller = new AbortController()
    const signal = AbortSignal.any([env.controller.signal, AbortSignal.timeout(env.timeout)])
    let res, data
    try {
      res = await env.transport('https://' + host + '/open/v1/' + path, {
        method, signal, redirect: 'error', credentials: 'omit',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      const raw = await res.text()
      if (res.ok && raw.trim()) {
        if (raw.includes(token)) fail('tick_invalid_response')
        data = JSON.parse(raw)
      }
    } catch { fail('tick_network_unknown', 503) }
    finally { env.controller = null }
    await guard()
    if (!res.ok) fail('tick_http_' + res.status, 502)
    return data
  }
}

async function handleDisconnect(env, a, input, owner) {
  if (!a || input.account !== a.id) fail('tick_account_changed', 409)
  if (a.probe && input.acknowledgeProbe !== true) fail('tick_check_probe', 409)
  await env.keychain.delete(slot(a))
  atomicTx(env.db, () => {
    for (const table of ['tick_lists', 'tick_links']) env.run('DELETE FROM ' + table + ' WHERE account = ?', a.id)
    env.run('DELETE FROM tick_accounts WHERE id = ?', a.id)
  })
  return buildStatus(env, owner)
}

async function handleAddTokenAccount(env, input, owner, guard) {
  const label = titleOf(input.label)
  if (label.length > 60 || typeof input.token !== 'string' || !/^[\x21-\x7e]{6,2048}$/.test(input.token) || label.includes(input.token)) fail('tick_invalid_credentials')
  if (env.one('SELECT 1 FROM tick_accounts WHERE owner = ? AND label = ?', owner, label)) fail('tick_account_exists', 409)
  for (const row of env.all('SELECT id FROM tick_accounts WHERE owner = ?', owner)) {
    if (await env.keychain.get(slot(row)) === input.token) fail('tick_account_exists', 409)
  }
  const next = { id: randomUUID() }
  await env.keychain.set(slot(next), input.token)
  try {
    await guard()
    atomicTx(env.db, () => {
      env.run('UPDATE tick_accounts SET active = 0 WHERE owner = ?', owner)
      env.run('INSERT INTO tick_accounts(id, label, owner, active) VALUES(?, ?, ?, 1)', next.id, label, owner)
    })
  } catch (error) { await env.keychain.delete(slot(next)); throw error }
  return buildStatus(env, owner)
}

async function handleInboxProbe(env, a, input, owner, request) {
  if (input.consent !== true) fail('tick_consent_required', 403)
  if (input.inbox === 'discover' && !a.probe) {
    const marker = '滴答清单连接测试 ' + randomUUID()
    const test = await request('task', 'POST', { title: marker }, () => env.run("UPDATE tick_accounts SET probe = 'unknown' WHERE id = ?", a.id))
    const project = idOf(test?.projectId), remote = idOf(test?.id)
    if (test.title !== marker) fail('tick_invalid_response')
    env.run('UPDATE tick_accounts SET inbox = ?, probe = ? WHERE id = ?', project, remote, a.id)
    return buildStatus(env, owner)
  }
  if (input.inbox === 'cleanup' && a.probe && a.probe !== 'unknown') {
    await request('project/' + idOf(a.inbox) + '/task/' + idOf(a.probe), 'DELETE')
    env.run('UPDATE tick_accounts SET probe = NULL WHERE id = ?', a.id)
    return buildStatus(env, owner)
  }
  fail('tick_check_probe', 409)
}

async function syncUnlinkedLocal(s, link, task, live, choice, check) {
  if (link.state === 'creating' || link.state === 'unknown') {
    if (choice !== 'match') { s.save(link, 'unknown'); return }
    const remote = idOf(s.resolve.remote)
    if (!s.snapshot.has(remote) || s.known.has(remote) || !same(s.resolve.observed, s.snapshot.get(remote))) fail('tick_check_match', 409)
    link.remote = remote; s.known.add(remote)
    s.save(link, 'conflict', null, s.snapshot.get(remote))
    return
  }
  if (!task) { s.env.run('DELETE FROM tick_links WHERE local = ?', link.local); return }
  const created = await s.request('task', 'POST', {
    projectId: s.project, title: live.title,
    ...(live.due ? { dueDate: live.due + 'T00:00:00+0800', isAllDay: true } : {}),
  }, () => { check(); s.save(link, 'creating') })
  link.remote = idOf(created?.id)
  if (s.known.has(link.remote) || created.projectId !== s.project) fail('tick_bad_create')
  s.known.add(link.remote)
  const createdValue = s.certain(created, link.remote)
  s.save(link, 'verify', createdValue)
  check()
  if (live.done) await s.request(s.listPath + '/task/' + link.remote + '/complete', 'POST', undefined, check)
  const read = s.certain(await s.request(s.listPath + '/task/' + link.remote), link.remote)
  check()
  s.save(link, same(read, live) ? 'ok' : 'conflict', same(read, live) ? read : createdValue, read)
}

async function syncLinkedRemote(s, link, task, live, base, choice, check) {
  const path = s.listPath + '/task/' + link.remote
  let remote = s.snapshot.get(link.remote)
  if (!remote) {
    try { remote = s.certain(await s.request(path), link.remote) } catch (error) {
      if (!['tick_http_404', 'tick_wrong_scope'].includes(error.code)) throw error
      s.save(link, task ? 'remote_missing' : 'tombstone'); return
    }
    if (!remote.done) { s.save(link, task ? 'remote_missing' : 'tombstone', null, remote); return }
  }
  if (!task) {
    if (!same(remote, base) && !(choice === 'delete' && same(remote, s.resolve.observed))) { s.save(link, 'tombstone', null, remote); return }
    s.save(link, 'tombstone', null, remote)
    await s.request(path, 'DELETE', undefined, check)
    s.history.add(link.remote)
    atomicTx(s.env.db, () => {
      s.env.run('UPDATE tick_lists SET baseline = ? WHERE account = ? AND project = ?', JSON.stringify([...s.history]), s.a.id, s.project)
      s.env.run('DELETE FROM tick_links WHERE local = ?', link.local)
    })
    return
  }
  if (same(remote, live)) { s.save(link, 'ok', live); return }
  if (choice && (!same(s.resolve.observed, remote) || !same(s.resolve.expected, live))) { s.save(link, 'conflict', null, remote); return }
  if (!choice && ((!same(remote, base) && !same(live, base)) || link.state === 'conflict')) { s.save(link, 'conflict', null, remote); return }
  if (choice === 'remote' || (!choice && same(live, base))) {
    check()
    atomicTx(s.env.db, () => {
      s.env.svc.update(task.id, { title: remote.title, due: remote.due, caseId: null })
      if (remote.done !== live.done) s.env.run('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?', remote.done ? 'done' : 'queued', Date.now(), task.id)
      s.save(link, 'ok', remote)
    })
    return
  }
  if (live.title !== remote.title || live.due !== remote.due || (!live.done && remote.done)) {
    await s.request('task/' + link.remote, 'POST', {
      id: link.remote, projectId: s.project, title: live.title,
      ...(live.due !== remote.due ? { dueDate: live.due ? live.due + 'T00:00:00+0800' : null, isAllDay: true } : {}),
      ...(!live.done && remote.done ? { status: 0 } : {}),
    }, check)
  }
  if (live.done && !remote.done) await s.request(path + '/complete', 'POST', undefined, check)
  const fresh = s.certain(await s.request(path), link.remote)
  check()
  s.save(link, same(fresh, live) ? 'ok' : 'conflict', same(fresh, live) ? fresh : null, same(fresh, live) ? null : fresh)
}

async function syncOneLink(s, link) {
  const task = s.env.svc.get(link.local), live = eligible(task) ? localValue(task) : null
  const base = JSON.parse(link.base || 'null')
  const choice = s.resolve?.local === link.local ? s.resolve.choice : null
  const check = () => {
    const current = s.env.svc.get(link.local)
    if (task ? (!eligible(current) || !same(live, localValue(current))) : !!current) fail('tick_local_changed', 409)
  }
  try {
    if (choice === 'detach') {
      if (link.remote) s.history.add(link.remote)
      atomicTx(s.env.db, () => {
        s.env.run('DELETE FROM tick_links WHERE local = ?', link.local)
        s.env.run('UPDATE tick_lists SET baseline = ? WHERE account = ? AND project = ?', JSON.stringify([...s.history]), s.a.id, s.project)
      })
      return 0
    }
    if (task && !live) { s.save(link, 'out_of_scope'); return 0 }
    if (!link.remote) await syncUnlinkedLocal(s, link, task, live, choice, check)
    else await syncLinkedRemote(s, link, task, live, base, choice, check)
    return 0
  } catch (error) {
    if (s.env.closed || s.epoch !== s.env.generation || error.code === AUTH_ERROR) throw error
    const row = s.env.one('SELECT * FROM tick_links WHERE local = ?', link.local)
    if (row) {
      const pending = ['creating', 'unknown'].includes(row.state)
      s.save(row, pending ? 'unknown' : !task ? 'tombstone' : row.remote ? 'retry' : 'pending', null, JSON.parse(row.observed || 'null'))
    }
    return 1
  }
}

async function runProjectSync(env, a, input, owner, request, epoch) {
  if (!a.project || input.project !== a.project) fail('tick_list_changed', 409)
  const list = env.profile(a), project = a.project, listPath = 'project/' + project
  if (input.focus && !list.auto) fail('tick_auto_disabled', 403)
  const save = (link, state, base, observed = null) => env.run(
    'UPDATE tick_links SET remote = ?, base = ?, state = ?, observed = ? WHERE account = ? AND project = ? AND local = ?',
    link.remote, base ? JSON.stringify(base) : link.base, state, observed ? JSON.stringify(observed) : null, a.id, project, link.local,
  )
  const attach = (local, remote, base) => env.run(
    'INSERT INTO tick_links(account, project, local, remote, base, state) VALUES(?, ?, ?, ?, ?, ?)',
    a.id, project, local, remote, base ? JSON.stringify(base) : null, remote ? 'ok' : 'pending',
  )
  const certain = (task, rid) => { if (task?.projectId !== project || task.id !== rid) fail('tick_wrong_scope'); return remoteValue(task) }
  try {
    if (input.link) {
      const local = idOf(input.link), task = env.svc.get(local)
      if (!eligible(task) || !same(localValue(task), input.expected) || input.consent !== true) fail('tick_link_not_allowed', 403)
      if (!env.one('SELECT 1 FROM tick_links WHERE local = ?', local)) attach(local, null, null)
      else if (!env.links(a).some((x) => x.local === local)) fail('tick_already_linked', 409)
    }
    const result = await request(listPath + '/data')
    if (!Array.isArray(result?.tasks) || result.project?.id !== project) fail('tick_bad_snapshot')
    if (input.importIds !== undefined && (!Array.isArray(input.importIds) || !input.importIds.every((x) => typeof x === 'string'))) fail('tick_invalid_import')
    if (input.resolve && !['detach', 'match', 'delete', 'remote', 'local'].includes(input.resolve.choice)) fail('tick_invalid_choice')
    const snapshot = new Map()
    for (const item of result.tasks) {
      if (snapshot.has(idOf(item.id))) fail('tick_duplicate')
      if (a.probe !== item.id) snapshot.set(item.id, certain(item, item.id))
    }
    const history = new Set(list.baseline === null ? snapshot.keys() : JSON.parse(list.baseline))
    if (list.baseline === null) env.run('UPDATE tick_lists SET baseline = ? WHERE account = ? AND project = ?', JSON.stringify([...history]), a.id, project)
    const known = new Set(env.links(a).map((x) => x.remote))
    const s = { env, a, project, listPath, request, save, certain, snapshot, history, known, resolve: input.resolve, epoch }
    let errors = 0
    for (const link of env.links(a)) errors += await syncOneLink(s, link)
    const uncertain = env.links(a).some((x) => !x.remote && ['unknown', 'creating'].includes(x.state))
    const candidates = []
    for (const [remote, value] of snapshot) {
      if (known.has(remote)) continue
      if (uncertain || (history.has(remote) && !(input.importIds || []).includes(remote))) { candidates.push({ remote, ...value }); continue }
      atomicTx(env.db, () => {
        const local = env.svc.create({ title: value.title, due: value.due, source: 'ticktick' })
        if (value.done) env.svc.complete(local.id)
        attach(local.id, remote, value)
      })
    }
    env.run('UPDATE tick_lists SET error = ?, last_sync = ? WHERE account = ? AND project = ?', errors ? 'tick_partial' : null, Date.now(), a.id, project)
    return { ...buildStatus(env, owner), candidates }
  } catch (error) {
    if (!env.closed && epoch === env.generation && error.code !== AUTH_ERROR) {
      env.run('UPDATE tick_lists SET error = ? WHERE account = ? AND project = ?', /^tick_/.test(error.code) ? error.code : 'tick_failed', a.id, project)
    }
    throw error
  }
}

async function performAction(env, action, input, owner, authorize, epoch) {
  const guard = async () => {
    if (env.closed || epoch !== env.generation) fail(AUTH_ERROR, 403)
    let principal
    try { principal = await authorize() } catch { fail(AUTH_ERROR, 403) }
    if (principal !== owner || env.closed || epoch !== env.generation) fail(AUTH_ERROR, 403)
  }
  await guard()
  const a = env.account(owner)
  if (action === 'disconnect') return handleDisconnect(env, a, input, owner)
  if (action === 'connect' && input.token !== undefined) return handleAddTokenAccount(env, input, owner, guard)
  if (action === 'connect' && !input.inbox && input.project === undefined) {
    const next = env.one('SELECT id FROM tick_accounts WHERE id = ? AND owner = ?', idOf(input.account), owner)
    if (!next) fail('tick_unknown_account', 404)
    atomicTx(env.db, () => {
      env.run('UPDATE tick_accounts SET active = 0 WHERE owner = ?', owner)
      env.run('UPDATE tick_accounts SET active = 1 WHERE id = ?', next.id)
    })
    return buildStatus(env, owner)
  }
  if (!a || input.account !== a.id) fail('tick_account_changed', 409)
  const token = await env.keychain.get(slot(a))
  if (!token) fail('tick_key_unavailable', 503)
  const request = makeTickRequester(env, a, token, guard, epoch)
  const projects = async () => {
    const rows = await request('project')
    if (!Array.isArray(rows)) fail('tick_bad_projects')
    return rows.map((x) => ({ id: idOf(x.id), name: titleOf(x.name) }))
  }
  if (action === 'connect' && input.inbox) return handleInboxProbe(env, a, input, owner, request)
  if (action === 'lists') return { lists: await projects() }
  if (action === 'connect') {
    const project = idOf(input.project)
    if (input.consent !== true) fail('tick_consent_required', 403)
    if (project !== a.project && project !== a.inbox && !(await projects()).some((x) => x.id === project)) fail('tick_unknown_project')
    atomicTx(env.db, () => {
      env.run('UPDATE tick_accounts SET project = ? WHERE id = ?', project, a.id)
      env.run('INSERT INTO tick_lists(account, project, auto) VALUES(?, ?, ?) ON CONFLICT(account, project) DO UPDATE SET auto = excluded.auto', a.id, project, Number(input.auto === true))
    })
    return buildStatus(env, owner)
  }
  return runProjectSync(env, a, input, owner, request, epoch)
}

export function createTicktickSync(ctx, { tasks, keychain = ctx.keychain, transport = fetch, timeout = 15000 }) {
  const { svc, db } = tasks
  ensureTickSchema(db)
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const env = {
    ctx, svc, db, keychain, transport, timeout, one, all, run,
    account: (owner) => one('SELECT * FROM tick_accounts WHERE owner = ? AND active = 1', owner),
    profile: (a) => one('SELECT * FROM tick_lists WHERE account = ? AND project = ?', a.id, a.project),
    links: (a) => all('SELECT * FROM tick_links WHERE account = ? AND project = ?', a.id, a.project),
    serial: Promise.resolve(), generation: 0, controller: null, closed: false, automatic: null,
  }
  const queue = (fn) => {
    const result = env.serial.then(fn)
    env.serial = result.then(() => true, () => false)
    return result
  }
  const terminate = () => { env.generation++; env.controller?.abort() }
  async function dispatch(action, input, authorize) {
    const owner = await authorize()
    if (!owner || env.closed) fail(AUTH_ERROR, 403)
    if (action === 'status') return buildStatus(env, owner)
    if (action === 'disconnect' || action === 'connect') terminate()
    const epoch = env.generation
    if (action === 'sync' && input.focus) {
      if (env.automatic?.owner === owner && env.automatic.epoch === epoch && env.automatic.account === input.account && env.automatic.project === input.project) return env.automatic.promise
      const record = { owner, epoch, account: input.account, project: input.project }
      record.promise = queue(() => performAction(env, 'sync', { focus: true, account: input.account, project: input.project }, owner, authorize, epoch))
        .finally(() => { if (env.automatic === record) env.automatic = null })
      env.automatic = record
      return record.promise
    }
    return queue(() => performAction(env, action, input, owner, authorize, epoch))
  }
  return {
    dispatch,
    syncNow: (input, authorize) => dispatch('sync', input, authorize),
    close() { env.closed = true; terminate(); return env.serial },
  }
}

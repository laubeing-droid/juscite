// P14-W72（A0493）：滴答清单双向同步（个人、非案件待办）。
// 仅经宿主机 Keychain 取口令，固定域名 api.dida365.com，每次出站先过 connection.assertOutbound。
// 基线/逐项状态、冲突人选、墓碑与网络不确定记账全部落现 tasks 库；不新建第二任务库。
import { randomUUID } from 'node:crypto'

const fail = (code, status = 400) => { throw Object.assign(new Error(code), { code, status }) }
const idOf = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : fail('tick_invalid_id')
const titleOf = value => typeof value === 'string' && value.trim() && value.length <= 1000 ? value.trim() : fail('tick_invalid_title')
const dayOf = value => {
  if (!value) return null
  const date = String(value).slice(0, 10)
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) fail('tick_invalid_due')
  return date
}
function remoteValue(task) {
  if (![0, 2].includes(task.status ?? 0)) fail('tick_invalid_status')
  return { title: titleOf(task.title), due: dayOf(task.dueDate), done: task.status === 2 }
}
const localValue = t => ({ title: titleOf(t.title), due: dayOf(t.due), done: t.status === 'done' })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const eligible = t => t && !t.caseId && !t.threadId && !t.origin
  && ['manual', 'ticktick'].includes(t.source) && ['queued', 'done'].includes(t.status)
const authError = 'tick_session_changed'

/**
 * 一个连接 = Keychain 中的一条口令。切账户/切清单各自保存链接与基线，不共用 remoteIDs。
 * @param {object} ctx - 插件上下文（connection.assertOutbound）。
 * @param {{ tasks: { svc: object, db: object }, keychain?: object, transport?: Function, timeout?: number }} options
 */
export function createTicktickSync(ctx, { tasks, keychain = ctx.keychain, transport = fetch, timeout = 15000 }) {
  const { svc, db } = tasks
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
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)

  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE')
    try { const out = fn(); db.exec('COMMIT'); return out } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  const account = owner => one('SELECT * FROM tick_accounts WHERE owner = ? AND active = 1', owner)
  const profile = a => one('SELECT * FROM tick_lists WHERE account = ? AND project = ?', a.id, a.project)
  const links = a => all('SELECT * FROM tick_links WHERE account = ? AND project = ?', a.id, a.project)
  const slot = a => 'ticktick.' + a.id

  let serial = Promise.resolve()
  let generation = 0
  let controller
  let closed = false
  let automatic

  // 同一账户内写操作串行；失败不阻断后续队列（serial 永远 resolve）。
  const queue = fn => {
    const result = serial.then(fn)
    serial = result.then(() => true, () => false)
    return result
  }
  function terminate() { generation++; controller?.abort() }

  function status(owner) {
    const a = account(owner), list = a && profile(a)
    return {
      accounts: all('SELECT id, label FROM tick_accounts WHERE owner = ?', owner),
      account: a?.id, label: a?.label, project: a?.project, inbox: a?.inbox, probe: a?.probe,
      auto: !!list?.auto, baseline: list?.baseline != null,
      history: JSON.parse(list?.baseline ?? '[]').length,
      lastSync: list?.last_sync, error: list?.error,
      items: !list ? [] : links(a).map(x => {
        const task = svc.get(x.local)
        return {
          local: x.local, remote: x.remote,
          state: task && !eligible(task) ? 'out_of_scope' : !task ? (x.remote ? 'tombstone' : x.state) : x.state,
          localValue: eligible(task) ? localValue(task) : null,
          observed: task && !eligible(task) ? null : JSON.parse(x.observed || 'null'),
        }
      }),
    }
  }

  async function perform(action, input, owner, authorize, epoch) {
    const guard = async () => {
      if (closed || epoch !== generation) fail(authError, 403)
      let principal
      try { principal = await authorize() } catch { fail(authError, 403) }
      if (principal !== owner || closed || epoch !== generation) fail(authError, 403)
    }
    await guard()
    const a = account(owner)

    if (action === 'disconnect') {
      if (!a || input.account !== a.id) fail('tick_account_changed', 409)
      if (a.probe && input.acknowledgeProbe !== true) fail('tick_check_probe', 409)
      await keychain.delete(slot(a))
      // 只删连接投影与口令，律师原任务保留。
      atomic(() => {
        for (const name of ['tick_lists', 'tick_links']) run('DELETE FROM ' + name + ' WHERE account = ?', a.id)
        run('DELETE FROM tick_accounts WHERE id = ?', a.id)
      })
      return status(owner)
    }

    if (action === 'connect' && input.token !== undefined) {
      const label = titleOf(input.label)
      if (label.length > 60 || typeof input.token !== 'string' || !/^[\x21-\x7e]{6,2048}$/.test(input.token) || label.includes(input.token)) fail('tick_invalid_credentials')
      if (one('SELECT 1 FROM tick_accounts WHERE owner = ? AND label = ?', owner, label)) fail('tick_account_exists', 409)
      for (const row of all('SELECT id FROM tick_accounts WHERE owner = ?', owner)) {
        if (await keychain.get(slot(row)) === input.token) fail('tick_account_exists', 409)
      }
      const next = { id: randomUUID() }
      await keychain.set(slot(next), input.token)
      try {
        await guard()
        atomic(() => {
          run('UPDATE tick_accounts SET active = 0 WHERE owner = ?', owner)
          run('INSERT INTO tick_accounts(id, label, owner, active) VALUES(?, ?, ?, 1)', next.id, label, owner)
        })
      } catch (error) { await keychain.delete(slot(next)); throw error }
      return status(owner)
    }

    if (action === 'connect' && !input.inbox && input.project === undefined) {
      const next = one('SELECT id FROM tick_accounts WHERE id = ? AND owner = ?', idOf(input.account), owner)
      if (!next) fail('tick_unknown_account', 404)
      atomic(() => {
        run('UPDATE tick_accounts SET active = 0 WHERE owner = ?', owner)
        run('UPDATE tick_accounts SET active = 1 WHERE id = ?', next.id)
      })
      return status(owner)
    }

    if (!a || input.account !== a.id) fail('tick_account_changed', 409)
    const token = await keychain.get(slot(a))
    if (!token) fail('tick_key_unavailable', 503)

    const request = async (path, method = 'GET', body, before) => {
      await guard()
      if (await keychain.get(slot(a)) !== token || closed || generation !== epoch) fail(authError, 403)
      await guard()
      const host = 'api.dida365.com'
      try { ctx.connection.assertOutbound(host) } catch { fail('tick_offline', 403) }
      before?.()
      controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
      let res, data
      try {
        res = await transport('https://' + host + '/open/v1/' + path, {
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
      finally { controller = null }
      await guard()
      if (!res.ok) fail('tick_http_' + res.status, 502)
      return data
    }

    const projects = async () => {
      const rows = await request('project')
      if (!Array.isArray(rows)) fail('tick_bad_projects')
      return rows.map(x => ({ id: idOf(x.id), name: titleOf(x.name) }))
    }

    if (action === 'connect' && input.inbox) {
      if (input.consent !== true) fail('tick_consent_required', 403)
      if (input.inbox === 'discover' && !a.probe) {
        const marker = '滴答清单连接测试 ' + randomUUID()
        // 显式用户触发才写测试任务；先记 unknown，丢回执可核。
        const test = await request('task', 'POST', { title: marker }, () => run("UPDATE tick_accounts SET probe = 'unknown' WHERE id = ?", a.id))
        const project = idOf(test?.projectId), remote = idOf(test?.id)
        if (test.title !== marker) fail('tick_invalid_response')
        run('UPDATE tick_accounts SET inbox = ?, probe = ? WHERE id = ?', project, remote, a.id)
        return status(owner)
      }
      if (input.inbox === 'cleanup' && a.probe && a.probe !== 'unknown') {
        await request('project/' + idOf(a.inbox) + '/task/' + idOf(a.probe), 'DELETE')
        run('UPDATE tick_accounts SET probe = NULL WHERE id = ?', a.id)
        return status(owner)
      }
      fail('tick_check_probe', 409)
    }

    if (action === 'lists') return { lists: await projects() }

    if (action === 'connect') {
      const project = idOf(input.project)
      if (input.consent !== true) fail('tick_consent_required', 403)
      if (project !== a.project && project !== a.inbox && !(await projects()).some(x => x.id === project)) fail('tick_unknown_project')
      atomic(() => {
        run('UPDATE tick_accounts SET project = ? WHERE id = ?', project, a.id)
        run('INSERT INTO tick_lists(account, project, auto) VALUES(?, ?, ?) ON CONFLICT(account, project) DO UPDATE SET auto = excluded.auto',
          a.id, project, Number(input.auto === true))
      })
      return status(owner)
    }

    if (!a.project || input.project !== a.project) fail('tick_list_changed', 409)
    const list = profile(a), project = a.project
    if (input.focus && !list.auto) fail('tick_auto_disabled', 403)

    const listPath = 'project/' + project
    const save = (link, state, base, observed = null) => {
      run('UPDATE tick_links SET remote = ?, base = ?, state = ?, observed = ? WHERE account = ? AND project = ? AND local = ?',
        link.remote, base ? JSON.stringify(base) : link.base, state, observed ? JSON.stringify(observed) : null, a.id, project, link.local)
    }
    const attach = (local, remote, base) => run('INSERT INTO tick_links(account, project, local, remote, base, state) VALUES(?, ?, ?, ?, ?, ?)',
      a.id, project, local, remote, base ? JSON.stringify(base) : null, remote ? 'ok' : 'pending')
    const certain = (task, rid) => {
      if (task?.projectId !== project || task.id !== rid) fail('tick_wrong_scope')
      return remoteValue(task)
    }
    const issue = code => run('UPDATE tick_lists SET error = ? WHERE account = ? AND project = ?', code, a.id, project)

    try {
      if (input.link) {
        const local = idOf(input.link), task = svc.get(local)
        if (!eligible(task) || !same(localValue(task), input.expected) || input.consent !== true) fail('tick_link_not_allowed', 403)
        if (!one('SELECT 1 FROM tick_links WHERE local = ?', local)) attach(local, null, null)
        else if (!links(a).some(x => x.local === local)) fail('tick_already_linked', 409)
      }

      const result = await request(listPath + '/data')
      if (!Array.isArray(result?.tasks) || result.project?.id !== project) fail('tick_bad_snapshot')
      if (input.importIds !== undefined && (!Array.isArray(input.importIds) || !input.importIds.every(x => typeof x === 'string'))) fail('tick_invalid_import')
      if (input.resolve && !['detach', 'match', 'delete', 'remote', 'local'].includes(input.resolve.choice)) fail('tick_invalid_choice')

      const snapshot = new Map()
      for (const item of result.tasks) {
        if (snapshot.has(idOf(item.id))) fail('tick_duplicate')
        if (a.probe !== item.id) snapshot.set(item.id, certain(item, item.id))
      }
      // 首次成功同步按当时远端编号建基线（含连接后至首同步间的新任务）；之后新编号自动拉取，历史编号按选项导入。
      const history = new Set(list.baseline === null ? snapshot.keys() : JSON.parse(list.baseline))
      if (list.baseline === null) run('UPDATE tick_lists SET baseline = ? WHERE account = ? AND project = ?', JSON.stringify([...history]), a.id, project)
      const known = new Set(links(a).map(x => x.remote))
      let errors = 0
      const resolve = input.resolve

      for (const link of links(a)) {
        const task = svc.get(link.local), live = eligible(task) ? localValue(task) : null
        const base = JSON.parse(link.base || 'null')
        const choice = resolve?.local === link.local ? resolve.choice : null
        const check = () => {
          const current = svc.get(link.local)
          if (task ? (!eligible(current) || !same(live, localValue(current))) : !!current) fail('tick_local_changed', 409)
        }
        try {
          if (choice === 'detach') {
            if (link.remote) history.add(link.remote)
            atomic(() => {
              run('DELETE FROM tick_links WHERE local = ?', link.local)
              run('UPDATE tick_lists SET baseline = ? WHERE account = ? AND project = ?', JSON.stringify([...history]), a.id, project)
            })
            continue
          }
          if (task && !live) { save(link, 'out_of_scope'); continue }

          if (!link.remote) {
            if (link.state === 'creating' || link.state === 'unknown') {
              if (choice !== 'match') { save(link, 'unknown'); continue }
              const remote = idOf(resolve.remote)
              if (!snapshot.has(remote) || known.has(remote) || !same(resolve.observed, snapshot.get(remote))) fail('tick_check_match', 409)
              link.remote = remote; known.add(remote)
              save(link, 'conflict', null, snapshot.get(remote))
              continue
            }
            if (!task) { run('DELETE FROM tick_links WHERE local = ?', link.local); continue }
            const created = await request('task', 'POST', {
              projectId: project, title: live.title,
              ...(live.due ? { dueDate: live.due + 'T00:00:00+0800', isAllDay: true } : {}),
            }, () => { check(); save(link, 'creating') })
            link.remote = idOf(created?.id)
            if (known.has(link.remote) || created.projectId !== project) fail('tick_bad_create')
            known.add(link.remote)
            const createdValue = certain(created, link.remote)
            save(link, 'verify', createdValue)
            check()
            if (live.done) await request(listPath + '/task/' + link.remote + '/complete', 'POST', undefined, check)
            const read = certain(await request(listPath + '/task/' + link.remote), link.remote)
            check()
            save(link, same(read, live) ? 'ok' : 'conflict', same(read, live) ? read : createdValue, read)
            continue
          }

          const path = listPath + '/task/' + link.remote
          let remote = snapshot.get(link.remote)
          if (!remote) {
            try { remote = certain(await request(path), link.remote) } catch (error) {
              if (!['tick_http_404', 'tick_wrong_scope'].includes(error.code)) throw error
              save(link, task ? 'remote_missing' : 'tombstone')
              continue
            }
            if (!remote.done) { save(link, task ? 'remote_missing' : 'tombstone', null, remote); continue }
          }

          if (!task) {
            if (!same(remote, base) && !(choice === 'delete' && same(remote, resolve.observed))) { save(link, 'tombstone', null, remote); continue }
            save(link, 'tombstone', null, remote)
            await request(path, 'DELETE', undefined, check)
            history.add(link.remote)
            atomic(() => {
              run('UPDATE tick_lists SET baseline = ? WHERE account = ? AND project = ?', JSON.stringify([...history]), a.id, project)
              run('DELETE FROM tick_links WHERE local = ?', link.local)
            })
            continue
          }

          if (same(remote, live)) { save(link, 'ok', live); continue }
          if (choice && (!same(resolve.observed, remote) || !same(resolve.expected, live))) { save(link, 'conflict', null, remote); continue }
          const both = !same(remote, base) && !same(live, base)
          if (!choice && (both || link.state === 'conflict')) { save(link, 'conflict', null, remote); continue }

          if (choice === 'remote' || (!choice && same(live, base))) {
            check()
            atomic(() => {
              svc.update(task.id, { title: remote.title, due: remote.due, caseId: null })
              if (remote.done !== live.done) run('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?', remote.done ? 'done' : 'queued', Date.now(), task.id)
              save(link, 'ok', remote)
            })
            continue
          }

          if (live.title !== remote.title || live.due !== remote.due || (!live.done && remote.done)) {
            await request('task/' + link.remote, 'POST', {
              id: link.remote, projectId: project, title: live.title,
              ...(live.due !== remote.due ? { dueDate: live.due ? live.due + 'T00:00:00+0800' : null, isAllDay: true } : {}),
              ...(!live.done && remote.done ? { status: 0 } : {}),
            }, check)
          }
          if (live.done && !remote.done) await request(path + '/complete', 'POST', undefined, check)
          // PUSH 成功后不用本轮旧 snapshot 回写：再读该任务以新响应确认并更新基线。
          const fresh = certain(await request(path), link.remote)
          check()
          if (same(fresh, live)) save(link, 'ok', fresh)
          else save(link, 'conflict', null, fresh)
        } catch (error) {
          if (closed || epoch !== generation || error.code === authError) throw error
          const row = one('SELECT * FROM tick_links WHERE local = ?', link.local)
          if (row) {
            const pending = ['creating', 'unknown'].includes(row.state)
            save(row, pending ? 'unknown' : !task ? 'tombstone' : row.remote ? 'retry' : 'pending', null, JSON.parse(row.observed || 'null'))
          }
          errors++
        }
      }

      // 丢回执的创建可能对应快照中任意未登记项：须人工核对编号后才导入，防重复。
      const uncertain = links(a).some(x => !x.remote && ['unknown', 'creating'].includes(x.state))
      const candidates = []
      for (const [remote, value] of snapshot) {
        if (known.has(remote)) continue
        if (uncertain || (history.has(remote) && !(input.importIds || []).includes(remote))) {
          candidates.push({ remote, ...value })
          continue
        }
        atomic(() => {
          const local = svc.create({ title: value.title, due: value.due, source: 'ticktick' })
          if (value.done) svc.complete(local.id)
          attach(local.id, remote, value)
        })
      }
      run('UPDATE tick_lists SET error = ?, last_sync = ? WHERE account = ? AND project = ?', errors ? 'tick_partial' : null, Date.now(), a.id, project)
      return { ...status(owner), candidates }
    } catch (error) {
      if (!closed && epoch === generation && error.code !== authError) issue(/^tick_/.test(error.code) ? error.code : 'tick_failed')
      throw error
    }
  }

  async function dispatch(action, input, authorize) {
    const owner = await authorize()
    if (!owner || closed) fail(authError, 403)
    if (action === 'status') return status(owner)
    if (action === 'disconnect' || action === 'connect') terminate()
    const epoch = generation
    const execute = () => perform(action, input, owner, authorize, epoch)
    if (action === 'sync' && input.focus) {
      if (automatic?.owner === owner && automatic.epoch === epoch
        && automatic.account === input.account && automatic.project === input.project) return automatic.promise
      const record = { owner, epoch, account: input.account, project: input.project }
      record.promise = queue(() => perform('sync', { focus: true, account: input.account, project: input.project }, owner, authorize, epoch))
        .finally(() => { if (automatic === record) automatic = null })
      automatic = record
      return record.promise
    }
    return queue(execute)
  }

  return {
    dispatch,
    syncNow: (input, authorize) => dispatch('sync', input, authorize),
    close() { closed = true; terminate(); return serial },
  }
}

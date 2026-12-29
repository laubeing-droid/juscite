/**
 * #225 docs 插件数据根隔离守卫。
 * 验证仅设 JUSCITE_DATA_DIR（DSH_HOME / JUSCITE_DOCS_DB 均未设）时，
 * 真实装载 docs 插件后 DB 路径与 GET /state.exportDir 严格落在临时数据根内，零 ~/.dsh 泄露。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveDbPath } from '../core/db.js'

const DOCS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(DOCS_DIR, '..', '..', '..')
const DIST_DIR = join(REPO_ROOT, 'runtime', 'dist')
const ENV_KEYS = ['JUSCITE_DOCS_DB', 'DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_USER_DATA_DIR']

async function withEnv(overrides, fn) {
  const saved = new Map(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) process.env[k] = v
  }
  try {
    return await fn()
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

const isInside = (child, parent) => {
  const c = resolve(child), p = resolve(parent)
  return c === p || c.startsWith(`${p}${sep}`)
}

test('JUSCITE_DATA_DIR 隔离缝：docs 插件 DB 与 /state.exportDir 严格落在临时数据根内，零 ~/.dsh 泄露', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'juscite-225-'))
  const realDsh = resolve(join(homedir(), '.dsh'))
  try {
    await withEnv({ JUSCITE_DATA_DIR: tmpRoot }, async () => {
      const dbPath = resolveDbPath({})
      assert.ok(isInside(dbPath, tmpRoot), `dbPath 须落在 JUSCITE_DATA_DIR 内，实际: ${dbPath}`)
      assert.equal(isInside(dbPath, realDsh), false, `dbPath 不得回落 ~/.dsh，实际: ${dbPath}`)

      const imp = (rel) => import(pathToFileURL(join(DIST_DIR, rel)).href)
      const { openStore } = await imp('store/db.js')
      const { EventBus } = await imp('server/events.js')
      const { ApprovalGate } = await imp('server/approval-gate.js')
      const { UserInputGate } = await imp('server/user-input-gate.js')
      const { DshPluginHost } = await imp('host/dsh/host.js')

      const store = openStore(join(tmpRoot, 'host'))
      const bus = new EventBus(store)
      const host = new DshPluginHost({
        dataDir: tmpRoot, store, bus,
        gate: new ApprovalGate(store, bus, { timeoutMs: 30_000 }),
        userInputGate: new UserInputGate(), approvalPolicy: 'auto',
      })
      try {
        const mounted = await host.mountPackage(DOCS_DIR)
        assert.equal(mounted[0].status, 'started', JSON.stringify(mounted))
        assert.ok(existsSync(dbPath), `临时数据根下 docs.db 应已创建: ${dbPath}`)
        const route = host.connectionFetchResolve('/api/juscite-docs/state')
        assert.ok(route, '/api/juscite-docs/state 路由须已注册')
        const res = await route.fetch(new Request('http://127.0.0.1/api/juscite-docs/state', { method: 'GET' }))
        assert.equal(res.status, 200)
        const body = await res.json()
        assert.ok(isInside(body.exportDir, tmpRoot), `/state.exportDir 须落在 JUSCITE_DATA_DIR 内，实际: ${body.exportDir}`)
        assert.equal(isInside(body.exportDir, realDsh), false, `/state.exportDir 不得指向 ~/.dsh，实际: ${body.exportDir}`)
      } finally {
        await host.disposeAllAsync()
        try { store.close() } catch { /* ignore */ }
      }
    })
  } finally {
    try { rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) } catch { /* Windows handle release */ }
  }
})

test('resolveDbPath 优先级：config.dbPath > JUSCITE_DOCS_DB > DSH_HOME > dataDir/JUSCITE_DATA_DIR > ~/.dsh', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'juscite-225-prio-'))
  try {
    const cfgDb = join(tmpRoot, 'explicit.db')
    const envDb = join(tmpRoot, 'env.db')
    const dshHome = join(tmpRoot, 'dsh-home')
    const dataDir = join(tmpRoot, 'data-dir')
    const userData = join(tmpRoot, 'user-data')

    await withEnv({ JUSCITE_DOCS_DB: envDb, DSH_HOME: dshHome, JUSCITE_DATA_DIR: dataDir }, () => {
      assert.equal(resolveDbPath({ dbPath: cfgDb }), cfgDb)
      assert.equal(resolveDbPath({}), envDb)
    })
    await withEnv({ JUSCITE_DOCS_DB: '  ', DSH_HOME: dshHome, JUSCITE_DATA_DIR: dataDir }, () => {
      assert.equal(resolveDbPath({}), join(dshHome, 'data', 'juscite-docs', 'docs.db'))
    })
    await withEnv({ JUSCITE_DOCS_DB: '', DSH_HOME: '  ', JUSCITE_DATA_DIR: dataDir }, () => {
      assert.equal(resolveDbPath({ dataDir: join(tmpRoot, 'cfg-data') }), join(tmpRoot, 'cfg-data', 'dsh', 'juscite-docs', 'docs.db'))
      assert.equal(resolveDbPath({}), join(dataDir, 'dsh', 'juscite-docs', 'docs.db'))
    })
    await withEnv({ JUSCITE_USER_DATA_DIR: userData }, () => {
      assert.equal(resolveDbPath({}), join(userData, 'dsh', 'juscite-docs', 'docs.db'))
    })
    await withEnv({}, () => {
      assert.equal(resolveDbPath({}), join(homedir(), '.dsh', 'data', 'juscite-docs', 'docs.db'))
    })
  } finally {
    try { rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) } catch { /* Windows handle release */ }
  }
})

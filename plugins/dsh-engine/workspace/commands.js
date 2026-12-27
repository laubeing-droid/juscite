import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { win32 } from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { SandboxDirectoryPermissions, validateSandboxDirectory, BUDDY_DEFAULT_PERMISSION_MODE, BUDDY_PERMISSION_MODES } from './upstream/transport-core/directory-permissions.js'
import { nativePresent, installedSandbox, runWindowsSandbox, buildShellInvocation } from './upstream/transport-core/windows-sandbox.js'
import { parseWslPath } from './upstream/transport-core/apps/buddy/shared/files/wslPath.ts'
import { WslHostPool } from './upstream/transport-core/apps/buddy/service/src/wsl/WslHostPool.ts'
import { wslExecutable } from './upstream/transport-core/apps/buddy/service/src/wsl/wslProcess.ts'

const maintenance = ['Get-Location', 'Get-Date', '$PSVersionTable.PSVersion.ToString()']
const authorize = 'workspace_authorize_directory', host = 'workspace_host_shell'
const runFile = promisify(execFile)

export function commandSettings(mode) {
  if (!BUDDY_PERMISSION_MODES.includes(mode)) throw Error('非法命令权限')
  return { permissionMode: mode, approval: mode === 'manual_approval' ? 'manual' : 'policy',
    execution: mode === 'read_only' ? 'read_only' : mode === 'full_access' ? 'full_access' : 'workspace_write' }
}

async function distributions(signal) {
  if (process.platform !== 'win32' || !existsSync(wslExecutable())) return { state: 'wsl_unavailable', names: [] }
  try {
    const { stdout } = await runFile(wslExecutable(), ['--list', '--quiet'], { windowsHide: true, signal, timeout: 5000, encoding: 'buffer' })
    const names = stdout.toString('utf16le').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    return { state: names.length ? 'available' : 'wsl_unavailable', names }
  } catch (error) { return { state: 'wsl_enumeration_failed', names: [], code: error.code } }
}

function createApproval(pending, tool, args, exec) {
  const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(90000)])
  signal.throwIfAborted()
  const id = randomUUID()
  return new Promise(resolve => {
    const cancel = () => finish(false)
    function finish(allowed) {
      pending.delete(id)
      signal.removeEventListener('abort', cancel)
      resolve(allowed === true)
    }
    pending.set(id, { id, tool, args: structuredClone(args), threadId: exec.threadId, turnId: exec.turnId, finish })
    signal.addEventListener('abort', cancel, { once: true })
  })
}

async function executeWslCommand(state, { tool, args, exec, scope, directory, wslRoot, signal, deny }) {
  if (state.settings.execution === 'read_only' || tool !== 'workspace_shell' || args.dialect !== 'bash' ||
      win32.normalize(directory) !== win32.normalize(exec.workspace) || win32.normalize(state.readWorkspacePath(scope.caseId).root) !== win32.normalize(exec.workspace))
    throw Error('WSL 只允许当前 WSL 案卷目录经逐次授权运行 bash')
  if (!await state.approve('WSL · 宿主执行', args, { ...exec, signal })) { deny(); return { status: 'denied' } }
  const list = await distributions(signal)
  if (!list.names.includes(wslRoot.distribution)) throw Error('wsl_unavailable')
  let output = Buffer.alloc(0), truncated = false
  const run = () => state.wsl.shell({
    distribution: wslRoot.distribution, cwd: wslRoot.linuxPath, command: args.command, signal,
    onData: chunk => { truncated ||= output.length + chunk.length > 65536; output = Buffer.concat([output, chunk]).subarray(0, 65536) },
  })
  const result = await state.changes.record({ exec, caseId: scope.caseId }, run)
  return { ...result, status: result.exitCode === 0 ? 'completed' : 'failed', boundary: 'wsl_host', stdout: output.toString(), truncated }
}

async function executeSandboxCommand(state, { tool, args, exec, scope, key, directory, controller, signal, turn, deny }) {
  const executable = await installedSandbox(signal)
  signal.throwIfAborted()
  const { root } = state.readWorkspacePath(scope.caseId)
  const target = state.permissions.resolve(root, directory)
  const explicit = tool === host || args.access === 'write' || state.settings.approval === 'manual'
  if (state.denied.has(key)) return { status: 'sandbox_denied_no_host_fallback' }
  if (explicit && !await state.approve(tool, { ...args, canonicalPath: target.path }, { ...exec, signal })) { deny(); return { status: 'denied' } }
  signal.throwIfAborted()
  if (state.denied.has(key)) return { status: 'sandbox_denied_no_host_fallback' }
  validateSandboxDirectory(target)
  if (target.path !== state.permissions.resolve(root, directory).path) throw Error('目录链接已改变')
  if (tool === authorize) {
    const entries = readdirSync(target.path, { withFileTypes: true })
    validateSandboxDirectory(target)
    const grant = state.permissions.authorize(scope, root, directory, args.access ?? 'read', turn)
    return { status: 'authorized', grant, entries: entries.slice(0, 500).map(e => ({ name: e.name, directory: e.isDirectory() })), truncated: entries.length > 500 }
  }
  const grant = state.permissions.require(scope, root, directory, turn)
  state.running.set(controller, grant.id)
  if (tool === host) {
    if (args.dialect === 'bash' || !maintenance.includes(args.command) || state.settings.execution !== 'full_access') throw Error('仅允许完整权限下逐条确认的维护查询')
    const { shell } = buildShellInvocation(args.command)
    if (realpathSync.native(shell).toLowerCase() !== shell.toLowerCase()) throw Error('维护程序路径不可信')
    const { stdout, stderr } = await runFile(shell, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', args.command],
      { cwd: grant.path, windowsHide: true, signal, timeout: 10000, maxBuffer: 65536, env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot } })
    return { status: 'completed', boundary: 'host_maintenance', stdout, stderr }
  }
  const readOnly = args.readOnly === true || state.settings.execution === 'read_only' || grant.access !== 'write'
  const run = () => runWindowsSandbox(executable, { ...grant, access: readOnly ? 'read' : 'write' }, args.command, state.dataDir, signal, args.dialect, root)
  const result = readOnly ? await run() : await state.changes.record({ exec, caseId: scope.caseId, root, cwd: grant.path, paths: args.changedPaths }, run)
  if (result.status !== 'completed') deny()
  return { ...result, boundary: 'sandbox', partialWritesPossible: !readOnly && result.status !== 'completed' }
}

async function executeCommandTool(state, tool, input, exec) {
  const args = structuredClone(input)
  const directory = tool === authorize ? args.path : args.cwd
  if (state.strictSelection) return { status: 'restricted_session' }
  if (!exec.threadId || !exec.turnId) throw Error('需要当前会话和回合')
  const scope = { caseId: args.case_id, threadId: exec.threadId, turnId: exec.turnId }
  const key = JSON.stringify([exec.threadId, exec.turnId])
  if (state.denied.has(key)) return { status: 'sandbox_denied_no_host_fallback' }
  if (state.settings.execution === 'read_only' && (args.access === 'write' || tool === host)) return { status: 'read_only' }
  const wslRoot = exec.workspace && parseWslPath(exec.workspace)
  if (wslRoot && args.readOnly === true) return { status: 'wsl_host_not_read_only' }
  if (tool === host && args.readOnly === true) return { status: 'host_not_sandboxed' }
  if (!wslRoot && !nativePresent()) return { status: 'sandbox_native_missing', code: 'sandbox_not_installed', tool, message: '沙箱原生组件缺失，命令与目录授权均已禁用。' }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, exec.signal, AbortSignal.timeout(120000)])
  state.running.set(controller, null)
  const turn = exec.turnSignal ?? exec.signal
  const deny = () => { state.denied.add(key); turn.addEventListener('abort', () => state.denied.delete(key), { once: true }) }
  try {
    const req = { tool, args, exec, scope, key, directory, wslRoot, controller, signal, turn, deny }
    return wslRoot ? await executeWslCommand(state, req) : await executeSandboxCommand(state, req)
  } catch (error) {
    if (signal.aborted) return { status: signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled', tool, partialWritesPossible: true, cleanupConfirmed: false }
    deny()
    throw Object.assign(Error(tool + ' [' + directory + '] ' + error.message + ' · sandbox_denied_no_host_fallback'), { name: 'ToolError' })
  } finally { state.running.delete(controller) }
}

function registerCommandRoutes(ctx, state) {
  const route = (name, method, action) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/commands/' + name, methods: [method], requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await action(method === 'POST' ? await request.json() : null, request.signal)
        return Response.json({ ok: true, ...result }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) { return Response.json({ ok: false, message: error.message }, { status: 400 }) }
    },
  }))
  const snapshot = () => ({ mode: 'sandbox', ...state.settings, access: 'read', nativePresent: nativePresent(), grants: state.strictSelection ? [] : state.permissions.grants,
    maintenance, codeEnabled: state.canCompute(), latest: state.latest, strictSelection: state.strictSelection, pending: [...state.pending.values()].map(({ finish, ...item }) => item) })
  route('state', 'GET', snapshot)
  route('status', 'GET', async (_, signal) => {
    const status = snapshot()
    if (!status.nativePresent) return { ...status, sandbox: 'sandbox_not_installed' }
    try { await installedSandbox(signal); return { ...status, sandbox: 'ready' } }
    catch (error) { return { ...status, sandbox: 'sandbox_unavailable', reason: error.message } }
  })
  route('distributions', 'GET', (_, signal) => distributions(signal))
  route('settings', 'POST', input => {
    if (state.strictSelection || state.permissionMode === 'read_only' && input.permissionMode !== 'read_only') throw Error('当前配置禁止放宽权限')
    const next = commandSettings(input.permissionMode)
    state.reset()
    state.settings = next
    state.codeEnabled = input.codeEnabled === true && state.settings.execution !== 'read_only'
    return snapshot()
  })
  route('decision', 'POST', ({ id, allow }) => {
    const item = state.pending.get(id)
    if (!item) throw Error('确认已过期或已处理')
    item.finish(allow)
    return snapshot()
  })
  route('revoke', 'POST', ({ id }) => {
    if (typeof id !== 'string' || !id) throw Error('缺少授权编号')
    const revoked = state.permissions.revoke(id)
    for (const [controller, grantId] of state.running) if (grantId === id) controller.abort()
    return { revoked }
  })
}

export function registerWorkspaceCommandTools(ctx, { changes, dataDir, readWorkspacePath, defineTool, permissionMode, strictSelection }) {
  const pending = new Map()
  const state = {
    changes, dataDir, readWorkspacePath, permissionMode, strictSelection,
    permissions: new SandboxDirectoryPermissions(dataDir), running: new Map(), pending, denied: new Set(),
    wsl: new WslHostPool(), settingsLifetime: new AbortController(),
    settings: commandSettings(permissionMode ?? BUDDY_DEFAULT_PERMISSION_MODE), codeEnabled: false, latest: 'not_run',
    approve: (tool, args, exec) => createApproval(pending, tool, args, exec),
    canCompute: () => state.codeEnabled && !strictSelection && state.settings.execution !== 'read_only',
    reset() {
      for (const call of pending.values()) call.finish(false)
      for (const controller of state.running.keys()) controller.abort()
      state.permissions.clearWrites()
      state.settingsLifetime.abort()
      state.settingsLifetime = new AbortController()
    },
  }
  ctx.effect(() => () => { state.reset(); return state.wsl.dispose() })
  const required = description => ({ type: 'string', required: true, description })
  const command = { cwd: required('本回合已授权目录'), command: required('本次待批准命令'), dialect: { type: 'string', enum: ['powershell', 'bash'] }, readOnly: { type: 'boolean' } }
  for (const [name, description, parameters] of [
    [authorize, '授权当前案件与回合的目录。默认只读，写权需要单独确认。', { path: required('案卷内目录'), access: { type: 'string', enum: ['read', 'write'] } }],
    ['workspace_shell', '在授权目录运行沙箱命令。写入时请声明相对 cwd 的变更路径；只记录可见差异，无法保证完整归因。WSL 案卷仅可显式批准独立的宿主 bash。', { ...command, changedPaths: { type: 'array', items: { type: 'string' } } }],
    [host, '只限完整权限下逐条确认的宿主查询，不得用于沙箱失败重试。' + maintenance.join('、'), command],
  ]) ctx.tools.register(defineTool({ name, description, policy: 'on-request', parameters: { case_id: required('本案编号'), ...parameters }, execute: (args, exec) => executeCommandTool(state, name, args, exec) }))
  registerCommandRoutes(ctx, state)
  return { approve: state.approve, canCompute: state.canCompute, record: s => { state.latest = s }, get signal() { return state.settingsLifetime.signal } }
}

import { readdirSync } from 'node:fs'
import { SandboxDirectoryPermissions, validateSandboxDirectory, BUDDY_DEFAULT_PERMISSION_MODE, BUDDY_PERMISSION_MODES } from './upstream/doc-bridge/directory-permissions.js'
import { nativePresent, installedSandbox, runWindowsSandbox } from './upstream/doc-bridge/windows-sandbox.js'

const maintenance = ['Get-Location', 'Get-Date', '$PSVersionTable.PSVersion.ToString()']
const authorize = 'workspace_authorize_directory'
const host = 'workspace_host_shell'

export function registerWorkspaceCommandTools(ctx, { dataDir, readWorkspacePath, defineTool, permissionMode }) {
  const permissions = new SandboxDirectoryPermissions(dataDir)
  const running = new Map()
  const mode = BUDDY_PERMISSION_MODES.includes(permissionMode) ? permissionMode : BUDDY_DEFAULT_PERMISSION_MODE
  ctx.effect(() => () => { for (const controller of running.keys()) controller.abort() })

  async function execute(tool, args, exec) {
    const directory = tool === authorize ? args.path : args.cwd
    if (!nativePresent()) return { status: 'sandbox_native_missing', tool, message: '沙箱原生组件缺失，命令与目录授权均已禁用。' }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, exec.signal, AbortSignal.timeout(120_000)])
    running.set(controller, null)
    try {
      if (!exec.threadId || !exec.turnId) throw new Error('需要当前会话和回合')
      const scope = { caseId: args.case_id, threadId: exec.threadId, turnId: exec.turnId }
      const executable = await installedSandbox(signal)
      signal.throwIfAborted()
      const { root } = readWorkspacePath(scope.caseId)
      if (tool === authorize) {
        const target = permissions.resolve(root, directory)
        const entries = readdirSync(target.path, { withFileTypes: true })
        validateSandboxDirectory(target)
        const grant = permissions.authorize(scope, root, target.path)
        return { status: 'authorized', grant, entries: entries.slice(0, 500).map(e => ({ name: e.name, directory: e.isDirectory() })),
          truncated: entries.length > 500 }
      }
      const grant = permissions.require(scope, root, directory)
      if (tool === host && !maintenance.includes(args.command)) throw new Error('不在只读维护命令白名单')
      running.set(controller, grant.id)
      const result = await runWindowsSandbox(executable, grant, args.command, dataDir, signal)
      if (result.status === 'failed') throw new Error('只读沙箱执行失败，退出码 ' + result.exitCode + '：' + (result.stderr || result.stdout))
      return result
    } catch (error) {
      if (signal.aborted) return { status: signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled', tool }
      throw Object.assign(new Error(tool + ' [' + directory + '] ' + error.message), { name: 'ToolError' })
    } finally {
      running.delete(controller)
    }
  }

  const required = description => ({ type: 'string', required: true, description })
  const command = { cwd: required('本回合已授权的目录，相对案卷或完整路径'), command: required('待批准的只读 PowerShell 命令') }
  for (const [name, description, parameters] of [
    [authorize, '批准后授权当前案件和回合内的只读目录，列出第一层。切换目录或回合须重新申请。', { path: required('案卷内目录') }],
    ['workspace_shell', '仅在本回合已授权的目录内使用 Windows 只读沙箱，禁用外网。', command],
    [host, '在相同隔离边界内执行维护查询，仅限 ' + maintenance.join('、'), command],
  ]) {
    ctx.tools.register(defineTool({
      name, description, policy: 'on-request',
      parameters: { case_id: required('本案编号'), ...parameters },
      execute: (args, exec) => execute(name, args, exec),
      presentCall: args => ({ card: 'generic', title: name + ' · ' + (args.path ?? args.cwd), kind: 'read' }),
    }))
  }

  function route(name, method, action) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/juscite-workspace/commands/' + name, methods: [method], requestBody: 'buffered',
      async fetch(request) {
        try {
          return Response.json({ ok: true, ...action(method === 'POST' ? await request.json() : null) })
        } catch (error) {
          return Response.json({ ok: false, message: error.message }, { status: 400 })
        }
      },
    }))
  }
  route('state', 'GET', () => ({ mode: 'sandbox', permissionMode: mode, access: 'read', nativePresent: nativePresent(),
    grants: permissions.grants, maintenance }))
  route('revoke', 'POST', ({ id }) => {
    if (typeof id !== 'string' || !id) throw new Error('缺少授权编号')
    const revoked = permissions.revoke(id)
    for (const [controller, grantId] of running) if (grantId === id) controller.abort()
    return { revoked }
  })
}

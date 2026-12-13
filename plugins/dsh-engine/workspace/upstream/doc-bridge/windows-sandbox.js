import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { inspectSandboxPath, validateSandboxDirectory } from './directory-permissions.js'

const runFile = promisify(execFile)
const binary = 'lexora-buddy-sandbox.exe'
const native = new URL('../../vendor/native/', import.meta.url)
const controller = new URL('lexora-buddy-process-control.exe', native)
const bundled = new URL(binary, native)

export function nativePresent() {
  return process.platform === 'win32' && existsSync(bundled) && existsSync(controller)
}

// The launcher reports the service state. Only the protected installation may run a job.
export async function installedSandbox(signal) {
  const probe = async (file, action) => {
    const { stdout } = await runFile(file, [action], { signal, timeout: 5000, windowsHide: true, maxBuffer: 65536 })
    const result = JSON.parse(stdout)
    if (result.protocol !== 1) throw new Error('沙箱协议不兼容')
    return result
  }
  const status = await probe(fileURLToPath(bundled), 'status')
  const expected = join(process.env.ProgramFiles, 'Juscite Sandbox', binary)
  if (status.installed !== true || status.healthy !== true || status.path !== expected ||
      realpathSync.native(expected).toLowerCase() !== expected.toLowerCase())
    throw new Error('沙箱组件未就绪，请检查受信安装目录和服务状态')
  const version = await probe(expected, 'version')
  if (version.version !== 7) throw new Error('沙箱版本不兼容')
  return expected
}

export function buildShellInvocation(command) {
  if (typeof command !== 'string' || !command.trim() || command.includes('\0') || Buffer.byteLength(command) > 1024 * 1024)
    throw new Error('需要有效的 PowerShell 命令')
  return { command, shell: join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), dialect: 'powershell' }
}

export function runWindowsSandboxProcess(executable, request, signal) {
  signal.throwIfAborted()
  const launch = { executionId: randomUUID(), dispatchId: randomUUID() }
  const child = spawn(executable, ['run'], {
    cwd: request.privateRoot, env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot },
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  })
  return new Promise((resolve, reject) => {
    let authorized = false, ready = false, released = false, failure, timer
    const buffers = { stdout: [], stderr: [] }, sizes = { stdout: 0, stderr: 0 }
    function collect(channel, chunk) {
      const remaining = 65536 - sizes[channel]
      if (remaining > 0) buffers[channel].push(chunk.subarray(0, remaining))
      sizes[channel] += chunk.length
    }
    const cancel = () => {
      child.stdin.end()
      timer ??= setTimeout(() => child.kill(), 1800)
      timer.unref()
    }
    const fail = error => {
      failure ??= error
      cancel()
    }
    const lines = createInterface({ input: child.stderr })
    lines.on('line', line => {
      if (signal.aborted || failure) return
      try {
        const event = JSON.parse(line)
        const { type, identity, protocol } = event
        if (type === 'supervisor' && !authorized && protocol === 1 && identity?.version === 3 &&
            identity.pid === child.pid && identity.executionId === launch.executionId &&
            identity.dispatchId === launch.dispatchId &&
            /^Global\\doc-bridge\.Buddy\.Shell\.v2\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(identity.jobName)) {
          authorized = true
          child.stdin.write(JSON.stringify(launch) + '\n')
        } else if (type === 'ready' && protocol === 1 && authorized && !ready) ready = true
        else if (type === 'processesReleased' && protocol === 1 && ready && !released) released = true
        else if (type === 'diagnostic') collect('stderr', Buffer.from(line + '\n'))
        else throw new Error('沙箱拒绝运行：' + (event.code ?? type))
      } catch (error) { fail(error) }
    })
    child.stdout.on('data', chunk => collect('stdout', chunk))
    child.on('error', fail)
    child.stdin.on('error', fail)
    child.once('close', code => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      lines.close()
      if (signal.aborted) return resolve({ status: signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled', released, exitCode: code })
      if (failure || !ready || !released) return reject(failure ?? new Error('未获得沙箱运行与清理回执'))
      resolve({ status: code === 0 ? 'completed' : 'failed', exitCode: code, released,
        stdout: Buffer.concat(buffers.stdout).toString(), stderr: Buffer.concat(buffers.stderr).toString(),
        stdoutTruncated: sizes.stdout > 65536, stderrTruncated: sizes.stderr > 65536 })
    })
    signal.addEventListener('abort', cancel, { once: true })
    child.stdin.write(JSON.stringify({ ...request, launch }) + '\n')
    if (signal.aborted) cancel()
  })
}

export async function runWindowsSandbox(executable, grant, command, dataDir, signal) {
  const invocation = buildShellInvocation(command)
  const systemRoot = process.env.SystemRoot
  const system = join(systemRoot, 'System32')
  const shellDir = dirname(invocation.shell)
  const grants = [grant, inspectSandboxPath(system), inspectSandboxPath(shellDir)]
    .map(({ path, access, device, inode }) => ({ path, access, device, inode }))
  // No upstream proxy: every connection to the broker's only permitted port is closed.
  const deny = createServer(socket => socket.destroy())
  let privateRoot
  try {
    deny.listen(0, '127.0.0.1')
    await once(deny, 'listening')
    signal.throwIfAborted()
    validateSandboxDirectory(grant)
    const proxyPort = deny.address().port
    const proxy = 'http://127.0.0.1:' + proxyPort
    privateRoot = mkdtempSync(join(dataDir, 'sandbox-'))
    const temp = join(privateRoot, 'tmp')
    mkdirSync(temp)
    const environment = { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: shellDir + ';' + system,
      PSModulePath: join(shellDir, 'Modules'), POWERSHELL_TELEMETRY_OPTOUT: '1', ComSpec: join(system, 'cmd.exe'),
      HOME: privateRoot, USERPROFILE: privateRoot, TEMP: temp, TMP: temp,
      HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy }
    return await runWindowsSandboxProcess(executable, { ...invocation, cwd: grant.path, grants, privateRoot, environment, proxyPort }, signal)
  } finally {
    deny.close()
    if (privateRoot) rmSync(privateRoot, { recursive: true, force: true, maxRetries: 3 })
  }
}

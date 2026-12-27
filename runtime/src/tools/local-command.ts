import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveUnderRoot } from '../server/path-guard.js';

export const describe = '仅在用户明确批准后在本线程工作区执行本机开发命令。argv[0] 是程序，后续各项是独立参数，不经过命令解释器。只约束工作目录，不是文件或网络沙箱，程序可读写其他目录。禁止提交秘密。';
const windows = process.platform === 'win32';
const cap = 32 * 1024;

export function decodeOutput(data: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { return new TextDecoder('gb18030').decode(data); }
}

export function makeTailSink() {
  let bytes = Buffer.alloc(0), truncated = false;
  return {
    push(chunk: Buffer) {
      truncated ||= chunk.length + bytes.length > cap;
      bytes = Buffer.concat([bytes, chunk.subarray(-cap)]).subarray(-cap);
    },
    result() {
      let start = 0;
      if (truncated) while (start < 3 && (bytes[start]! & 0xc0) === 0x80) start++;
      return { text: decodeOutput(bytes.subarray(start)), truncated };
    },
  };
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  env.PATH = (process.env.PATH ?? '').split(delimiter).filter((p) => isAbsolute(p) && !/^[\\/]{2}/.test(p)).join(delimiter);
  return env;
}

export async function killTree(child: ChildProcess): Promise<boolean> {
  if (!child.pid) return false;
  if (!windows) {
    try { process.kill(-child.pid, 'SIGKILL'); return true; } catch { return false; }
  }
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) return false;
  return new Promise((resolve) => {
    const task = spawn(join(system, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'],
      { windowsHide: true, timeout: 6000, shell: false, stdio: 'ignore', env: cleanEnv() });
    task.once('error', () => resolve(false));
    task.once('close', (code) => resolve(code === 0));
  });
}

function resolveCommandSpec(args: Record<string, unknown>, ctx: { workspace?: string; sandboxMode?: string }) {
  const { argv, cwd = '.', timeoutMs = 60000 } = args;
  const external = ctx.sandboxMode === 'external-sandbox';
  const executorPath = join(dirname(fileURLToPath(import.meta.url)), 'sandbox_executor.py');
  if (external && !existsSync(executorPath)) throw Error('local_sandbox_executor_missing');
  if (!external && ctx.sandboxMode !== 'danger-full-access' && ctx.sandboxMode !== 'workspace-write') throw Error('local_sandbox_unavailable');
  if (!ctx.workspace || !isAbsolute(ctx.workspace) || /^[\\/]{2}/.test(ctx.workspace)) throw Error('local_workspace_required');
  if (typeof cwd !== 'string' || isAbsolute(cwd) || cwd.includes(':')) throw Error('local_cwd_denied');
  const root = realpathSync(ctx.workspace);
  const guard = resolveUnderRoot(root, cwd);
  if (!guard.ok) throw Error('local_cwd_denied');
  const directory = realpathSync(guard.abs);
  if (!resolveUnderRoot(root, directory).ok || !statSync(directory).isDirectory()) throw Error('local_cwd_denied');
  if (!Array.isArray(argv) || !argv.length || !argv[0] || argv.some((a) => typeof a !== 'string' || a.includes('\0'))) throw Error('local_argv_required');
  if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 1800000) throw Error('local_timeout_invalid');
  const env = cleanEnv(), name = argv[0] as string;
  if (/^[\\/]{2}/.test(name) || (!isAbsolute(name) && !/^[\w+.-]+$/.test(name))) throw Error('local_executable_invalid');
  const program = isAbsolute(name) ? name : env.PATH!.split(delimiter).filter(Boolean)
    .map((dir) => join(dir, windows && !/\.exe$/i.test(name) ? `${name}.exe` : name))
    .find((file) => existsSync(file) && statSync(file).isFile());
  if (!program || (windows && !/\.exe$/i.test(program))) throw Error('local_executable_missing');
  return { external, executorPath, directory, argv: argv as string[], timeoutMs, env, program };
}

export async function run(args: Record<string, unknown>, ctx: { workspace?: string; dataDir?: string; signal?: AbortSignal; sandboxMode?: string }): Promise<Record<string, unknown>> {
  const spec = resolveCommandSpec(args, ctx);
  ctx.signal?.throwIfAborted();
  const started = Date.now(), stdout = makeTailSink(), stderr = makeTailSink();
  const child = (spec.external
    ? spawn(process.env.JUSCITE_OFFICE_PYTHON || 'py', [spec.executorPath, '--cwd', spec.directory, '--', ...spec.argv],
      { cwd: spec.directory, windowsHide: true, shell: false, detached: false, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(spec.program, spec.argv.slice(1),
      { cwd: spec.directory, env: spec.env, windowsHide: true, shell: false, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] })) as unknown as ChildProcessWithoutNullStreams;
  child.stdout.on('data', stdout.push);
  child.stderr.on('data', stderr.push);
  let reason: 'timeout' | 'cancelled' | undefined;
  let killing: Promise<boolean> | undefined;
  let abort!: () => void, timer!: NodeJS.Timeout;
  const stopped = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code));
    const terminate = (why: typeof reason) => {
      if (killing) return;
      reason = why;
      killing = killTree(child).catch(() => false);
      void killing.then((ok) => { if (!ok) { child.kill(); child.stdout.destroy(); child.stderr.destroy(); child.unref(); resolve(null); } });
    };
    abort = () => terminate('cancelled');
    timer = setTimeout(() => terminate('timeout'), spec.timeoutMs);
    ctx.signal?.addEventListener('abort', abort, { once: true });
  });
  try {
    const exitCode = await stopped, killed = await killing;
    const out = stdout.result(), err = stderr.result();
    return {
      exitCode, stdout: out.text, stderr: err.text, truncated: out.truncated || err.truncated,
      durationMs: Date.now() - started, killedBySignal: child.signalCode ?? reason ?? null,
      ...(reason ? { reason, processTree: killed ? 'terminated' : 'unknown' } : {}),
    };
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener('abort', abort);
  }
}

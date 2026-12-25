import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { resolveUnderRoot } from '../server/path-guard.js';

export const describe = '仅在用户明确批准后在本线程工作区执行本机开发命令。argv[0] 是程序，后续各项是独立参数，不经过命令解释器。只约束工作目录，不是文件或网络沙箱，程序可读写其他目录。禁止提交秘密。';
const windows = process.platform === 'win32';
const cap = 32 * 1024;

export function decodeOutput(data: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { return new TextDecoder('gb18030').decode(data); }
}

export function makeTailSink() {
  let bytes = Buffer.alloc(0);
  let truncated = false;
  return {
    push(chunk: Buffer) {
      truncated ||= chunk.length + bytes.length > cap;
      bytes = Buffer.concat([bytes, chunk.subarray(-cap)]).subarray(-cap);
    },
    result() {
      let start = 0;
      if (truncated) while (start < 3 && (bytes[start] & 0xc0) === 0x80) start++;
      return { text: decodeOutput(bytes.subarray(start)), truncated };
    },
  };
}

function cleanEnv() {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  env.PATH = (process.env.PATH ?? '').split(delimiter).filter(p => isAbsolute(p) && !/^[\\/]{2}/.test(p)).join(delimiter);
  return env;
}

export async function killTree(child: ChildProcess): Promise<boolean> {
  if (!child.pid) return false;
  if (!windows) {
    try { process.kill(-child.pid, 'SIGKILL'); return true; }
    catch { return false; }
  }
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) return false;
  return new Promise(resolve => {
    const task = spawn(join(system, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'],
      { windowsHide: true, timeout: 6000, shell: false, stdio: 'ignore', env: cleanEnv() });
    task.once('error', () => resolve(false));
    task.once('close', code => resolve(code === 0));
  });
}

export async function run(args: Record<string, unknown>, ctx: {workspace?: string; signal?: AbortSignal; sandboxMode?: string}): Promise<Record<string, unknown>> {
  const {argv, cwd = '.', timeoutMs = 60000} = args;
  const {workspace, signal} = ctx;
  // ADR 0001：external-sandbox 需要 OS 级执行体（transport-core 原生件受信安装），缺位即
  // fail-closed；其余未登记档位拒绝；workspace-write＝cwd 锁工作区＋逐条审批（默认档）。
  if(ctx.sandboxMode==='external-sandbox') throw Error('local_sandbox_executor_missing');
  if(ctx.sandboxMode!=='danger-full-access'&&ctx.sandboxMode!=='workspace-write') throw Error('local_sandbox_unavailable');
  if (!workspace || !isAbsolute(workspace) || /^[\\/]{2}/.test(workspace)) throw Error('local_workspace_required');
  if (typeof cwd !== 'string' || isAbsolute(cwd) || cwd.includes(':')) throw Error('local_cwd_denied');
  const root = realpathSync(workspace);
  const guard = resolveUnderRoot(root, cwd);
  if (!guard.ok) throw Error('local_cwd_denied');
  const directory = realpathSync(guard.abs);
  if (!resolveUnderRoot(root, directory).ok || !statSync(directory).isDirectory()) throw Error('local_cwd_denied');
  if (!Array.isArray(argv) || !argv.length || !argv[0] || argv.some(a => typeof a !== 'string' || a.includes('\0')))
    throw Error('local_argv_required');
  if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 1800000)
    throw Error('local_timeout_invalid');
  const env = cleanEnv();
  const name = argv[0];
  if (/^[\\/]{2}/.test(name) || (!isAbsolute(name) && !/^[\w+.-]+$/.test(name))) throw Error('local_executable_invalid');
  const program = isAbsolute(name) ? name : env.PATH!.split(delimiter).filter(Boolean)
    .map(dir => join(dir, windows && !/\.exe$/i.test(name) ? name + '.exe' : name))
    .find(file => existsSync(file) && statSync(file).isFile());
  if (!program || (windows && !/\.exe$/i.test(program))) throw Error('local_executable_missing');
  signal?.throwIfAborted();
  const started = Date.now();
  const stdout = makeTailSink(), stderr = makeTailSink();
  const child = spawn(program, argv.slice(1), {cwd: directory, env, windowsHide: true, shell: false, detached: !windows,
    stdio: ['ignore', 'pipe', 'pipe']});
  child.stdout.on('data', stdout.push);
  child.stderr.on('data', stderr.push);
  let reason: 'timeout' | 'cancelled' | undefined;
  let killing: Promise<boolean> | undefined;
  let abort: () => void, timer: NodeJS.Timeout;
  const stopped = new Promise<number | null>((resolve,reject) => {
    child.once('error', reject);
    child.once('close', code => resolve(code));
    const terminate = (why: typeof reason) => {
      if (killing) return;
      reason = why;
      killing = killTree(child).catch(() => false);
      void killing.then(ok => {
        if (!ok) {
          child.kill(); child.stdout.destroy(); child.stderr.destroy(); child.unref(); resolve(null);
        }
      });
    };
    abort = () => terminate('cancelled');
    timer = setTimeout(() => terminate('timeout'), timeoutMs);
    signal?.addEventListener('abort', abort, {once:true});
  });
  try {
    const exitCode = await stopped;
    const killed = await killing;
    const out = stdout.result(), err = stderr.result();
    return {exitCode, stdout:out.text, stderr:err.text, truncated:out.truncated || err.truncated,
      durationMs:Date.now()-started, killedBySignal:child.signalCode ?? reason ?? null,
      ...(reason ? {reason, processTree:killed?'terminated':'unknown'} : {})};
  } finally {
    clearTimeout(timer!);
    signal?.removeEventListener('abort', abort!);
  }
}

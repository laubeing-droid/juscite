/**
 * C3 续批：Python 公开入口子进程原语（M06/M07 适配 legal-cn-anonymizer 公开
 * CLI 的唯一执行通道；供 modules/ 两模块共用，不含任何模块语义）。
 *
 * 只 spawn、只管道、不解释：调用的是外部自有仓的公开入口（anonymizer 的
 * `py -3 -m legal_anonymizer <subcommand>`），本文件不 import 该仓任何实现、
 * 不复刻其算法（适配红线：只接公开入口）。launcher 形如 "py -3" / "python3"，
 * 由调用方经 Config 传入（契约 §1.3：模块内禁读 process.env，聚合在
 * serve-entry/http-server 装配层）。
 */
import { spawn } from 'node:child_process';

export interface PythonCliResult {
  code: number;
  stdout: string;
  /** stderr 末段（诊断用；调用方决定是否落账——注意 stderr 不含原文/映射）。 */
  stderrTail: string;
  timedOut: boolean;
  /** 调用方 AbortSignal 触发的取消终止（B5 批4 M06 进程治理面）；未传 signal
   * 时恒为 false（既有调用零行为变化）。 */
  aborted: boolean;
}

/** 平台缺省启动器：win 用 py 启动器选 3.x，POSIX 用 python3。 */
export function defaultPythonLauncher(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'py -3' : 'python3';
}

/** 跑一次 Python CLI 公开入口：stdin 进、stdout/stderr 出、超时 kill。
 * 退出码语义由调用方按该仓公开文档解释（anonymizer: 0 ok / 1 error /
 * 3 degraded / 6 unmatched aliases）。 */
export function runPythonCli(opts: {
  launcher: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
  stdin?: string;
  timeoutMs: number;
  /** 取消通道（B5 批4 M06）：abort → kill 子进程 → aborted=true 收敛返回。
   * 未传 = 既有语义（仅超时 kill）。 */
  signal?: AbortSignal;
}): Promise<PythonCliResult> {
  const [cmd, ...prefix] = opts.launcher.trim().split(/\s+/).filter((s) => s.length > 0);
  if (!cmd) {
    return Promise.resolve({ code: -1, stdout: '', stderrTail: 'python launcher is empty', timedOut: false, aborted: false });
  }
  return new Promise((resolve) => {
    const child = spawn(cmd, [...prefix, ...opts.args], {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;
    const settle = (code: number, stderrTail: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderrTail, timedOut, aborted });
    };
    const t = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
    }, opts.timeoutMs);
    const onAbort = (): void => {
      aborted = true;
      try { child.kill(); } catch {}
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('error', (err) => {
      settle(-1, `${stderr}\n${String(err)}`.slice(-2000).trim());
    });
    child.on('close', (code) => {
      settle(code ?? -1, stderr.slice(-2000).trim());
    });
    if (opts.stdin !== undefined) {
      child.stdin.on('error', () => {}); // EPIPE（子进程早退）由 close 收敛，不放大
      child.stdin.end(opts.stdin);
    } else {
      child.stdin.end();
    }
  });
}

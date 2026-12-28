import { spawn } from 'node:child_process';
import type { RuntimeCrashNotice } from '../shared/channels.js';
import { REDACTED_SECRET } from '../shared/secret-redaction.js';
import { httpRequest } from './runtime-http.js';
import type { RuntimeChild } from './runtime-ipc.js';
import { detectSystemProxy } from './system-proxy.js';

export interface SpawnRuntimeChildParams<E extends Error> {
  entry: string;
  port: number;
  deadline: number;
  signal?: AbortSignal;
  appRoot: string;
  dataDir: string;
  approvalPolicy: string;
  nodeExecutable?: string;
  providerEnv: Record<string, string>;
  imaEnv?: NodeJS.ProcessEnv;
  onChildMessage?: (msg: unknown) => Promise<unknown>;
  onLog: (line: string) => void;
  isStopping: () => boolean;
  isCurrentChild: (child: RuntimeChild) => boolean;
  setChild: (child: RuntimeChild) => void;
  setNotReady: () => void;
  setBoundPort: (port: number) => void;
  setRuntimeVersion: (version: string) => void;
  recordCrash: (category: RuntimeCrashNotice['category'], exitCode: string) => void;
  makeError: (code: 'runtime_offline' | 'runtime_child_exit' | 'runtime_port_conflict' | 'runtime_startup_timeout', message: string, detail?: unknown) => E;
}

const PROXY_KEYS = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY'] as const;

function buildSpawnArgs(entry: string, port: number, dataDir: string, approvalPolicy: string): string[] {
  return [
    entry,
    '--port', String(port),
    '--data-dir', dataDir,
    ...(approvalPolicy ? ['--approval-policy', approvalPolicy] : []),
    '--insecure'
  ];
}

function buildChildProxyEnv(baseEnv: NodeJS.ProcessEnv): {
  childEnv: NodeJS.ProcessEnv;
  redactProxy: (message: string) => string;
  hasProxyCreds: boolean;
} {
  const childEnv: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of Object.keys(childEnv)) {
    if (/^JUSCITE_(SECRET_IMA_|IMA_BINDING$)/i.test(key)) delete childEnv[key];
  }
  for (const key of PROXY_KEYS) {
    if (!childEnv[key]?.trim()) delete childEnv[key];
  }
  const explicitProxy = PROXY_KEYS.some((key) => childEnv[key]);
  const systemProxy = explicitProxy ? null : detectSystemProxy();
  if (explicitProxy || systemProxy) {
    const bypass = childEnv.no_proxy || childEnv.NO_PROXY;
    const noProxy = [bypass, systemProxy?.NO_PROXY, 'localhost,127.0.0.1,::1,[::1]'].filter(Boolean).join(',');
    delete childEnv.no_proxy;
    Object.assign(childEnv, systemProxy, { NO_PROXY: noProxy, NODE_USE_ENV_PROXY: '1' });
  }
  const proxyCredentials = PROXY_KEYS.flatMap((key) => {
    const value = childEnv[key];
    if (!value) return [];
    const userinfo = /^[a-z][a-z\d+.-]*:\/\/([^/\s?#]+@)/i.exec(value)?.[1];
    return userinfo ? [{ value, userinfo }] : [];
  });
  const redactProxy = (message: string): string => {
    for (const { value, userinfo } of proxyCredentials) {
      message = message.replaceAll(value, value.replace(userinfo, REDACTED_SECRET + '@'))
        .replaceAll(userinfo.slice(0, -1), REDACTED_SECRET);
    }
    return message;
  };
  return { childEnv, redactProxy, hasProxyCreds: proxyCredentials.length > 0 };
}

function createOutputLogger(
  onLog: (line: string) => void,
  redactProxy: (message: string) => string,
  hasProxyCreds: boolean
) {
  let stderrTail: string[] = [];
  const buffers = { stdout: '', stderr: '' };
  const logOutput = (stream: keyof typeof buffers, chunk: string, flush = false): void => {
    if (!hasProxyCreds && flush) return;
    if (hasProxyCreds) {
      const pending = buffers[stream] + chunk;
      const end = flush ? pending.length : pending.lastIndexOf('\n') + 1;
      buffers[stream] = pending.slice(end);
      chunk = pending.slice(0, end);
      if (!chunk) return;
    }
    const safe = redactProxy(chunk);
    onLog(safe.trimEnd());
    if (stream === 'stderr') {
      for (const line of safe.split('\n')) {
        const trimmed = line.trim();
        if (trimmed) stderrTail.push(trimmed);
      }
      if (stderrTail.length > 20) stderrTail = stderrTail.slice(-20);
    }
  };
  const lastStderr = (): string => {
    const line = stderrTail[stderrTail.length - 1];
    return line ? `; last stderr: ${line.slice(0, 200)}` : '';
  };
  return { logOutput, getStderrTail: () => stderrTail, lastStderr };
}

async function pollRuntimeHealth<E extends Error>(
  readyPort: number,
  child: RuntimeChild,
  isSettled: () => boolean,
  setBoundPort: (port: number) => void,
  finish: (error?: E) => void,
  makeError: SpawnRuntimeChildParams<E>['makeError'],
  setHealthNote: (note: string) => void
): Promise<void> {
  try {
    const res = await httpRequest({ port: readyPort, path: '/health', method: 'GET', timeoutMs: 2_000 });
    if (isSettled()) return;
    let health;
    try {
      health = JSON.parse(res.body);
    } catch {
      setHealthNote(`HTTP ${res.status} with invalid health JSON`);
      return;
    }
    if (res.status === 200 && health?.status === 'ok' && health.service === 'juscite' && health.mode === 'serve') {
      if (child.connected) {
        child.send({ type: 'juscite-runtime-started' }, (error) => {
          if (isSettled()) return;
          if (error) finish(makeError('runtime_child_exit', `runtime startup acknowledgement failed: ${error.message}`));
          else { setBoundPort(readyPort); finish(); }
        });
      } else { setBoundPort(readyPort); finish(); }
      return;
    }
    setHealthNote(res.status === 200 ? 'HTTP 200 with unexpected health response' : `HTTP ${res.status}`);
  } catch (error) {
    setHealthNote(error instanceof Error ? error.message : String(error));
  }
}

function attachStdoutReadyWatcher(
  child: RuntimeChild,
  logOutput: (stream: 'stdout' | 'stderr', chunk: string, flush?: boolean) => void,
  onVersion: (version: string) => void,
  onReadyPort: (port: number) => void,
  onLog: (line: string) => void
): void {
  let stdoutBuf = '';
  child.stdout.on('data', (chunk: string) => {
    logOutput('stdout', chunk);
    stdoutBuf += chunk;
    let newline = stdoutBuf.indexOf('\n');
    while (newline >= 0) {
      const line = stdoutBuf.slice(0, newline).trim();
      stdoutBuf = stdoutBuf.slice(newline + 1);
      const ready = /^JUSCITE_READY (\{.*\})$/.exec(line);
      if (ready) {
        try {
          const info = JSON.parse(ready[1]!) as { port?: unknown; version?: unknown };
          if (typeof info.version === 'string' && info.version.trim()) onVersion(info.version.trim());
          if (typeof info.port === 'number' && Number.isFinite(info.port) && info.port > 0) {
            onLog(`spawn: READY from this child on port ${info.port}; attributing /health`);
            onReadyPort(info.port);
          }
        } catch { /* Malformed READY line - keep waiting for exit/deadline. */ }
      }
      newline = stdoutBuf.indexOf('\n');
    }
  });
}

function attachChildIpcForwarder(
  child: RuntimeChild,
  onChildMessage: (msg: unknown) => Promise<unknown>,
  onLog: (line: string) => void
): void {
  child.on('message', (msg: unknown) => {
    void Promise.resolve()
      .then(() => onChildMessage(msg))
      .then((reply) => {
        if (reply !== null && reply !== undefined && child.connected) child.send(reply);
      })
      .catch((error) => {
        onLog(`runtime ipc handler failed: ${error instanceof Error ? error.message : String(error)}`);
      });
  });
}

function attachChildExitHandlers<E extends Error>(
  child: RuntimeChild,
  params: SpawnRuntimeChildParams<E>,
  redactProxy: (message: string) => string,
  getStderrTail: () => string[],
  lastStderr: () => string,
  finish: (error?: E) => void
): void {
  child.on('error', (error) => {
    finish(params.makeError('runtime_child_exit', `runtime_child_exit: spawn error: ${redactProxy(error.message)}`));
  });
  child.on('exit', (code, exitSignal) => {
    params.setNotReady();
    if (!params.isStopping()) {
      params.onLog(`runtime exited (code=${code ?? 'null'} signal=${exitSignal ?? 'null'})`);
    }
    const stderrTail = getStderrTail();
    const busy = stderrTail.some((line) => /listen failed|EADDRINUSE/i.test(line));
    if (params.isCurrentChild(child) && !params.isStopping() && !busy && (code !== 0 || exitSignal)) {
      const abiFailure = stderrTail.some((line) => /NODE_MODULE_VERSION|ERR_DLOPEN_FAILED/i.test(line));
      params.recordCrash(abiFailure ? 'runtime_abi_failure' : 'runtime_child_exit', String(code ?? exitSignal ?? 'unknown'));
    }
    const errCode = busy ? 'runtime_port_conflict' : 'runtime_child_exit';
    finish(params.makeError(
      errCode,
      `${errCode}: child exited before READY (requested port ${params.port}, code=${code ?? 'null'} signal=${exitSignal ?? 'null'})${lastStderr()}`
    ));
  });
}

function awaitChildReady<E extends Error>(
  child: RuntimeChild,
  params: SpawnRuntimeChildParams<E>,
  redactProxy: (message: string) => string,
  hasProxyCreds: boolean
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let readyPort: number | null = null;
    let healthTimer: NodeJS.Timeout | null = null;
    let lastHealthNote = '';
    const { logOutput, getStderrTail, lastStderr } = createOutputLogger(params.onLog, redactProxy, hasProxyCreds);

    const finish = (error?: E): void => {
      if (settled) return;
      settled = true;
      clearTimeout(budgetTimer);
      if (healthTimer) clearInterval(healthTimer);
      params.signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onAbort = (): void => {
      params.onLog(`spawn: generation canceled by caller (pid=${child.pid ?? 'none'})`);
      try { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); } catch { /* exited */ }
      finish(params.makeError('runtime_offline', 'runtime_boot_canceled'));
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const budgetTimer = setTimeout(() => {
      const note = readyPort !== null && lastHealthNote ? ` (health: ${lastHealthNote})` : '';
      const portInfo = `requested port ${params.port}${readyPort !== null ? `, READY reported ${readyPort}` : ''}`;
      finish(params.makeError(
        'runtime_startup_timeout',
        `runtime_startup_timeout: no ${readyPort === null ? 'READY line' : 'passing /health'} within the remaining startup budget (${portInfo})${note}${lastStderr()}`,
        { readyObserved: readyPort !== null }
      ));
    }, Math.max(1, params.deadline - Date.now()));

    attachChildExitHandlers(child, params, redactProxy, getStderrTail, lastStderr, finish);
    const runHealthPoll = (): void => {
      if (settled || readyPort === null) return;
      void pollRuntimeHealth(readyPort, child, () => settled, params.setBoundPort, finish, params.makeError, (n) => { lastHealthNote = n; });
    };
    attachStdoutReadyWatcher(child, logOutput, params.setRuntimeVersion, (boundPort) => {
      readyPort = boundPort;
      if (healthTimer === null) {
        healthTimer = setInterval(runHealthPoll, 250);
        runHealthPoll();
      }
    }, params.onLog);
    child.stderr.on('data', (chunk: string) => logOutput('stderr', chunk));
    child.once('close', () => { logOutput('stdout', '', true); logOutput('stderr', '', true); });
    params.onLog('spawn: awaiting READY/health');
    if (params.onChildMessage) attachChildIpcForwarder(child, params.onChildMessage, params.onLog);
  });
}

export function spawnRuntimeChild<E extends Error>(params: SpawnRuntimeChildParams<E>): Promise<void> {
  const args = buildSpawnArgs(params.entry, params.port, params.dataDir, params.approvalPolicy);
  const { childEnv, redactProxy, hasProxyCreds } = buildChildProxyEnv(process.env);
  if (params.isStopping()) {
    return Promise.reject(params.makeError('runtime_offline', '运行时已停止'));
  }
  let child: RuntimeChild;
  try {
    child = spawn(params.nodeExecutable || process.execPath, args, {
      cwd: params.appRoot,
      stdio: params.onChildMessage ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...childEnv,
        ELECTRON_RUN_AS_NODE: params.nodeExecutable ? undefined : '1',
        JUSCITE_SKIP_LOCAL_ENV: '1',
        ...params.providerEnv,
        ...params.imaEnv
      }
    }) as RuntimeChild;
  } catch (error) {
    const detail = redactProxy(error instanceof Error ? error.message : String(error));
    return Promise.reject(params.makeError('runtime_child_exit', `runtime_child_exit: spawn failed: ${detail}`));
  }
  params.onLog(`spawn: pid=${child.pid ?? 'none'}`);
  params.setChild(child);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  params.onLog('spawn: streams encoded');
  return awaitChildReady(child, params, redactProxy, hasProxyCreds);
}

export function assembleProviderEnv(
  options: {
    officePython?: string;
    pluginsManifestPath?: () => string;
    anonymizerReleaseChannel?: () => string | undefined;
    mcpConfigurationPath?: () => string;
  },
  prov: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    endpointFormat?: string;
    profileId?: string;
    models?: string[];
    imageInput?: boolean;
    pricing?: string;
  }
): Record<string, string> {
  const env: Record<string, string> = {};
  if (options.officePython) env.JUSCITE_OFFICE_PYTHON = options.officePython;
  env.JUSCITE_IMAGE_INPUT = prov.imageInput === true ? '1' : '0';
  env.JUSCITE_API_KEY = typeof prov.baseUrl === 'string' && prov.baseUrl.trim() ? prov.apiKey || '' : '';
  env.DEEPSEEK_API_KEY = '';
  env.JUSCITE_BASE_URL = prov.baseUrl || '';
  env.JUSCITE_MODEL = prov.model || '';
  env.JUSCITE_ENDPOINT_FORMAT = prov.endpointFormat || '';
  env.JUSCITE_MODEL_PROFILE_ID = prov.profileId || '';
  if (prov.models) env.JUSCITE_MODEL_PROFILE_MODELS = prov.models.join('\n');
  env.JUSCITE_MODEL_PRICING = prov.pricing || '';
  const manifestPath = options.pluginsManifestPath?.();
  if (manifestPath) env.JUSCITE_PLUGINS_MANIFEST = manifestPath;
  env.LCA_RELEASE_CHANNEL = options.anonymizerReleaseChannel?.() || '';
  if (options.mcpConfigurationPath) env.JUSCITE_MCP_CONFIG = options.mcpConfigurationPath();
  return env;
}


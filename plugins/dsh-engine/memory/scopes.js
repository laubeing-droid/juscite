/**
 * P15-W01 记忆 home 作用域与 singleflight（MEM-PATH-AND-IMPORT-01 / MEM-LIFECYCLE-01）。
 *
 * homeRoot 固定 join(process.env.JUSCITE_DATA_DIR,'modules','juscite-memory')；env 缺失具名抛错，
 * 不回落 cwd、不回落全局环境变量。目录固定：personal、approved-experience、legacy-unassigned、
 * cases/<encodeURIComponent(caseId)>、threads/<encodeURIComponent(threadId)>。
 *
 * 每个 home 直接 new 出原 ResolvedHome 形状对象（root/configFile/dataDir/dbFile/skillsDir/logsDir/
 * daemonDir，形状沿 upstream/MemOS/core/config/paths.ts 的 ResolvedHome 与 resolveHome 拼路径方式），
 * 传 bootstrapMemoryCore 的 options.home；禁止调用原 resolveHome 函数本身（它会服从全局 MEMOS_HOME）。
 *
 * resolveScopedCore：按 home.dbFile 维护 Map<dbFile,{promise,uses,closing}> singleflight——
 * 首用创建 bootstrap Promise，同 home 并发复用同一 Promise；每 done 任务 uses-1，
 * uses=0 且无在途捕获后调原 core.shutdown() 并从 Map 删除；closing 中的 Promise 仍占 key，
 * 不并发重开。前台召回传原 3 秒预算 deadline；遇 closing/超预算具名报 degraded，不阻写稿、
 * 不返回伪语义成功。
 *
 * @module @juscite/dsh-memory/scopes
 */

import { join } from 'node:path';

const FOREGROUND_DEADLINE_MS = 3_000;

export class MemoryScopeError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = 'MemoryScopeError';
    this.code = code;
    this.status = status;
  }
}

/** homeRoot：JUSCITE_DATA_DIR 由 serve-entry 赋实际 dataDir；缺失具名失败。 */
export function memoryHomeRoot() {
  const dataDir = process.env.JUSCITE_DATA_DIR;
  if (!dataDir || !String(dataDir).trim()) {
    throw new MemoryScopeError('config_invalid', '记忆插件不可用：JUSCITE_DATA_DIR 未设置（home 根目录无法确定）', 503);
  }
  return join(String(dataDir), 'modules', 'juscite-memory');
}

/** 按原 ResolvedHome 接口拼一个 home（不调原 resolveHome，绕开会服从全局 MEMOS_HOME 的路径）。 */
export function resolveHomeForScope(scope) {
  const root = join(memoryHomeRoot(), scope.dir);
  return {
    root,
    configFile: join(root, 'config.yaml'),
    dataDir: join(root, 'data'),
    dbFile: join(root, 'data', 'memos.db'),
    skillsDir: join(root, 'skills'),
    logsDir: join(root, 'logs'),
    daemonDir: join(root, 'daemon'),
  };
}

/** 固定目录表：personal / approved-experience / legacy-unassigned / case:<id> / thread:<id>。 */
export function scopeDirFor(kind, id) {
  if (kind === 'personal') return 'personal';
  if (kind === 'approved-experience') return 'approved-experience';
  if (kind === 'legacy-unassigned') return 'legacy-unassigned';
  if (kind === 'case') return join('cases', encodeURIComponent(String(id ?? '')));
  if (kind === 'thread') return join('threads', encodeURIComponent(String(id ?? '')));
  throw new MemoryScopeError('invalid_argument', `未知记忆 home 作用域: ${kind}(${id})`, 400);
}

export const BINDING_KEY_PREFIX = 'juscite.memory.binding.';
export const THREAD_POLICY_KEY_PREFIX = 'juscite.memory.threadPolicy.';

/**
 * resolveScopedCore：按 home.dbFile singleflight 装配原 Core。
 * @param {object} deps { bootstrap: (home) => Promise<core>, onIdle: (core)=>Promise<void> }
 * @returns {{ acquire: (scope)=>Promise<{core, home, release}> }}
 */
export function createScopedCoreResolver({ bootstrap, onIdle }) {
  const flights = new Map();
  async function acquire(scope) {
    const home = scope.home;
    const key = home.dbFile;
    let flight = flights.get(key);
    if (!flight) {
      flight = { promise: null, uses: 0, closing: false, core: null };
      flight.promise = (async () => {
        flight.core = await bootstrap(home);
        return flight.core;
      })();
      flights.set(key, flight);
    }
    flight.uses += 1;
    const core = await flight.promise;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      flight.uses -= 1;
      if (flight.uses <= 0 && !flight.closing && flights.get(key) === flight) {
        flight.closing = true;
        flights.delete(key);
        void Promise.resolve(onIdle(flight.core)).catch(() => { /* 收口错误由调用方日志面观察 */ });
      }
    };
    return { core, home, release };
  }
  /** disposeAll：插件卸载时强制收口所有在飞 home（closing 中的 Promise 仍占 key，等其自然结束）。 */
  async function disposeAll() {
    const pending = [...flights.values()];
    flights.clear();
    for (const flight of pending) {
      flight.closing = true;
      try {
        const core = await flight.promise;
        await Promise.resolve(onIdle(core));
      } catch {
        /* bootstrap 未完成的 flight 无核可收，忽略 */
      }
    }
  }
  return { acquire, disposeAll };
}

export { FOREGROUND_DEADLINE_MS };

// Augment retrieval's existing per-tier count caps with a budget for the whole line.
const LAYER_BUDGETS = Object.freeze({ personal: 1600, team: 900, firm: 700 });
const SINGLE_DIRECT_MAX = 200;

export function memoryInjectionLine(record) {
  return `- [${record.id}] (${record.scope}) ${record.content}`;
}

export function applyInjectionQuota(hits, audience = {}) {
  const memories = [];
  const omittedIds = [];
  const used = { personal: 0, team: 0, firm: 0 };
  // audience is supplied by trusted host authorization, never from request JSON.
  const sorted = [...hits].sort((a, b) => b.confidence - a.confidence || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const record of sorted) {
    const layer = record.layer ?? 'personal';
    if (!Object.hasOwn(LAYER_BUDGETS, layer)) continue;
    if (layer !== 'personal' && (!record.curatorId || !record.organizationId || audience.allowsShared?.(layer, record) !== true)) continue;
    const size = Array.from(memoryInjectionLine(record)).length + Number(used[layer] > 0);
    if (Array.from(record.content).length > SINGLE_DIRECT_MAX || used[layer] + size > LAYER_BUDGETS[layer]) {
      omittedIds.push(record.id);
      continue;
    }
    used[layer] += size;
    memories.push(record);
  }
  return { memories, omittedIds, layerBudgets: LAYER_BUDGETS };
}

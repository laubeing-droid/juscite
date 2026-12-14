/**
 * 批2-03（issue #14）壳↔runtime 密文桥 · runtime 侧客户端（stdio IPC RPC）。
 *
 * 桥形态（票面二选一的施工裁定，依据主仓现状）：
 *   - runtime 本就是壳 spawn 的子进程（shell-source/src/main/runtime-client.ts
 *     spawnOnce，stdio ['ignore','pipe','pipe']）——加第 4 通道 'ipc' 纯增量；
 *   - 壳侧密文真源 = 既有 SecretStore（safeStorage + secrets.json 0600，
 *     get/set/has/delete 齐）——桥对端零新建；
 *   - 「env 传主密钥」已被作业书 v2 否决；壳侧本地 HTTP 端点桥需新开 loopback
 *     监听（本机任意进程可达）且端点/token 又得经 env/argv 分发——与否决精神
 *     相悖。spawn ipc 通道句柄仅父子进程持有（内核级），无新端口、无 token，
 *     是 Node/Electron 父子 RPC 的行业默认（Electron utilitiesProcess 同款）。
 *
 * wire 形状（与壳侧 shell-source/src/main/keychain-bridge.ts 逐字段对齐，
 * 两仓 TS 工程独立、不共享源文件——对账靠两处头注互指）：
 *   请求  { jusciteKeychain: 1, id, op: 'get'|'has'|'set'|'delete', name, value? }
 *   回包  { jusciteKeychain: 1, id, ok: true,  value?: string | null }
 *       | { jusciteKeychain: 1, id, ok: false, error: string }
 * 名字空间：键名必须带 `runtime.` 前缀（壳侧 handler 强制校验并剥除后落
 * secrets.json）——模块自有键名（mcp.plugin.* / redaction.dataKey.v1 / M16
 * secrets 名）在客户端统一加前缀，wire 契约不变，壳自有键域不可碰撞。
 *
 * 装配语义（fail-closed 不变）：standalone 直跑 serve-entry（探针 rig、无壳）
 * 时 process.send 缺席 → createProcessKeychainBridge() 返回 null →
 * http-server 不注入 → settings(M16)/privacy(M07)/mcp(M14) 三模块密文写面
 * 维持具名 503 capability_unavailable（既有负向断言不动）。单操作超时具名
 * 抛错（不挂死调用方、不静默假成功），TTL 语义与宿主调用门同向。
 */

/** 单操作 TTL：壳无应答（崩溃/挂起）时调用方具名收敛，不挂死。 */
export const KEYCHAIN_BRIDGE_TIMEOUT_MS = 10_000;

/** wire tag（防误处理非本桥的 ipc 消息；与壳侧常量同值）。 */
export const KEYCHAIN_WIRE_TAG = 1;

/** 键名前缀（壳侧 secrets.json 里的实际键名；与壳侧常量同值）。 */
export const KEYCHAIN_KEY_PREFIX = 'runtime.';

/** host.keychain 达席形状：三模块缝（M16 get/set、M07 get/set、M14
 * get/set/delete + M024 has 存在性）的结构化超集——一个 face 同时满足注入。
 * has 必选（M024）：生产实现（下方 createProcessKeychainBridge）恒提供，
 * 存在性检查不解密；JS stub 缺 has 时 DSH holder 仍具名拒绝（运行时防御）。 */
export type HostKeychainFace = {
  has(name: string): Promise<boolean>;
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
};

interface BridgeReply {
  jusciteKeychain: number;
  id: number | string;
  ok: boolean;
  value?: string | null;
  present?: boolean;
  error?: string;
}

/** 生产装配入口：父子 ipc 通道在位（壳 spawn 带 'ipc' stdio）时返回桥 face，
 * 否则返回 null（= 三模块维持缺省 503 fail-closed，诚实降级）。 */
export function createProcessKeychainBridge(): HostKeychainFace | null {
  const proc = process as NodeJS.Process & { connected?: boolean; send?: (msg: unknown) => boolean };
  if (!proc.connected || typeof proc.send !== 'function') return null;

  const send = proc.send.bind(proc) as (msg: unknown) => boolean;
  const pending = new Map<string | number, { resolve: (r: BridgeReply) => void; timer: NodeJS.Timeout }>();
  let seq = 0;

  proc.on('message', (raw: unknown) => {
    const msg = raw as BridgeReply | null;
    if (!msg || typeof msg !== 'object' || msg.jusciteKeychain !== KEYCHAIN_WIRE_TAG) return;
    const record = pending.get(msg.id);
    if (!record) return; // 迟到的重复/未知回包：丢弃（单请求单回包协议）
    pending.delete(msg.id);
    clearTimeout(record.timer);
    record.resolve(msg);
  });

  const call = (op: 'get' | 'has' | 'set' | 'delete', name: string, value?: string): Promise<BridgeReply> =>
    new Promise<BridgeReply>((resolve, reject) => {
      const id = `kc_${++seq}`;
      if (!proc.connected) {
        reject(new Error(`host.keychain bridge is closed (shell ipc channel gone) while ${op} "${name}"`));
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`host.keychain bridge timeout after ${KEYCHAIN_BRIDGE_TIMEOUT_MS}ms while ${op} "${name}" (shell did not adjudicate)`));
      }, KEYCHAIN_BRIDGE_TIMEOUT_MS);
      timer.unref?.();
      pending.set(id, { resolve, timer });
      const sent = send({ jusciteKeychain: KEYCHAIN_WIRE_TAG, id, op, name, ...(value !== undefined ? { value } : {}) });
      if (!sent) {
        pending.delete(id);
        clearTimeout(timer);
        reject(new Error(`host.keychain bridge send failed while ${op} "${name}" (ipc channel backpressure/closed)`));
      }
    });

  return {
    async has(name: string): Promise<boolean> {
      const reply = await call('has', KEYCHAIN_KEY_PREFIX + name);
      if (!reply.ok || typeof reply.present !== 'boolean') throw new Error('host.keychain has unavailable');
      return reply.present;
    },
    async get(name: string): Promise<string | null> {
      const reply = await call('get', KEYCHAIN_KEY_PREFIX + name);
      if (!reply.ok) throw new Error(`host.keychain get failed: ${reply.error ?? 'unnamed error'}`);
      return typeof reply.value === 'string' ? reply.value : null;
    },
    async set(name: string, value: string): Promise<void> {
      const reply = await call('set', KEYCHAIN_KEY_PREFIX + name, value);
      if (!reply.ok) throw new Error(`host.keychain set failed: ${reply.error ?? 'unnamed error'}`);
    },
    async delete(name: string): Promise<void> {
      const reply = await call('delete', KEYCHAIN_KEY_PREFIX + name);
      if (!reply.ok) throw new Error(`host.keychain delete failed: ${reply.error ?? 'unnamed error'}`);
    },
  };
}

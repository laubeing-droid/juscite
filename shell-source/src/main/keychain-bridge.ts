/**
 * 批2-03（issue #14）壳↔runtime 密文桥 · 壳侧 handler（stdio IPC RPC）。
 *
 * runtime 子进程经 spawn 的 'ipc' 通道把 host.keychain 存取请求发到本进程；
 * 执行体 = 既有 SecretStore（safeStorage + <userData>/secrets.json 0600，
 * B0-R3 密文真源）——值在壳侧加密落盘，明文只在内存往返，wire 上以明文过
 * 父子 IPC 通道（通道句柄仅父子进程持有，内核级；无新监听端口）。
 *
 * wire 形状（与 runtime 侧 runtime/src/server/keychain-bridge.ts 逐字段对齐，
 * 两个 TS 工程独立、不共享源文件——对账靠两处头注互指）：
 *   请求  { jusciteKeychain: 1, id, op: 'get'|'has'|'set'|'delete', name, value? }
 *   回包  { jusciteKeychain: 1, id, ok: true,  value?: string | null }
 *       | { jusciteKeychain: 1, id, ok: false, error: string }
 *
 * 名字空间（IPC 外边界防御）：键名必须带 `runtime.` 前缀——runtime 子进程
 * 是受监督的自有进程，但 secrets.json 属壳域；前缀把 runtime 键与壳自有键
 * （renderer/未来通道）硬隔开，非前缀键具名拒绝（fail-closed，不静默改写）。
 * 校验后按**全名**落盘（前缀即落盘态隔离，剥除等于白做）——secrets.json 里
 * runtime 键恒为 runtime.*，greppable、不可与壳自有键碰撞。runtime 侧客户端
 * 统一加前缀，模块自有键名（mcp.plugin.* / redaction.dataKey.v1 / M16
 * secrets 名）的 wire 契约不变。
 *
 * 红线：本文件只翻译 wire→SecretStore 调用，不解释业务语义（壳不动域逻辑）；
 * 任何 SecretStore 错误（encryption_unavailable/decrypt_failed/malformed_file）
 * 都以 ok:false 具名回包——绝不静默假成功、绝不回明文错误值。
 */
import { errorMessage } from './main-utils.js';
import type { SecretStore } from './secure-store.js';

export const KEYCHAIN_WIRE_TAG = 1;
export const KEYCHAIN_KEY_PREFIX = 'runtime.';

const OPS = new Set(['get', 'has', 'set', 'delete']);
const PRIVACY_PLUGIN_KEY = 'runtime.plugins.juscite.bridge.juscite-workspace.redaction.dataKey.v1';
const PRIVACY_LEGACY_KEY = 'runtime.redaction.dataKey.v1';

export interface RuntimeKeychainRequest {
  jusciteKeychain: number;
  id: number | string;
  op: 'get' | 'has' | 'set' | 'delete';
  name: string;
  value?: string;
}

export type RuntimeKeychainReply =
  | { jusciteKeychain: number; id: number | string; ok: true; value?: string | null; present?: boolean }
  | { jusciteKeychain: number; id: number | string; ok: false; error: string };

/** wire 形状守门（类型谓词）：tag/op/name/前缀/value 任一不合法即 false。 */
export function isRuntimeKeychainRequest(msg: unknown): msg is RuntimeKeychainRequest {
  if (msg === null || typeof msg !== 'object') return false;
  const m = msg as Record<string, unknown>;
  if (m['jusciteKeychain'] !== KEYCHAIN_WIRE_TAG) return false;
  if (typeof m['id'] !== 'number' && typeof m['id'] !== 'string') return false;
  if (typeof m['op'] !== 'string' || !OPS.has(m['op'])) return false;
  if (typeof m['name'] !== 'string' || !m['name'].startsWith(KEYCHAIN_KEY_PREFIX)) return false;
  if (m['value'] !== undefined && typeof m['value'] !== 'string') return false;
  return true;
}

/** 单请求执行：永不 throw（错误一律 ok:false 具名回包，TTL 由 runtime 侧持有）。 */
export async function handleRuntimeKeychainRequest(msg: RuntimeKeychainRequest, secrets: SecretStore): Promise<RuntimeKeychainReply> {
  // 全名落盘（前缀不剥）：secrets.json 落盘态隔离，见头注。
  const name = msg.name;
  try {
    if (msg.op === 'has') return { jusciteKeychain: KEYCHAIN_WIRE_TAG, id: msg.id, ok: true, present: secrets.has(name) };
    if (msg.op === 'get') {
      let value = secrets.get(name);
      // #175 exact credential migration only; plugins gain no global key lookup.
      if (name === PRIVACY_PLUGIN_KEY) {
        const legacy = secrets.get(PRIVACY_LEGACY_KEY);
        if (value !== undefined && legacy !== undefined && value !== legacy) throw new Error('privacy_data_key_conflict');
        if (value === undefined && legacy !== undefined) {
          secrets.set(name, legacy);
          if (secrets.get(name) !== legacy) throw new Error('privacy_data_key_migration_failed');
          value = legacy;
        }
      }
      return { jusciteKeychain: KEYCHAIN_WIRE_TAG, id: msg.id, ok: true, value: value ?? null };
    }
    if (msg.op === 'set') {
      if (typeof msg.value !== 'string' || !msg.value) {
        return { jusciteKeychain: KEYCHAIN_WIRE_TAG, id: msg.id, ok: false, error: 'set requires a non-empty string value' };
      }
      secrets.set(name, msg.value);
      return { jusciteKeychain: KEYCHAIN_WIRE_TAG, id: msg.id, ok: true };
    }
    secrets.delete(name); // 幂等：键缺席也是成功（delete 语义）
    return { jusciteKeychain: KEYCHAIN_WIRE_TAG, id: msg.id, ok: true };
  } catch (error) {
    return {
      jusciteKeychain: KEYCHAIN_WIRE_TAG,
      id: msg.id,
      ok: false,
      error: `keychain ${msg.op} failed: ${errorMessage(error)}`
    };
  }
}

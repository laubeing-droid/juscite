/**
 * DSH bundle manifest 读取（wire 边界具名件之一，批7-03/issue #21 业主令：
 * 协议升级只改 wire/ 一处）。自 dsh/manifest.ts 迁入；Loader patch 方言解析
 * 部分拆至 wire/patch-dialect.ts（readPatchRows 读文件入口留本件）。
 *
 * 对照词典（只读参照）：DSH 参照笔记（2026-11-19）§2.1：`package.json` 的
 * `dsh.bundle.patch` 是 bundle 识别的必要条件（无 bundle 声明 → `not-bundle`）；
 * patch 可为单文件或有序数组（相对包根）；`dsh.bundle.platforms` 缺省=全平台。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DshBridgeError } from '../errors.js';
import { DSH_RUNTIME_PIN, evaluatePluginDshCompatibility } from '../compat.js';
import { parsePatchRows, type PatchRow } from './patch-dialect.js';

// ---------------------------------------------------------------------------
// 渠道声明契约（TICKET-DSH-WIRE-GAPS-20261128 缺口①；铁律 2「无渠道声明=拒装
// fail-closed」的装载侧落地）。注册渠道闭集沿用本仓既有渠道声明契约同一词汇表
// （skills 安装门 catalog.json channel 闭集 public/controlled，批7-12 #30 先例）；
// 外部供给（npm/DSH 生态 market index）渠道词汇业主钉在波 4 票 25，届时在此闭集
// 内扩名——闭集常量即登记点，不另造注册面。
// ---------------------------------------------------------------------------
const REGISTERED_DSH_CHANNELS: readonly string[] = ['public', 'controlled'];

// ---------------------------------------------------------------------------
// manifest（package.json 的 dsh 字段，notes §2.1 schema 子集）
// ---------------------------------------------------------------------------

export interface DshBundleManifest {
  platforms?: string[];
  patch: string | string[];
}

/** `dsh.client` 浏览器半端声明（notes-plugin-ui.md §4；本宿主只收 platform，
 * inject 模块图不构建——client bundle 按包 exports 原样出线，物化在壳渲染端）。 */
export interface DshClientManifest {
  platform?: string;
}

export interface DshPackageManifestLite {
  name: string;
  version?: string;
  main?: string;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  dsh?: { bundle?: DshBundleManifest; client?: DshClientManifest; channel?: string };
}

/** 读包 manifest 并校验 bundle 声明（not-bundle 语义照 DSH plugin-manager）。
 * 批5-01 起含 engines.dsh/peer 兼容校验（=差口 G3，批7-03 对账确认已覆盖；
 * 钉定运行时 DSH_RUNTIME_PIN，判定骨架=生态 plugin-compatibility 件转写，见
 * dsh/compat.ts；unmet=bridge_bad_manifest 具名拒，豁免面具名不搬——主仓宿主
 * 无 profile 体系）。opts.runtime 供探针注入测试钉定值。 */
export function readBundleManifest(pkgDir: string, opts?: { runtimeVersion?: string }): { manifest: DshPackageManifestLite; pkgDir: string } {
  const manifestPath = join(pkgDir, 'package.json');
  let raw: string;
  try {
    raw = readFileSync(manifestPath, 'utf8');
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `cannot read package.json at ${pkgDir}: ${String((err as Error)?.message ?? err)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `package.json at ${pkgDir} is not valid JSON: ${String((err as Error)?.message ?? err)}`);
  }
  const manifest = json as DshPackageManifestLite;
  if (typeof manifest?.name !== 'string' || !manifest.name.trim()) {
    // #89（RV-42）: the manifest root can be null / any non-object (null is
    // valid JSON) - the named error message must not dereference
    // manifest.name (a bare null used to throw TypeError here and lose the
    // bridge_bad_manifest code). The no-name message anchors on the package
    // directory instead: type-safe for every bad-manifest shape.
    throw new DshBridgeError('bridge_bad_manifest', `package at ${pkgDir} has no name`);
  }
  const patch = manifest.dsh?.bundle?.patch;
  if (typeof patch !== 'string' && !Array.isArray(patch)) {
    // DSH 口径：declaring no bundle → fails with `not-bundle`
    throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name} declares no dsh.bundle.patch - not-bundle (a package declaring no bundle is not a bundle)`);
  }
  // 渠道声明契约（缺口①修补）：缺失/空/非字符串 = bridge_channel_missing，
  // 非注册渠道 = bridge_channel_unknown；均具名拒装 fail-closed，无豁免
  // （第三方/生态包同门；存量 bundle 未补声明被拒 = 预期行为，见票面兼容小节）。
  const channel = manifest.dsh?.channel;
  if (typeof channel !== 'string' || !channel.trim()) {
    throw new DshBridgeError('bridge_channel_missing', `package ${manifest.name} declares no dsh.channel - install refused (channel declaration contract: no declaration = refuse, fail-closed; registered channels: ${REGISTERED_DSH_CHANNELS.join(', ')})`);
  }
  if (!REGISTERED_DSH_CHANNELS.includes(channel)) {
    throw new DshBridgeError('bridge_channel_unknown', `package ${manifest.name} declares unregistered dsh.channel ${JSON.stringify(channel)} - install refused (tamper named refusal; registered channels: ${REGISTERED_DSH_CHANNELS.join(', ')})`);
  }
  // 批5-01：engines.dsh/peer 兼容校验（A-12 消账；清单格式错误同归 bridge_bad_manifest）
  const compat = evaluatePluginDshCompatibility(manifest as unknown as Record<string, unknown>, opts?.runtimeVersion ?? DSH_RUNTIME_PIN);
  if (compat) {
    throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name} is incompatible with pinned dsh runtime ${compat.runtimeVersion}: requirements ${JSON.stringify(compat.requirements)} (engines.dsh/peer 校验=批5-01 接入；豁免面未搬，unmet 恒拒 fail-closed)`);
  }
  return { manifest, pkgDir: resolve(pkgDir) };
}

/** 平台声明检查（notes §2.1/§7.1：缺省=全平台；额外接受 wsl）。 */
export function platformSupported(manifest: DshPackageManifestLite, platform: string): boolean {
  const declared = manifest.dsh?.bundle?.platforms;
  if (!Array.isArray(declared) || declared.length === 0) return true;
  return declared.includes(platform) || declared.includes('wsl');
}

/**
 * 批4-01（issue #4 项 1，L2 壳 slots）：client 半端入口解析（批4-01 生态解剖
 * 口径：dsh-context@0.86.0 与 DSH-better-sidebar@0.32.1 两真实包均以
 * `exports["./client"]` 指向打包产物 lib/client.js——打包形态为
 * `window.__ModuleLoader__.load({id, factory})` 懒 CJS 注册）。字符串或
 * `{ default }` 形态均可；无声明 = 无 client 半端（返回 null，纯 Node 插件）。
 */
export function clientEntryOf(manifest: DshPackageManifestLite): string | null {
  const raw = manifest.exports?.['./client'];
  let rel: unknown;
  if (typeof raw === 'string') {
    rel = raw;
  } else if (raw && typeof raw === 'object' && typeof (raw as { default?: unknown }).default === 'string') {
    rel = (raw as { default: string }).default;
  } else {
    return null;
  }
  const cleaned = String(rel).replace(/^\.\//, '').trim();
  return cleaned || null;
}

/** patch 相对路径列表（有序；相对包根）。 */
export function patchPathsOf(manifest: DshPackageManifestLite): string[] {
  const patch = manifest.dsh?.bundle?.patch;
  return typeof patch === 'string' ? [patch] : (patch as string[]);
}

/** 读一个 patch 文件并解析（patchPath 相对包根；方言解析=wire/patch-dialect.ts）。 */
export function readPatchRows(pkgDir: string, patchPath: string): PatchRow[] {
  const full = resolve(pkgDir, patchPath);
  let text: string;
  try {
    text = readFileSync(full, 'utf8');
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `cannot read patch file ${patchPath} of package at ${pkgDir}: ${String((err as Error)?.message ?? err)}`);
  }
  return parsePatchRows(text, patchPath);
}

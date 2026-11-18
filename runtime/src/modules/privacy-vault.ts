/**
 * C3 续批 · M07 隐私规则与实体映射——legal-cn-anonymizer 公开入口适配
 * （port-plan §5.3 M07 + §5.7 **强适配**：可逆假名算法不重造）。
 *
 * 公开入口（2026-11-18 本机实测）：
 *   `py -3 -m legal_anonymizer rehydrate INFILE --map MAP [-o OUT]`
 *   （stdin='-'、stdout='-o -'；exit 0 ok / 4 映射缺失 / 6 部分回填-
 *   假名仍残留；README 口径「反向映射本地保存，切勿出云/入库」）。
 *   ↔ privacy:restoreText 的正解；Vault ↔ privacy_entity 假名映射；
 *   profiles/ ↔ 规则文件兼容口径（GET /profiles 只列文件名引用）。
 *
 * 【边界（任务书红线逐条落地，与 M06 同款）】
 *   - 身份映射永不出 anonymizer 侧：map 文件由 M06 的 scrub（anonymizer 进程）
 *     写入共享 vault 目录；本模块只把**句柄**转成 vault 内绝对路径交给
 *     anonymizer rehydrate 进程，本仓代码零读取零拷贝零出口；
 *   - 回填产物（真实身份文本）只在 HTTP 响应内存中出现，不落 DB、不落盘；
 *   - GET /maps /maps/:id 只回元数据（句柄/字节/时间），永不回映射内容。
 *
 * Config：packageRoot 缺省 → capability unavailable + 面 503 fail-closed。
 *
 * 【范围注记】v2 §5.3 M07 的 14 通道全量（privacy_rule CRUD/导出加密包/
 * pending_ai_request 密文投递）属 B5；本批 = rehydrate/Vault 适配核心 +
 * profiles 引用面。pending 面涉密文密钥（host.keychain），不在本批硬接。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.privacy.vault/。
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { runPythonCli } from '../server/python-subprocess.js';

export const PRIVACY_MODULE_NAME = 'juscite.privacy.vault';

/** map 句柄白名单形状：vault 目录内的 *.map.json 文件名（路径穿越面拒绝）。 */
const MAP_HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.map\.json$/;

export interface VaultMapRef {
  handle: string;
  bytes: number;
  modifiedAt: number;
}

export interface RestoreOutcome {
  status: 'restored' | 'partial';
  restored: string;
  unmatchedAliases: boolean;
}

/** 回填一次（公开入口 rehydrate）：文本走 stdin、结果走 stdout，不落本仓。 */
export async function rehydrateViaPublicCli(deps: {
  packageRoot?: string;
  pythonLauncher: string;
  vaultDir: string;
  timeoutMs: number;
}, input: { text: string; mapHandle: string }): Promise<RestoreOutcome> {
  if (!deps.packageRoot || !existsSync(join(deps.packageRoot, 'src', 'legal_anonymizer', '__init__.py'))) {
    throw new RuntimeApiError('capability_unavailable', 'privacy vault engine is not configured (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
  }
  if (typeof input.mapHandle !== 'string' || !MAP_HANDLE_PATTERN.test(input.mapHandle)) {
    throw new RuntimeApiError('validation_error', `mapHandle must be a vault-local file name matching ${MAP_HANDLE_PATTERN.source}`, 400);
  }
  const mapPath = join(deps.vaultDir, input.mapHandle);
  if (!existsSync(mapPath)) {
    throw new RuntimeApiError('not_found', `vault map not found: ${input.mapHandle}`, 404);
  }
  const r = await runPythonCli({
    launcher: deps.pythonLauncher,
    args: ['-m', 'legal_anonymizer', 'rehydrate', '-', '--map', mapPath, '-o', '-'],
    env: { PYTHONPATH: join(deps.packageRoot, 'src') },
    cwd: deps.vaultDir,
    stdin: input.text,
    timeoutMs: deps.timeoutMs,
  });
  if (r.timedOut) {
    throw new RuntimeApiError('provider_unavailable', `anonymizer rehydrate timed out after ${deps.timeoutMs}ms`, 503);
  }
  // 公开文档退出码：0 ok / 6 部分回填（unmatched aliases）/ 其余 error
  if (r.code === 0) return { status: 'restored', restored: r.stdout, unmatchedAliases: false };
  if (r.code === 6) return { status: 'partial', restored: r.stdout, unmatchedAliases: true };
  throw new RuntimeApiError('provider_unavailable', `anonymizer rehydrate exited ${r.code}: ${r.stderrTail.slice(-300)}`, 503);
}

/** vault 目录句柄清单（只回元数据；内容零读取）。 */
export function listVaultMaps(vaultDir: string): VaultMapRef[] {
  if (!existsSync(vaultDir)) return [];
  const out: VaultMapRef[] = [];
  for (const name of readdirSync(vaultDir)) {
    if (!MAP_HANDLE_PATTERN.test(name)) continue;
    const st = statSync(join(vaultDir, name));
    if (!st.isFile()) continue;
    out.push({ handle: name, bytes: st.size, modifiedAt: st.mtimeMs });
  }
  return out.sort((a, b) => a.handle.localeCompare(b.handle));
}

/** profiles/ 规则文件引用清单（兼容其 profiles/ 口径；只列相对路径与字节数）。 */
export function listAnonymizerProfiles(packageRoot: string | undefined): { root: string; files: { path: string; bytes: number }[] } {
  if (!packageRoot || !existsSync(join(packageRoot, 'profiles'))) {
    throw new RuntimeApiError('capability_unavailable', 'anonymizer profiles are not available (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
  }
  const files: { path: string; bytes: number }[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = statSync(p);
      if (st.isDirectory()) walk(p, r);
      else if (st.isFile()) files.push({ path: r, bytes: st.size });
    }
  };
  walk(join(packageRoot, 'profiles'), '');
  return { root: join(packageRoot, 'profiles'), files };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface PrivacyModuleHandle {
  module: RuntimeModule;
  vaultDir(): string;
  packageRoot(): string | undefined;
}

/** 工厂：deps.vaultDir = 与 M06 共享的 anonymizer 侧 vault 目录（宿主装配层
 * 传同一绝对路径）。 */
export function createPrivacyVaultModule(deps: {
  vaultDir: string;
  packageRoot?: string;
  pythonLauncher?: string;
}): PrivacyModuleHandle {
  let packageRoot = deps.packageRoot;

  const module: RuntimeModule<{
    packageRoot?: string;
    pythonLauncher?: string;
    timeoutMs?: number;
  }> = {
    name: PRIVACY_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        packageRoot: { type: 'string', description: 'legal-cn-anonymizer 仓根（含 src/legal_anonymizer 与 profiles/）；缺省 = capability unavailable、面 503 fail-closed' },
        pythonLauncher: { type: 'string', description: 'Python 启动器命令行（空格分段，如 "py -3"）；改变 rehydrate 子进程的拉起方式' },
        timeoutMs: { type: 'number', minimum: 5000, maximum: 600000, default: 60000, description: '单次 rehydrate 子进程超时；超时 → 503 具名' },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: { packageRoot?: string; pythonLauncher?: string; timeoutMs?: number }): void {
      if (config.packageRoot !== undefined) {
        if (typeof config.packageRoot !== 'string' || !config.packageRoot.trim()) {
          throw new ModuleHostError('module_config_invalid', `${PRIVACY_MODULE_NAME}: packageRoot must be a non-empty string when present`);
        }
        packageRoot = config.packageRoot;
      }
      const launcher = config.pythonLauncher ?? deps.pythonLauncher ?? 'py -3';
      const timeoutMs = config.timeoutMs ?? 60_000;
      mkdirSync(deps.vaultDir, { recursive: true });

      const engineFace = (): { packageRoot: string; pythonLauncher: string; vaultDir: string; timeoutMs: number } => {
        if (!packageRoot || !existsSync(join(packageRoot, 'src', 'legal_anonymizer', '__init__.py'))) {
          throw new RuntimeApiError('capability_unavailable', 'privacy vault engine is not configured (set Config.packageRoot to the legal-cn-anonymizer repo root)', 503);
        }
        return { packageRoot, pythonLauncher: launcher, vaultDir: deps.vaultDir, timeoutMs };
      };

      ctx.capabilities.register({
        id: 'juscite.privacy.vault.restore',
        title: 'Privacy vault (rehydrate via legal-cn-anonymizer public CLI)',
        executor: 'runtime',
        scope: 'turn',
        policy: 'on-request',
        state: packageRoot && existsSync(join(packageRoot, 'src', 'legal_anonymizer', '__init__.py'))
          ? { status: 'available', enabled: true }
          : { status: 'unavailable', enabled: false },
      });

      // POST /restore-text —— 回填（产物只在响应内存中，不落本仓）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.privacy.vault/restore-text',
        handler: async (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.text !== 'string' || !b.text) {
            throw new RuntimeApiError('validation_error', 'restore-text needs a non-empty string text', 400);
          }
          if (typeof b.mapHandle !== 'string' || !b.mapHandle) {
            throw new RuntimeApiError('validation_error', 'restore-text needs a string mapHandle (vault-local *.map.json name)', 400);
          }
          const out = await rehydrateViaPublicCli(engineFace(), { text: b.text, mapHandle: b.mapHandle });
          return out;
        },
      });
      // GET /maps —— vault 句柄清单（只元数据）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/maps',
        handler: () => {
          engineFace();
          const maps = listVaultMaps(deps.vaultDir);
          return { maps, count: maps.length };
        },
      });
      // GET /maps/:id —— 单句柄元数据（内容零读取）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/maps/:id',
        handler: (_req, match) => {
          engineFace();
          const handle = match.params.id ?? '';
          if (!MAP_HANDLE_PATTERN.test(handle)) {
            throw new RuntimeApiError('validation_error', `mapHandle must match ${MAP_HANDLE_PATTERN.source}`, 400);
          }
          const ref = listVaultMaps(deps.vaultDir).find((m) => m.handle === handle);
          if (!ref) throw new RuntimeApiError('not_found', `vault map not found: ${handle}`, 404);
          return ref;
        },
      });
      // GET /profiles —— anonymizer profiles/ 规则文件引用面（兼容口径锚点）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.privacy.vault/profiles',
        handler: () => listAnonymizerProfiles(packageRoot),
      });
    },
  };

  return { module: module as RuntimeModule, vaultDir: () => deps.vaultDir, packageRoot: () => packageRoot };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：redaction 之后调用（I-1 追加）。失败即抛。 */
export function mountPrivacyVaultModule(
  router: Router,
  deps: { vaultDir: string; packageRoot?: string; pythonLauncher?: string },
): { host: ModuleHost } {
  const services = new ServiceRegistry();
  const handle = createPrivacyVaultModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `privacy vault module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host };
}

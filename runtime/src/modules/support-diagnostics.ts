/**
 * C3 剩余·甲批 · M18 支持与诊断（ROADMAP 线C 第三批；port-plan-modular-20261117.md
 * §5.3 M18 + §5.7：借 legal-harness verify.ps1 校验纪律——**只借纪律，无代码
 * 适配**（verify.ps1 属业主红线仓，零 import 零复刻）。
 *
 * 数据面（§5.4.2 第三层）：**无自有 DB**——诊断包 = 内存生成 + 内存上传，
 * 不落 dataDir（port-plan §5.3 M18 数据边界原文）。模块零建库，是本批唯一
 * 无状态模块。
 *
 * 诊断包字段（port-plan M18 验收草案）：app_version / platform / arch /
 * generated_at / license_state / table_counts。**负向边界 = 构造白名单**：
 * 包体只由上述字段构成，任何案件正文/文书内容无法进入（探针以「注入案名
 * 后包内不含该串」机检）。表计数经宿主装配注入 tableCounts 回调（各模块
 * store 引用由装配段持有——跨模块数据只走宿主装配，模块不 import 模块）。
 *
 * 远端出口（tickets/upload）：上传统一走可配置出口（Config.outboundUrl，
 * 缺省 ''= 未配置）。未配置或离线闸开启（宿主注入 isOffline 回调）时具名
 * 拒绝（policy_blocked），保留离线闸语义，绝不静默降级（fail-closed）。
 * 诊断内容显式声明不含案件内容（support.js:137 声明语义的迁移形态）。
 *
 * 契约四件套：name / Config / inject / apply。Config = outboundUrl（可选，
 * pattern http(s)，缺省 '' = 未配置具名拒绝）。
 * 路由 I-1 前缀 /v1/juscite.support.diagnostics/。
 */
import { arch, platform } from 'node:os';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const SUPPORT_MODULE_NAME = 'juscite.support.diagnostics';

export interface SupportDiagnosticsConfig {
  outboundUrl?: string;
}

export interface SupportDiagnosticsPackage {
  appVersion: string;
  platform: string;
  arch: string;
  generatedAt: string;
  licenseState: string;
  tableCounts: Record<string, number>;
  /** 构造白名单声明（负向边界的可观测形态：包体字段来源全部具名）。 */
  contentDeclaration: 'no-case-content';
}

export interface SupportDiagnosticsModuleHandle {
  module: RuntimeModule;
  buildPackage(): SupportDiagnosticsPackage;
}

const OUTBOUND_URL_PATTERN = /^https?:\/\/.+$/;

/** 工厂：deps 全部可选（缺省 = fail-closed 具名拒绝面 + 基础诊断包）。 */
export function createSupportDiagnosticsModule(deps: {
  appVersion?: string;
  licenseState?: () => string;
  tableCounts?: () => Record<string, number>;
  isOffline?: () => boolean;
}): SupportDiagnosticsModuleHandle {
  const module: RuntimeModule<SupportDiagnosticsConfig> = {
    name: SUPPORT_MODULE_NAME,
    Config: {
      type: 'object',
      description: '支持与诊断：outboundUrl 为工单/上传统一出口（缺省空 = 未配置，POST 具名拒绝）',
      properties: {
        outboundUrl: { type: 'string', pattern: OUTBOUND_URL_PATTERN.source, default: '' },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: SupportDiagnosticsConfig): void {
      const outboundUrl = typeof config.outboundUrl === 'string' ? config.outboundUrl : '';

      ctx.capabilities.register({
        id: 'juscite.support.diagnostics.pkg',
        title: 'Support diagnostics (in-process, no case content)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      const buildPackage = (): SupportDiagnosticsPackage => ({
        appVersion: deps.appVersion ?? '0.3.0-runtime',
        platform: platform(),
        arch: arch(),
        generatedAt: new Date().toISOString(),
        licenseState: deps.licenseState?.() ?? 'local-unlicensed',
        tableCounts: deps.tableCounts?.() ?? {},
        contentDeclaration: 'no-case-content',
      });

      // GET /diagnostics —— 内存构建诊断包（外边界只读）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.support.diagnostics/diagnostics',
        handler: () => buildPackage(),
      });

      // 出口闸：未配置或离线 → policy_blocked 具名拒绝（status 缺省，HTTP 面
      // 按 STATUS_OF_CODE[policy_blocked]=403 收敛——既有契约面语义）
      const assertOutboundReady = (): void => {
        if (deps.isOffline?.()) {
          throw new RuntimeApiError('policy_blocked', 'airplane mode: support outbound blocked');
        }
        if (!outboundUrl) {
          throw new RuntimeApiError('policy_blocked', 'support outbound not configured (set Config.outboundUrl to enable tickets/upload)');
        }
      };

      // POST /diagnostics/upload —— 诊断包上传（出口就绪才 fetch）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.support.diagnostics/diagnostics/upload',
        handler: async () => {
          assertOutboundReady();
          const pkg = buildPackage();
          const res = await fetch(new URL('diagnostics', outboundUrl).toString(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(pkg),
          });
          if (!res.ok) {
            throw new RuntimeApiError('provider_unavailable', `support outbound upload failed: HTTP ${res.status}`);
          }
          return { uploaded: true, status: res.status };
        },
      });

      // POST /tickets —— 工单创建（出口就绪才 fetch；title 必填）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.support.diagnostics/tickets',
        handler: async (_req, _match, body) => {
          assertOutboundReady();
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'ticket needs a non-empty string title', 400);
          }
          const res = await fetch(new URL('tickets', outboundUrl).toString(), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: b.title, detail: typeof b.detail === 'string' ? b.detail : '' }),
          });
          if (!res.ok) {
            throw new RuntimeApiError('provider_unavailable', `support ticket create failed: HTTP ${res.status}`);
          }
          return { submitted: true, status: res.status };
        },
      });

      // GET /tickets —— 工单列表（出口就绪才 fetch）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.support.diagnostics/tickets',
        handler: async () => {
          assertOutboundReady();
          const res = await fetch(new URL('tickets', outboundUrl).toString(), { method: 'GET' });
          if (!res.ok) {
            throw new RuntimeApiError('provider_unavailable', `support ticket list failed: HTTP ${res.status}`);
          }
          return (await res.json()) as unknown;
        },
      });

      // 供 handle 返回（探针直测包构造白名单）
      (module as RuntimeModule<SupportDiagnosticsConfig> & { buildPackage?: () => SupportDiagnosticsPackage }).buildPackage = buildPackage;
    },
  };

  return {
    module,
    buildPackage(): SupportDiagnosticsPackage {
      const withBuilder = module as RuntimeModule<SupportDiagnosticsConfig> & { buildPackage?: () => SupportDiagnosticsPackage };
      const fn = withBuilder.buildPackage;
      if (!fn) throw new ModuleHostError('module_bad_decl', 'support diagnostics module not started (no builder wired)');
      return fn();
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：cases 之后调用（I-1 追加）。失败即抛。 */
export function mountSupportDiagnosticsModule(
  router: Router,
  deps: {
    appVersion?: string;
    licenseState?: () => string;
    tableCounts?: () => Record<string, number>;
    isOffline?: () => boolean;
    config?: SupportDiagnosticsConfig;
  },
): { host: ModuleHost; buildPackage(): SupportDiagnosticsPackage } {
  const services = new ServiceRegistry();
  const handle = createSupportDiagnosticsModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync(deps.config ? { [SUPPORT_MODULE_NAME]: deps.config } : {});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `support diagnostics module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, buildPackage: handle.buildPackage };
}

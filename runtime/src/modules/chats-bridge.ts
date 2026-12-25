/**
 * C3 剩余·乙批 · M11 业务会话桥（port-plan §5.3 M11：7 通道 ◐7；「不新建模块
 * ——映射到主仓既有 threads 面 + 一个薄适配」的落点）。
 *
 * 通道映射（§3.2 M11 #113-119；七条中六条 = core threads 面既有路由的直接
 * 映射，零新表——会话本体唯一真源是核心 store.db 的 threads/turns/items/
 * events，R3 不双写）：
 *   chats:sessions → GET    /v1/threads（core 既有）
 *   chats:new      → POST   /v1/threads（core 既有）
 *   chats:messages → GET    /v1/threads/:id/turns（core 既有，items 展开）
 *   chats:rename   → PATCH  /v1/threads/:id {title}（core 既有）
 *   chats:delete   → DELETE /v1/threads/:id（core 既有）
 *   chats:setCase  → PATCH  /v1/threads/:id {caseId}（本批 core 薄适配：
 *                  threads.case_id 列 + 可选字段透传；port-plan §5.3 M11
 *                  「新增可选字段 caseId」原文；投影 ContractThread.caseId
 *                  有值才出现，既有响应形状零变化）
 *   chats:append   → POST   /v1/juscite.chats.bridge/append = **具名拒绝面**
 *                  （技术储备原型直接往 chat_message 插一行、绕过内核；按 port-plan
 *                  §5.3 M11「按 M4 红线『会话确实经内核』应拒绝此通道」，
 *                  返回 409 conflict 具名 message——本路由就是那条具名拒绝
 *                  的可机检落点，探针逐字断言）
 *
 * 模块本体（四件套）只承载拒绝面 + capability 声明；无自有 DB（不产生
 * chat_session/chat_message 新表是本模块的验收断言之一，M11 验收探针草案）。
 *
 * M4 红线机检：任何会话消息必须可追溯到内核 session——core 面 POST turns
 * 走内核；本模块的存在声明了「绕内核插入」不是一条可用通道。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.chats.bridge/。
 */
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const CHATS_MODULE_NAME = 'juscite.chats.bridge';

export interface ChatsModuleHandle {
  module: RuntimeModule;
}

export function createChatsBridgeModule(): ChatsModuleHandle {
  const module: RuntimeModule = {
    name: CHATS_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.chats.bridge.kernel-only',
        title: 'Business chats ride the kernel threads face (append is refused, M4)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      // POST /append —— chats:append 的具名拒绝面（M4 红线：会话必须经内核）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.chats.bridge/append',
        handler: () => {
          throw new RuntimeApiError(
            'conflict',
            'chats:append is refused (M4: every chat message must go through the kernel turns face, POST /v1/threads/:id/turns); direct message insertion without a kernel session is not a supported channel',
            409,
          );
        },
      });
    },
  };

  return { module };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：追加序由 http-server 装配段决定（I-1 追加）。失败即抛。 */
export function mountChatsBridgeModule(router: Router): { host: ModuleHost } {
  const services = new ServiceRegistry();
  const handle = createChatsBridgeModule();
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `chats bridge module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host };
}

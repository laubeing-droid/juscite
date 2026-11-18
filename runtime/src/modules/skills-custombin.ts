/**
 * C3 剩余·甲批 · M13 技能差异点：自定义技能 + 回收站（ROADMAP 线C 第三批；
 * port-plan-modular-20261117.md §5.3 M13 + §5.7：借 legal-harness skills/
 * agents/commands 目录约定——**只借目录约定，不引入 harness 运行时**（主仓
 * skill-catalog 已实现同一职责）；业主红线 2026-11-18：零 import 该仓。
 *
 * M13 主面（9 通道）已等价存在（D1–D3 全 ✔，server/skills.ts + skill-catalog）
 * ——本模块只补 port-plan §5.3 M13 具名差异点中的磁盘自持部分：
 *   saveCustom / deleteCustom（回收站）/ restoreCustom / 自定义技能列表。
 * importCustom 需 zip + 文件框原语（executor:'host'，B2 壳能力），本批具名
 * 不实现——不冒充。
 *
 * 数据面（§5.3 M13 数据边界原文）：自定义技能 <customRoot>/（每个技能一个
 * 目录：SKILL.md + manifest.json），回收站 <trashRoot>/（删除 = 目录改名
 * <id>.<ts> 移入，恢复 = 移回）。目录根由宿主装配传入（dataDir 属宿主知识），
 * 缺省形态 = <dataDir>/skills/custom 与 <dataDir>/skills/.trash。
 *
 * 路径守卫：技能 id 限 ^[a-z0-9][a-z0-9-_]{0,63}$（磁盘目录名闸，拒绝 ..
 * 与分隔符——与 cases-registry assertSafeCaseId 同款纪律）。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.skills.custombin/。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const SKILLS_CUSTOMBIN_MODULE_NAME = 'juscite.skills.custombin';

const SKILL_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/;

export interface CustomSkillMeta {
  id: string;
  title: string;
  createdAt: number;
}

/** 路径守卫（磁盘目录名闸）。 */
export function assertSafeSkillId(id: unknown): string {
  if (typeof id !== 'string' || !SKILL_ID_RE.test(id)) {
    throw new RuntimeApiError('validation_error', `skill id must match ${String(SKILL_ID_RE)} (path-guard; got ${JSON.stringify(id)})`, 400);
  }
  return id;
}

/** 自定义技能箱（磁盘目录的唯一写者；无 DB——磁盘即数据面）。 */
export class SkillsCustomBin {
  constructor(readonly customRoot: string, readonly trashRoot: string) {
    mkdirSync(customRoot, { recursive: true });
    mkdirSync(trashRoot, { recursive: true });
  }

  save(input: { id: string; title: string; content: string }): CustomSkillMeta {
    const id = assertSafeSkillId(input.id);
    const dir = join(this.customRoot, id);
    if (existsSync(dir)) {
      throw new RuntimeApiError('conflict', `custom skill already exists: ${id}`, 409);
    }
    mkdirSync(dir, { recursive: true });
    const meta: CustomSkillMeta = { id, title: input.title, createdAt: Date.now() };
    writeFileSync(join(dir, 'SKILL.md'), input.content, 'utf8');
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8');
    return meta;
  }

  list(): CustomSkillMeta[] {
    const out: CustomSkillMeta[] = [];
    for (const entry of readdirSync(this.customRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const mf = join(this.customRoot, entry.name, 'manifest.json');
      if (!existsSync(mf)) continue;
      try {
        const doc = JSON.parse(readFileSync(mf, 'utf8')) as CustomSkillMeta;
        out.push({ id: doc.id, title: doc.title, createdAt: doc.createdAt });
      } catch {
        out.push({ id: entry.name, title: '<unparseable manifest>', createdAt: 0 });
      }
    }
    out.sort((a, b) => a.createdAt - b.createdAt);
    return out;
  }

  /** 删除入回收站：目录改名 <id>.<deletedAt> 移入 trashRoot（可恢复）。 */
  deleteToTrash(id: string): { id: string; trashEntry: string } {
    assertSafeSkillId(id);
    const dir = join(this.customRoot, id);
    if (!existsSync(dir)) {
      throw new RuntimeApiError('not_found', `custom skill not found: ${id}`, 404);
    }
    const trashEntry = `${id}.${Date.now()}`;
    renameSync(dir, join(this.trashRoot, trashEntry));
    return { id, trashEntry };
  }

  /** 从回收站恢复：<id>.* 唯一命中才恢复（多版本歧义 → 409 拒绝不猜）。 */
  restore(id: string): CustomSkillMeta {
    assertSafeSkillId(id);
    const dir = join(this.customRoot, id);
    if (existsSync(dir)) {
      throw new RuntimeApiError('conflict', `custom skill already exists in custom root: ${id}`, 409);
    }
    const candidates = readdirSync(this.trashRoot).filter((n) => n === id || n.startsWith(`${id}.`));
    if (candidates.length === 0) {
      throw new RuntimeApiError('not_found', `custom skill not found in trash: ${id}`, 404);
    }
    if (candidates.length > 1) {
      throw new RuntimeApiError('conflict', `ambiguous trash entries for ${id}: ${candidates.join(', ')}`, 409);
    }
    renameSync(join(this.trashRoot, candidates[0]!), dir);
    const mf = join(dir, 'manifest.json');
    const meta = existsSync(mf) ? (JSON.parse(readFileSync(mf, 'utf8')) as CustomSkillMeta) : { id, title: '<no manifest>', createdAt: 0 };
    return meta;
  }

  /** 回收站条目（可观测性；探针断言用）。 */
  trashList(): string[] {
    return readdirSync(this.trashRoot).sort();
  }

  /** 彻底清空单个回收站条目（purge；无 id 参数 = 不暴露，仅供测试治理）。 */
  purgeTrashEntry(entry: string): void {
    const dir = join(this.trashRoot, entry);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface SkillsCustomBinModuleHandle {
  module: RuntimeModule;
  bin: SkillsCustomBin;
}

/** 工厂：deps.customRoot / deps.trashRoot = 磁盘面根（宿主装配传入）。 */
export function createSkillsCustomBinModule(deps: { customRoot: string; trashRoot: string }): SkillsCustomBinModuleHandle {
  const bin = new SkillsCustomBin(deps.customRoot, deps.trashRoot);

  const module: RuntimeModule = {
    name: SKILLS_CUSTOMBIN_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.skills.custombin.trash',
        title: 'Custom skills with trash (save/list/delete/restore)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      // POST /skills —— 保存自定义技能（saveCustom；id/title/content 必填）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.skills.custombin/skills',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.id !== 'string' || typeof b.title !== 'string' || typeof b.content !== 'string' || !b.title.trim() || !b.content.trim()) {
            throw new RuntimeApiError('validation_error', 'custom skill needs non-empty string id/title/content', 400);
          }
          return bin.save({ id: b.id, title: b.title, content: b.content });
        },
      });
      // GET /skills —— 自定义技能列表（磁盘读）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.skills.custombin/skills',
        handler: () => ({ skills: bin.list(), count: bin.list().length }),
      });
      // DELETE /skills/:id —— 删入回收站（deleteCustom；undoToken 语义 =
      // trashEntry 名，恢复经 POST /skills/:id/restore）
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.skills.custombin/skills/:id',
        handler: (_req, match) => {
          const res = bin.deleteToTrash(String(match.params.id));
          return { deleted: true, ...res, restoreHint: `POST /v1/juscite.skills.custombin/skills/${res.id}/restore` };
        },
      });
      // POST /skills/:id/restore —— 从回收站恢复（restoreCustom）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.skills.custombin/skills/:id/restore',
        handler: (_req, match) => bin.restore(String(match.params.id)),
      });
    },
  };

  return { module, bin };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：support 之后调用（I-1 追加）。失败即抛。 */
export function mountSkillsCustomBinModule(
  router: Router,
  deps: { customRoot: string; trashRoot: string },
): { host: ModuleHost; bin: SkillsCustomBin } {
  const services = new ServiceRegistry();
  const handle = createSkillsCustomBinModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `skills custombin module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, bin: handle.bin };
}

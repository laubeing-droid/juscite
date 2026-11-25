/**
 * install ask 的 instructions 摘要预览助手（PIT #49 containment 口径缝件，
 * 技能域搬迁 2026-11-25）。
 *
 * 原 runtime 过渡件 tools/skill-catalog.ts 随技能域搬迁退役（承接=skills DSH
 * 插件 /api/juscite-skills-catalog/*）；但 install_skill 审批卡的 instructions
 * 摘要（S4/A12，issue #13 件5——人审门要看技能指令什么，不只看源路径）仍由
 * runtime approval-gate 大木作在 askToolApproval 内键名触发（插件工具经宿主
 * shimExecPipeline ③ 走同一 askToolApproval，工具名 install_skill 不变）。
 * 预览读的是「源路径的清单+entry containment」——纯 FS 面，不依赖插件内存态，
 * 故按段搬进本缝件（语义逐函数移植，零复制；与插件 catalog.js 同口径=单一
 * 判定语义两处消费）。
 *
 * @module server/install-preview
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface PreviewSkillManifest {
  id?: string;
  name: string;
  entry: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 严格清单校验的预览子集（原 parseManifest 同判：未知根键=错；entry 必须是
 * 非空 string 缺省 SKILL.md——只取预览所需字段，判错口径逐字一致）。 */
export function parsePreviewManifest(value: unknown): PreviewSkillManifest {
  if (!isPlainObject(value)) throw new Error('skill.json must be an object');
  const allowed = new Set(['id', 'name', 'description', 'version', 'entry', 'triggers', 'allowedTools', 'assets', 'priority']);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`unrecognized key "${key}" in skill.json`);
  }
  if (typeof value.name !== 'string' || value.name.trim().length === 0) throw new Error('skill.json name must be a non-empty string');
  if (value.id !== undefined && (typeof value.id !== 'string' || value.id.trim().length === 0)) {
    throw new Error('skill.json id must be a non-empty string');
  }
  if (value.description !== undefined && typeof value.description !== 'string') throw new Error('skill.json description must be a string');
  if (value.version !== undefined && typeof value.version !== 'string') throw new Error('skill.json version must be a string');
  if (value.entry !== undefined && (typeof value.entry !== 'string' || value.entry.trim().length === 0)) {
    throw new Error('skill.json entry must be a non-empty string');
  }
  if (value.priority !== undefined && (typeof value.priority !== 'number' || !Number.isInteger(value.priority))) {
    throw new Error('skill.json priority must be an integer');
  }
  return {
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
    name: value.name,
    entry: typeof value.entry === 'string' ? value.entry : 'SKILL.md',
  };
}

/** `path` 的规范位置：存在则 realpath，否则取最近存在祖先的 realpath 加词法
 * 余段（不存在余段按定义不可能带链）。 */
function realLocationOf(path: string): string {
  let probe = path;
  for (;;) {
    if (existsSync(probe)) {
      const real = realpathSync(probe);
      const rest = relative(probe, path);
      return rest ? join(real, rest) : real;
    }
    const parent = dirname(probe);
    if (parent === probe) return probe;
    probe = parent;
  }
}

function escapesRoot(from: string, to: string): boolean {
  const rel = relative(from, to);
  // win32 relative() 跨卷返回绝对路径——必须拒绝而非放行；只有整段 `..` 逃逸，
  // 仅仅以点开头的名字（`..keep`）合法。
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
}

/** PIT #49 (RV-02)：清单 entry 必须留在技能根内——词法且真实位置。违者具名
 * 抛错（fail-closed）。 */
function assertInsideSkillRoot(root: string, target: string, kind: 'entry' | 'asset'): string {
  const resolvedRoot = resolve(root);
  const resolved = resolve(resolvedRoot, target);
  if (escapesRoot(resolvedRoot, resolved)) {
    throw new Error(`skill.json ${kind} escapes the skill root: ${target}`);
  }
  if (escapesRoot(realLocationOf(resolvedRoot), realLocationOf(resolved))) {
    throw new Error(`skill.json ${kind} resolves outside the skill root via links: ${target}`);
  }
  return resolved;
}

function readPreviewManifest(sourcePath: string): PreviewSkillManifest | undefined {
  const manifestPath = join(sourcePath, 'skill.json');
  if (!existsSync(manifestPath)) return undefined;
  return parsePreviewManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
}

/** PIT #49 审批预告面：ask 预览的正是后续 load_skill 会读的那份文件——同一
 * 清单解析、同一 entry containment。清单无效或 entry 逃逸 = 具名抛错（ask
 * 侧 fail-soft 转具名注记，绝不静默回退到诱饵 SKILL.md）。 */
export function manifestEntryPathForPreview(sourcePath: string): string | undefined {
  const manifest = readPreviewManifest(sourcePath);
  if (!manifest) return undefined;
  return assertInsideSkillRoot(sourcePath, manifest.entry, 'entry');
}

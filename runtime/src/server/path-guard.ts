/**
 * SPEC §11 危险路径防护（guardrail ⑦，B2 护栏盘点批次落成）：附件/知识库/
 * 合规任务的路径逃逸校验（原产品 v0.2.5 踩过，spec-shim-runtime.md §11）。
 *
 * 接线面（B10 安全审计后全量收口）：tools/mcp-server.ts create_plan 的
 * workspace 写入面、server/attachments.ts from-file 的 sourcePath、
 * knowledge/knowledge-store.ts resolveManaged 的 containment 判定、
 * server/data-compliance.ts 的 file.filePath/outputDir/task-dir 读面——
 * 全部经本守卫收口后再落盘/读文件。
 *
 * 判定口径：词法规范化（normalize）后与根做 relative，产物以 `..` 开头或为
 * 绝对路径即逃逸。win32 下盘符切换/UNC/`..` 链输入在规范化后必逃出根，由
 * 同一条 containment 检查统一拒绝，不枚举攻击向量（防漏）。
 */
import { isAbsolute, join, normalize, relative, resolve } from 'node:path';

export type PathGuardResult = { ok: true; abs: string } | { ok: false; reason: string };

/** 相对路径（或根内绝对路径）是否落在受管根内；返回规范绝对路径或拒因。 */
export function resolveUnderRoot(root: string, relPath: string): PathGuardResult {
  if (relPath.includes('\0')) return { ok: false, reason: 'path contains NUL byte' };
  const cleanRoot = resolve(root);
  const abs = normalize(isAbsolute(relPath) ? resolve(relPath) : join(cleanRoot, relPath));
  const rel = relative(cleanRoot, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, reason: `path escapes the managed root (resolved to ${abs})` };
  }
  return { ok: true, abs };
}

/** 多受管根变体（B10）：输入路径必须落在任一根内（附件 from-file 的
 * store 根∪workspace、合规任务输入 filePath/outputDir 的 dataDir∪workspace
 * 同一判定口径）。逐根走同一条 resolveUnderRoot containment，拒因取最后
 * 一次失败（各根同语义，任一通过即放行）。 */
export function resolveUnderAnyRoot(roots: string[], relPath: string): PathGuardResult {
  let last: PathGuardResult = { ok: false, reason: 'no managed root available' };
  for (const root of roots) {
    const guarded = resolveUnderRoot(root, relPath);
    if (guarded.ok) return guarded;
    last = guarded;
  }
  return last;
}

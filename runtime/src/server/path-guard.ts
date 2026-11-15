/**
 * SPEC §11 危险路径防护（guardrail ⑦，B2 护栏盘点批次落成）：附件/知识库/
 * 合规任务的路径逃逸校验（原产品 v0.2.5 踩过，spec-shim-runtime.md §11）。
 *
 * 现有接线：tools/mcp-server.ts create_plan 的 workspace 写入面（本批改为
 * 经本守卫）。C 类端点（attachments/knowledge/data-compliance，现为具名
 * 501 stub——无路径面即无逃逸面，fail-closed）实装时必须经 resolveUnderRoot
 * 收口后再落盘/读文件。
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

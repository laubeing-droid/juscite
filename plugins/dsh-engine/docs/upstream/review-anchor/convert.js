/**
 * 来源登记（P01-W12；细目见 plugins/dsh-engine/PROVENANCE.md，许可见本目录
 * LICENSE.txt = review-anchor 仓库根 AGPL-3.0 全文原样复制，原目录无 LICENSE/NOTICE）：
 * 来源仓库 review-anchor @ c49b6d09c28b374b915fd0753b74d3d6b6b69caf（AGPL-3.0）；
 * 原文件 backend/src/lib/convert.ts。本文件改动 = 仅取原 23–45 行
 * normalizeDocxZipPaths 转写为 ESM 导出（JSZip 逻辑原样保留，剥 TypeScript
 * 标注）；不复制原文件的 SaaS 存储键（convertedPdfKey/storageKey）与
 * docxToPdf 远端转换；补充：归一后若出现同名条目冲突，抛具名
 * zip_entry_conflict 拒绝而不是静默覆盖条目。
 */
import JSZip from "jszip";

/**
 * Some older Windows/Word archives store .docx entries with backslash
 * separators (e.g. `word\document.xml`). Mammoth and LibreOffice both look
 * up entries by exact string and miss those files, producing empty output
 * or conversion failures. Rewrite any such entries to the canonical
 * forward-slash form before handing the buffer off.
 */
export async function normalizeDocxZipPaths(buffer) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return buffer;
  }
  const renames = [];
  zip.forEach((relativePath) => {
    if (relativePath.includes("\\")) {
      renames.push([relativePath, relativePath.replace(/\\/g, "/")]);
    }
  });
  if (renames.length === 0) return buffer;
  // 归一后同名冲突 = 正斜杠目标已存在（zip.file 命中）或多个反斜杠条目映射同一
  // 目标（targets 收集）。任一命中抛具名 zip_entry_conflict，拒绝而不是静默覆盖。
  const conflicted = [];
  const targets = new Set();
  for (const [, newPath] of renames) {
    if (zip.file(newPath) || targets.has(newPath)) conflicted.push(newPath);
    targets.add(newPath);
  }
  if (conflicted.length > 0) {
    const error = new Error(`归一 ZIP 条目路径出现同名冲突（zip_entry_conflict）：${[...new Set(conflicted)].join('、')}`);
    error.name = 'zip_entry_conflict';
    error.docsStatus = 400;
    throw error;
  }
  for (const [oldPath, newPath] of renames) {
    const entry = zip.file(oldPath);
    if (!entry) continue;
    const content = await entry.async("nodebuffer");
    zip.remove(oldPath);
    zip.file(newPath, content);
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

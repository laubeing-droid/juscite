/**
 * 笔记导出纯函数小件（笔记导出 Markdown/PDF 功能，2026-10-29）
 *
 * 与 noteExportService（IO 层）分离：本模块零 electron / 零 db 依赖，
 * 可在 node --test 普通管线直测（对齐 docxNormalize.shared / noteKbImport.shared 模式）。
 */
import { escapeNoteHtml, legacyTextToHtml, serializeNoteHtml } from '../../shared/noteHtmlProjection.shared.js';
const EXPORT_TITLES = {
    md: '导出 Markdown',
    pdf: '导出 PDF'
};
const EXPORT_FILTERS = {
    md: [{ name: 'Markdown 文档', extensions: ['md'] }],
    pdf: [{ name: 'PDF 文档', extensions: ['pdf'] }]
};
/**
 * 导出文件基名（纯函数）：替换文件系统非法字符与控制符，折叠空白；
 * 空标题回落「未命名笔记」。截 80 字符防路径超长。
 */
export function resolveNoteExportName(title) {
    const cleaned = (title ?? '')
        // eslint-disable-next-line no-control-regex -- 显式剥文件名非法控制字符
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80)
        .trim();
    return cleaned.length > 0 ? cleaned : '未命名笔记';
}
/** 扩展名兜底（保存对话框返回值不自动补全 filter 扩展名；幂等、大小写不敏感） */
export function ensureExportExtension(filePath, format) {
    return filePath.toLowerCase().endsWith(`.${format}`) ? filePath : `${filePath}.${format}`;
}
/** 保存对话框配置（纯函数） */
export function buildExportDialogSpec(baseName, format) {
    return {
        title: EXPORT_TITLES[format],
        defaultPath: `${baseName}.${format}`,
        filters: EXPORT_FILTERS[format],
        properties: ['showOverwriteConfirmation']
    };
}
/** 正文 HTML 组表（纯函数）：rich 行走投影，旧行按原文切段 */
export function buildNoteBodyHtml(note) {
    if (note.format === 'rich' && note.contentJson)
        return serializeNoteHtml(note.contentJson);
    return legacyTextToHtml(note.content);
}
/** 打印页文档壳（纯函数）：A4 纵向、中文字体栈、标题作 h1（转义） */
export function buildNoteExportHtml(title, bodyHtml) {
    const heading = title.trim().length > 0 ? `<h1>${escapeNoteHtml(title)}</h1>` : '';
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 40px;
    font-family: "Microsoft YaHei", "PingFang SC", "Source Han Sans SC", "SimSun", sans-serif;
    font-size: 12pt;
    line-height: 1.7;
    color: #1f2329;
  }
  h1 { font-size: 17pt; margin: 0 0 6px; line-height: 1.4; }
  h2, h3, h4, h5, h6 { margin: 18px 0 8px; line-height: 1.4; }
  p { margin: 8px 0; }
  blockquote {
    margin: 10px 0;
    padding: 2px 14px;
    border-left: 3px solid #c9c6bd;
    color: #555;
  }
  pre {
    background: #f5f4f0;
    padding: 10px 12px;
    border-radius: 4px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  code { font-family: Consolas, "Courier New", monospace; font-size: 0.92em; }
  a { color: #1f2329; }
  ul, ol { padding-left: 1.6em; margin: 8px 0; }
</style>
</head>
<body>
${heading}${bodyHtml}
</body>
</html>`;
}

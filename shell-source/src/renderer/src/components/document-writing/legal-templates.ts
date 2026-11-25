/**
 * 内置法律文书模板数据——正本已迁 src/shared/builtin-templates.ts
 * （2026-11-25 主进程跨树 import 本文件导致运行时崩溃，截图轮发现即迁；
 * 本文件保留为渲染端兼容重出口，勿再加内容。）
 */
export type { TemplateCategory, LegalTemplateField, LegalTemplate } from '@shared/builtin-templates';
export {
  builtInTemplates,
  getTemplatesByCategory,
  getTemplateById,
  searchTemplates,
  withInferredTemplateFields,
  categoryMeta,
} from '@shared/builtin-templates';

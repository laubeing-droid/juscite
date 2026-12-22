# P12-W16 资料树受管文件管理面与知识自动分类归档（upstream-doc-tools 原件适配）

- 来源仓库：`upstream-doc-tools`（`apps/desktop-upstream-doc-tools/upstream-doc-tools`）
- 原路径：`apps/desktop-upstream-doc-tools/upstream-doc-tools/src/knowledge/knowledge-store.ts`（`classify`@385、`uniqueManagedPath`@815、`classifyKnowledgeFile`@1341、`normalizeModelCategory`@960、`parseModelClassification`@941、`extractFirstJsonObject`@986、`DEFAULT_CLASSIFICATION_CATEGORIES`@151）
- 目标路径：`plugins/dsh-engine/workspace/material-classifier.js`
- 许可证：**PolyForm-Noncommercial-1.0.0**（非商业许可，全文见同目录 `LICENSE.txt`；按 #60 业主令直接使用，不得改标为 MIT）
- 必需声明（Required Notice）：
  - `Copyright (c) 2026 upstream-doc-tools Contributors`
  - `Portions derived from Kun (https://github.com/KunAgent/Kun), Copyright (c) 2026 xingyu`
- 改造说明：去掉 TS 类型标注与原 `ModelClient` 封装；13 类规则分类完整保留；新增持久化规划 JSON（`jobs/material-classify/<id>.json`，默认零移动）、`cache` 键纳入 `targetRoot`+`relPath`+`size`+`mtimeMs`+正文预览摘要、`uniqueManagedPath` 重名后缀 `-2`/`-3` 不覆盖、`applyPlan` 支持 `only` 选中执行、`onlyFailed` 仅重试失败与 `AbortSignal` 取消保已完成件；未达严格材料隔离时 `useModel` 明确不启动并回落规则分类。
- 对外商业使用、商业分发、SaaS/托管服务或集成进商业产品前须另获著作权人书面商业授权。

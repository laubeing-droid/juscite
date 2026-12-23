# 宿主适配说明（P12-W02，A0652）

随包 Mike 母本资产（`packs/` 子树）的方法正文保持**宿主中立**：不写任何具名宿主
命令（generate_docx 类工具名、section object / table field 实现细节、"according to
the host system"、CLI 围栏、codex/claude/chatgpt 具名命令）。构建期由
`packaging/scripts/workflow-schema/validate-workflow-assets.py` 用母本 6 条 regex
对 `packs/` 全树与母本对照树做中立性 lint。本说明是唯一允许出现具名宿主命令的
地方；**具名宿主命令不写进技能正文**——Juscite 的对应执行面如下，母本命令在
本机按本表映射执行，不为过 lint 删模板行为。

## 母本命令 → 本机真实执行面映射

| 母本假设的能力 | Juscite 本机真实执行面 | 位置 |
|---|---|---|
| 宿主执行一个技能方法回合（原 mike/codex 的 skill run） | `documentSkillExecute`（Pi 工具面；技能回合走现 Pi 真实模型回合，assets 运行面挂 `/api/juscite-skills/assets/run`） | `plugins/dsh-engine/docs/tools.js:1211` |
| 宿主按模板渲染文书（原「生成文档」类假设） | `template_render` 工具（docs 插件模型工具：拿模板 id 渲染，render_id 供导出） | `plugins/dsh-engine/docs/index.js:1677` |
| 宿主跑受管 Python（模板脚本/Office 自动化假设） | office-runtime 受管解释器，环境变量 `JUSCITE_OFFICE_PYTHON`（docs/template-staging、workspace/intake-document、viz 等执行面共用） | `plugins/dsh-engine/docs/template-staging.js` 等 |
| 宿主导出 DOCX/XLSX 成品 | `doc_export` 工具（render_id → Word 版下载） | `plugins/dsh-engine/docs/index.js`（工具注册同文件） |

## 边界

- 方法正文的指令、角色、模板、校验清单原样保留；只有「宿主怎么执行」这一层
  由上表承接。
- 技能导入时的 Mike 元数据校验（身份三同/semver/availability）见
  `plugins/dsh-engine/skills/index.js` 的 `validateMikeMetadata`；真源是
  `packaging/scripts/workflow-schema/workflow-metadata.schema.yaml`（插件运行时读
  同规则的 `plugins/dsh-engine/skills/upstream/enterprise-legal-workflows/workflow-schema/workflow-metadata.schema.yaml`）。
- 本说明不进运行时：运行时无 lint 请求、无额外门禁。

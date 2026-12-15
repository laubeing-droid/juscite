# 来源登记（contract-domain-general 方法资产追加）

- 新增文件：`references/case-ref-drafting.md`（合同起草三观四步法方法资产）。
- 来源仓库：`case-ref`（PolyForm-Noncommercial-1.0.0；克隆 `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/case-ref/20261206_克隆/case-board/`）。
- 原路径：`src-tauri/src/contract_draft/generate.rs`（plan / draft / revise 三 prompt 与 JSON 结构、`extract_json_object`）、`src-tauri/src/db/contract_drafts.rs`（草稿与版本元数据）、`src-tauri/src/db/contract_preferences.rs`（偏好元数据）。
- 改了什么：将原三 prompt 与版本/偏好元数据整理为本参考方法文档；原 Draft JSON 全空默认不再算完成、版本写入改沿现 docs canonical CAS；偏好按所选合同类型精确适用（不做 substring 模糊匹配）；正文不在此资产中，程序实现见 `plugins/dsh-engine/docs/drafting.js`。
- 未复制外部原件文件；本目录原有 `SKILL.md`/`skill.json` 仅追加方法入口链接节。许可边界按来源仓库 PolyForm-Noncommercial-1.0.0 记录，不改为宽许可。

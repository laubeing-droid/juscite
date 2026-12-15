# legal-sidecar 编辑器上下文封套来源（P13-W152）

- 来源仓库：Eysn0130/legal-sidecar（本地克隆 `legal-sidecar/20261206_克隆/legal-sidecar`；提交指引见 `plugins/dsh-engine/legal/upstream/legal-sidecar/SOURCE.md`：5990687918e7b017e40da00a2c258267bc41e7f5）。
- 许可：Apache-2.0（根 `LICENSE` 与 `plugins/dsh-engine/legal/upstream/legal-sidecar/LICENSE` 字节相同；本目录 `LICENSE.txt` 为其原样副本）。未标 MIT 或其他宽许可。
- 复制原件：
  - `contracts/editor-context-envelope.v1.schema.json` → `plugins/dsh-engine/docs/editor-context-envelope.v1.schema.json`（逐字节相同，未加文件头）。
  - `src/legal-sidecar/editor_bridge.py` 的 `validate_editor_context` / `validate_editor_write_target` 语义 → `plugins/dsh-engine/docs/editor-context.mjs`（适配为工作台封闭变体：删 Obsidian/Tolaria 专用图字段，改当前文书 ID/version + 显式意图 + 可选选区/预算，Unicode 码点计数限量，写区只返回逻辑动作；不放宽 no-case-data，不返回路径写权）。
- 来源登记另见 `plugins/dsh-engine/PROVENANCE.md` 的 `P13-W152` 节。

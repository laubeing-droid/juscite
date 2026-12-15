# response-schema response-model schemas (P03-W06 / A1285)

- 来源仓库：`response-schema`（20261206_克隆快照），根 `LICENSE.md` 为 GNU Affero General Public License v3.0（AGPL-3.0）；本目录 `LICENSE.txt` 为该许可全文原样复制。
- 来源文件（仅取合同语义，不移植 Elixir/Phoenix/Jido/ReqLLM/模型表/凭据）：
  - `lib/response-schema_doc/ai_agents/response_model/extraction.ex`（`Extraction.llm_schema/0`）
  - `lib/response-schema_doc/ai_agents/response_model/suggestions.ex`（`Suggestions.llm_schema/0`）
  - `lib/response-schema_doc/ai_agents/response_model/refinement.ex`（`Refinement.llm_schema/0`）
- 本地文件：`response-models.json` 为上述三段 Elixir map 的机械 JSON 转写：`{extraction:{…},suggestion:{…},refinement:{…}}`；字段名、required、additionalProperties:false、priority enum 与金额/日期字符串语义保持一致；无运行时 Elixir 代码复制。
- 许可保留：AGPL-3.0 全文见 `LICENSE.txt`；本目录与插件代码来源登记见 `plugins/dsh-engine/PROVENANCE.md` 的 P03-W06 节。对外发布前许可适用由业主核定。

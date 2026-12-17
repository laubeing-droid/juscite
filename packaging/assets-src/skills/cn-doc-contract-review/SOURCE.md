# SOURCE — cn-doc-contract-review 资产目录来源登记

## SKILL.md（P04-W10 复制后适配，2026-12-17）

- 来源仓库：`juscite-cn-doc-261205-v0.3.17`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/cn-doc/juscite-cn-doc-261205-v0.3.17`，只读）。
- 许可：**无许可文件（未授予复制权，NONE）**——原仓库根与被复制目录均无
  LICENSE/NOTICE/AUTHOR 原件可迁，故本目录不设 LICENSE.txt（无许可文本可复制），
  **不标任何宽许可**；对外发布前的授权掌握归业主（施工单第二节
  「来源许可与声明义务」：NONE＝照搬须自有授权或另获授权；业主 2026-12-08
  已定本包对 cn-doc 原件照搬）。
- 原文件：`source/{%USERPROFILE}/.legalclaw/skills/contract-review/SKILL.md`
  （195 行，2026-12-17 实读；开工时先整文件逐字节复制到本目录，再按施工单
  第三节点名的三类修改适配）。同目录 `scripts/format_contract.py` 仅作
  format_question/_extract_meta 字段映射参考（contract_type/party/party_name/
  purpose/render_value），其 XML writer 不取（施工单第二节明示）。
- 取材方式：业主 2026-12-08 定的取材方式——来源只有一家的，原件照搬；
  本资产来源唯一（cn-doc contract-review），照搬后适配。
- 改了什么（照施工单第三节第一行三类修改）：
  1. 工具名替换为现真实工具：`mcp__legalclaw__uploadFile`（S3 上传）→ `docx_read`
     （文书已在 docs 库，按 docID/revision 定位）；`mcp__contractReview__contractInfoExtract`/
     `contractReview` → 现 cases 合同智审流水线（立场/尺度随审查任务收口）；
     `AskUserQuestion` → docs 侧栏立场确认面板（一次问全）；`ShowCard` → docs 侧栏
     意见卡；阶段 4 的本地 Python 脚本（generate_clean_contract.py/
     generate_revised_contract.py 手写 XML）→ `docx_edit`（原生 w:ins/w:del 修订，
     expected_revision CAS）+ `docx_comments`（逐条批注，作者/时间显式）+
     P03 交付族服务端点（红线/清洁/意见书成套导出）；`contract_compare` 用于历史
     版次条款定位。私有 MCP 协议、request_id 脚本链、pip 安装话术整体不搬。
  2. 新增「首轮立场确认」节：按原 format_question/_extract_meta 字段映射列出
     partyId/role/purpose/type/风险尺度五项与文书 revision 一次问全；已有用户
     明确立场直接采用不重复问；角色与实际当事人分开，空/多候选保持待确认。
  3. 写明结果先保存同作业真实意见 JSON（按 docID/revision/jobID 存，不用
     basename 覆盖同名合同）并在 docs 侧栏展示，再按律师选项导出；意见 JSON
     非法不产出假成功；零意见结果如实交付。

本目录其余文件：本包新增 SOURCE.md 一件；无 scripts/（原方法阶段 2/4 的本地
脚本流程整体不搬，写入统一走现 docx_edit/docx_comments 与 P03 交付族）。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P04-W10」节。

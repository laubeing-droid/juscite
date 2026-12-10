# SOURCE — cn-doc-doc-writer 资产目录来源登记

## SKILL.md（P03-W50 新建，2026-12-11）

- 来源仓库：`juscite-cn-doc-261205-v0.3.17`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/cn-doc/juscite-cn-doc-261205-v0.3.17`，只读）。
- 许可：**无许可文件（未授予复制权，NONE）**——原仓库根与被复制目录均无
  LICENSE/NOTICE/AUTHOR 原件可迁（2026-12-11 实查：仓库根仅 00-交付说明.md、
  00-施工记录.md、FINDINGS-侦察报告.md、INVENTORY-哈希清单.tsv、carved、
  payload_decompressed.bin、pristine-tree-snapshot、source），故本目录不设
  LICENSE.txt（无许可文本可复制），**不标任何宽许可**；对外发布前的授权掌握
  归业主（施工单第二节「来源许可与声明义务」：NONE＝照搬须自有授权或另获授权）。
- 原文件：`source/{%USERPROFILE}/.legalclaw/skills/legalclawdocwritermcp/SKILL.md`
  （351 行，2026-12-11 实读）。
- 取材方式：综合优化（本包从 4 家取复制原件：element-templatesHybridSystem、docxcompose、
  juscite-cn-doc-261205-v0.3.17、juscite-doc-heuristics-261205-v0.3.24——按施工单第二节
  「综合优化成一套」办理，不逐家堆砌）。
- 改了什么（照施工单第三节第一行，复制后适配）：
  1. 原五件套方法完整保来源并改工具名——写入一律用现 `docx_edit`（原生修订）与
     `docx_read`；真下划线改写为 w:u 真格式经 `format{font:{underline:true}}` 落地；
  2. 删除原方法里与现仓不符的私有 MCP 工具调用：`generate_document_choice_question`
     / `select_document_template` / `generate_document_detail_question` 三工具、
     AskUserQuestion 弹窗协议、`ShowCard` 结果卡、S3 模板库、`unpack/pack` XML
     直改流程、`output/<名>_modify(N).docx` 保存规则、PowerShell/路径话术全部删除；
  3. 「标红（FF0000 run、不用修订痕迹）」改为**原生 Word 修订（w:ins/w:del）**——
     红字仅装饰不能当修订（记录卡 A0947 纠偏：原红字方案弱于现真实修订能力）；
  4. 「文末固定 AI 免责声明（幂等检查）」改为**不擅自加固定声明**（A0947：
     不自动在准备递交的律师文稿正文尾塞固定 AI 免责声明；编辑者/AI 辅助说明只在
     本机修改记录/用户选择的导出说明显示）；
  5. 版本链改为当前 docs revision/`docx_changes` 变更事件，不转 output 文件名主档；
     另存副本用当前原件链；
  6. 字数=实际工具输出不估算；统计成功不冒称法律内容已核；
  7. 保留原文的引号使用规范与「人机阻断/补问集中一次」语义（补问走会话内集中
     一次，不再有 AskUserQuestion 工具协议）。

本目录其余文件：本包新增 SOURCE.md 一件；无 scripts/（原方法阶段 2 的本地脚本
流程整体不搬，写入统一走现 docx 工具）。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P03-W50」节。

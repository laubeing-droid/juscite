# ms-word-addin intent classifier rules (P03-W06 / A1246)

- 来源仓库：`ms-word-addin`（20261206 克隆快照），根 `LICENSE` 为 Apache License 2.0；本目录 `LICENSE.txt` 为其全文原样复制，`NOTICE.txt` 原文复制。
- 来源文件：`src/features/assistant/intent.ts`（classifyIntent 六动作路由与英文词表：STRONG_EDIT/OBJECTY_EDIT/LEGAL_OBJECT/NAV_CUE/CLEAN_CUE/ACCEPT_CUE/COMMENT_CUE 与 vague 目标守卫）。
- 修改说明：在本仓 `plugins/dsh-engine/docs/client/docs-client.js` 内以纯函数 `intentChips(text)` 适配复写（不新建 `client/intent.js`，按 P03-W06 施工单与主审改口）；完整保留英文六动作（cleanCopy/accept/comment/navigate/edit/ask）判定顺序（cleanCopy 先于 accept；模糊 any/all issues/risks 保持 ask），并新增中文显式动词+对象/原文锚定薄词组（模糊风险提问保持 ask）；分类只返回可关闭建议 chips，未确认绝不执行。未复制原仓库任何界面/框架代码。
- 许可保留：Apache-2.0 原文与 NOTICE 见本目录；来源登记见 `plugins/dsh-engine/PROVENANCE.md` P03-W06 节。

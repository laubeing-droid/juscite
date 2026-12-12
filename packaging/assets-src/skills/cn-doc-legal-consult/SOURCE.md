# skills/cn-doc-legal-consult — 法律咨询检索编排方法（P05-W06 / A0938）来源登记

| 来源 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| juscite-cn-doc-261205-v0.3.17 的 legal_consult SKILL.md（原私有云端服务方法卡） | 无许可文件（未授予复制权） | **只引用文件**（方法结构引用，零文字复制） | 本目录 `SKILL.md`（全文自写） |

## 明细

- 原 cn-doc legal_consult 是闭源云端服务，无可用源码；编排方法文本以 A0938 记录卡
  （全体系重评-追加21项.json）为准：门控→三路并行→生成→卡片、top15/5 初始预算、
  时点语义。SKILL.md 按该记录卡全文写定，私有 tool 名全部替换为本产品现工具名
  （statute_check_document / statute_lookup / case_search / web_search / read_webpage /
  legal_consult）。
- 原 Skill 面向法考的客观题/主观题门控分支与云账号假设已弃（U0024 负向验收随本包
  核对：不造付款/会员/门控 LLM/Gate/Generate 服务端；无 law.cn-doc 账号仍可本地
  写/审/查已具来源；检索失败清楚保留而不空成功）。
- 本目录只有方法卡（文档），无代码；编排实现在 `plugins/dsh-engine/legal/research.js`
  （其来源登记见 plugins/dsh-engine/PROVENANCE.md 本包节）。

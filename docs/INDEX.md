# 文档导航

从你的任务出发选择阅读路线。当前产品为0.4.0；带版本或日期的历史报告保留当时结论，不作为当前操作指南。

## 先使用应用

1. [快速开始](quickstart.md)：取得完整分发件，打开应用并完成第一次本机任务。
2. [用户指南](user-guide.md)：查找八域入口、材料要求、保存、人工确认与恢复。
3. [验证范围](verification.md)：了解哪些结果已有证据，哪些仍受环境、授权或资源缺件限制。
4. [全量工单核验](issue-audit-20261206.md)：逐票查175张历史工单的状态、证据入口与本轮复验范围，另列新登记缺件。

## 理解和开发

- [架构](architecture.md)：界面、本机服务、Pi和业务插件如何协作，数据由谁拥有。
- [开发指南](development.md)：从源码编译、选择定向探针、扩展现有插件和准备发布。
- [运行契约](spec-shim-runtime.md)：进程、HTTP/SSE、回合与兼容合同；旧内核段落和勘误须按其日期阅读。
- [插件契约](module-contract-20261117.md)：宿主、工具、页面作用域和退出约定；设计背景与后续增补分节保留。
- [DSH钉版SOP](dsh-pin-sop.md)：兼容目标和追新程序；DSH兼容版本不是产品或Pi版本。
- [设计规范](design.md)：现行字体、色调、布局及交互设计的权威来源。

## 验证和维护

- [功能基线](feature-checklist.md)：58项功能与4条红线，保留原编号和历史裁定，不是当前全部业务模块目录。
- [缺陷与探针映射](defect-probe-map.md)：按问题定位回归入口；各轮记录有自己的时间与分母。
- [施工与组装手册](construction-playbook.md)：发布流程的既有约束；当前实际步骤以 [gate脚本](../tools/gate.ps1)为准，旧版“只换runtime”范围不适用于所有后续源码改动。
- [第三方声明](../packaging/THIRD-PARTY-NOTICES.md)：随包许可；[插件来源记录](../plugins/dsh-engine/PROVENANCE.md)说明插件的来源、净室边界和具名差异。

## 按业务查接口

| 主题 | 包级说明 |
|---|---|
| 材料、资料、访问保护、备份、智能录入与本机复核 | [workspace](../plugins/dsh-engine/workspace/README.md) |
| 案源、案件、咨询、非诉、当事人、邮件与快递 | [cases](../plugins/dsh-engine/cases/README.md) |
| 文书与批注、修订、抽取 | [docs](../plugins/dsh-engine/docs/README.md) |
| 计算、利率、费用与营收 | [calc](../plugins/dsh-engine/calc/README.md) |
| 期限、庭期与日历关联 | [schedule-links](../plugins/dsh-engine/schedule-links/README.md) |
| 待办与提醒 | [butler](../plugins/dsh-engine/butler/README.md) |
| 法源读面与政策参考、导出守卫 | [data-provider](../plugins/dsh-engine/data-provider/README.md)、[legal](../plugins/dsh-engine/legal/README.md) |
| 知识、技能与逐字引文核对 | [knowledge](../plugins/dsh-engine/knowledge/README.md)、[skills](../plugins/dsh-engine/skills/README.md)、[flow](../plugins/dsh-engine/flow/README.md) |
| 图件与专利 | [viz](../plugins/dsh-engine/viz/README.md)、[patent](../plugins/dsh-engine/patent/README.md) |

## 历史与研究依据

以下材料保留原路径和证据，不进入默认入门路线，也不把旧测试数字当作当前结果：

- [0.2.0档案](archive-0.2.0/)：当时的功能测试、缺陷、修复队列与迁移分析。
- [考古报告](archaeology/)：旧产品与早期装配的只读取证；附属提示词的权利限制继续保留。
- [早期审计](audit/)与[缺陷调查](bug-hunt/)：具名口径、原始契约和问题证据。
- [0.2.0两端契约表](contract-alignment-table.md)、[壳逆向记录](shell-reverse-log-20261117.md)：历史兼容依据，部分仍被探针引用。
- [0.3依赖](dependency-audit-0.3.0.md)、[许可](license-audit-0.3.0.md)、[安全](security-audit-0.3.0.md)审计：按报告版本阅读，不替代当前审计。
- [吸收底稿](absorption/)：按域保留做法、许可和归家裁决；不等于当前功能手册或可复制的模板库。
- [DSH UI参照档案](ui-assets-dsh/README.md)：兼容参照；主仓设计权威仍为 `design.md`。

## 文档维护约定

版本、依赖、配置字段和通道以当前机器清单及源码为准；专题页解释行为，README只作摘要。新增用户入口先更新对应指南，契约变化同步原规格及探针映射。移动被代码引用的文档前，先检查入链和解析合同。

`docs/internal/` 是被Git忽略的本地工作区，永不提交或推送；公开文档不依赖其中的链接、私有路径或内部材料。原始研究和历史报告不因本轮改写自动获得公开分发许可。

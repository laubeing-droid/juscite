# community · 第三方技能随包区（listing 登记视图）

> 批7-12（issue #30）落位：第三方 MIT 技能以 **community 形态**随包——
> listing 登记（`community-listing.json`）+ payload 原样随包（`payload/`）+
> LICENSE/NOTICE 随行。2026-10-31「改名上架」裁决同款形态，血脉第二次同一决策。
>
> 本目录**不是安装源**，也不建市场 UI/服务器（业主 2026-11-21 裁定）：
> payload 位于原生技能树内，经 M13 catalog 既有面（discover/search/load）
> 直接可载；用户侧补装走 `install_skill` 审批既有面——该面自批7-12 起执行
> **渠道声明契约**：安装源必须自带 `catalog.json` 渠道声明（channel 闭集
> public/controlled），无声明 = 拒装 fail-closed（同构跑路版 F94
> CATALOG_MARKER，runtime/src/tools/skill-catalog.ts `assertInstallChannelDeclaration`）。

## 一、本期清单（batch7-12-20261121）

| 项 | 值 |
|---|---|
| 组 | 期限·期间管家 |
| 源 | `SimbaCD/legal-period-manager-skills` @ `aed17eaff2ca81c9512a1ce2fcf145cfd44abc03`（2026-05-08） |
| 许可 | MIT（LICENSE 实读：Copyright (c) 2026 Simin；随行未改） |
| 件数 | 4（诉讼管家/劳动仲裁管家/执行管家/待办管家） |
| 载体 | `payload/legal-period-manager-skills/`（分发副本原样拷贝，六件 cmp 逐字节全同实测，SHA-256 对表 listing） |
| 机器可读 | `community-listing.json`（schema juscite-community-listing/1；两处不一致以 json 为准） |

## 二、MIT 传染面核对记录（2026-11-21，DoD 件）

1. **LICENSE 随包逐字保留**：`payload/legal-period-manager-skills/LICENSE` 与上游分发副本逐字节一致（cmp 全同）；MIT 硬义务仅为保留版权与许可声明于副本，随包保留 LICENSE 即满足。
2. **NOTICE.md 随行**：声明上游 pin（repo@commit）、许可、两项改动（`skill.md`→`SKILL.md` 改名、frontmatter 增补——2026-10-31 用户裁决「改名上架」）与衍生件逐版同步义务。
3. **正文零改动**：四件 SKILL.md 与分发副本字节一致，各带「Juscite 分发副本改动声明」注释行。
4. **无传染许可件**：MIT 为宽松许可，无 AGPL/GPL 式传染条款；本 listing/README 为我方登记物，不涉上游义务。
5. 结论：**随包分发合规**；后续若新增 community 件，逐件照本节四步核对并把记录写进 listing 条目 `mit_contagion_review`。

## 三、边界与诚实声明

- 期间数值=第三方口径，只登记条名不裁真伪；期间计算对拍/执行对口主仓
  legal-calc 九族十件过渡档（`runtime/src/modules/legal-calc.ts`），JC 完整档
  修订中挂起（2026-10-29 决策台账口径维持）。
- 本区零新架构：无第二注册面/装载器/审批路径（DSH 模块化铁律 3④）；
  登记只走文件，安装只走 install_skill 审批既有面。
- 后续新增 community 件 = 本 README 表加行 + listing 加条目 + 逐件 MIT 核对，
  不新增任何机制。

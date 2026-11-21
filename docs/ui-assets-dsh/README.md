# UI 资产包（juscite-dsh 冻结仓入册档案）

> 批7-11 · issue #29 · 2026-11-21 入册。
> **定位：DSH 兼容参照档案（L2 slots 施工参照），不是主仓设计权威。**
> 主仓令牌唯一正本 = [`../design.md`](../design.md)（v2，批4-01 收敛正本）；
> 本目录一切白名单/规范与 design.md 冲突时，以 design.md 为准
> （DSH 模块化铁律 3④：不立第二设计权威）。

## 来源

- 源仓：`juscite-dsh` 冻结仓（laubeing-droid/juscite-dsh，FROZEN 2026-11-12），
  本地检出 HEAD `ffe2c5f`（docs(freeze): 写清与 delta 的差距…），**只读捞回，检出未动**。
- 票面依据：issue #29（业主圈定 2026-11-21「捞」；salvage-dsh.md 旧研究漏项 ③——
  「UI 资产包整体未盘」）。
- 对照列（票面）：UI-STANDARD 的 R4-R28 圆角阶梯等 = DSH 侧成文规范，与 design.md v2
  令牌体系**互补非重复**（issue #4 评论 6 处不一致收敛的对照参照）。

## 目录布局（保持源仓相对结构）

```
ui-assets-dsh/
├── DESIGN.md                  # DSH 设计系统档案（google-design-md 格式）
├── docs/UI-STANDARD.md        # DSH 前端工程标准
├── docs/ui-mock/              # UI v2→v3→v4 演进视觉稿（cases/lawcard 各三版）+ tokens.css
├── tools/check-ui-standard.mjs# 标准机械检查器（含主仓 --design-md 对照模式，见下）
└── README.md                  # 本文（本仓新写：入册清单+来源注明）
```

## 入册清单（逐字节拷贝件 SHA-256 对表）

| 文件 | 行数 | SHA-256（前 16） | 拷贝口径 |
|---|---|---|---|
| DESIGN.md | 321 | `557e3d4e175a2d0a` | 逐字节（diff 全同实测） |
| docs/UI-STANDARD.md | 219 | `3f516c2a9c709130` | 逐字节（diff 全同实测） |
| docs/ui-mock/cases.html | 203 | `5ffdec7383a2adce` | 逐字节 |
| docs/ui-mock/cases-v3.html | 206 | `3ed31e5c9cd7921f` | 逐字节 |
| docs/ui-mock/cases-v4.html | 200 | `a16c20b6ac525e2f` | 逐字节 |
| docs/ui-mock/lawcard.html | 144 | `0bd28bef51d312e5` | 逐字节 |
| docs/ui-mock/lawcard-v3.html | 136 | `5915ca4c6165b780` | 逐字节 |
| docs/ui-mock/lawcard-v4.html | 127 | `824564c678a5cb2f` | 逐字节 |
| docs/ui-mock/tokens.css | 39 | `7219ea8c25adeb34` | 逐字节 |
| tools/check-ui-standard.mjs | 源 129 | 源 `bf81ccb32d87e3d4` | **具名适配两处**（见下） |

## check-ui-standard.mjs 主仓适配记账（除下两处外逐行同源）

1. **REPO 内联**：源件头部 `import { REPO } from './lib/engine-profile.mjs'` 摘除
   （`tools/lib/engine-profile.mjs` 不在本票捞回范围）；REPO 以源仓
   engine-profile.mjs:32 同一表达式内联。入册语境解析值落点：REPO=主仓 `docs/`
   （tools/ 深两层），故缺省 `--design-md` 正本=`docs/design.md`；RUNTIME 缺省=
   `juscite/juscite-runtime`（主仓不存在→exit 2，与源语义等效）。
2. **追加 `--design-md` 对照模式**（票面 DoD：机检器在主仓可跑，对 design.md 产出
   对照报告）：本机检器白名单常量（源件 :22-26）vs design.md v2 YAML
   `typography`/`radius-ladder` 段确定性正则对照，输出共有/DSH 独有/主仓独有三栏。
   原 5 包检查主流程（含无参时引擎 fork 缺失 exit 2 的源语义）一行未动。

## 在主仓跑（DoD1 验收口径）

```bash
# 对照报告（缺省正本 docs/design.md；也可显式传路径）
node docs/ui-assets-dsh/tools/check-ui-standard.mjs --design-md
node docs/ui-assets-dsh/tools/check-ui-standard.mjs --design-md docs/design.md

# 源语义复核（主仓无 DSH 引擎 fork → 如实 exit 2）
node docs/ui-assets-dsh/tools/check-ui-standard.mjs
```

对照报告为信息产出（非 PASS/FAIL 闸）。批7-11 实测数字（hermes node22，exit 0，
两轮复跑全同）：圆角共有 {6,8,10,12,14,16,22} / DSH 独有 {999=胶囊} / 主仓独有
{4,18,20,24,28}；字号共有 {14,15,25} / DSH 独有 {11,12,12.5,13,13.5,19,20,21}（主仓
14px 地板下 ≤13.5px 不生效）/ 主仓独有 {16,17,18,22,28,30}；字重共有 {400,600} /
DSH 独有 {500} / 主仓独有 {700}。

## 不在捞回范围（具名，防误捞）

- `docs/UI-REVAMP.md`、`docs/REGRESSION.md`——UI-STANDARD.md 正文引用之，入册后为
  **断链**（历史记录性质，参照语义不受影响）；
- `tools/` 其余（probe-ui-visual.mjs、probe-*-ui.mjs、render-ui-mocks.mjs、
  serve-engine.mjs、run-*.ps1、lib/）与 `shots/` 57 张（salvage §6.5 判回归证据不搬）；
- `app/`、`packaging/`、`docs/patches/`（DSH 运行时面，非本票 UI 资产包）。

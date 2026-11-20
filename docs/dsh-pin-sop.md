# DSH 钉版 SOP（批5-01，issue #8 动作 4；A-12 消账）

> 立据：docs/internal/ROUTE-AND-RISKS-20261120.md A-12「DSH preview 破坏性变更
> （14 天 2416 提交漂移）→ fork 钉版 rc.1；主仓兼容目标未钉 → 钉版
> SOP+engines.dsh 校验」+ improvement-log.md 业主三预防结论「破坏性更新=SOP
> 定稿（钉 tag+压缩单补丁+40 探针）」。本文件=写死的作业程序，追新时照做。

## 1. 钉版三原则（写死，不逐次重议）

1. **只跟正式 release tag，绝不跟 master HEAD**。deepseek-harness 上游
   master 高频漂移（实测 14 天 2416 提交），preview 分支与 master 一律不作为
   追新基线；候选基线必须是上游 git tag（`git tag -l 'dsh-v*'` 中无 `-rc`
   后缀的正式 release；prerelease tag 仅当为**既成基线**时作为起点保留——
   现状基线 `fcc0ad46` = `dsh-v0.2.2-rc.1` 后 master HEAD，属既成事实）。
2. **追新必须全链重放验证**：见 juscite-dsh 仓 docs/patches/README.md
   「重放」节——规范化补丁（tools/normalize-engine-patches.mjs，去 UTF-8 BOM
   +CRLF）→ `git am` 逐段干净应用 → 全部探针绿（40 探针口径，见
   juscite-dsh REGRESSION.md）后才允许换基线；任何一段冲突=停，人工解
   patch，不自动放行。
3. **压缩单补丁归档随追新出**：每次基线变更，同步产出 `git diff <旧基线>
   <新基线后最终树>` 的压缩单补丁（单一 patch 文件承载 fork 全部增量），
   归档于 juscite-dsh docs/patches/ 单补丁区 + engine fork 本地 commit 记账，
   保证「一个 patch 回到终态」的快速重建通道（26 段全链重放=审计通道，
   单补丁=恢复通道，双通道并存）。

## 2. 主仓兼容目标（engines.dsh 校验钉定值）

- **钉定值 = `0.2.2-rc.1`**：常量 `DSH_RUNTIME_PIN`
  （runtime/src/host/dsh/compat.ts，来源注记在件内头注——juscite-engine
  fork 基线 fcc0ad46 = dsh-v0.2.2-rc.1 后 master HEAD，ISSUES-LEDGER
  2026-11-19 关键事实行）。
- **校验接入点**：`readBundleManifest()`
  （runtime/src/host/dsh/manifest.ts）——插件装载前按钉定值判定其
  `engines.dsh`（声明在位即独断）或 `@deepseek-ai/dsh(-*)` peer 范围
  （engines 缺省时兜底）；判定骨架=DSH 生态现成件
  packages/boot/app-boot/src/plugin-compatibility.ts 逻辑转写（engines.dsh
  优先/预发布参与匹配/workspace peer 语义/空范围=无效不满足/清单格式错误
  具名拒），unmet → `bridge_bad_manifest` 具名拒（**豁免面具名不搬**——
  主仓宿主无 profile 体系，unmet 恒拒 fail-closed；DSH plugin-manager 的
  compatibility.json+acceptRisk 批准面未来需要时另行开票）。
- **生态兼容实证**：dsh-context@0.86.0 真包 `engines.dsh =
  ">=0.2.0-rc.2 || >=0.2.1-rc.2 || >=0.2.2-rc.1"`（真包解剖原件
  docs/internal/tmp-dsh-context-inspect/package/package.json）——钉定值满足
  生态 range；主仓 fixture（dsh-ui-five-slots/dsh-ask-user）无 engines/peer
  声明=无约束通过。
- **追新时改钉定值**：唯一改动点=compat.ts `DSH_RUNTIME_PIN` 常量（+
  本节文字同步），探针 probe-b5a-legal-integration D 段与
  probe-b2-dsh-plugin-host 回归全绿后随批入账。

## 3. 追新作业程序（SOP 步序）

1. **定靶**：上游正式 release tag 清单 → 业主逐项拍板目标 tag（新功能
   准入闸：先对照后动工，对照结论进票面落点列）。
2. **重放**：按 juscite-dsh docs/patches/README.md 重放节在新基线上
   `git am` 全部补丁段（规范化后），26 段全链干净应用+全探针绿。
3. **解冲突**：任何段冲突=人工解 patch（改动面具名留档），解完重跑全链。
4. **归档**：新基线压缩单补丁+更新 juscite-dsh docs/patches/README.md
   补丁表+engine fork 本地 commit 记账（不 push 外部仓，未经业主明示授权）。
5. **主仓对表**：compat.ts 钉定值更新→主仓 DSH 兼容面探针
   （probe-b2-dsh-plugin-host/probe-b4-ui-slots/probe-b5a）全绿→
   issue 回报门禁数字，业主确认后 commit 入 master（开工令口径）。
6. **红线**：全程不 push engine/dsh 外部仓；KEY 纪律；测试合成材料；
   「暂存树 gitignored 不入 commit」纪律照旧。

## 4. 本批（批5-01）执行记录

- engines.dsh 校验接入：compat.ts（新）+manifest.ts readBundleManifest
  接入+runtime package.json semver@7.8.6 显式声明（判定依赖，原为传递
  依赖在位）。
- 追新资产固化（同票动作）：26 段全链重放验证+压缩单补丁归档在
  juscite-engine fork 侧本地执行（票面明列例外），结果见 issue #8 回报。

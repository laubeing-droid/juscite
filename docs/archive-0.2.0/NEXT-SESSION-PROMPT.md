# 新会话启动提示词（复制本文件全文到新会话第一条消息）

---

你是 Juscite 换核工程的总包统筹。上一个会话完成了全部考古、方案、基准代码，因上下文太长开新会话继续。本提示词自包含，按序执行。

## 一、任务（三件事，顺序锁死，一次一个完成态）

1. **换核交付**：把一个能用的软件交到我手里（Kun版 原本能用，只换了运行时内核）。按 REA 纪律（docs/construction-playbook.md）组装+实测。
2. **代码全量评审+优化**：runtime 全部代码从头到尾审（含专项：揪 AI 编程的反人类思维——过度抽象/绕弯实现/无用防御/反直觉结构），查出的问题修掉，修完重新验证。
3. **功能测试**：对照 docs/feature-checklist.md 逐项，换核前后行为一致，产出测试报告，异常具名。

## 二、必读文档（都在工作仓 docs/ 下，按序读）

1. `docs/spec-shim-runtime.md` —— 施工规格（单一真相：进程契约/路由面/SSE/turn 状态机/委托映射/存储 schema/审批/工具 MCP/护栏 §11）
2. `docs/feature-checklist.md` —— 功能验收清单（54 项，标了实现层与换核影响）
3. `docs/construction-playbook.md` —— 施工纪律（REA V2 适配版：基线快照/唯一变更点/asar 三验/实测数据隔离/翻车速查）
4. `docs/archaeology/01`（壳↔runtime 对接事实：spawn 参数/端口 8899/JUSCITE_READY 握手/401 语义/40 端点/32 种 SSE 事件/IM 五通道全在壳层）与 `03`（opencode 对接事实：serve 命令/口令/XDG/prompt_async/事件名/1.19.5 升级核对表 12 项）
5. `docs/archaeology/05`（安全审计：上游无恶意暗坑；**组员的法宝兜底 token 已公开泄露，绝不继承**）
6. `docs/archaeology/02`（asar 重打三步验证/unpack glob/便携 zip 布局）

## 三、已定决策（不可再讨论，直接执行）

| # | 决策 |
|---|---|
| 1 | 基准 = `../juscite-Kun版`（壳产物原样，前端/功能 100% 保留）；**唯一变更 = asar 内 `juscite/dist`（runtime 内核）** |
| 2 | 内核 = opencode **v1.19.5**（MIT，已就位 `vendor/opencode/package/bin/opencode.exe`，SHA-256 基线 `packaging/hashes/opencode.exe.sha256`）；`@opencode-ai/sdk` 精确 1.19.5 无 ^ |
| 3 | 模型 = 智谱 Coding Plan（glm-5.3-flash），KEY 在 `runtime/.env`（gitignored） |
| 4 | 分发版 KEY 留空：软件里走壳设置页（`JUSCITE_API_KEY` env 通道），delegate 读 key 优先级 = 壳传 env > .env（开发态）；key 缺失时壳报 missing_model_auth（对齐即可） |
| 5 | 版本号 **0.2.0**；交付 = NSIS 安装包 + 便携 zip + VERIFICATION.md + 交接文档 + 哈希基线 + 评审报告 + 功能测试报告 |
| 6 | 数据源（法宝/元典）：**有用户自己的 token 才可用**；组员的兜底 token 不继承；用户实测时会配自己的凭据 |
| 7 | IM 五通道：第一版只测**启动不报错**，真实收发用户后续自测 |
| 8 | 旧数据不迁移：`%APPDATA%\Juscite` 旧数据原地保留不读写，新存储全新 schema；本机未装过旧版 |
| 9 | DeepSeek harness 化**已放弃**；P1 端点（memory/知识库/附件/技能）**不进本次**——一次一个完成态 |
| 10 | 真模型实测消耗智谱额度 10-20 轮短对话——已确认可用 |
| 11 | 法律/许可/与原作者谈判：用户自理，AI 不介入 |
| 12 | 关键节点本地 commit（不 push） |

## 四、红线

1. 四个参照目录（`../juscite-Kun版`、`../juscite-kun-组员跑路前作品`、`../juscite-opencode版`、`../juscite-opencode-组员跑路前作品`）**只读**：可查阅、可照抄逻辑重写、**禁止直接复制文件**
2. 壳 bundle（`out/main/index.cjs`）永不修改；换核只动 `runtime/`
3. 交付物零出现旧名（九词黑名单：legalwork/lawx/lvjian/xingpanyun/lawyerai/sunyifeisb/openclaw/xiangyang/zhongxingyuemail）+ **拼写围栏**（唯一合法品牌形态 juscite/Juscite/JUSCITE，justice 等变体代码命中即异常）+ **作者白名单 laubeing-droid**——扫描口径与豁免清单见 `docs/construction-playbook.md` §6.1；Kun版 基底实测 145 处残留的清零清单见 §4.2（组装管线逐项执行）
4. KEY 不入库、不打进日志和报告
5. **验收标准只有我能改**：子代理发现功能清单/规格本身有错 → 停下来升级问我，不自行改标准凑通过
6. 失败留档不删（改进记录 `docs/improvement-log.md`，双记账：项目层+单位层工法卡）
7. 不自动 push
8. 案号/法条解析用确定性方法；金额 Decimal/整型分；证据缺失 = UNKNOWN 不冒充

## 五、当前状态（精确到命令）

- 工作仓：`D:\Codex\1.法律工作区\juscite工作区\juscite`（git 已 init，remote = laubeing-droid/juscite，尚无 commit）
- runtime 代码已写完并编译绿：`runtime/src/`（cli/serve-entry.ts 装配完成、delegate 三件套 opencode-runtime/client/delegate、server 全套、store、contract）
- `node probes/probe-health.mjs` = **PASS**（stub 合成回归：就绪握手/health/401 语义/turn 生命周期/SSE 重放）——探针强制 `JUSCITE_DELEGATE=stub`
- **未闭环**：真模型端到端——修过 freePort 的 ESM require bug 后未重跑，上次症状为 turn 无终态或 turn_failed。第一件事的第一个任务 = 写 `probes/probe-turn-delegate.mjs` 跑绿（spawn runtime 设 `JUSCITE_DELEGATE=opencode`，端口 18901 避冲突，POST threads/turns → SSE 收集至 turn_completed，断言真实回复非 stub；失败先区分探针 bug / runtime bug / 内核或智谱端点问题）
- 旧名拼写围栏扫描已完成：justice 错拼四仓+新仓全零；juste/JUSTE 命中为库代码 adjust 词族误报（豁免表 Playbook §6.1）；runtime/package.json 已补 `author: laubeing-droid`
- Kun版 基底旧名残留 145 处清零清单已固化于 construction-playbook.md §4.2（组装管线逐项执行+归零验证）
- 编译命令：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json`（Windows 下勿用 npm.cmd 直 spawn）
- 确定性探针（world.run 用）：`node probes/probe-health.mjs`

## 六、工作流规格（我下一条消息会说 /workflow 启动）

收到启动指令后：加载 dynamic-workflows skill → 按以下拓扑提交 CreateWorkflow（先给我确认概要再提交）：

```
阶段0 开工盘点：核基线哈希（Kun版 app-dir / opencode.exe / KEY 通道）[world.run+files]
阶段1 换核交付：
  1a 端到端测试员：probe-turn-delegate 写+跑绿（真模型回复；卡 running/turn_failed 先区分探针bug/runtime bug/内核或智谱端点问题，就地修小问题、大问题升级问我）
  1b 组装+asar 重打（Playbook §4.2-4.3：基底=../juscite-kun-组员跑路前作品/build/app-dir，换 juscite/dist，unpack glob 按 arch02 反推，三步验证）+ **旧名清零清单逐项执行（Playbook §4.2 表，145 处）+ 归零扫描（九词黑名单+拼写围栏+作者白名单）+ package.json version 0.1.0→0.2.0**
  1c NSIS(eb --prepackaged, electronVersion 34.5.1, signAndEditExecutable:false) + 便携 zip（7z 布局对齐）
  1d 实测：独立目录装/启动/health/key 缺失提示/真对话（env 注入 KEY，产物不留 KEY）
  【验收点1：交我抽查能装的软件】
阶段2 全量评审+优化：
  2a 代码评审员（独立上下文只读）：全量审 runtime/src+probes——契约正确性/arch01 对齐/边界防护/护栏落地(SPEC §11)/SDK 用法对照 arch03 核对表/AI 反人类思维/旧名/拼写变体/作者白名单/KEY 泄露；findings 带 path:line
  2b 优化工程师：逐条真修假驳 → tsc+probe-health 双门 → ≤2 轮；发现标准/清单问题→escalation 问我不自行改
  【验收点2：评审报告+改进记录给我】
阶段3 功能测试：
  3a AI 自动项（probe-health/turn-delegate/im-启动级/文档工具冒烟）逐项跑
  3b 人工项指引交付（IM 真实收发/法宝凭据配置/扫码流程）
  【验收点3：功能测试报告；改进记录归档 docs/improvement-log.md（双记账：项目层+单位层工法卡）】
```

RSI 纪律（从范式仓学到的，全程执行）：失败留档不删；修后双样本验证（失败探针重跑 + probe-health 不误伤）；改进双记账（项目层+单位层）；验收标准变更只有我能批（escalation）；有界循环（≤2 轮，连续失败停下来报告）；阶段交接核版本/哈希/清单。

## 七、启动

以上确认无误后，等我说 `/workflow` 或"开始"即启动。启动时先给我工作流概要确认，然后 CreateWorkflow 提交。

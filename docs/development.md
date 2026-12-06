# 开发与验证

本页面向源码贡献者和维护者，说明依赖、编译、扩展及验证入口。普通用户从[快速开始](quickstart.md)进入，开发命令不是安装包使用步骤。

## 准备源码环境

仓库没有根npm工程，依赖分别属于 `runtime/` 与 `shell-source/`。从仓根执行以下Windows命令，使用各自锁文件：

```powershell
npm.cmd --prefix runtime ci
npm.cmd --prefix shell-source ci
```

以 [stack-lock](../tools/stack-lock.json)核对执行器和原生件：交付使用Electron45.5.0与私有Node26.13.1，Pi固定1.7.0。包的 `engines` 是声明的最低条件，不代表任意旧Node都已通过全部依赖及本机复核验证。不要为迁就本机工具链擅自rebuild或替换交付原生闭包。

资源获取沿项目批准的代理与来源。构建可能下载锁定的公开Node、字体及其他资源，缺输入时应具名停止。独立引擎、模型和商业凭据有各自许可，本机缓存存在不代表可随包再分发。

## 先编译受影响的层

```powershell
npm.cmd --prefix runtime run typecheck
npm.cmd --prefix runtime run build
npm.cmd --prefix shell-source run typecheck
```

删除或更名源码后，旧 `runtime/dist` 可能仍留下已退役的JS；TypeScript编译不会自动清掉它们。发行构建使用干净输出，原FULL检查会比对当前源码新构建、装配树和ZIP的文件集及字节。保留同一候选的源码表示和产物，避免拼接不同工作树的编译缓存。

需要重出桌面源码产物时，使用现有门禁的选择步骤：

```powershell
pwsh -NoProfile -File tools/gate.ps1 -Steps shellbuild,renderer
```

该命令编译main/preload及renderer，不自动完成发行件。renderer构建执行字体stage钩子；部分构建不能替代运行时镜像、私有Node、Office依赖、法源和插件资源装配。`npm start`也不自动补齐这些资源，半成品启动失败不能直接记成业务回归。

完整桌面调试和候选启动应使用已装配应用根。资源解析见[主进程](../shell-source/src/main/index.ts)，启动合同见[架构](architecture.md#启动与连接)。独立CLI与桌面鉴权不同，不把桌面的 `--insecure` 复制为对外服务方案。

## 选择有意义的验证

先跑与变更直接相关的编译、单元或插件探针；只有新变化、失败或未解决疑点才扩大范围。材料、账号、Key和邮箱服务均用合成或隔离条件，不沿用生产配置。

例如，已编译runtime且依赖就绪后，可运行现有计算工具面及内核边界探针：

```powershell
node probes/probe-113-calc-toolface.mjs
node probes/check-import-boundary.mjs
```

前提、隔离根和断言以探针源码为准。共享 [rig](../probes/rig.mjs)与[正常EXE底座](../probes/candidate-product-rig.mjs)提供已有机制；不能用fake window或source组件测试冒充实际Electron/preload链。

| 修改面 | 优先核对 |
|---|---|
| HTTP/SSE、回合、Pi | 原合同、事件消费者、取消与重开；真实SDK加本机合成provider |
| 业务插件 | 原存储、revision/CAS、跨案隔离、取消、空态和错误；保留原断言 |
| renderer/preload | 实际通道参数与正常UI动作；窗口测试使用真实原生尺寸 |
| 打包、依赖、资源 | 对应stage、许可、ABI及候选身份，再验同包正常入口 |
| 文档 | 相对链接、源码依据、机器引用、历史与当前分界 |

首次失败与修复复跑各自保留。多套或多轮结果不直接相加；记录独立分母、覆盖范围、未到达项、正常退出和自有进程残留。原基线为[58功能加4红线](feature-checklist.md)，问题入口见[缺陷探针映射](defect-probe-map.md)。

## 在现有拥有者内扩展

业务优先进入现有P包，R层承接原有平台合同和共享能力，不另建业务runtime。插件清单为 [plugins.json](../plugins/dsh-engine/plugins.json)，页面经现有slot进入八域应用抽屉。

复用案件、Butler任务、费用、期限和法源的真实接口，保留原实体ID及幂等来源键，不复制账表。本机跨域请求只带当前准入所需cookie并禁重定向，外部源不能接收本机cookie。新增共享合同、通道、备份路径或资源时，先明确拥有者和接线面。

应用资源显式使用application作用域，默认effect属于会话。失败apply完整回滚，退出等待自有工作结束。详见[插件契约](module-contract-20261117.md)、[宿主](../runtime/src/host/dsh/host.ts)与[客户端生命周期](../shell-source/src/renderer/src/slots/plugin-client-boot.ts)。

外部产品、历史工程和参考材料只读研究，净室重写必要实现，禁止直接复制文件；不得把未知许可的代码、模板或提示词带入新功能。Pi为当前唯一对话内核，旧内核生产依赖保持退役；设计字体和色调沿[现行规范](design.md)，品牌资产沿既有批准来源，不自行替换。

## 发布与推送

[gate.ps1](../tools/gate.ps1)是装配步骤的可执行来源，`-ListSteps`可读取顺序。全链会改变组装输出、分发件及相关锚，只在明确发布任务中执行，并保留实际输入、分段合成逻辑和最终身份。单独跑完某一步不等于完整17步或正常入口通过。

[verify.ps1](../tools/verify.ps1)的普通核验与重算有不同作用，禁止直接或间接运行 `-TestRun`。安装升级只在配置、业务数据、凭据和进程均隔离的独立环境验证；生产账户不用于合成装机试验，也不按进程名批量终止程序。

提交前检查diff、文档入链、许可和敏感信息。`docs/internal/`、本机日志和缓存不得提交，只提交任务所属文件。push必须有明确授权，按单提交fast-forward推送 `origin/master`，不得自动推送、强推或替用户改仓库可见性。

本页所列命令没有因文档编写而重新执行。当前证据与本轮候选待验证范围见[验证范围](verification.md)；历史发布依据保留在[施工手册](construction-playbook.md)，旧范围按版本阅读。

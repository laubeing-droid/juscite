# 架构与数据归属

本页面向开发者和维护者，说明正常桌面请求经过哪些组件，以及状态由谁保存。

## 一次操作如何流转

用户在Electron界面发起动作，preload将允许的调用交给主进程，再转给私有Node运行的HTTP/SSE服务。模型回合使用同一Pi内核，业务操作由已挂载插件执行，结果回到原页面。知识库、文档和本机复核可有受管理的工作进程，它们不构成另一个对话内核。

```text
用户操作 → renderer → preload → Electron主进程
  → 私有Node中的HTTP/SSE服务
      → Pi模型回合、工具与审批
      → 现有平台能力、DSH业务插件、各自数据和受管理工作进程
  → 原页面中的结果、流式事件和具名错误
```

| 层 | 职责 | 实现入口 |
|---|---|---|
| 桌面与界面（S） | 窗口、受限IPC、凭据、设置、runtime监督及页面组合 | [shell-source](../shell-source/README.md)、[通道表](../shell-source/src/shared/channels.ts) |
| 本机服务（R） | HTTP/SSE、回合、事件与存储合同、Pi委托、宿主及既有共享能力 | [服务入口](../runtime/src/cli/serve-entry.ts)、[HTTP分派](../runtime/src/server/http-server.ts) |
| 业务插件（P） | 案件、费用、文书、期限、提醒、资料和复核等业务状态 | [插件清单](../plugins/dsh-engine/plugins.json)、[来源记录](../plugins/dsh-engine/PROVENANCE.md) |

界面不直接查询业务SQLite，不另外保存案件、费用或待办账。插件通过既有同源读面协作；R层已有法源和年度日历等能力继续由原拥有者承接，不因页面分类再建一套库。

## 启动与连接

打包态由私有Node26启动，优先入口为 `juscite/boot/serve-entry.js`，再兼容原编译树的 `juscite/dist/cli/serve-entry.js` 和 `serve.js`。boot由原编译模块的可达闭包生成，保留资源逻辑路径，原编译树仍保留。

主进程只接受当前自有子进程的 `JUSCITE_READY`，再向其端口检查health并完成启动确认。首选端口尝试与单次回退共用10秒预算，只有明确的 `EADDRINUSE` 才会尝试一次系统分配端口；单次health请求2秒。后台插件目录和页面接入有自己的生命周期，READY不表示全部页面已可用。

正常桌面显式传入 `--insecure`，不靠全局Bearer代表用户。服务仍限制本机Host等边界；受保护业务由P层访问拥有者校验当前cookie，敏感操作另查提权。主进程保管桌面会话，回环只透传当前请求所需cookie，不从全局环境取用户cookie。

独立CLI默认不同：未显式 `--insecure` 时要求Bearer，未配置固定token则使用不打印的临时进程token。两种模式不能混为一谈，也不能用内部Bearer绕过业务保护。依据：[监督器](../shell-source/src/main/runtime-client.ts)、[CLI参数](../runtime/src/cli/serve-entry.ts)、[访问保护](../plugins/dsh-engine/workspace/access.js)。

## 业务拥有者

当前清单有13个自有插件包，八域是用户入口分类，与进程或数据库数量不同。

| 数据或能力 | 主要拥有者 | 跨域使用 |
|---|---|---|
| 案源、案件、咨询、当事人、邮件、快递 | cases | 按稳定实体ID读取和关联，不复制原账 |
| 费用、营收、计算记录 | calc | 来源幂等入账，代理费与标的额分开 |
| 期限、庭期、日历 | schedule-links | 案件页只读关联，不把法定期限复制成节点日期 |
| 待办、派生任务、通知状态 | butler | 唯一来源键，已读与业务状态分开 |
| 文书、批注、修订、导出 | docs | 资料消费与跨域导出复用原链 |
| 资料、访问、材料编排、备份、复核连接 | workspace及相应原生拥有者 | 经当前登录、提权及公开合同操作 |
| 知识、技能、专利、图件、标准读面 | 对应现有包 | 使用原接口和宿主，不增加平行runtime |

具体表、配置优先级和备份路径由[包级参考](INDEX.md#按业务查接口)负责，本页不另维护字段清单。

## 生命周期、存储与退出

客户端应用资源使用application作用域，跨聊天保留；默认effect和会话资源随会话清理。失败apply逆序回滚已注册资源。后端退出先拒绝新工作，中止或等待自有进程，再关闭存储，不能依赖杀同名进程清理。

主进程设置、访问凭据和业务数据有不同归属。业务写入使用所属实体revision/CAS和事务，旧整库snapshot/meta没有迁成全局第二套存储。统一备份调用各拥有者的一致性能力，恢复经过预览、验证和重登。模型和独立复核vault不因关联引擎包而自动读入或并入备份。

实现：[客户端启动](../shell-source/src/renderer/src/slots/plugin-client-boot.ts)、[宿主](../runtime/src/host/dsh/host.ts)、[数据根](../shell-source/src/main/data-root.ts)、[备份](../plugins/dsh-engine/workspace/backup.js)。

## 模型、出站与本机复核

Pi是唯一对话执行内核，提供方配置不增加第二个代理runtime。MCP使用现有SDK传输和工具目录，业务工具沿原审批及访问合同执行。

M21控制已接线的应用出站，数字本机回环按本机用途允许，传输拒绝重定向绕过。原生邮件等非fetch路径也需检查许可。该机制不覆盖整个操作系统，物理断网须另验。

复核连接使用批准的随包组件和私有Node。选择用户合法引擎包时，原生拥有者建立独立连接位置，不复制权重或读取原vault；P层调用公开CLI/review服务。文字与视觉状态分开，未签不能领取。规则记忆、当前纠正和真人签署是不同操作。

## 版本的四种含义

| 对象 | 当前值 | 权威来源 |
|---|---|---|
| 产品/桌面分发 | 0.4.0 | [stack-lock](../tools/stack-lock.json)、[桌面包](../shell-source/package.json) |
| runtime包 | 0.1.0 | [runtime包](../runtime/package.json)，不代表产品回退至0.1 |
| Pi两个直接依赖 | 1.7.0 | [runtime包](../runtime/package.json)与锁文件 |
| DSH兼容目标 | 0.2.2-rc.1 | [compat](../runtime/src/host/dsh/compat.ts)，不是对话内核版本 |

执行器锁为Electron45.5.0及其Node24.22.3，业务子进程使用私有Node26.13.1。升级遵循机器锁与定向验证，不用系统Node替换随包执行器。

继续阅读：[开发指南](development.md)说明修改和验证，[运行规格](spec-shim-runtime.md)保留精确合同及历史勘误，[验证范围](verification.md)限定当前证据。

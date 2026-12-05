# Juscite 桌面壳

本目录包含当前 Electron 主进程、preload 和 renderer 源码。面向维护桌面交互、原生能力与运行时监督的开发者；产品任务入口见[用户指南](../docs/user-guide.md)。

## 当前职责

主进程管理窗口、原生文件框、打印/通知、凭据桥、数据根和运行时生命周期；preload 提供渲染层可调用的类型化能力；renderer 提供工作台、设置、对话与插件客户端承接。业务库及计算由现有插件 owner 保持。

```text
src/main/       原生能力、配置 owner、监督与 IPC
src/preload/    window.dsGui 桥
src/shared/     通道与共享类型
src/renderer/  当前可构建的工作台与页面
```

renderer 已由源码构建，旧 vendored renderer 不再是当前生产入口。通道数量读取 [channels.ts](src/shared/channels.ts)及编译台账，不沿用历史112 invoke的手写副本。

## 环境与构建

版本与执行器由[栈锁](../tools/stack-lock.json)及本目录[package.json](package.json)确定。依赖安装使用已批准网络与锁文件；第一次完整分发还需要发布维护列出的工具与资产。

```powershell
npm ci
npm run typecheck
npm run build
npm run build:renderer
```

`build` 构建 main/preload/shared；`build:renderer` 构建界面并按既有脚本处理字体资源。完整组装由[发布维护](../docs/construction-playbook.md)统一执行，单独构建壳不等于已经得到完整成品。

完成上述构建及资源装配后，用 `npm start` 启动桌面。运行前使用合成隔离配置和数据根，避免落入默认生产目录；具体入口与验证方式见[开发指南](../docs/development.md)。`npm run dev` 会先清空输出并仅重建 main/preload/shared，不自动重建 renderer，不能代替完整构建。

## 修改边界

- 客户新业务扩展既有 P 插件；壳承接有理由的原生能力、配置和界面编排。
- 原生私有配置、凭据和生命周期由对应 owner 管理，渲染层通过 preload 访问。
- 渲染层不直接查 SQLite，不建立第二份案件、任务或设置账。
- 通道新增、改名、删除同步共享类型、IPC 绑定和现有契约检查。
- 访问保护、M21、引擎就绪和模型可用是不同状态，界面须分别表达。

运行时启动优先私有 Node 的 boot CLI，使用原有总预算与 READY/health 接线。桌面传输的 insecure 条件不代表业务访问保护消失，准确边界见[运行契约](../docs/spec-shim-runtime.md)。

## 台账与回归

先构建相应产物，再运行现有台账工具；写入命令须明确指定目标。不要拿历史逆向日志的旧计数覆盖当前声明。

```powershell
npm run ledger
```

受影响页面/原生能力先跑定向检查，再按[验证说明](../docs/verification.md)区分源码、协议、正常 EXE 和独立安装证据。禁止执行已退役的 `verify.ps1 -TestRun`，不按进程名清理用户桌面。

设计遵循[design.md](../docs/design.md)；总体依赖关系见[架构](../docs/architecture.md)，提交和成品步骤见[发布维护](../docs/construction-playbook.md)。

# Juscite 壳：可编译工程（B0-R1a 重建）

> 从 0.2.0 组装产物逆向重建的 Electron 壳工程。**业务逻辑不在本工程**——它由 runtime 持有；本工程只有 UI、桌面原语、和 runtime 监督。

## 定位

| 项 | 值 |
|---|---|
| 逆向对象 | `packaging/out/app-dir/resources/app.asar` 内 `out/{main,preload,renderer}` |
| 解包对照 | `packaging/out/asar-src/out/`（同目录产物，只读） |
| 行为金标准 | `juscite-Kun版` / `juscite-kun-组员跑路前作品`——**已于 2026-11-20 归档至工作区 `_archive-legacy/`（issue #11），出处记载见 docs/archaeology/01·02** |
| 契约面 | **112 invoke + 7 event** 通道（见 `src/shared/channels.ts`） |
| 恢复台账 | [`../docs/shell-reverse-log-20261117.md`](../docs/shell-reverse-log-20261117.md) |

## 三段

```
src/shared/   通道表（唯一真源）+ 本地 electron 环境声明
src/preload/  window.dsGui：渲染层唯一的门
src/main/     窗口 / 桌面原语 / runtime 监督 / IPC 绑定
```

`renderer/` 在 B0-R1a **不重建**：构建产物以只读、带哈希清单的方式 vendor 进来（`npm run vendor:renderer`），保证画面与 0.2.0 完全一致。renderer 逐页面族的源码重建是独立的 B0-R1b 批次。

## 构建

```bash
npm install          # 需要网络（electron + typescript）
npm run typecheck    # 仅类型，不需要 electron 二进制
npm run build        # 输出到 out/
npm start            # 启动 Electron
```

### 无 electron 依赖时的类型检查

逆向批次未安装依赖。可用仓内既有 tsc 检查：

```bash
node ../runtime/node_modules/typescript/bin/tsc -p tsconfig.node.json \
  --typeRoots ../runtime/node_modules/@types
```

`src/shared/electron.d.ts` 是本工程使用的 Electron 子集的**本地环境声明**。装上真 `electron` 后删除该文件；届时暴露的类型不符即为真实缺陷，记录到逆向日志，不要回头弱化调用点。

## 架构红线

1. **本工程不承载业务**：不 import store、不查 SQLite、不解析领域载荷。所有业务经 `runtime:request` 出进程。
2. **能力声明在 runtime**：六能力（托盘/通知/打印PDF/钥匙串/自动更新/文件框）的执行体在此，**声明、状态、策略、审计**在 runtime 的 capability 注册表。
3. **通道新增/改名/删除 = 契约变更**：必须同时改 `channels.ts` 与逆向日志，并由 `node scripts/channel-ledger.mjs --write` 重算台账。

## 台账再生成

```bash
npm run build
node scripts/channel-ledger.mjs --write ../docs/shell-reverse-log-20261117.md
```

台账从**编译产物**推导（`out/shared/channels.js` + `out/main/ipc.js`），所以它反映「实际会跑的东西」，而不是「源码想做的事」。

# workspace-syncAI hintpath 来源登记（P11-W51 A0924/A0575）

来源：workspace-syncAI 20261206 克隆 `juscite-workspace-syncAI-261206-v1.2.3`
（`source/src/hintpath.js`，90 行）。来源 `package.json` 标 **UNLICENSED**，
source 目录无 LICENSE/NOTICE/AUTHOR 文件——照搬依据业主对自有接手件的授权
（业主 2026-12-08 定照搬，条款照记，对外发布前由业主掌握）；本目录原文件逐
字节复制留存（`cmp` 核对一致），未标注任何宽许可。

| 文件 | 原路径 | 说明 |
|---|---|---|
| `hintpath.js` | `source/src/hintpath.js` | 逐字节复制（`cmp` 一致）。`detectLocalPath`（Win/UNC/~/nix 常见顶层 + URL 边界防误判）、`resolveHint`（尾随指令逐词回退 + 逐级上溯）、`isFsRoot` 三纯函数来源。 |

本仓适配：`shell-source/src/shared/local-path-hint.ts` 为上述 90 行三纯函数的
TS 逐段转写（正则与算法零改动，fs 探测经 `LocalPathProbeOps` 构造参数注入，
`require` 面换 ES 导出）。授权确认/范围闸（`setWorkspaceFromHint`/`tooBroadDir`，
原 `source/src/main.js:147-166,233-274`）以等价小函数落
`shell-source/src/main/ipc.ts`（`admitWorkspaceRoot`：realpath → isFsRoot/
tooBroadDir → OS 级确认框；拒绝时保旧设置）。线程 scope 单选算法来源
`source/src/rootsplan.js`（`dirKey`/`planRoots` 0 或 1 根语义）落
`plugins/dsh-engine/workspace/resources.js` 的 `createResourceScopes`。
来源同时登记于 `plugins/dsh-engine/PROVENANCE.md` 的 P11-W51 节。

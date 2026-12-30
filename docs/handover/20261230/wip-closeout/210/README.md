# #210 全部应用展开后选择文书模板

[原票](https://github.com/laubeing-droid/juscite/issues/210) 已关闭。共同祖先 `b71696eb` 后，旧分支只有 `7a72899b` 一次独有提交。逐项核对 `3729575b`，五个文件的有效改动均已进入主线。保留现行实现，合并时只接回旧提交历史。

## 五个文件的去向

下表 UI 路径相对于 `shell-source/src/renderer/src/components/`。两个 UI 文件及探针清单在 `06a370f6` 即与 WIP 逐字节相同。随后 `42639600` 拆分组件。

| 路径 | WIP 行 | 主线行 | 保留或替代 |
|---|---|---|---|
| `chat/Sidebar.tsx` | 203–206、239–295、330 | 39–65、76、120–124 | 顶区仍有 `min-h-0 overflow-y-auto`，披露、文书入口和插件行在 SidebarAgentTopNav，文书区由 SidebarMainBody 挂载。 |
| `document-writing/DocumentWritingSidebarContent.tsx` | 14–17、46 | 13–15、33、42 | 根保留 `min-h-[220px]`，模板库和文书记录继续共用可用高度。 |
| `probes/absorb-P07.suite.mjs` | 8053–8094 | 8062–8112 | 两处样式检查与真实壳探针均保留。新增组件测试。`35fccae6` 移除旧 8081 行对源文件含票号注释的检查。拆分后该注释已不在 Sidebar，恢复它不会验证布局。 |
| `probes/probe-210-sidebar-squeeze.mjs` | 1–389 | 1–395 | 旧 300 行到末尾与现 306 行到末尾逐字节一致，含 11 项检查。前段只改合成凭据字样、Electron 启动、跨平台进程清理与输出管道。 |
| `probes/manifest.json` | 837–847 | 837–847 | 守卫条目逐字节保留。沿用主线生成日期与全仓计数。 |

## 复验及边界

- [四个侧栏 Vitest 文件](vitest.txt) 实跑 13/13，无跳过。`chat/Sidebar.squeeze-guard.test.ts` 第 120、169 行两项均执行。分别在 24 行合成插件下验证文书布局（26 条 expect），在 6 行下验证对话布局（7 条）。jsdom 只验证结构。
- [Linux Chromium 156 指针测试](geometry.txt) 用原 Sidebar、DocumentWritingProvider、DocumentWritingView、内置模板和样式，复用上述测试的合成插件及回调。六组在 800px 高打开「全部应用」并点「文书写作」，保持披露展开，再调到目标高度。另三组以 640px 初始高度分别在 224、256、384px 宽侧栏中从头导航。九组皆实际点击「民事起诉状」，确认从未选中到出现标题和字段区。网格滚动窗口高 102px，卡片高 84–101.78px，中心均可命中。400px 极限下顶区只剩 5px，未验证此时从头导航。实际桌面最小高度 640px，见 `shell-source/src/main/main-window-helpers.ts:25`。本轮本地未运行 Electron 或安装版。
- [Windows 52697442911](https://github.com/laubeing-droid/juscite/actions/runs/52697442911) 中 P07-W210 为 1/1（50.4s），独立 Electron CDP 探针为 11/11（45.2s），无 #210 跳过。独立探针用中心命中加 JS click，另做上面的 Playwright 指针操作。[逐项对照](compare.txt) 表明该版本 `13ebeb39` 至主线 `3729575b` 的 shell-source 与 probes 没有变化。
- [主线 Windows 作业](https://github.com/laubeing-droid/juscite/actions/runs/52705744516/job/163115628801) 的单测、回归与 Electron UI 步骤成功。工作流第 133、173 行均保留 #210。主线交接包 `final-main/jobs.json` 与 `verdict.txt` 只有分组结果，不能据此引用主线单项耗时。功能共 72 PASS、2 ENV_LIMIT。另有 `gates-five (b9=skip)`，整轮因冻结基线和 B10 失败。

## 复跑

从仓库根目录设 `audit` 为本目录绝对路径，需包含旧分支提交的历史、Node 26.13.1 和已装 shell 依赖。几何复验另需 Python Playwright 与 `/usr/bin/chromium`。仅在一次性检出中生成页面。

```bash
set -euo pipefail
python3 "$audit/compare.py"
scratch=$(mktemp -d)
git archive 3729575b shell-source | tar -x -C "$scratch"
cp -a --reflink=auto shell-source/node_modules "$scratch/shell-source/"
cd "$scratch/shell-source"
NO_COLOR=1 node node_modules/vitest/vitest.mjs run --reporter=verbose src/renderer/src/components/chat/{Sidebar.squeeze-guard,Sidebar.plugin-label-guard,Sidebar.runtime-hints,SidebarProjectsSection}.test.ts
python3 "$audit/layout.py"
```

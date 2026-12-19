# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-legal-courseware-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 P13-W179（2026-12-19）整目录搬入 scripts/docs/examples/references/tests 与 CHANGELOG.md/README.md/SKILL.md；LICENSE.txt 由原仓库根 LICENSE 原样复制。本文件为新增的来源登记，不含来源内容；原文件除 `scripts/studio.py` 外未改动。

## 2026-12-19 P13-W179 修改声明

- 本次取 3.1.0 原件。原作者及 AGPL-3.0-only 许可保持，见本目录 LICENSE.txt。若对外分发或联网提供服务，应遵守同许可相应源码提供义务，或先取得单独授权。
- `scripts/studio.py`：新增无头命令行模式 `--request <请求JSON路径> --response <响应JSON路径>`（open/save/compose/export 四命令；退出码 0/2/3=成功/待输入/不支持；不启 HTTP、不监听端口）；export 增设 csv 与 docx 内容（markdown，交现 DOCX 通道出稿）导出与金额字段整数分换算（零浮点）。原 Project/compose/rules/export 函数与 HTTP serve 路径保留。文件头已注明来源与改动。
- 未随包复制 `web/`（studio.html、grid.js 与其下 brand 头像图片）：原编辑器界面已改编为插件客户端模块 `plugins/dsh-engine/viz/client/upstream/viz-courseware.js`（同一 AGPL-3.0-only 来源）；不复制品牌资源。
- 其余 scripts/*.py 与 SKILL.md、README.md、CHANGELOG.md、docs/、examples/、references/、tests/ 为 3.1.0 原样件。

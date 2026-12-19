# 来源登记（SOURCE.md）

- 来源仓库：new-litigation-visualization（新诉讼可视化 New Litigation Visualization）
- 来源路径：plugins/viz-viz/skills/viz-trial-confrontation-master
- 版本：3.1.0（见原仓库 CITATION.cff）
- 作者：viz
- 许可：AGPL-3.0-only（原仓库自 v3.0.0 起只适用 AGPL-3.0；v2.5.0 及以前为 MIT）
- 搬入方式：Juscite 全量吸收施工包 PREP-02（2026-12-09）整目录原样搬入，未改动任何原文件；本文件为新增的来源登记，不含来源内容。

## P09-W03 · 2026-12-14

scripts/rasterize.py 对单字族覆盖使用随包 Pillow，明确拒绝缺字，收紧可选本地转换链并对 Windows .com 使用隔离配置和隐藏启动。未增加字体和下载器。

## 2026-12-20 P09-W51 修改声明

- 本次在 PREP-02 搬入的 3.1.0 上适配；原作者、原仓库许可 AGPL-3.0-only 与 LICENSE.txt 保持（对外分发/联网提供服务须履行同许可义务或另获授权）。
- scripts/pipeline.py 每阶段经 viz_STAGE/viz_RESULT 上报，逐格式失败隔离（缺 openpyxl 只 Excel、PNG 缺工具只 PNG、SVG 自检不过不掩盖），缺字段一次完整返回，缺依赖文案改「请修复安装」；scripts/_cli_errors.py 同步去掉 pip 引导。
- scripts/{to_figure,render_main,check_figure,build_matrix,layout,check_claims}.py、tests/cross_check.py：无争议不出组不伪造第一项；每要件只消费自己的 claim_basis/独立抗辩例外；0/3+ 强调不用红并在分散态明列全部 ID；全部走线含对位线与边标签参与几何自证；用户文字转义；稳定 ID 支持 P10-12；索引指向母表真实行号+ID。

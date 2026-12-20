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

## 2026-12-20 P07-W14 修改声明

- 本次在 PREP-02 搬入的 3.1.0 与 P09-W51 适配版上按 A1157 薄改；原作者、原仓库许可
  AGPL-3.0-only 与 LICENSE.txt 保持（对外分发/联网提供服务须履行同许可义务或另获授权）。
- scripts/build_matrix.py：单元格含 `=` 的原内容一律作文字写入（data_type='s'，数学核对由现
  calc 精确分值回填，`=SUM(1,2)` 等原文不被 Excel 当公式执行/吞掉）；构成明细金额优先消费 cases
  已由现 calc 核好的带币种分值（amount_text/amount_display/currency），非金钱实物保留数量原文
  不称「元」；直角引号与 Python 字面量扫描限定为生成标签（列头/固定分节标题）坐标，业务原文
  逐字不改、正文不截断（「」、None/True/False 出现在原引文里不误拒）。
- scripts/check_claims.py：金额改 Decimal 十进制精确分值（不丢负号，识别 万元/元；非金钱实物
  数量返回 None），优先消费 cases 已核好的 amount_check 带币种分值；明细合计与主张额按分核算，
  差额须作独立调整项并带依据（不得自动改明细凑合计）；补 claim_ref 真实匹配（J4）与反诉
  track/partyId 关联（J5）、空/unknown 负担不得默认成 defend（K5）；J/K/G/T/D/E/P/M/S 原检查
  与中文错误汇总全保留。
- tests/cross_check.py（X1–X7、稳定 ID P10-12、争议与图双向对齐）与 scripts/_cli_errors.py
  （67 行原样）已由 PREP-02/P09-W51 落实，本包未再改动。

## 2026-12-21 P07-W04 修改声明

- 本次在 PREP-02 搬入的 3.1.0 与 P09-W51/P07-W14 适配版上按 A0797/A1159/U0031 薄改；
  原作者、原仓库许可 AGPL-3.0-only 与 LICENSE.txt 保持（对外分发/联网提供服务须履行
  同许可义务或另获授权）。
- scripts/check_claims.py：U0031 修复——紧随「年／月／日」的数字是日期成分（转账年份、
  几月几日），不计数入金额；跳过该匹配继续找，后文真金额（「2023年12月转账后尚欠
  5000元」里的 5000 元）照常取到。补 --selftest：J/K 封闭表六改坏样例（表外诉请类型
  J1／必填缺列 J2／明细不符 J3b／假 claim_ref J4／表外抗辩 K1／空负担默认 defend K5）
  各只改一处必须恰好打出点名编号，好样例全绿；含转账年份四态断言。J/K/G/T/D/E/P/M/S
  原检查与中文错误汇总全保留。
- scripts/to_figure.py：补 --selftest（unknown 不默认抗辩、无争议不出组不伪造第一项、
  空段不画卡但保逐段归因、ref=要件 ID 且 row=母表真实行、逐要件透传
  decisive/两置信/来源/方向/track/独立抗辩例外、辅助规范不跨项）。
- SKILL.md：补一段「在 Juscite 里的接线」（cases facts 路由 /facts/trial/*、docs Python
  桥 /trial-matrix-export 的工具名映射）；对内立场补两句：代码阶段只消费已经确认的分析
  JSON；L0/L1 不得靠修改 prospect 破坏图表一致性。
- references/casefile-guide.md：文首加说明（学理表述不宣称当前法准确，法条/举证例外人工
  核实；L0/L1 旧「待定」措辞统一为「低证据置信+待补」，unknown 不强造结论），两处旧
  「待定」措辞随文更新。references/extraction.md：B5 后补 B5a–B5d（独立抗辩例外为显式
  律师字段、已读缺段/未获取逐段记录、图可省空卡但表/范围不丢归因、所有争议项出图）。
  references/intake.md：文末补「在 Juscite 里的摄入接线」（复用 workspace 材料登记与本机
  OCR、模型读图可选；闭表只约束分析表输入，候选可存、律师决断，不用表外拒绝抹掉原诉请）。
- scripts/render_main.py、tests/cross_check.py、其余脚本：本包未改动
  （0/3+ 分散态无红块与 html.escape 已由 P09-W51 落实，本包以 cross_check 基线复核）。

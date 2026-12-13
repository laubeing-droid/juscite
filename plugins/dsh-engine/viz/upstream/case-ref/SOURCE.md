# P09-W04 案件图

案件看板 case-ref，case-board 231b281ae50d01828acc7bc07cee4f50664584f9。
Required Notice: Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref (https://lawtools.top)
PolyForm Noncommercial 1.0.0。保留同目录 LICENSE.txt、NOTICE。商业使用另需授权。

从 src/modules/litigation/components/visualization 复制同名模块。types、validate、graphReducer 共用于 Node 26 与界面，扩充版本、金额、底稿引用、锁和依赖检查。CaseVisualizationWorkspace、ProposalReviewPanel、AiVisualAdjustPanel 去除自动接受和直接应用，改用本案受控提案、前后值、人审、版本恢复。CaseGraphCanvas、layout、LegalTimelineView、EvidenceMatrixView、BarTableView、QuantitativeChartView、NodeInspector、viewConfig、ViewSettingsPanel、visualizationTheme、visualExport 适配同页图件、材料回查、缺值及导出。窗口、下载和后端由 client/src/casegraph-host.tsx 与 case-graph.js 对接。

构建依赖见 ../../package-lock.json。图标 lucide-react、React Flow、ELK、ECharts、html-to-image、pdf-lib 均由共享构建器内联。casegraph.css 的工具类由 shell 现有 Tailwind CSS 3.4.19 针对本目录 TSX 提取并限制到 .case-board。React、react/jsx-runtime、react-dom 由宿主提供。


## P07-W50（2026-12-14）

沿用上述 case-ref 原件与许可，validate.ts 仅对引用字段允许普通网址及尖括号，以文本显示，保留长度和活动脚本协议拒绝。宿主另接来源表、版本状态、跨案验证和建议降级。LICENSE.txt 与 NOTICE 保留。

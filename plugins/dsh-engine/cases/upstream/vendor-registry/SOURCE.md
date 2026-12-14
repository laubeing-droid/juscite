# P07-W06 证据标注与缺口分析
来自 vendor-registry law-review-local 的 20261206 本地快照。MIT © 2026 刘勇，原许可保留在 LICENSE.txt。
依 app/api/routes/evidence.py 的 AnnotationCreate、AnnotationUpdate 与 _validate_annotation_range，app/api/routes/documents.py 的 correct_page_text，app/cases/gap_analysis.py 和 app/review/agents.py 的 GapDetectionAgent 适配。实现位于 cases/evidence-integrity.js、cases/evidence-gaps.js 与同名客户端。按 Unicode 码点选区，逐页修订后保留原引用和复核历史。预览全页检查，明确保存，金额转成分，疑点均待律师核实。

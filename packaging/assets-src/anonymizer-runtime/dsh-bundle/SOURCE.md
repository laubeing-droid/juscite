# SOURCE — 内置脱敏文本通道

- 插件四件由 Juscite P10-W62 施工单及主审补充实现。
- vendor/packages/engine/dist、vendor/packages/engine/lib、vendor/python 分别是同仓 assets-src/anonymizer-runtime 下 packages/engine/dist、packages/engine/lib、python 的逐字节副本。
- LegalTech CC 原件的来源和 MIT 许可见 vendor/python/lcc/SOURCE.md 与 vendor/python/lcc/LICENSE.txt。插件不得省略随附许可证。

- P10-W53 更新现有桥的扫描、复核、批量和还原，vendor 下同路径文件与 canonical 资产保持一致。文本插件确实从 vendor 自己的 ENGINE_DIR 启动 CLI。

- P01-W02 A1060 将自有 batch.mjs 与 lcc_bridge.py 的 PDF 识别报告分支同步到 vendor。仅预览词框和警告，不输出脱敏 PDF。LegalTech CC 检测器及随附 MIT 原文不变。

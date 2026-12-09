# 来源登记（P01-W61 随包资产：中文 Piper 朗读模型）

- 来源仓库：rhasspy/piper-voices（许可识别=施工包 P01-W61 来源表：**无许可文件（未授予复制权）**；照搬依据=业主自有授权或另获授权，业主 2026-12-08 掌握；本目录不标任何宽许可）
- 固定版本：b9110752e0ab85cfcf6fc4606b9a08df4c5c1c25（与同目录 SOURCE.json `revision` 同值）
- 原路径：`zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx` 与 `zh_CN-huayan-medium.onnx.json`
- 本目录四件——`zh_CN-huayan-medium.onnx`、`zh_CN-huayan-medium.onnx.json`、`MODEL_CARD`、`SOURCE.json`——**原样复制，零改动**；本 SOURCE.md 为登记文件（非上游内容）。
- 用途：workspace 插件本地朗读（voice.js → voice/tts-worker.py → voice/upstream/tts_tool.py `PiperVoice.load` 绝对路径加载）；模型随安装包预置，不在首次朗读时联网下载。

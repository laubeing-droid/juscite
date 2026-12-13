# P01-W06 本地口述

engine.mjs、pre-roll.mjs、worker.cjs 为本项目独立实现。目录 packages 内为未修改的 Windows x64 依赖。

| 包 | 取材 | 版本 | 许可文件 |
| --- | --- | --- | --- |
| sherpa-onnx-node、sherpa-onnx-win-x64 | 和讼 juscite-和讼-261205-v0.3.24/source/resources-extras/speech-sidecar/node_modules 下两同名子包原件，共 25 个文件 | 1.13.5 | packages/LICENSE.txt，上游 k2-fsa/sherpa-onnx v1.13.5 Apache-2.0 |
| ONNX Runtime，随 win-x64 依赖 | sherpa-onnx-win-x64/onnxruntime.dll 的文件版本为 1.27.1，含同包 providers_shared | 1.27.1 | packages/ORT-LICENSE.txt，packages/ORT-ThirdPartyNotices.txt，上游 microsoft/onnxruntime v1.27.1 |

上游许可全文和第三方声明由主审核对提供，保持原字节。保留两包相邻目录供静态相对加载，不依赖全局模块。和讼自身 sidecar 实现与包清单未复制。

视频目录的 source-catalog.json 记录和讼ASR原闭包固定模型文件名、大小和 SHA-256。模型及原始压缩包均不随应用分发。模型原许可文本指向 FunASR 许可页，未据此推定拥有再分发权。用户按自身权限选择本地导入或授权下载。

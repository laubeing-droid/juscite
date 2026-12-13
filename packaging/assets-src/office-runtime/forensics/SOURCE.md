# P07-W12 本机媒体模型与 CPU 推理库

本目录只含固定版推理文件、配置、清单与许可。安装或使用时不取网。子目录的 manifest.json 逐项记录源地址、版本、许可与 SHA-256。为适配资产单文件 50 MiB 限制，导出的 ONNX 按每片至多 40 MiB 顺序拆包，.00 起。运行时按序拼回原始字节并与完整摘要核对，不训练、不量化或改写参数。构建输入来自施工单补读源码/Lexflow模型补齐/engine/backend/models，原许可证按模型分别适用。

- 通用图像 [SigLIP 分类器](https://huggingface.co/Ateeqq/ai-vs-human-image-detector/tree/60e82406916921b823616bee33397baab38af3f0) 及 [人脸模型 ONNX](https://huggingface.co/onnx-community/Deep-Fake-Detector-v2-Model-ONNX/tree/4ea3d66dfb1bedca29727c6a0c6fa061d5f3f9c9) 按模型仓库声明的 Apache-2.0，见本目录 LICENSE.txt。SigLIP 的导出信息见 aigc/siglip/export.json。人脸模型使用该仓库的 uint8 权重。
- [CommunityForensics](https://huggingface.co/buildborderless/CommunityForensics-DeepfakeDet-ViT/tree/ac6ee457bea904a373065754107451793b56db00) 适用 aigc/community/LICENSE，MIT。
- [AASIST](https://github.com/clovaai/aasist/tree/a04c9863f63d44471dde8a6abcb3b082b07cd1d1) 与 [Silero VAD](https://github.com/snakers4/silero-vad/tree/1e261b036686cd0017d500ee96acd1c4ba572a9d) 见 audio/LICENSE、audio/SILERO_LICENSE 和 audio/NOTICE，MIT。此处为既有 ONNX 导出，非原训练文件。
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) 来自 packaging/pip-wheels/onnxruntime-1.32.0-cp311-cp311-win_amd64.whl，SHA-256 d7e0c45cc5f456ad7805e6dd256a7662736cda9c2fd17becae194eb3c2f6df72。保留入口及 capi、许可证、第三方声明和隐私说明，见 onnxruntime/。仅验证 Windows x64 的 CPython 3.11 CPU 推理。

## 适用边界

图像通用模型各自报告分值。视频只检查抽样派生帧，未检测时序一致性。人脸模型只适用于含人脸的图像，没有身份识别或人脸存在性判断。两通用模型均 ≥0.8 或均 ≤0.2 时才标高或低，其他情况均待复核。音频只分析 16 kHz 单声道有效语音，不足一窗的信号重复补齐，静音、削波和语音不足分开排除。模型输出、阈值和覆盖统计均未作司法用途校准，不能推出真实性、身份、权属或侵权。中文电话录音、压缩失真及新型生成器未独立验证。

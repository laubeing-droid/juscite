# 本机视频提取

在原 workspace 插件内通过 `registerVideo` 注册，客户端入口由 `npm run build:client` 合并。应用抽屉「材料与合规 → 视频提取」手动选文件；模型只能查询和停止已建任务。

doc-worker 原视频管线和56份模块清单见 ORIGIN.json；抽帧、画面分组、跨屏去重、覆盖缺口及原云ASR适配继续使用原码。原 Windows x64 ffmpeg 与 LICENSE/SOURCE 一起随本插件提供。平台无对应执行器时允许显式配置 `video.ffmpegPath` 或 `JUSCITE_VIDEO_FFMPEG_PATH`。

OCR 使用用户既定 `D:\文档处理`、其 python_path.txt/config.yaml 和原 OCREngine；不复制用户文档。离线音轨默认 faster-whisper，模型使用本机已有 small 快照，不在任务中下载模型。可覆盖 `video.asrPythonExecutable/asrModelPath` 或 `JUSCITE_VIDEO_ASR_PYTHON/JUSCITE_VIDEO_ASR_MODEL`。配置未齐会显示缺失环节并保留其他已完成产物。

可选本机视觉端点用 `video.vision:{endpoint,model,apiKey?}`。原阿里/讯飞可选适配的凭据通过 Host 配置传入 `video.transcriptionCredentials`，不回显到页面；用户确认音轨外发后，每次实际 fetch 都经原 `ctx.connection.assertOutbound`，重定向不自动跟随。真实云ASR和视觉模型未在本轮合成验收中调用。

播放使用手选 File 的本机 Blob；文字与单帧产物经现 runtimeRequest 认证领取，原片不经 base64 搬进渲染器。切页可保留本轮文件关联，重启后选原件重新关联；按路径/大小/修改时间核对，换件会拒绝。报告和候选含原录制时间及未覆盖区间，识别结果由律师核对。

任务保存在 `<JUSCITE_DATA_DIR>/video`。取消等待本任务 worker 退出，保留抽帧、逐帧缓存与已转写片段；重试复用已完成部分。来源、修改过的文件、缺失引擎、跨来源写入与出站拒绝均明确报错；部分完成不会伪装成完整完成。

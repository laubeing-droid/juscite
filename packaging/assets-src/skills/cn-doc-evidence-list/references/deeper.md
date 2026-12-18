# 大数据集处理规范（图片/页数 ≥ 100）

## 1. 适用范围与目标

当一张证据集涉及的图片/页数 ≥ 100 张，或预计全部 OCR 文本总量将超过 200KB 时，必须按下述规范执行。目标：

- 单次工具调用的输入与返回都不超限、不被截断；
- OCR 文本不一次性灌入 prompt，避免上下文爆炸；
- 上传、解析、判断均可断点续跑；
- 已上传/已解析的文件绝不重复处理；
- 100+ 文件在真实可接受的时间内完成。

**本规范按“断点续跑 + 分批落盘”设计。每次任务都应保存 `s3_manifest.json` 与 `ocr_cache.json`；即使服务端上传幂等，也要保留本地路径、来源和临时 URL 的对应关系。**

## 2. 分片常量（默认值，可按工具实测上限调整）

| 环节 | 单批大小 | 重试 | 说明 |
|---|---|---|---|
| uploadFile | UPLOAD_CHUNK = 20 张/批 | 最多 3 次，间隔 5s | 以工具 schema 上限为准；同回合可并行多批 |
| parse_s3_urls_batch | OCR_CHUNK = 10 张/批 | 失败项单独重试，最多 3 次 | 单批返回文本约 5–15KB，10 张为稳妥值 |
| PDF→图片 | 全部一次提交脚本，脚本内逐份处理 | 3 次/份 | 使用 batch_pdf_to_images.py + --resume |
| 长图分割/文档插图 | 按来源顺序处理全部分段 | — | 按 `SKILL.md` 调用现有脚本 |

**实测基准（供预估）**：10 张/批 OCR 总耗时约 6.6s，服务端并发 6，单页均值约 0.66s。OCR 理论墙钟 ≈ `总页数 × 0.66s ÷ 6`；实际加上模型往返与写盘，120 张通常落在 3–6 分钟内完成。

## 3. 状态文件（全部位于 .temp/ 下）

| 文件 | 内容 | 作用 |
|---|---|---|
| `.temp/image_list.json` | 全部待处理图片绝对路径 + 来源分组 | 单一文件清单，避免反复 Glob |
| `.temp/s3_manifest.json` | `本地路径 → downloadUrl` 映射 | 保存上传结果；解析时直接使用原 URL |
| `.temp/ocr_cache.json` | `S3 URL → 文本` 缓存 | 已解析的直接复用，禁止重复解析 |
| `.temp/process_state.json` | 每份来源/每张图的 上传/解析/判定 状态 | 断点续跑只处理「未完成」项 |
| `.temp/upload_chunks/chunk_NNN.json` | 每批待上传图片路径（JSON 数组） | chunk-upload 生成，uploadFile 参数来源 |
| `.temp/ocr_batches/batch_NNN.json` | 每批待解析 S3 URL（JSON 数组） | chunk-ocr 生成，parse_s3_urls_batch 参数来源 |
| `.temp/upload_result_NN.json` | uploadFile 原始返回 | merge-upload 的输入；合并并核对成功后可删，失败时保留 |
| `.temp/ocr_result_NN.json` | parse_s3_urls_batch 原始返回 | merge-ocr 的输入；合并并核对成功后可删，失败时保留 |

建议结构：

```json
// s3_manifest.json
{
  "businessType": "FileParsing",
  "files": {
    "C:\\work\\.temp\\pdf_images\\xxx_page_001.png":
      "https://s3.metazh.cn/.../xxx_page_001.png?<临时下载参数>"
  }
}
```

```json
// ocr_cache.json
{
  "https://s3.metazh.cn/.../xxx_page_001--123456.png": {
    "local_path": "C:\\work\\.temp\\pdf_images\\xxx_page_001.png",
    "source": "xxx.pdf",
    "page": 1,
    "text": "...OCR 原文..."
  }
}
```

```json
// process_state.json
{
  "xxx.pdf": { "converted": true, "uploaded": true, "ocr_done": true, "judged": false },
  "yyy.png": { "converted": true, "uploaded": true, "ocr_done": false, "judged": false }
}
```

## 4. 标准执行流程

### 步骤 0：准备与恢复（每次开始的第一件事）

使用 skill 自带脚本完成状态恢复与统计，禁止手工拼接路径后凭记忆判断：

```bash
python "<skill目录>/scripts/evidence_batch.py" prepare --workdir "<当前工作目录绝对路径>"
python "<skill目录>/scripts/evidence_batch.py" status --workdir "<当前工作目录绝对路径>"
```

`prepare` 自动汇总 PDF/PPT/视频/长图分段与原始图片，生成 `.temp/image_list.json`；
`status` 输出 总数 / 已上传 / 待上传 / 已解析 / 待解析 五个数字。只有差集非空时才调用对应工具。

### 步骤 1：批量上传（一次完成，尽量并行）

1. 运行脚本生成上传分片（按 UPLOAD_CHUNK = 20，可加 `--chunk-size` 调整）：

```bash
python "<skill目录>/scripts/evidence_batch.py" chunk-upload --workdir "<当前工作目录绝对路径>"
```

脚本输出 `.temp/upload_chunks/chunk_001.json ...`，每个文件是一个 JSON 数组（路径列表）。

2. Read 每个 chunk 文件取得路径数组，调用 uploadFile；同一回合尽量并行发出所有分片：

```
uploadFile({ filePaths: ["<路径1>", "<路径2>", ...], businessType: "FileParsing" })
```

3. **每批返回后先落盘再发下一批**：把该批返回内容原样用 Write 保存为 `.temp/upload_result_NN.json`（不要截断、不要手工改写格式），然后运行：

```bash
python "<skill目录>/scripts/evidence_batch.py" merge-upload \
  --workdir "<当前工作目录绝对路径>" \
  --result "<当前工作目录绝对路径>/.temp/upload_result_NN.json"
```

脚本按 `files[].filePath` 将本地文件与该文件返回的 `downloadUrl` 配对并合并到 s3_manifest，输出 `merged / failures`。

4. failures 非空时，只对失败项单独重传（最多 3 次），成功项绝不重传。
5. 全部批次合并后运行 `status`，确认 `pending_upload = 0` 才能进入解析；本阶段不得插入 AskUserQuestion、长文本阅读等中断动作。

> 注意：`businessType` 在整个任务内固定为 `"FileParsing"`，禁止中途切换。必须原样使用上传返回的 `downloadUrl`，不能根据 `key` 自行拼接地址。解析时先通过该 URL 下载图片，再读取下载内容；链接过期/无权限时应重新上传对应本地文件并更新 `s3_manifest.json`，不能当作空文本跳过。最终 Word 只使用本地图片。

### 步骤 2：批量解析（每批返回后立即落盘）

1. 运行脚本按来源生成解析分片（OCR_CHUNK = 10）：

```bash
python "<skill目录>/scripts/evidence_batch.py" chunk-ocr --workdir "<当前工作目录绝对路径>"
```

脚本读取 s3_manifest 与 ocr_cache，只生成尚未解析的 `downloadUrl`，输出 `.temp/ocr_batches/batch_001.json ...`。

2. 逐批处理，**一批返回、merge 写盘完成后才发下一批**：

   - Read batch 文件取得 URL 数组；
   - 调用 `parse_s3_urls_batch({ s3_urls: "<直接粘贴该数组的 JSON 字符串>" })`；
   - 把返回内容原样用 Write 保存为 `.temp/ocr_result_NN.json`；
   - 运行 merge：

```bash
python "<skill目录>/scripts/evidence_batch.py" merge-ocr \
  --workdir "<当前工作目录绝对路径>" \
  --result "<当前工作目录绝对路径>/.temp/ocr_result_NN.json"
```

3. merge-ocr 自动写入 ocr_cache 并输出 `merged / errors`；errors 中的 URL 单独放回待解析队列重试（最多 3 次）。
4. 每完成一批运行一次 `status`，确认 `pending_parse` 持续减少；全部为 0 才进入判断阶段。
5. **禁止把全部 OCR 文本一次性拼接进 prompt 做判断**。证据判断阶段按来源从 `.temp/ocr_cache.json` 读取该来源的文本；判断完一个来源、写完结果，再处理下一个来源。

### 步骤 3：边解析边判断（推荐，省一次全量重读）

1. 每完成一个来源的全部页面解析，立即基于案情判断该来源（是否证据、证据名称、证明内容、页码、备注等）。
2. 把判断结果写入 `.temp/process_state.json`（状态置 judged），再解析下一个来源。
3. 对判为非证据的来源也要标记，防止续跑后重复判断。
4. 全部来源判断完成后，一次性按「填制规范」第 7 条分组写入 Word 文档并插图。

## 5. 断点续跑规则

会话压缩、中断、工具失败后重新执行时，**任何工具调用前**先执行步骤 0 的状态恢复，然后只处理差集：

- s3_manifest 命中 → 先复用 URL；若提示过期/无权限，则只重传对应本地文件并更新映射；
- ocr_cache 命中 → 不调用 parse_s3_urls_batch，直接复用文本；
- process_state 标记 judged → 不再重复证据判断；
- 未命中且本地图片存在 → 才执行对应步骤。

如果中断点恰好落在“上传已完成但 s3_manifest 尚未写盘”，缓存无法恢复，重传不可避免——这正是规范要求在每批返回后先落盘、再进入下一步的原因。

### 辅助脚本铁律

- 所有机械步骤（生成分片、合并 manifest、合并 OCR、统计差集）必须调用 `<skill目录>/scripts/evidence_batch.py`；
- **禁止在 .temp 下自行编写 merge_upload.py / save_ocr_batch.py / check_long_images.py 或其他分析/保存临时脚本**；
- 禁止用 PowerShell 默认编码写 JSON；需要生成状态文件时一律交给 evidence_batch.py（内部统一 UTF-8）；
- 读取历史 JSON 若报编码错误，禁止自行转码修改原文件，直接用 evidence_batch.py 读取或重建该状态文件；
- uploadFile / parse_s3_urls_batch 的返回内容必须原样保存为 result JSON 后再 merge，禁止在 prompt 中凭记忆重排；
- 禁止把整批 OCR 大文本一次性 Read 进上下文；确需阅读时用 offset/limit 分段或 Grep 定位关键词。

## 6. 可选：子代理并行模式

当单批运行在支持多子代理的环境时：

1. 按来源或固定批次把全量拆成 4–6 个独立任务；
2. 每个子任务有独立的 `.temp/worker_<n>/` 状态目录，独立完成上传→解析→写盘→返回源文件路径与结论；
3. 根会话只汇总各子任务返回的文件路径/结论，不再读取全部 OCR 文本。

禁止多个子任务写同一个 `s3_manifest.json / ocr_cache.json`，避免覆盖冲突。

## 7. 时间与轮次预估

以 120 张为例：

| 环节 | 预估 |
|---|---|
| 上传 | 6 批 × 20；并行约 8–10s |
| OCR | 12 批 × 10；每批约 6.6s，串行约 80s，加写盘约 3–5 分钟 |
| 判断 | 按来源阅读缓存文本，每份 PDF/PPT 一轮，避免全量重读 |

允许的取舍：若工具实测支持更大 OCR 批次且返回仍不截断，可上调 OCR_CHUNK 至 20 左右，减少轮次；若单页内容很长（合同、判决书），应下调至 5，优先保证上下文不爆。

## 8. 禁止事项

- 禁止把 100+ 文件一次性传入 uploadFile / parse_s3_urls_batch；
- 禁止在没有任何状态文件的情况下中断上传/解析流程并凭记忆续跑；
- 禁止重复上传 s3_manifest 中已存在的本地路径；
- 禁止重复解析 ocr_cache 中已存在的 S3 URL；
- 禁止把全部 OCR 文本一次性拼入单个 prompt；
- 禁止同一项目混用不同 `businessType`；
- 禁止每传/每解析一张图片就单独调用一次工具；
- 禁止在批量上传/解析中途插入 AskUserQuestion、无关文件阅读等可能拉长上下文的中断动作。
- OCR 任务可启用 4-6 个并行批次：每批必须写入独立的原始 result JSON，全部返回后再串行执行 merge-ocr，禁止并发写入同一个 ocr_cache.json。失败项单独重试，最多 3 次。
- 图像文字较短且服务端返回不截断时，可将 `--chunk-size` 调到 20，减少往返轮次；长文档仍使用 5-10 张/批。
- 同一项目只允许一个上传调度循环；每批必须完成“uploadFile -> 原始结果落盘 -> merge-upload”后才能发下一批。

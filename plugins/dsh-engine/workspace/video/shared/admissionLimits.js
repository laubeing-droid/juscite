/**
 * 容量与准入上限的单一来源（SPEC 大数据量内存与性能治理 · Capacity model）。
 *
 * 放在 `src/shared` 而不是 `src/main/services` 是硬要求：`pdfExtractBudget.shared`
 * 会被 documentWorker 子进程加载，若从 `main/services/admission.shared` 取常量就形成
 * 「子进程 → 主进程目录」的反向依赖。
 *
 * 本文件只放数字与档位，不放裁决逻辑（裁决在 `main/services/admission.shared.ts`），
 * 也不引 electron / node / drizzle，保证任何进程都能安全 import。
 */
const MB = 1024 * 1024;
const GB = 1024 * MB;
/** 单个二进制文件（PDF / Word / Excel）上限：超出后导入转「确认后继续」，扫描路径直接拒绝 */
export const MAX_BINARY_FILE_BYTES = 500 * MB;
/** 单个纯文本文件（.txt / .md）上限：超出直接拒绝，需用户自行拆分 */
export const MAX_TEXT_FILE_BYTES = 20 * MB;
/**
 * 单个视频文件上限（2GB）。
 *
 * 单源要求：扫描准入（`evaluateScanFile`）、知识库资料导入（`importFileCapBytes`）、
 * 拆解通道（`videoDigestService`）三处同口径，任何一处漂移都会出现
 * 「能入案卷却读不了」或「能拆解却入不了案卷」的半截状态。
 */
export const MAX_VIDEO_FILE_BYTES = 2 * GB;
/** 单个视频时长上限（6 小时）：再长的视频临时帧数据会占满磁盘与内存 */
export const MAX_VIDEO_DURATION_MS = 6 * 60 * 60 * 1000;
/** 单案件材料份数上限（导入与扫描注册两个入口各自独立校验） */
export const MAX_CASE_FILES = 5000;
/**
 * 单案件解析文本上限（SPEC 的「200MB」口径）。
 *
 * 计量单位是字符数而非字节数：SQLite 的 `length()` 与 JS 的 `String.length` 同口径，
 * 若在 SQL 里换算 UTF-8 字节数就要逐行读出正文，与 CAP-7 的「聚合在库内完成」冲突。
 * 因此配额判定统一以字符数表达 200MB 预算。
 */
export const MAX_CASE_TEXT_CHARS = 200 * MB;
/** 单个 PDF 的页数上限（文字版与扫描件两条链路共用） */
export const MAX_PDF_PAGES = 2000;
/** 磁盘余量提示线：低于此值只在材料页提示一行，不再阻断导入 */
export const MIN_FREE_DISK_BYTES = 10 * GB;
/**
 * 可用内存下限：低于此值拒绝发起新的导入/解析。
 * 比较基准是 `systemProbes.getAvailableMemBytes`（可回收可用内存，不是严格空闲页）。
 */
export const MIN_FREE_MEM_BYTES = 512 * MB;
/** 可用内存低于此值时 OCR 渲染倍率降一档（2.0 → 1.5） */
export const LOW_MEMORY_RENDER_SCALE_BYTES = 600 * MB;
/**
 * OCR 渲染倍率档位，从高到低。降档是单向的：每份文档在开始时读一次可用内存定档，
 * 页间不再来回跳（避免同一文档出现多种清晰度的块）。
 */
export const OCR_RENDER_SCALES = [2, 1.5, 1];
/**
 * 单页 OCR 慢页阈值（SPEC 处理时延：超过 10s/页记为异常样本）。
 *
 * 计时口径是 `recognizePdfPage` 的 await 总耗时（含降档重试）：用户感知的是
 * 「这一页等了多久」，只统计单次尝试会把最该被看见的页漏掉。
 */
export const OCR_PAGE_SLOW_MS = 10_000;
/** 页进度写库限频：每处理 N 页必写一次 */
export const OCR_PROGRESS_EVERY_PAGES = 10;
/** 页进度写库限频：距上次写入超过 T 毫秒必写一次（与页数阈值取先到者） */
export const OCR_PROGRESS_EVERY_MS = 10_000;
/** 终态保留的慢页样本条数上限（超出的只留总数，避免整份写入） */
export const OCR_SLOW_SAMPLE_LIMIT = 5;

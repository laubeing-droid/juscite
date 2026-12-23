/**
 * 磁盘占用清单的纯逻辑（SPEC 大数据量内存与性能治理 · 「缓存类目录可查可清」）。
 *
 * 分工：本文件不引 electron，只做「路径 → 字节」的遍历、汇总、展示格式化与清理原语，
 * 路径由调用方传入；`diskUsageService` 负责把 userData / 案件工作区 / 临时目录解析成路径清单。
 * 这样「分类求和」「目录缺失」「超时按未知」「清理目标不含用户数据」都能用临时目录夹具直接单测。
 *
 * 两条硬约束（见 story 12 的 Boundaries）：
 * - 探测失败一律「未知」，不按 0 报——0 会让用户以为「没占空间」而继续往满盘里写。
 * - 只有纯垃圾可清理（调试产物、日志旧档）；模型与向量库重建代价高，用户数据永远不动。
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { MIN_FREE_DISK_BYTES } from '../../shared/admissionLimits.js';
/**
 * 占用清单的定义（顺序即界面顺序）。
 *
 * 放这里而不是 service 里，是为了让「清理目标只有调试产物与日志旧档」这条断言
 * 能在纯 node 下被测试住：一旦有人给模型或向量库加上 cleanable，测试立刻变红。
 *
 * 不含「AI 模型」类：OCR 与方向分类模型已随安装包内置（安装目录），不再占用
 * 用户数据；退出使用的历史模型在启动时由 ModelManager.cleanupStaleModels 回收。
 */
export function buildDiskUsageTargets(ctx) {
    const targets = [
        {
            id: 'global-db',
            label: '全局数据库',
            description: '案件清单、设置与知识条目索引，属用户数据，不提供清理',
            cleanable: false,
            cleanup: null,
            paths: ctx.globalDbFiles
        },
        {
            id: 'case-files',
            label: '附件副本',
            description: '导入案件时复制进来的材料副本，属用户数据，不提供清理',
            cleanable: false,
            cleanup: null,
            paths: [ctx.caseFilesDir]
        },
        {
            id: 'logs',
            label: '日志',
            description: '运行日志，清理只删旧档（main.old.log），保留当前日志',
            cleanable: true,
            cleanup: 'rotated-logs',
            paths: [ctx.logsDir]
        },
        {
            id: 'ocr-debug',
            label: 'OCR 调试产物',
            description: '开启调试时写的页面 PNG，纯垃圾，清空后再次开启调试仍可产出',
            cleanable: true,
            cleanup: 'purge',
            paths: [ctx.ocrDebugDir]
        },
        {
            id: 'case-workspace-db',
            label: '案件工作区库',
            description: '各案 .doc_worker-workspace 下的 workspace.db，属用户数据，不提供清理',
            cleanable: false,
            cleanup: null,
            paths: ctx.workspaceDbFiles
        },
        {
            id: 'case-vectors',
            label: '向量库',
            description: '各案 LanceDB 向量索引，删后需重建索引，不提供清理',
            cleanable: false,
            cleanup: null,
            paths: ctx.vectorDirs
        },
        {
            id: 'backups',
            label: '备份',
            description: '备份目录里的历史备份，属用户数据，不提供清理',
            cleanable: false,
            cleanup: null,
            paths: ctx.backupDirs
        }
    ];
    // 读取失败（拔盘、无权限）不能退化成「—」：空列表要能区分「本来就没有」与「不知道」
    return targets.map((target) => ctx.unmeasured?.includes(target.id) ? { ...target, unmeasured: true } : target);
}
/** 轮转出的旧日志文件名前缀（electron-log 把超限的 main.log 归档成 main.old.log） */
export const ROTATED_LOG_PREFIX = 'main.old.log';
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_TIMEOUT_MS = 8_000;
/** 清理时单条测量的超时：用户已经按下按钮，可以比页面统计等更久 */
const CLEANUP_MEASURE_TIMEOUT_MS = 30_000;
/** 同目录内并发 stat 的批大小：够快，又不会把上万个句柄同时打开 */
const STAT_BATCH = 32;
const UNKNOWN = { status: 'unknown', bytes: 0 };
function remainingMs(ctx) {
    return ctx.deadline - Date.now();
}
function isMissing(error) {
    return error?.code === 'ENOENT';
}
/**
 * 量一个路径：文件取自身大小，目录做异步递归求和。
 *
 * 深度上限与超时是硬闸门：`files/` 这类目录可能有数万文件，全量扫完会把主进程
 * 拖成一次长阻塞。触到闸门就报「未知」——半截数字比没有数字更容易误导。
 */
export async function measurePath(targetPath, limits = {}) {
    const ctx = {
        maxDepth: limits.maxDepth ?? DEFAULT_MAX_DEPTH,
        deadline: Date.now() + (limits.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    };
    let rootStat;
    try {
        rootStat = await fs.stat(targetPath);
    }
    catch (error) {
        return isMissing(error) ? { status: 'missing', bytes: 0 } : UNKNOWN;
    }
    if (!rootStat.isDirectory())
        return { status: 'ok', bytes: rootStat.size };
    return walkDirectory(targetPath, 0, ctx);
}
async function walkDirectory(dir, depth, ctx) {
    if (remainingMs(ctx) <= 0)
        return UNKNOWN;
    if (depth > ctx.maxDepth)
        return UNKNOWN;
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    }
    catch (error) {
        // 目录在统计期间被清理掉（用户点了清理）按「不存在」，其余（权限等）按「未知」
        return isMissing(error) ? { status: 'missing', bytes: 0 } : UNKNOWN;
    }
    const files = [];
    const subdirs = [];
    for (const entry of entries) {
        // 不跟随符号链接：既避免环，也避免把别的盘算进本目录
        if (entry.isSymbolicLink())
            continue;
        const child = path.join(dir, entry.name);
        if (entry.isDirectory())
            subdirs.push(child);
        else if (entry.isFile())
            files.push(child);
    }
    let bytes = 0;
    for (let i = 0; i < files.length; i += STAT_BATCH) {
        if (remainingMs(ctx) <= 0)
            return UNKNOWN;
        const batch = await Promise.all(files.slice(i, i + STAT_BATCH).map((file) => 
        // 在 readdir 与 stat 之间被删掉（调试写入器按配额淘汰产物）按 0 计；
        // 其余错误（权限等）说明没读全，按未知处理
        fs.stat(file).catch((error) => (isMissing(error) ? { size: 0 } : null))));
        for (const stat of batch) {
            if (!stat)
                return UNKNOWN;
            bytes += stat.size;
        }
    }
    for (const subdir of subdirs) {
        const sub = await walkDirectory(subdir, depth + 1, ctx);
        // 子目录在统计期间被清掉，按 0 继续：ENOENT 是预期竞态，不该把整类升级成未知
        if (sub.status === 'unknown')
            return UNKNOWN;
        bytes += sub.bytes;
    }
    return { status: 'ok', bytes };
}
/** 字节数转人话：0 B / 512 KB / 1.5 MB / 2.3 GB */
export function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0)
        return '0 B';
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
        value /= 1024;
        unit += 1;
    }
    let text = unit === 0 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '');
    // toFixed 会把 1023.96 进成「1024.0」，去掉 .0 就成了「1024 KB」，这里收口成下一档
    if (unit < BYTE_UNITS.length - 1 && Number(text) >= 1024) {
        unit += 1;
        text = '1';
    }
    return `${text} ${BYTE_UNITS[unit]}`;
}
/** 条目体积的展示文本：不存在显示「—」，探测不到显示「未知」 */
export function formatEntrySize(entry) {
    if (entry.status === 'missing')
        return '—';
    if (entry.status === 'unknown' || entry.bytes === null)
        return '未知';
    return formatBytes(entry.bytes);
}
/** 磁盘余量档位：低于 MIN_FREE_DISK_BYTES（10GB）记为 low，只用于提示，不再阻断导入 */
export function classifyUsageLevel(freeBytes) {
    if (freeBytes === null || !Number.isFinite(freeBytes))
        return 'unknown';
    return freeBytes < MIN_FREE_DISK_BYTES ? 'low' : 'ok';
}
function displayPath(paths) {
    if (paths.length === 0)
        return '';
    if (paths.length === 1)
        return paths[0];
    return `${paths[0]} 等 ${paths.length} 处`;
}
function statusOf(measures) {
    if (measures.some((m) => m.status === 'unknown'))
        return 'unknown';
    if (measures.some((m) => m.status === 'ok'))
        return 'ok';
    return 'missing';
}
/**
 * 汇总所有分类：逐类并行探测，未知不计入合计（合计只累加读到的字节）。
 * 合计按「已知部分」呈现，读者从各类的「未知」标记就能知道合计算少了。
 */
export async function summarizeDiskUsage(targets, measure, freeBytes = null) {
    const entries = await Promise.all(targets.map(async (target) => {
        const paths = target.paths.filter((p) => p.length > 0);
        const measures = await Promise.all(paths.map((p) => measure(p)));
        let status = paths.length === 0 ? 'missing' : statusOf(measures);
        if (target.unmeasured)
            status = 'unknown';
        const bytes = status === 'ok' ? measures.reduce((sum, m) => sum + m.bytes, 0) : null;
        return {
            id: target.id,
            label: target.label,
            description: target.description,
            cleanable: target.cleanable,
            path: displayPath(paths),
            status,
            bytes,
            sizeText: formatEntrySize({ status, bytes })
        };
    }));
    const totalBytes = entries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);
    return {
        entries,
        totalBytes,
        totalText: formatBytes(totalBytes),
        freeBytes,
        freeText: freeBytes === null ? '未知' : formatBytes(freeBytes),
        level: classifyUsageLevel(freeBytes)
    };
}
/**
 * 从界面传来的选择里挑出真正允许清理的目标。
 *
 * 两道闸门：只认 `cleanable === true`，且只认清单里存在的 id。界面即使被改坏
 * （或将来有人误把模型写成可清理），这里也不会把模型 / 向量库 / 用户数据交出去。
 */
export function pickCleanupTargets(targets, selection) {
    const wanted = new Set(selection);
    return targets.filter((target) => target.cleanable && wanted.has(target.id));
}
/** 清空目录内容：目录本身保留（调用方首次写盘时会自行重建），重复执行返回空结果 */
export async function cleanDirectoryContents(dir) {
    const outcome = { removedEntries: 0, removedBytes: 0, failedPaths: [] };
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    }
    catch (error) {
        // 目录不存在（首次安装 / 已经清空过）即视为干净；读不到则要报出来，
        // 否则「没有可清理的内容」会把权限 / 占用问题说成已经干净
        if (!isMissing(error))
            outcome.failedPaths.push(dir);
        return outcome;
    }
    for (const entry of entries) {
        const target = path.join(dir, entry.name);
        // 清理是用户按按钮触发的，可以等更久：门槛放宽，避免删掉几百 MB 却报「约 0 B」
        const measured = await measurePath(target, { timeoutMs: CLEANUP_MEASURE_TIMEOUT_MS });
        try {
            await fs.rm(target, { recursive: true, force: true });
            outcome.removedEntries += 1;
            outcome.removedBytes += measured.bytes;
        }
        catch {
            // 逐条记录失败原因（Windows 上偶发文件被占用），不中断其余条目
            outcome.failedPaths.push(target);
        }
    }
    return outcome;
}
/** 只删轮转出来的旧日志：当前 main.log 必须留着，否则等于把正在写的日志删了 */
export async function removeRotatedLogs(logsDir) {
    const outcome = { removedEntries: 0, removedBytes: 0, failedPaths: [] };
    let entries;
    try {
        entries = await fs.readdir(logsDir, { withFileTypes: true });
    }
    catch (error) {
        if (!isMissing(error))
            outcome.failedPaths.push(logsDir);
        return outcome;
    }
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.startsWith(ROTATED_LOG_PREFIX))
            continue;
        const target = path.join(logsDir, entry.name);
        const stat = await fs.stat(target).catch(() => null);
        try {
            await fs.unlink(target);
            outcome.removedEntries += 1;
            outcome.removedBytes += stat?.size ?? 0;
        }
        catch {
            outcome.failedPaths.push(target);
        }
    }
    return outcome;
}

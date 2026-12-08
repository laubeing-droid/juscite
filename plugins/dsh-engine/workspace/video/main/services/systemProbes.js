import * as fs from 'fs';
import * as os from 'os';
/**
 * 系统资源探针：只剩「读一个数」。
 *
 * 与 `admissionProbes`（db 聚合）分离的唯一理由：需要知道「还有多少内存 / 磁盘」的模块
 * 不应该为此把 db 依赖拖进模块图。视频拆解与 OCR 渲染尺度选择都只需要这两个数字。
 *
 * 可用内存口径（不是「空闲内存」，两者在 macOS / Linux 上差一个数量级）：
 * - darwin：`os.freemem()` 只取 Mach 的 free_count（vm_stat 的 Pages free）。macOS 会把
 *   闲置内存全拿去缓存文件，16GB 机器常态只剩几十~几百 MB，直接与 512MB/1GB/1.5GB
 *   的阈值比会几乎永远判「不够」。改读 Electron 的 `process.getSystemMemoryInfo()`：
 *   free + fileBacked + purgeable，即 vm_stat 的 Free + File-backed + Purgeable
 *   （实测 16GB 机器约 4GB+；不含需要换页的匿名 inactive，是保守口径）。
 * - linux：libuv 的 freemem 是 MemFree（不含可回收缓存），改读 `/proc/meminfo` 的
 *   MemAvailable（内核估算的「不换页就能分配」量）。
 * - win32：freemem 已是「可用物理内存」（含待机缓存），保持原样。
 *
 * 所有失败 / 读不到数（API 缺失、解析失败、值为 0）一律返回 `null`（未知），调用方按
 * 「未知放行」处理——不能因为一次探测异常挡住用户正常导入或拆解。
 */
/**
 * 读取导入源文件的大小。
 * 返回 null 表示探测失败（未知），此时不做大小校验，交给后续复制/解析报错。
 */
export function statImportSource(sourcePath) {
    try {
        const stat = fs.statSync(sourcePath);
        if (!stat.isFile())
            return null;
        return stat.size;
    }
    catch (error) {
        console.warn('[probes] 无法读取源文件大小，按未知放行:', sourcePath, error);
        return null;
    }
}
/** 目标目录所在磁盘的剩余字节数；`fs.statfs` 不可用或抛错时为 null */
export function getFreeDiskBytes(targetPath) {
    try {
        const stats = fs.statfsSync(targetPath);
        return Number(stats.bavail) * Number(stats.bsize);
    }
    catch (error) {
        console.warn('[probes] 无法探测磁盘余量，按未知放行:', targetPath, error);
        return null;
    }
}
function isNonNegativeFinite(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
/**
 * macOS 可用内存 = free + fileBacked + purgeable（KiB → 字节）。
 *
 * 缺 fileBacked（node CLI / 旧 Electron）→ null（未知），绝不退回 `os.freemem()`：
 * 那个数在 macOS 上只等于 Pages free，正是这次误拦的根因。
 */
export function darwinAvailableMemBytes(info) {
    if (!info)
        return null;
    const { free, fileBacked, purgeable = 0 } = info;
    if (!isNonNegativeFinite(free) ||
        !isNonNegativeFinite(fileBacked) ||
        !isNonNegativeFinite(purgeable)) {
        return null;
    }
    const totalKb = free + fileBacked + purgeable;
    return totalKb > 0 ? Math.round(totalKb * 1024) : null;
}
/**
 * Linux 可用内存：`/proc/meminfo` 的 MemAvailable（kB → 字节）。
 * 老内核没有这一行 → null（未知放行），不退回 MemFree（不含缓存的严格空闲页）。
 */
export function parseLinuxMemAvailableBytes(meminfo) {
    if (!meminfo)
        return null;
    const match = /^MemAvailable:\s*(\d+)\s*kB\s*$/m.exec(meminfo);
    if (!match)
        return null;
    const kb = Number(match[1]);
    return Number.isFinite(kb) && kb > 0 ? kb * 1024 : null;
}
/** 平台分派（纯函数，测试可注入）；返回字节，null = 未知 */
export function selectAvailableMemBytes(sources) {
    if (sources.platform === 'darwin') {
        return sources.readDarwinMemoryInfo
            ? darwinAvailableMemBytes(sources.readDarwinMemoryInfo())
            : null;
    }
    if (sources.platform === 'linux') {
        const text = sources.readLinuxMeminfo?.();
        return text ? parseLinuxMemAvailableBytes(text) : null;
    }
    const bytes = sources.readFreeMem();
    return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}
function readDarwinMemoryInfo() {
    const api = process.getSystemMemoryInfo;
    return typeof api === 'function' ? api.call(process) : null;
}
function readLinuxMeminfo() {
    try {
        return fs.readFileSync('/proc/meminfo', 'utf8');
    }
    catch {
        return null;
    }
}
/** 系统可用内存字节数（口径见文件头）；探测失败为 null */
export function getAvailableMemBytes() {
    try {
        return selectAvailableMemBytes({
            platform: process.platform,
            readDarwinMemoryInfo,
            readLinuxMeminfo,
            readFreeMem: () => os.freemem()
        });
    }
    catch (error) {
        console.warn('[probes] 无法探测可用内存，按未知放行:', error);
        return null;
    }
}

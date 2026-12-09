/**
 * 扫描/监听共用的排除规则（纯函数，无副作用依赖，可独立测试）
 *
 * BUGFIX: Windows/macOS 下 fs.watch 使用 recursive 模式，回调收到的 filename
 * 是相对路径（如 .doc-worker-workspace\memories\a.md）。原实现只检查 basename，
 * 导致 .doc-worker-workspace 下运行时写入的文件（案件记忆等）被错误索引。
 */
export const DEFAULT_EXCLUDE_DIRS = new Set([
    '.doc-worker-workspace',
    'node_modules',
    '.git',
    '.svn',
    '__pycache__',
    '.DS_Store',
    'Thumbs.db'
]);
/** 判断单个目录/文件名是否命中排除规则 */
export function isExcludedName(name) {
    return name.startsWith('.') || name.startsWith('~$') || DEFAULT_EXCLUDE_DIRS.has(name);
}
/**
 * 判断相对路径的任一分段是否命中排除规则。
 * 兼容 Windows（\）与 POSIX（/）分隔符。
 */
export function isExcludedPath(relativePath) {
    return relativePath.split(/[\\/]/).some(isExcludedName);
}

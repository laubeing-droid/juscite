/**
 * B1 导入扩展特性开关（main/renderer 共享单源，纯函数）。
 *
 * 默认关闭：新格式的解析器先以独立模块交付，导入入口接线（白名单/扫描/准入/UI）
 * 在 M1 稳定后由该开关放量；关闭时既有 7 种格式行为完全不变。
 *
 * 存储格式（settings 表 kv）：
 * - b1_import_enabled: '1' / 'true' 开启；未设置、'0'、'false' 或损坏值一律关闭。
 */
export const B1_IMPORT_ENABLED_KEY = 'b1_import_enabled';
/** 解析 B1 导入开关（仅显式 '1'/'true' 开启） */
export function parseB1ImportEnabled(raw) {
    if (raw === null || raw === undefined)
        return false;
    const value = raw.trim().toLowerCase();
    return value === '1' || value === 'true';
}
/** 布尔 → settings 存储值（与解析同源） */
export function serializeB1ImportEnabled(enabled) {
    return enabled ? '1' : '0';
}

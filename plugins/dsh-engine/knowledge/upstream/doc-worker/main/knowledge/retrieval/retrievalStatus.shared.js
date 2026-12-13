/**
 * 检索侧「文档状态白名单」的单一真值来源。
 *
 * 三路召回 / 全文检索 / 范围扫描 / 期限预筛都必须用同一份口径：
 * 任何一处漏加状态，都会出现「向量搜得到、全文搜不到」这类不一致。
 *
 * - `indexed`：读完了，正文完整
 * - `stale`：源文件有更新，旧版正文仍可检索（新版替换前的过渡态）
 * - `stopped`：视频被手动停止阅读，已读部分落库可检索；
 *   继续阅读完成后按版本机制整体替换（与 stale 同为「有旧版可读」语义）
 *
 * 纯常量模块（type-only import 不产生运行时依赖），可被 node --test 直测。
 */
export const READABLE_DOCUMENT_STATUSES = [
    'indexed',
    'stale',
    'stopped'
];
/** 原生 SQL 用的 IN 列表字面量（与上面数组同源，杜绝两处手写漂移） */
export const READABLE_DOCUMENT_STATUS_SQL_LIST = READABLE_DOCUMENT_STATUSES.map((status) => `'${status}'`).join(', ');

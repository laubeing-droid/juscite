/**
 * 知识库 chunk 全文索引（FTS5）的表名定义。
 *
 * 单独成一个 leaf 模块、而不是放在 textSearch.ts 里，是因为表名有三处使用方：
 * - 建表：workspaceService 的工作区 DDL
 * - 清理：删除文档时回收该文档的 FTS 行
 * - 检索：textSearch 的同步与查询
 *
 * 表名只要分散硬编码过一次，下次改分词口径时就会漏改某一处。本次把分词从
 * 「原文 unicode61」改成「CJK 逐字切分」、表名加 `_cjk` 后缀时，删除路径就漏了，
 * 于是一直在 DELETE 一张已经被丢弃的表——异常被 catch 吞掉，索引在磁盘上只增不减。
 *
 * 表名即版本：分词格式再变就再加后缀。新表为空会自然触发全量重建，不需要额外的
 * 版本标记；只靠行数自愈是不行的——改分词不改行数，chunkCount === ftsCount 恒成立，
 * 旧索引永远不会被重建，升级后变成「旧索引 + 新查询」的完全静默零命中。
 */
/** 当前分词格式（CJK 逐字切分）使用的索引表 */
export const FTS_TABLE = 'knowledge_chunks_fts_cjk';
/** 旧分词格式（原文 unicode61）的索引表，升级后应被丢弃 */
export const LEGACY_FTS_TABLE = 'knowledge_chunks_fts';
/**
 * 建表语句。
 *
 * 建表有两处调用方：迁移期（workspaceService 打开工作区时）与检索期
 * （textSearch 的兜底）。两份手写 DDL 迟早会漂移成「表名改了、分词口径没改」，
 * 因此这里只保留一份，任何一处都不允许再内联 CREATE VIRTUAL TABLE。
 */
export const FTS_DDL = `CREATE VIRTUAL TABLE IF NOT EXISTS ${FTS_TABLE} USING fts5(
      chunk_id UNINDEXED,
      case_id UNINDEXED,
      document_id UNINDEXED,
      content,
      tokenize = 'unicode61'
    );`;
/**
 * 建表（幂等，毫秒级）。
 *
 * 迁移期必须调用：存量库升级后旧表已被丢弃，若把建表推迟到「该案件第一次检索」，
 * 用户升级后第一次搜索就要在请求线程里同步建表 + 全量重建，表现为搜索卡住。
 */
export function ensureFtsTable(db) {
    db.exec(FTS_DDL);
}

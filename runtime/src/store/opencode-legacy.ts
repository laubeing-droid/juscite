/**
 * #165 S4.2 ⑨（§6.1 行3）：旧 OpenCode sidecar 数据库的固定格式导入器（具名
 * 只读映射，方案 §3.4 4.2「旧会话导入」）。
 *
 * 口径（S0 证据侦察钉定，2026-11-29）：
 *  - **只读取证**：入参必须是快照**副本**路径（原件绝不在本导入器打开——旧
 *    CLI 打开数据库会迁移/检查点，见 migration 表 38 行）；本文件恒以
 *    `readonly` 打开。快照纪cn-ref docs/internal（gitignored）与方案 §3.4 回退条。
 *  - **先 integrity_check**：只读打开后第一步 `PRAGMA integrity_check`——
 *    「查询成功 ≠ 库完好」（损坏演示：普通查询仍可返回 89 行而
 *    integrity_check 具名报 btreeInitPage error）。非 ok = 具名拒绝。
 *  - **固定 1.19.5 格式**：session/message/part 三表（列名实查钉定：
 *    session(id,version,...)/message(id,session_id,data)/part(id,message_id,
 *    session_id,data)；message.data.role ∈ user|assistant；part.data.type ∈
 *    text|reasoning|tool|step-start|step-finish；tool part 的
 *    callID/state.{status,input,output}）。schema/version 不对 = 具名拒绝隔离。
 *  - **主权/owner 校验**：Juscite 线程经 threads.opencode_session（只读映射）
 *    定位；无绑定的 session 不导入（owner 不可证）。
 *  - **幂等**：合成 legacy 回合 id = `turn_legacy_<sessionId>` 确定性主键——
 *    重复导入返回 duplicate 回执，绝不复制条目。
 *  - **投影面**：导入条目落为该线程一个已提交 legacy 回合的 items（user 正文/
 *    助理正文/工具对，按原消息时间排序），下一轮 Pi execute 以已提交投影恢复
 *    时自然并入前缀（用户首条输入与每个工具结果恰好一次；引擎专有 reasoning
 *    签名不复制——方案 §3.4 4.2「不复制引擎专有推理签名到不匹配的模型」）。
 *  - **压缩元数据**：session.time_compacting 非空 = 该会话存在旧压缩痕迹 →
 *    回执具名 note（供降级/只读出口判定，不伪造压缩边界）。
 */
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import type { Store } from './db.js';
import type { TurnItem } from '../contract/types.js';

/** 固定格式版本（OpenCode sidecar 钉定 1.19.5；S0 快照实查 version 同值）。 */
export const LEGACY_OPENCODE_VERSION = '1.19.5';

export interface LegacyImportReceipt {
  status: 'imported' | 'duplicate' | 'rejected';
  /** rejected/duplicate 时的具名原因（用户可读；stderr 同步行）。 */
  reason?: string;
  sessionId?: string;
  /** 绑定的 Juscite 线程（owner 校验产物）。 */
  threadId?: string;
  threadCaseId?: string | null;
  threadWorkspace?: string | null;
  schema?: `opencode-${string}`;
  imported?: {
    userMessages: number;
    assistantTexts: number;
    toolPairs: number;
    /** 引擎专有签名（reasoning part）/步进标记/未知类型——不复制只计数。 */
    partsSkipped: number;
    skippedPartTypes?: string[];
  };
  /** 旧压缩痕迹（session.time_compacting 非空）具名提示。 */
  compactionNote?: string;
}

/** 固定格式校验所需的列（实查钉定；缺列 = 未知 schema 具名拒绝）。 */
const REQUIRED_COLUMNS: Record<string, string[]> = {
  session: ['id', 'version', 'time_compacting'],
  message: ['id', 'session_id', 'data', 'time_created'],
  part: ['id', 'message_id', 'session_id', 'data', 'time_created'],
};

function namedLog(line: string): void {
  process.stderr.write(`[juscite] opencode-legacy: ${line}\n`);
}

export function importLegacyOpencodeSession(input: {
  store: Store;
  /** OpenCode sidecar SQLite 的快照**副本**路径（绝不传原件；恒只读打开）。 */
  snapshotPath: string;
  sessionId: string;
  /** 期望版本（缺省 1.19.5；不匹配 = 具名拒绝隔离）。 */
  expectedVersion?: string;
}): LegacyImportReceipt {
  const { store, snapshotPath, sessionId } = input;
  const expectedVersion = input.expectedVersion ?? LEGACY_OPENCODE_VERSION;
  if (!sessionId?.trim()) return { status: 'rejected', reason: 'sessionId is required' };
  if (!snapshotPath?.trim() || !existsSync(snapshotPath)) {
    return { status: 'rejected', reason: `snapshot copy not found: ${snapshotPath}`, sessionId };
  }
  // 只读打开（fileMustExist + readonly）：原件永不迁移/检查点
  let db: Database.Database;
  try {
    db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  } catch (err) {
    return { status: 'rejected', reason: `snapshot open failed: ${String((err as Error)?.message ?? err)}`, sessionId };
  }
  try {
    // 先 integrity_check（查询成功 ≠ 库完好——S0 损坏演示钉定口径）。
    // 非 SQLite 文件（SQLITE_NOTADB）在 pragma 处爆出——一并按损坏口径具名拒绝。
    let integrity: unknown;
    try {
      integrity = db.pragma('integrity_check', { simple: true });
    } catch (err) {
      integrity = `not a readable sqlite database: ${String((err as Error)?.message ?? err)}`;
    }
    if (integrity !== 'ok') {
      const reason = `integrity_check failed: ${String(integrity)}`;
      namedLog(`${reason} (session ${sessionId}) - snapshot isolated, nothing imported`);
      return { status: 'rejected', reason, sessionId };
    }
    // 固定格式 schema 校验（缺表/缺列 = 未知 schema，具名拒绝隔离）
    for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
      const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table) as { name?: string } | undefined;
      if (!row?.name) {
        const reason = `unknown schema: required table '${table}' missing`;
        namedLog(`${reason} (session ${sessionId}) - nothing imported`);
        return { status: 'rejected', reason, sessionId };
      }
      const cols = new Set<string>((db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name));
      const missing = columns.filter((c) => !cols.has(c));
      if (missing.length > 0) {
        const reason = `unknown schema: table '${table}' missing column(s) ${missing.join(', ')}`;
        namedLog(`${reason} (session ${sessionId}) - nothing imported`);
        return { status: 'rejected', reason, sessionId };
      }
    }
    const sessionRow = db.prepare('SELECT id, version, time_compacting FROM session WHERE id = ?').get(sessionId) as
      | { id: string; version: string | null; time_compacting: number | null }
      | undefined;
    if (!sessionRow) {
      return { status: 'rejected', reason: `session ${sessionId} not found in snapshot`, sessionId };
    }
    if (sessionRow.version !== expectedVersion) {
      const reason = `schema version mismatch: snapshot session version '${sessionRow.version ?? ''}' != pinned ${expectedVersion}`;
      namedLog(`${reason} - session isolated, nothing imported`);
      return { status: 'rejected', reason, sessionId };
    }
    // owner/主权校验：Juscite 线程经只读映射定位（无绑定 = 不可证主权，不导入）
    const thread = store.findThreadBySession(sessionId);
    if (!thread) {
      const reason = `no Juscite thread binds opencode_session ${sessionId} (ownership unprovable) - nothing imported`;
      namedLog(reason);
      return { status: 'rejected', reason, sessionId };
    }
    // 幂等：确定性 legacy 回合主键
    const legacyTurnId = `turn_legacy_${sessionId}`;
    if (store.getTurn(legacyTurnId)) {
      return {
        status: 'duplicate',
        sessionId,
        threadId: thread.id,
        threadCaseId: thread.case_id ?? null,
        threadWorkspace: thread.workspace ?? null,
        schema: `opencode-${expectedVersion}`,
        reason: 'already imported (deterministic legacy turn present)',
        ...(sessionRow.time_compacting ? { compactionNote: `session had legacy compaction metadata (time_compacting set)` } : {}),
      };
    }
    // 读取并映射（原消息时间排序；parts 不跨 message 乱序）
    const messages = db
      .prepare('SELECT id, data, time_created FROM message WHERE session_id = ? ORDER BY time_created, rowid')
      .all(sessionId) as Array<{ id: string; data: string; time_created: number }>;
    const partsByMessage = new Map<string, Array<{ id: string; data: string; time_created: number }>>();
    for (const p of db
      .prepare('SELECT id, message_id, data, time_created FROM part WHERE session_id = ? ORDER BY time_created, rowid')
      .all(sessionId) as Array<{ id: string; message_id: string; data: string; time_created: number }>) {
      const list = partsByMessage.get(p.message_id) ?? [];
      list.push(p);
      partsByMessage.set(p.message_id, list);
    }
    const items: TurnItem[] = [];
    let userMessages = 0;
    let assistantTexts = 0;
    let toolPairs = 0;
    let partsSkipped = 0;
    const skippedPartTypes = new Set<string>();
    const baseMs = Number.isFinite(sessionRow.time_compacting) && sessionRow.time_compacting ? sessionRow.time_compacting : Date.now();
    let seq = 0;
    const push = (item: Omit<TurnItem, 'id' | 'turnId' | 'threadId' | 'createdAt'> & { createdAtMs: number }): void => {
      seq += 1;
      items.push({
        ...item,
        id: `item_legacy_${sessionId}_${seq}`,
        turnId: legacyTurnId,
        threadId: thread.id,
        createdAt: new Date(item.createdAtMs).toISOString(),
      } as TurnItem);
    };
    let parseFailures = 0;
    for (const msg of messages) {
      let data: { role?: string };
      try {
        data = JSON.parse(msg.data) as { role?: string };
      } catch {
        parseFailures += 1;
        partsSkipped += 1;
        continue;
      }
      const parts = partsByMessage.get(msg.id) ?? [];
      if (data.role === 'user') {
        const texts: string[] = [];
        for (const p of parts) {
          let pd: { type?: string; text?: string };
          try {
            pd = JSON.parse(p.data) as { type?: string; text?: string };
          } catch {
            partsSkipped += 1;
            continue;
          }
          if (pd.type === 'text' && typeof pd.text === 'string' && pd.text.trim()) texts.push(pd.text);
          else {
            partsSkipped += 1;
            skippedPartTypes.add(String(pd.type ?? 'unknown'));
          }
        }
        if (texts.length === 0) continue;
        userMessages += 1;
        push({
          role: 'user',
          status: 'completed',
          kind: 'user_message',
          text: texts.join('\n\n'),
          displayText: texts.join('\n\n'),
          createdAtMs: msg.time_created,
        });
      } else if (data.role === 'assistant') {
        for (const p of parts) {
          let pd: { type?: string; text?: string; tool?: string; callID?: string; state?: { status?: string; input?: unknown; output?: unknown } };
          try {
            pd = JSON.parse(p.data) as typeof pd;
          } catch {
            partsSkipped += 1;
            continue;
          }
          if (pd.type === 'text' && typeof pd.text === 'string' && pd.text.trim()) {
            assistantTexts += 1;
            push({ role: 'assistant', status: 'completed', kind: 'assistant_text', text: pd.text, createdAtMs: p.time_created });
          } else if (pd.type === 'tool' && typeof pd.tool === 'string' && typeof pd.callID === 'string') {
            // 工具对：完成/错误状态成对导入；非终态（在途）隔离计数——真实状态
            // 留在旧账，投影不虚构完成
            const status = pd.state?.status;
            if (status !== 'completed' && status !== 'error') {
              partsSkipped += 1;
              skippedPartTypes.add(`tool:${status ?? 'unknown'}`);
              continue;
            }
            toolPairs += 1;
            push({
              role: 'tool',
              status: status === 'error' ? 'failed' : 'completed',
              kind: 'tool_call',
              toolName: pd.tool,
              callId: pd.callID,
              toolKind: 'tool_call',
              arguments: (pd.state?.input ?? {}) as Record<string, unknown>,
              createdAtMs: p.time_created,
            });
            push({
              role: 'tool',
              status: status === 'error' ? 'failed' : 'completed',
              kind: 'tool_result',
              toolName: pd.tool,
              callId: pd.callID,
              toolKind: 'tool_call',
              output: typeof pd.state?.output === 'string' ? pd.state.output : JSON.stringify(pd.state?.output ?? ''),
              isError: status === 'error',
              createdAtMs: p.time_created,
            });
          } else {
            // reasoning（引擎专有签名）/step-start/step-finish/未知类型：不复制只计数
            partsSkipped += 1;
            skippedPartTypes.add(String(pd.type ?? 'unknown'));
          }
        }
      } else {
        partsSkipped += 1;
        skippedPartTypes.add(`message-role:${String(data.role ?? 'unknown')}`);
      }
    }
    if (items.length === 0) {
      const reason = `no importable content (user/assistant/tool parts empty${parseFailures > 0 ? `; ${parseFailures} unparseable message row(s)` : ''})`;
      namedLog(`${reason} (session ${sessionId}) - nothing imported`);
      return { status: 'rejected', reason, sessionId };
    }
    // 合成已提交 legacy 回合（created_at 取最早消息时间——投影时序保持原序）
    const firstMs = messages[0]?.time_created;
    store.createTurn({
      id: legacyTurnId,
      thread_id: thread.id,
      status: 'completed',
      ...(Number.isFinite(firstMs) ? { created_at: firstMs } : {}),
    });
    for (const item of items) store.createItem(item);
    namedLog(
      `imported legacy session ${sessionId} -> thread ${thread.id}: ${userMessages} user / ${assistantTexts} assistant / ${toolPairs} tool pair(s), ${partsSkipped} part(s) skipped (${[...skippedPartTypes].join(',') || 'none'})`,
    );
    return {
      status: 'imported',
      sessionId,
      threadId: thread.id,
      threadCaseId: thread.case_id ?? null,
      threadWorkspace: thread.workspace ?? null,
      schema: `opencode-${expectedVersion}`,
      imported: { userMessages, assistantTexts, toolPairs, partsSkipped, skippedPartTypes: [...skippedPartTypes] },
      ...(sessionRow.time_compacting ? { compactionNote: 'session had legacy compaction metadata (time_compacting set); projection carries no fabricated compaction boundary' } : {}),
    };
  } finally {
    db.close();
  }
}

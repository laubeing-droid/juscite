/**
 * #165 S4.2 ⑨：旧 OpenCode sidecar 数据库固定格式（1.19.5）只读导入器。
 * 入参必须是快照副本（readonly 打开 + 先 integrity_check + schema/version/owner 校验 + 幂等）。
 */
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import type { Store } from './db.js';
import type { TurnItem } from '../contract/types.js';
import { errorMessage, safeJsonParse } from '../shared/runtime-utils.js';

export const LEGACY_OPENCODE_VERSION = '1.19.5';

export interface LegacyImportReceipt {
  status: 'imported' | 'duplicate' | 'rejected';
  reason?: string;
  sessionId?: string;
  threadId?: string;
  threadCaseId?: string | null;
  threadWorkspace?: string | null;
  schema?: `opencode-${string}`;
  imported?: { userMessages: number; assistantTexts: number; toolPairs: number; partsSkipped: number; skippedPartTypes?: string[] };
  compactionNote?: string;
}

const REQUIRED_COLUMNS: Record<string, string[]> = {
  session: ['id', 'version', 'time_compacting'],
  message: ['id', 'session_id', 'data', 'time_created'],
  part: ['id', 'message_id', 'session_id', 'data', 'time_created'],
};

type MsgRow = { id: string; data: string; time_created: number };
type PartRow = { id: string; message_id: string; data: string; time_created: number };
type SessionRow = { id: string; version: string | null; time_compacting: number | null };

const namedLog = (line: string): void => { process.stderr.write(`[juscite] opencode-legacy: ${line}\n`); };

function validateSnapshotSchema(db: Database.Database, sessionId: string, expectedVersion: string): { session?: SessionRow; error?: string } {
  let integrity: unknown;
  try { integrity = db.pragma('integrity_check', { simple: true }); }
  catch (err) { integrity = `not a readable sqlite database: ${errorMessage(err)}`; }
  if (integrity !== 'ok') {
    const reason = `integrity_check failed: ${String(integrity)}`;
    namedLog(`${reason} (session ${sessionId}) - snapshot isolated, nothing imported`);
    return { error: reason };
  }
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table) as { name?: string } | undefined;
    if (!row?.name) {
      const reason = `unknown schema: required table '${table}' missing`;
      namedLog(`${reason} (session ${sessionId}) - nothing imported`);
      return { error: reason };
    }
    const cols = new Set((db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name));
    const missing = columns.filter((c) => !cols.has(c));
    if (missing.length > 0) {
      const reason = `unknown schema: table '${table}' missing column(s) ${missing.join(', ')}`;
      namedLog(`${reason} (session ${sessionId}) - nothing imported`);
      return { error: reason };
    }
  }
  const session = db.prepare('SELECT id, version, time_compacting FROM session WHERE id = ?').get(sessionId) as SessionRow | undefined;
  if (!session) return { error: `session ${sessionId} not found in snapshot` };
  if (session.version !== expectedVersion) {
    const reason = `schema version mismatch: snapshot session version '${session.version ?? ''}' != pinned ${expectedVersion}`;
    namedLog(`${reason} - session isolated, nothing imported`);
    return { error: reason };
  }
  return { session };
}

interface CollectState {
  items: TurnItem[];
  userMessages: number; assistantTexts: number; toolPairs: number;
  partsSkipped: number; parseFailures: number; skippedPartTypes: Set<string>;
  push: (item: Omit<TurnItem, 'id' | 'turnId' | 'threadId' | 'createdAt'> & { createdAtMs: number }) => void;
}

function collectAssistantParts(parts: PartRow[], st: CollectState): void {
  type PartData = { type?: string; text?: string; tool?: string; callID?: string; state?: { status?: string; input?: unknown; output?: unknown } };
  for (const p of parts) {
    const pd = safeJsonParse<PartData | null>(p.data, null);
    if (!pd) { st.partsSkipped += 1; continue; }
    if (pd.type === 'text' && typeof pd.text === 'string' && pd.text.trim()) {
      st.assistantTexts += 1;
      st.push({ role: 'assistant', status: 'completed', kind: 'assistant_text', text: pd.text, createdAtMs: p.time_created });
    } else if (pd.type === 'tool' && typeof pd.tool === 'string' && typeof pd.callID === 'string') {
      const status = pd.state?.status;
      if (status !== 'completed' && status !== 'error') {
        st.partsSkipped += 1; st.skippedPartTypes.add(`tool:${status ?? 'unknown'}`); continue;
      }
      st.toolPairs += 1;
      const itemStatus = status === 'error' ? 'failed' : 'completed';
      st.push({ role: 'tool', status: itemStatus, kind: 'tool_call', toolName: pd.tool, callId: pd.callID, toolKind: 'tool_call', arguments: (pd.state?.input ?? {}) as Record<string, unknown>, createdAtMs: p.time_created });
      st.push({ role: 'tool', status: itemStatus, kind: 'tool_result', toolName: pd.tool, callId: pd.callID, toolKind: 'tool_call', output: typeof pd.state?.output === 'string' ? pd.state.output : JSON.stringify(pd.state?.output ?? ''), isError: status === 'error', createdAtMs: p.time_created });
    } else {
      st.partsSkipped += 1; st.skippedPartTypes.add(String(pd.type ?? 'unknown'));
    }
  }
}

function collectLegacyItems(db: Database.Database, sessionId: string, legacyTurnId: string, threadId: string) {
  const messages = db.prepare('SELECT id, data, time_created FROM message WHERE session_id = ? ORDER BY time_created, rowid').all(sessionId) as MsgRow[];
  const partsByMessage = new Map<string, PartRow[]>();
  for (const p of db.prepare('SELECT id, message_id, data, time_created FROM part WHERE session_id = ? ORDER BY time_created, rowid').all(sessionId) as PartRow[]) {
    const list = partsByMessage.get(p.message_id) ?? [];
    list.push(p);
    partsByMessage.set(p.message_id, list);
  }
  let seq = 0;
  const st: CollectState = {
    items: [], userMessages: 0, assistantTexts: 0, toolPairs: 0, partsSkipped: 0, parseFailures: 0, skippedPartTypes: new Set(),
    push: (item) => {
      seq += 1;
      st.items.push({ ...item, id: `item_legacy_${sessionId}_${seq}`, turnId: legacyTurnId, threadId, createdAt: new Date(item.createdAtMs).toISOString() } as TurnItem);
    },
  };
  for (const msg of messages) {
    const data = safeJsonParse<{ role?: string } | null>(msg.data, null);
    if (!data) { st.parseFailures += 1; st.partsSkipped += 1; continue; }
    const parts = partsByMessage.get(msg.id) ?? [];
    if (data.role === 'user') {
      const texts: string[] = [];
      for (const p of parts) {
        const pd = safeJsonParse<{ type?: string; text?: string } | null>(p.data, null);
        if (!pd) { st.partsSkipped += 1; continue; }
        if (pd.type === 'text' && typeof pd.text === 'string' && pd.text.trim()) texts.push(pd.text);
        else { st.partsSkipped += 1; st.skippedPartTypes.add(String(pd.type ?? 'unknown')); }
      }
      if (!texts.length) continue;
      st.userMessages += 1;
      const joined = texts.join('\n\n');
      st.push({ role: 'user', status: 'completed', kind: 'user_message', text: joined, displayText: joined, createdAtMs: msg.time_created });
    } else if (data.role === 'assistant') {
      collectAssistantParts(parts, st);
    } else {
      st.partsSkipped += 1; st.skippedPartTypes.add(`message-role:${String(data.role ?? 'unknown')}`);
    }
  }
  return { st, firstMs: messages[0]?.time_created };
}

export function importLegacyOpencodeSession(input: { store: Store; snapshotPath: string; sessionId: string; expectedVersion?: string }): LegacyImportReceipt {
  const { store, snapshotPath, sessionId } = input;
  const expectedVersion = input.expectedVersion ?? LEGACY_OPENCODE_VERSION;
  if (!sessionId?.trim()) return { status: 'rejected', reason: 'sessionId is required' };
  if (!snapshotPath?.trim() || !existsSync(snapshotPath)) return { status: 'rejected', reason: `snapshot copy not found: ${snapshotPath}`, sessionId };
  let db: Database.Database;
  try { db = new Database(snapshotPath, { readonly: true, fileMustExist: true }); }
  catch (err) { return { status: 'rejected', reason: `snapshot open failed: ${errorMessage(err)}`, sessionId }; }
  try {
    const check = validateSnapshotSchema(db, sessionId, expectedVersion);
    if (check.error || !check.session) return { status: 'rejected', reason: check.error, sessionId };
    const thread = store.findThreadBySession(sessionId);
    if (!thread) {
      const reason = `no Juscite thread binds opencode_session ${sessionId} (ownership unprovable) - nothing imported`;
      namedLog(reason);
      return { status: 'rejected', reason, sessionId };
    }
    const legacyTurnId = `turn_legacy_${sessionId}`;
    const base = { sessionId, threadId: thread.id, threadCaseId: thread.case_id ?? null, threadWorkspace: thread.workspace ?? null, schema: `opencode-${expectedVersion}` as const };
    if (store.getTurn(legacyTurnId)) {
      return { status: 'duplicate', ...base, reason: 'already imported (deterministic legacy turn present)', ...(check.session.time_compacting ? { compactionNote: 'session had legacy compaction metadata (time_compacting set)' } : {}) };
    }
    const { st, firstMs } = collectLegacyItems(db, sessionId, legacyTurnId, thread.id);
    if (st.items.length === 0) {
      const reason = `no importable content (user/assistant/tool parts empty${st.parseFailures > 0 ? `; ${st.parseFailures} unparseable message row(s)` : ''})`;
      namedLog(`${reason} (session ${sessionId}) - nothing imported`);
      return { status: 'rejected', reason, sessionId };
    }
    store.createTurn({ id: legacyTurnId, thread_id: thread.id, status: 'completed', ...(Number.isFinite(firstMs) ? { created_at: firstMs } : {}) });
    for (const item of st.items) store.createItem(item);
    const skippedPartTypes = [...st.skippedPartTypes];
    namedLog(`imported legacy session ${sessionId} -> thread ${thread.id}: ${st.userMessages} user / ${st.assistantTexts} assistant / ${st.toolPairs} tool pair(s), ${st.partsSkipped} part(s) skipped (${skippedPartTypes.join(',') || 'none'})`);
    return {
      status: 'imported', ...base,
      imported: { userMessages: st.userMessages, assistantTexts: st.assistantTexts, toolPairs: st.toolPairs, partsSkipped: st.partsSkipped, skippedPartTypes },
      ...(check.session.time_compacting ? { compactionNote: 'session had legacy compaction metadata (time_compacting set); projection carries no fabricated compaction boundary' } : {}),
    };
  } finally {
    db.close();
  }
}

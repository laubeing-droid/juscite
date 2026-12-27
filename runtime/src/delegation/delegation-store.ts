/**
 * A8 子代理委派数据模型、文件账本、聚合统计与文档范围校验。
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { runtimeFetch } from '../tools/runtime-face.js';
import { RuntimeApiError } from '../contract/types.js';

export interface ChildRunUsage {
  promptTokens: number; completionTokens: number; reasoningTokens: number;
  totalTokens: number; cachedTokens?: number; costUsd?: number; turns: number;
}
export type ChildRunStatus = 'running' | 'completed' | 'failed' | 'aborted';
export interface ChildRunRecord {
  documentIds?: string[]; documentRevisions?: number[]; continueChildId?: string; caseId?: string;
  id: string; parentThreadId: string; parentTurnId: string; label?: string; prompt: string;
  workspace?: string; model?: string; status: ChildRunStatus; summary?: string; error?: string;
  usage: ChildRunUsage; createdAt: string; updatedAt: string; callId?: string;
  childThreadId: string; childTurnId: string;
}
export interface ChildRunWire {
  parentThreadId: string; parentTurnId: string; childId: string;
  childLabel?: string; childStatus: ChildRunStatus; childSeq: number;
}
export interface DelegationConfig { enabled: boolean; maxParallel: number; maxChildRuns: number }
export interface ChildRunAggregate {
  key: string; label?: string; model?: string; runs: number; completed: number; failed: number; aborted: number;
  promptTokens: number; completionTokens: number; totalTokens: number; averageTotalTokens: number;
  costUsd?: number; averageCostUsd?: number;
}
export interface DelegationDiagnostics {
  maxParallel: number; maxChildRuns: number; enabled: boolean; active: number;
  childRuns: ChildRunRecord[]; aggregates: ChildRunAggregate[];
}
export interface ChildRequest {
  parentThreadId: string; parentTurnId: string; callId?: string; label?: string;
  prompt: string; workspace?: string; model?: string; documentIds?: string[]; continueChildId?: string;
}

export const DEFAULT_DELEGATION_CONFIG: DelegationConfig = { enabled: true, maxParallel: 2, maxChildRuns: 8 };

export function delegationConfigFromEnv(): DelegationConfig {
  const off = ['off', '0', 'false'].includes(String(process.env.JUSCITE_SUBAGENTS ?? '').trim().toLowerCase());
  const num = (name: string, fb: number) => { const r = Number(process.env[name]); return Number.isFinite(r) && r >= 0 ? Math.floor(r) : fb; };
  return {
    enabled: !off,
    maxParallel: num('JUSCITE_SUBAGENTS_MAX_PARALLEL', DEFAULT_DELEGATION_CONFIG.maxParallel),
    maxChildRuns: num('JUSCITE_SUBAGENTS_MAX_CHILD_RUNS', DEFAULT_DELEGATION_CONFIG.maxChildRuns),
  };
}

export class FileDelegationStore {
  constructor(readonly rootDir: string) {}
  async upsert(record: ChildRunRecord): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    const filePath = join(this.rootDir, `${record.id}.json`), temp = `${filePath}.${randomUUID()}.tmp`;
    try { await writeFile(temp, JSON.stringify(record, null, 2), 'utf8'); await rename(temp, filePath); }
    finally { await rm(temp, { force: true }); }
  }
  async list(parentThreadId?: string): Promise<ChildRunRecord[]> {
    await mkdir(this.rootDir, { recursive: true });
    const entries = await readdir(this.rootDir);
    const records = await Promise.all(
      entries.filter((e) => e.endsWith('.json')).map((e) => readFile(join(this.rootDir, e), 'utf8').then((t) => JSON.parse(t) as ChildRunRecord)),
    );
    return records.filter((r): r is ChildRunRecord => Boolean(r?.id && r?.status))
      .filter((r) => !parentThreadId || r.parentThreadId === parentThreadId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}

export function aggregateChildRuns(records: ChildRunRecord[]): ChildRunAggregate[] {
  const buckets = new Map<string, ChildRunAggregate>();
  for (const r of records) {
    const label = r.label?.trim() || undefined, model = r.model?.trim() || undefined;
    const key = `${label ?? 'unlabeled'}:${model ?? 'default'}`;
    const b = buckets.get(key) ?? {
      key, ...(label ? { label } : {}), ...(model ? { model } : {}),
      runs: 0, completed: 0, failed: 0, aborted: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, averageTotalTokens: 0,
    };
    b.runs += 1;
    if (r.status === 'completed') b.completed += 1; else if (r.status === 'failed') b.failed += 1; else if (r.status === 'aborted') b.aborted += 1;
    b.promptTokens += r.usage.promptTokens; b.completionTokens += r.usage.completionTokens; b.totalTokens += r.usage.totalTokens;
    if (r.usage.costUsd !== undefined) b.costUsd = (b.costUsd ?? 0) + r.usage.costUsd;
    b.averageTotalTokens = b.runs > 0 ? b.totalTokens / b.runs : 0;
    if (b.costUsd !== undefined && b.runs > 0) b.averageCostUsd = b.costUsd / b.runs;
    buckets.set(key, b);
  }
  return [...buckets.values()].sort((a, b) => b.runs - a.runs || b.totalTokens - a.totalTokens || a.key.localeCompare(b.key));
}

export function budgetRefusal(message: string): RuntimeApiError {
  const code = message.includes('disabled') ? 'policy_blocked' : 'conflict';
  return new RuntimeApiError(code, message, code === 'policy_blocked' ? 403 : 409);
}

export function refuse(reason: string): never { throw new RuntimeApiError('policy_blocked', reason, 403); }

export function canonicalWorkspace(p?: string): string {
  if (!p || !isAbsolute(p)) refuse('delegation_workspace_required: 请先选择案件工作区');
  try { const resolved = realpathSync.native(p!); if (statSync(resolved).isDirectory()) return resolved; }
  catch { refuse('delegation_workspace_unavailable'); }
  refuse('delegation_workspace_invalid');
}

export function cleanBrief(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\u0085\u2028-\u202e\u2066-\u2069]+/g, ' ').replaceAll('<', '＜').replaceAll('>', '＞').trim();
}

export async function readDelegationScope(threadId: string, caseId: string | null | undefined, ids: string[], signal: AbortSignal) {
  if (!ids.length) return [];
  if (!caseId) refuse('delegation_case_required');
  const prefix = '/v1/dsh/plugin-api/api/juscite-';
  const selections = async () => {
    const result = await runtimeFetch(`${prefix}workspace/presentations?${new URLSearchParams({ threadId })}`, { signal });
    if (result.status !== 200 || !Array.isArray(result.body?.selections)) refuse('delegation_selection_denied');
    return ids.map((id) => {
      const recs = result.body.selections.filter((r: any) => r.selected && r.kind === 'document' && r.caseId === caseId && r.threadId === threadId && r.sourceId === id);
      if (recs.length !== 1) refuse('delegation_document_out_of_scope');
      return recs[0].revision as string;
    });
  };
  const revisions = await selections();
  const documents = [];
  let size = 0;
  for (const [i, id] of ids.entries()) {
    const result = await runtimeFetch(`${prefix}docs/documents/get?${new URLSearchParams({ id, caseId: caseId! })}`, { signal });
    const doc = result.body?.document;
    if (result.status !== 200 || doc?.case_id !== caseId || doc.id !== id || String(doc.revision) !== revisions[i]
      || !Number.isSafeInteger(doc.revision) || typeof doc.content !== 'string' || !doc.content.trim()) refuse('delegation_document_unavailable');
    size += Buffer.byteLength(doc.content);
    if (size > 120_000) refuse('delegation_document_budget');
    documents.push({ id, revision: doc.revision, text: doc.content as string });
  }
  if ((await selections()).some((rev, i) => rev !== revisions[i])) refuse('delegation_document_changed');
  return documents;
}

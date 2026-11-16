/**
 * data_compliance - model-facing executor (B3 legal tool).
 *
 * Original juscite-Kun版 adapter: dist/adapters/tool/builtin-data-compliance-tool.js
 * (read 2026-11-15 for .tmp-bughunt/audit/named-caliber-1.md §B1 per-tool
 * table). The original executed an in-process task service directly; this
 * runtime exposes the same service through the /data-compliance/* HTTP face,
 * so the executor talks to the runtime exactly like approvals/ask and
 * user-inputs/ask do.
 *
 *   action=review|desensitize with mode=text|file -> POST /data-compliance/tasks
 *     (201 {task_id}), then poll the internal raw task-state face until
 *     completed/failed (1s cadence, 45s cap - original MAX_POLL_MS);
 *   action=poll -> GET the same raw state once.
 *
 * B6 工具结果流式: every intermediate poll state (pending/running) streams as
 * an onUpdate snapshot ({...task view, task_id, partial: true} - the original
 * live-output semantics: accumulated snapshot frames marked partial,
 * builtin-bash-tool.js emitUpdate); the terminal state stays on the normal
 * result path (final shape per the audit §B1 per-tool table, unchanged).
 *
 * Output shape mirrors the original formatTaskResult field by field. Expected
 * refusals are structured isError outputs, never thrown protocol errors.
 */
import { stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { formatDataComplianceTask, complianceDownloadContentType, type DataComplianceTaskState } from '../server/data-compliance.js';
import { runtimeFetch } from './runtime-face.js';
import { ToolError, ToolResultIsError } from './tool-result.js';

export const DATA_COMPLIANCE_TOOL_NAME = 'data_compliance';
const POLL_INTERVAL_MS = 1_000;
const MAX_POLL_MS = 45_000;

/** B6: executor-side streaming callback (original execute(args,ctx,onUpdate)
 * third parameter). A snapshot update = {output, isError} like the original
 * host wrapped it (local-tool-host.js:113-126). */
export type ToolStreamUpdateFn = (update: { output: unknown; isError?: boolean }) => Promise<void>;

function resolveToolPath(candidate: string, workspace: string | undefined): string {
  const trimmed = candidate.trim();
  if (isAbsolute(trimmed)) return trimmed;
  return resolve(workspace?.trim() || process.cwd(), trimmed);
}

async function readTaskState(taskId: string): Promise<DataComplianceTaskState | null> {
  const res = await runtimeFetch(`/v1/runtime/data-compliance/tasks/${encodeURIComponent(taskId)}`);
  if (res.status !== 200 || !res.body?.task) return null;
  return res.body.task as DataComplianceTaskState;
}

async function pollTaskUntilDone(taskId: string, onProgress?: ToolStreamUpdateFn): Promise<DataComplianceTaskState | null> {
  const start = Date.now();
  for (;;) {
    const task = await readTaskState(taskId);
    if (!task) throw new ToolError('任务不存在');
    if (task.status === 'completed' || task.status === 'failed') return task;
    // B6: stream the intermediate state before waiting (accumulated snapshot,
    // partial marker inside the payload - the terminal state rides the final
    // result path so the audit shape table stays exact)
    if (onProgress) {
      await onProgress({ output: { ...formatDataComplianceTask(task), task_id: taskId, partial: true }, isError: false });
    }
    if (Date.now() - start > MAX_POLL_MS) return task;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, POLL_INTERVAL_MS));
  }
}

export interface DataComplianceToolContext {
  threadId: string;
  workspace?: string;
}

export async function dataComplianceTool(
  args: Record<string, unknown>,
  ctx: DataComplianceToolContext,
  onProgress?: ToolStreamUpdateFn,
): Promise<Record<string, unknown> | ToolResultIsError> {
  const action = typeof args.action === 'string' ? args.action : '';
  if (action === 'poll') {
    const taskId = String(args.task_id ?? '').trim();
    if (!taskId) return new ToolResultIsError({ error: 'action=poll 时需要提供 task_id' });
    const task = await readTaskState(taskId);
    return formatDataComplianceTask(task);
  }
  if (action !== 'review' && action !== 'desensitize') {
    return new ToolResultIsError({ error: `不支持的 action: ${action}` });
  }
  const mode = typeof args.mode === 'string' ? args.mode : 'text';
  const documentName =
    typeof args.document_name === 'string' && args.document_name.trim()
      ? args.document_name.trim()
      : `agent-${action}-${new Date().toISOString()}`;
  let inputText: string | undefined;
  let file: { name: string; type: string; filePath: string } | undefined;
  if (mode === 'file') {
    const rawFilePath = typeof args.file_path === 'string' ? args.file_path : '';
    if (!rawFilePath.trim()) return new ToolResultIsError({ error: 'mode=file 时需要提供 file_path' });
    const resolvedFilePath = resolveToolPath(rawFilePath, ctx.workspace);
    try {
      const info = await stat(resolvedFilePath);
      if (!info.isFile()) throw new Error('not a regular file');
    } catch (err) {
      return new ToolResultIsError({ error: `读取文件失败: ${String((err as Error)?.message ?? err)}` });
    }
    file = { name: basename(resolvedFilePath) || 'upload', type: complianceDownloadContentType(resolvedFilePath), filePath: resolvedFilePath };
  } else {
    const text = typeof args.text === 'string' ? args.text : '';
    if (!text.trim()) return new ToolResultIsError({ error: 'mode=text 时需要提供非空 text' });
    inputText = text.trim();
  }
  const explicitOutputDir =
    action === 'desensitize' && typeof args.output_dir === 'string'
      ? args.output_dir.trim()
        ? resolveToolPath(args.output_dir, ctx.workspace)
        : undefined
      : undefined;
  // original default: desensitize artifacts land in the conversation
  // workspace (never the worker-internal task dir); without a workspace fall
  // back to the input file's directory.
  let defaultOutputDir: string | undefined;
  if (action === 'desensitize' && !explicitOutputDir) {
    defaultOutputDir = ctx.workspace?.trim() || undefined;
    if (!defaultOutputDir && file) defaultOutputDir = dirname(file.filePath);
  }
  const outputFormat =
    action === 'desensitize' && (args.output_format === 'md' || args.output_format === 'docx' || args.output_format === 'txt')
      ? args.output_format
      : undefined;
  const created = await runtimeFetch('/data-compliance/tasks', {
    method: 'POST',
    body: {
      mode: action,
      documentName,
      ...(inputText !== undefined ? { inputText } : {}),
      ...(file ? { file } : {}),
      reviewType: action === 'review' && args.review_type === 'code' ? 'code' : 'document',
      ...(explicitOutputDir ?? defaultOutputDir ? { outputDir: explicitOutputDir ?? defaultOutputDir } : {}),
      ...(outputFormat ? { outputFormat } : {}),
      redactionMode: 'standard',
      // B10 安全审计: declare the thread workspace so the runtime path guard
      // can scope file_path / output_dir to it (managed roots = workspace ∪
      // dataDir; anything else is a named 400 - never an arbitrary copy-in)
      ...(ctx.workspace?.trim() ? { workspace: ctx.workspace.trim() } : {}),
    },
    timeoutMs: 30_000,
  });
  if (created.status !== 201 || !created.body?.task_id) {
    const message = created.body?.error ?? created.body?.message ?? `HTTP ${created.status}`;
    return new ToolResultIsError({ error: `提交任务失败: ${message}` });
  }
  const taskId = String(created.body.task_id);
  const task = await pollTaskUntilDone(taskId, onProgress);
  return { ...formatDataComplianceTask(task), task_id: taskId };
}

/**
 * Pi 工具包装、参数预检、图片内容校验存储与工具目录收窄。
 */
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { ToolResultMessage } from '@earendil-works/pi-ai';
import { detectImage, type FileAttachmentStore } from '../../attachments/attachment-store.js';
import { modelImageInput } from '../../attachments/attachment-turn.js';
import { RuntimeApiError } from '../../contract/types.js';
import { requestCredentials } from '../../server/request-context.js';
import { bareToolName, isAllowedToolId } from '../../server/tool-allowlist.js';
import type { createToolStormGuard } from '../tool-storm.js';
import type { DelegateTurnInput } from '../types.js';

export interface PiToolDeclaration {
  readonlyParallel?: true; requestLocal?: true; name: string; description: string; parameters: object;
  execute: (toolCallId: string, args: Record<string, unknown>, signal: AbortSignal | undefined, assertAdmission?: () => void) => Promise<{
    content: string | ToolResultMessage['content']; details?: unknown;
    presentation?: { toolKind?: 'tool_call' | 'command_execution' | 'file_change'; filePath?: string; bytesChanged?: number; diffRef?: string; unknownWrite?: boolean };
    isError?: boolean;
  }>;
}

export interface PiCompactionHooks {
  pendingIntent(threadId: string): boolean;
  runPending(threadId: string): Promise<boolean>;
  overBudget(threadId: string): boolean;
}

function prepareToolArguments(decl: PiToolDeclaration, raw: unknown): unknown {
  const schema = decl.parameters as { type?: string; additionalProperties?: boolean; properties?: Record<string, unknown> };
  const props = schema.properties ?? {}, hasCommand = Object.hasOwn(props, 'command');
  let args = raw;
  if (!hasCommand && schema.type === 'object' && schema.additionalProperties === false && raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    && Object.keys(raw).length === 1 && Object.hasOwn(raw, 'arguments') && !Object.hasOwn(props, 'arguments')) {
    args = (raw as { arguments: unknown }).arguments;
  }
  if (!hasCommand && schema.type === 'object' && typeof args === 'string') {
    try { args = JSON.parse(args); } catch { throw new Error('invalid_tool_arguments: provide a JSON object'); }
  }
  if (hasCommand) {
    const cmd = (args as { command?: unknown } | null)?.command;
    if (typeof cmd !== 'string' || !cmd.trim() || cmd.trim() === '{}') throw new Error('invalid_tool_command: provide a non-empty command string as specified by the tool schema');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('invalid_tool_arguments: provide a JSON object');
  if (Buffer.byteLength(JSON.stringify(args)) > 1024 * 1024) throw new Error('tool_arguments_too_large: argument payload exceeds 1 MiB');
  return args;
}

async function normalizeMultimodalResult(
  blocks: ToolResultMessage['content'], store: FileAttachmentStore | undefined, threadId: string, modelId: string, isError: boolean,
) {
  const content: ToolResultMessage['content'] = [], imageAttachmentIds: string[] = [], text: string[] = [];
  for (const block of blocks) {
    if (block.type === 'text') { text.push(block.text); content.push(block); continue; }
    let issue: string | undefined;
    if (!store) issue = 'attachments_disabled';
    else {
      const { maxImageBytes, maxImageDimension } = store.config;
      const data = Buffer.byteLength(block.data, 'base64') <= maxImageBytes ? Buffer.from(block.data, 'base64') : undefined;
      const image = data && detectImage(data);
      if (!data || !image || image.mimeType !== block.mimeType || Math.max(image.width ?? 0, image.height ?? 0) > maxImageDimension) {
        issue = 'tool_image_invalid_or_too_large';
      } else {
        try {
          const file = await store.create({ threadId, name: `tool-image.${image.mimeType.split('/')[1]}`, data, mimeType: image.mimeType });
          imageAttachmentIds.push(file.id);
          if (modelImageInput(modelId)) content.push(block); else issue = 'model_image_input_unavailable';
        } catch { issue = 'tool_image_store_failed'; }
      }
    }
    if (issue) { content.push({ type: 'text', text: `[${issue}]` }); if (issue !== 'model_image_input_unavailable') text.push(`[${issue}]`); }
  }
  return { content, details: { text: text.join('\n'), imageAttachmentIds }, isError };
}

export function wrapDeclarationImpl(
  decl: PiToolDeclaration, storm: ReturnType<typeof createToolStormGuard>, input: DelegateTurnInput, modelId: string,
  getStore: () => FileAttachmentStore | undefined, assertIdentity?: () => Promise<string | undefined>,
): AgentTool {
  const assertCreds = () => {
    const cur = requestCredentials.getStore();
    if (cur?.identityRequired && !cur.principalId) throw new RuntimeApiError('unauthorized', 'principal_identity_required: 缺少有效律师身份，拒绝执行工具', 401);
  };
  return {
    name: decl.name, description: decl.description, label: decl.name, parameters: decl.parameters,
    executionMode: decl.readonlyParallel ? 'parallel' : 'sequential',
    prepareArguments: (raw) => prepareToolArguments(decl, raw),
    execute: async (toolCallId, params, signal) => {
      const reused = storm.reuse(toolCallId);
      if (reused) return reused;
      assertCreds();
      if (assertIdentity) await assertIdentity();
      const result = await decl.execute(toolCallId, params as Record<string, unknown>, signal ? AbortSignal.any([input.signal, signal]) : input.signal, assertCreds);
      if (Array.isArray(result.content)) return normalizeMultimodalResult(result.content, getStore(), input.threadId, modelId, !!result.isError);
      return { content: [{ type: 'text' as const, text: result.content }], details: result.details ?? result.content, ...(result.isError ? { isError: true } : {}) };
    },
  };
}

export function filterAllowedToolDecls(
  decls: PiToolDeclaration[], input: DelegateTurnInput, documentMode: boolean, skillNarrow: Set<string> | undefined, hasDiscovery: boolean,
): PiToolDeclaration[] {
  if (input.delegated || input.toolPolicy === 'none' || documentMode) return [];
  let allow: Set<string> | undefined;
  if (input.toolPolicy !== undefined) {
    const list = input.toolPolicy.allow;
    if (!Array.isArray(list) || !list.length || !list.every((id) => typeof id === 'string' && id.trim() !== '')) {
      throw new RuntimeApiError('validation_error', 'unsupported toolPolicy', 400);
    }
    allow = new Set(list);
  }
  return decls.filter((decl) => {
    if (decl.requestLocal) return hasDiscovery;
    if (!isAllowedToolId(decl.name)) return false;
    if (skillNarrow && !skillNarrow.has(decl.name)) return false;
    if ((skillNarrow || allow) && bareToolName(decl.name) === 'mcp_call') return false;
    return !allow || allow.has(decl.name) || allow.has(bareToolName(decl.name));
  });
}

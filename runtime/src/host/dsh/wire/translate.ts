/**
 * DSH defineTool 作者 DSL → Juscite ToolDecl 翻译器（wire 边界具名件之四）。
 */
import type { ToolDecl } from '../../module.js';
import { DshBridgeError } from '../errors.js';

export interface DshToolDefinition {
  name: string; description: string; parameters?: Record<string, unknown>;
  output?: unknown; execute?: (args: Record<string, unknown>, exec: DshToolExec) => unknown;
  timeoutMs?: unknown; [key: string]: unknown;
}

export interface DshToolExec {
  agent: undefined; signal: AbortSignal; turnSignal?: AbortSignal; callId?: string;
  parent: undefined; rootCallId?: string; threadId?: string; turnId?: string; workspace?: string;
  name: string; arguments: Record<string, unknown>;
  deferContext: (...args: unknown[]) => never; concludeTurn: () => never;
}

export interface TranslateNote { tool: string; note: string }
export interface TranslateResult { decl: ToolDecl; notes: TranslateNote[] }

const DSL_PROPERTY_KEYS = new Set([
  'type', 'required', 'description', 'title', 'default', 'enum', 'const',
  'items', 'properties', 'additionalProperties', 'oneOf', 'examples',
]);
const SCALAR_DSL_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null']);
const DROPPED_DEFINITION_KEYS = ['timeoutMs', 'isConcurrencySafe', 'presentCall', 'presentResult', 'presentationMeta', 'projectContent', 'finalizeContent'] as const;

export function translateParameters(toolName: string, parameters: Record<string, unknown> | undefined): Record<string, unknown> {
  if (parameters === undefined) return { type: 'object', properties: {} };
  if (typeof parameters !== 'object' || Array.isArray(parameters)) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: parameters must be a property map (author DSL), got ${typeof parameters}`);
  }
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, raw] of Object.entries(parameters)) {
    properties[key] = translateValueSchema(toolName, key, raw);
    if ((raw as Record<string, unknown>)?.required === true) required.push(key);
  }
  return required.length > 0 ? { type: 'object', properties, required } : { type: 'object', properties };
}

function translateObjectNode(toolName: string, path: string, node: Record<string, unknown>, out: Record<string, unknown>): void {
  out.type = 'object';
  if (node.additionalProperties !== true && node.additionalProperties !== false) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: object schema at ${path} must declare additionalProperties explicitly (author-DSL contract; upstream defineTool throws the same)`);
  }
  out.additionalProperties = node.additionalProperties;
  const props: Record<string, unknown> = {};
  const required: string[] = [];
  if (node.properties !== undefined) {
    if (typeof node.properties !== 'object' || node.properties === null || Array.isArray(node.properties)) {
      throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: properties at ${path} must be a map`);
    }
    for (const [key, rawProp] of Object.entries(node.properties as Record<string, unknown>)) {
      props[key] = translateValueSchema(toolName, `${path}.${key}`, rawProp);
      if ((rawProp as Record<string, unknown>)?.required === true) required.push(key);
    }
  }
  out.properties = props;
  if (required.length > 0) out.required = required;
}

function translateValueSchema(toolName: string, path: string, raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: schema at ${path} must be a property map, got ${typeof raw}`);
  }
  const node = raw as Record<string, unknown>;
  for (const key of Object.keys(node)) {
    if (!DSL_PROPERTY_KEYS.has(key)) {
      throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: schema key ${JSON.stringify(key)} at ${path} is outside the author-DSL subset (type/required/description/title/default/enum/const/items/properties/additionalProperties/oneOf/examples)`);
    }
  }
  const out: Record<string, unknown> = {};
  if (typeof node.description === 'string') out.description = node.description;
  if (typeof node.title === 'string') out.title = node.title;
  if (node.default !== undefined) out.default = node.default;
  if (node.examples !== undefined) out.examples = node.examples;
  if (Array.isArray(node.enum)) out.enum = node.enum;
  if (node.const !== undefined) {
    out.enum = [node.const];
    if (out.description === undefined) out.description = `must be ${JSON.stringify(node.const)}`;
  }
  if (Array.isArray(node.oneOf)) {
    out.oneOf = (node.oneOf as unknown[]).map((b, i) => translateValueSchema(toolName, `${path}.oneOf[${i}]`, b));
  }
  const type = node.type;
  if (typeof type === 'string' && SCALAR_DSL_TYPES.has(type)) out.type = type;
  else if (type === 'array') {
    out.type = 'array';
    if (node.items !== undefined) out.items = translateValueSchema(toolName, `${path}.items`, node.items);
  } else if (type === 'object') translateObjectNode(toolName, path, node, out);
  else if (type !== undefined && type !== 'json') {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: schema type ${JSON.stringify(type)} at ${path} is outside the author-DSL subset`);
  }
  return out;
}

export function dshToolPolicyOf(definition: DshToolDefinition): 'auto' | 'on-request' | 'never' {
  return definition.policy === 'auto' || definition.policy === 'on-request' || definition.policy === 'never' ? definition.policy : 'on-request';
}

export type RunPipeline = (
  definition: DshToolDefinition, args: Record<string, unknown>,
  jctx: { threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; guiPlan?: unknown; signal?: AbortSignal },
) => Promise<Record<string, unknown>>;

export function translateDefineTool(toolName: string, definition: DshToolDefinition, runPipeline: RunPipeline): TranslateResult {
  const notes: TranslateNote[] = [];
  if (definition?.__dshDefineTool !== true) {
    throw new DshBridgeError('bridge_bad_decl', `tool ${toolName}: not a defineTool() product (shim marker missing) - plugins must register via ctx.tools.register(defineTool({...}))`);
  }
  if (typeof definition.name !== 'string' || !definition.name.trim()) throw new DshBridgeError('bridge_bad_decl', `a defineTool product of ${toolName} has no name`);
  if (typeof definition.execute !== 'function') throw new DshBridgeError('bridge_bad_decl', `tool ${definition.name}: execute(args, exec) is required`);
  if (definition.output !== undefined) {
    notes.push({ tool: definition.name, note: 'output.schema/render dropped - the Juscite ToolDef face has no output field (module-contract §6.1); the tool still returns its canonical JSON value and the shell falls back to the generic tool card' });
  }
  for (const key of DROPPED_DEFINITION_KEYS) {
    if (definition[key] !== undefined) notes.push({ tool: definition.name, note: `${key} dropped - no ToolDecl field (named residual, not silent)` });
  }
  const inputSchema = translateParameters(definition.name, definition.parameters as Record<string, unknown> | undefined);
  const policy = dshToolPolicyOf(definition);
  if (definition.policy !== undefined && definition.policy !== policy) {
    notes.push({ tool: definition.name, note: `policy ${JSON.stringify(definition.policy)} is outside the closed set (auto/on-request/never) - normalized to on-request (named, not silent)` });
  }
  return {
    decl: {
      name: definition.name, description: typeof definition.description === 'string' ? definition.description : '',
      inputSchema, policy, executor: 'runtime', run: (args, jctx) => runPipeline(definition, args, jctx),
    },
    notes,
  };
}

export function buildExec(toolName: string, args: Record<string, unknown>, jctx: { callId?: string; threadId?: string; turnId?: string; workspace?: string; signal?: AbortSignal }): DshToolExec {
  const internal = new AbortController().signal;
  const signal = jctx.signal ? AbortSignal.any([jctx.signal, internal]) : internal;
  return {
    agent: undefined, signal,
    ...(jctx.turnId && jctx.signal ? { turnSignal: jctx.signal } : {}),
    callId: jctx.callId, parent: undefined, rootCallId: jctx.callId,
    ...(jctx.threadId !== undefined ? { threadId: jctx.threadId } : {}),
    ...(jctx.turnId !== undefined ? { turnId: jctx.turnId } : {}),
    ...(jctx.workspace !== undefined ? { workspace: jctx.workspace } : {}),
    name: toolName, arguments: args,
    deferContext: () => { throw new DshBridgeError('bridge_unsupported_service', 'exec.deferContext() has no Juscite equivalent (kernel-context channel is #3\'s EXACT-NAME face) - named refusal, not approximation'); },
    concludeTurn: () => { throw new DshBridgeError('bridge_unsupported_service', 'exec.concludeTurn() has no Juscite equivalent (turn lifecycle is TurnManager-owned) - named refusal, not approximation'); },
  };
}

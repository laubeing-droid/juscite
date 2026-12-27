/**
 * juscite-gui 静态工具声明表（Pi 目录与 stdio MCP 服务共享）。
 */
import { run as localRun, describe as describeLocal } from './local-command.js';
import { boundToolPayloadText } from './output-guard.js';
import { requestOfficeFallback } from './office-fallback-client.js';
import { FIRST_PARTY_TOOL_DEFS } from './firstparty-tools.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
import { factVerificationFinalize } from './fact-verification.js';
import { compressContextTool } from './compress-context-tool.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';
import {
  attachmentDiagnostics, attachmentGet, attachmentReadContent, createGoal, createPlan, createTextCard,
  createToolStream, delegateTask, finalizeToolStream, getGoal, knowledgeLegalExternalSources,
  knowledgeWritingStyle, memoryCreate, memoryDelete, memorySearch, memoryUpdate, outcome,
  todoList, todoWrite, updateGoal, userInputAsk, type ToolUpdateFn,
} from './gui-tool-handlers.js';

export { boundToolPayloadText, createToolStream, finalizeToolStream, outcome, ToolError, ToolResultIsError, type ToolUpdateFn };

export interface GuiToolRunContext {
  sandboxMode?: string; signal?: AbortSignal; threadId: string; turnId?: string;
  workspace?: string; mode: string; callId?: string; guiPlan?: GuiPlanContext;
}

export interface ToolDef {
  name: string; description: string; inputSchema: Record<string, unknown>;
  policy: 'auto' | 'on-request' | 'never'; readOnly?: boolean;
  run: (args: Record<string, unknown>, ctx: GuiToolRunContext, onUpdate?: ToolUpdateFn) => Promise<Record<string, unknown> | ToolResultIsError>;
}

const str = (description: string) => ({ type: 'string', description });

const USER_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    prompt: str('Free-text question shown when no questions[] is given.'),
    question: str('Alias of prompt.'),
    message: str('Alias of prompt.'),
    questions: {
      type: 'array',
      description: 'Optional structured questions; each becomes one form field. The user may skip individual fields; skipped fields arrive as "[skipped]" placeholder answers - never re-ask them.',
      items: {
        type: 'object',
        properties: {
          header: str('Section header (default "Question N").'),
          id: str('Answer key (default "{inputId}_{n}").'),
          question: str('Required. The question text.'),
          kind: { type: 'string', enum: ['choice', 'multi_choice', 'text', 'documents'], description: 'Optional question type: choice = single select (default when options are present), multi_choice = one or more selections, text = free-form answer, documents = file upload. Omit for the legacy single-select/text behavior.' },
          accept: { type: 'array', description: 'For kind="documents": readable labels of the document categories needed (at most 8).', items: str('Document category label.') },
          options: {
            type: 'array',
            description: 'Selectable options; empty = free-text field. With kind="multi_choice" the user may select several (answers arrive as one JSON array in the answer value).',
            items: { type: 'object', properties: { label: str('Required. Option label.'), description: str('Option explanation shown under the label.') }, required: ['label'] },
          },
        },
        required: ['question'],
      },
    },
  },
  required: [],
};

const MEM_SCOPES = ['user', 'workspace', 'project'];
const MEM_CATS = ['profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other'];

export const JUSCITE_GUI_TOOL_DEFS: ToolDef[] = [
  ...FIRST_PARTY_TOOL_DEFS,
  {
    name: 'local_run', description: describeLocal, policy: 'on-request',
    inputSchema: { type: 'object', properties: { argv: { type: 'array', items: { type: 'string' }, minItems: 1 }, cwd: str('当前工作区内的相对目录'), timeoutMs: { type: 'integer', minimum: 1, maximum: 1800000 } }, required: ['argv'], additionalProperties: false },
    run: localRun,
  },
  { name: 'get_goal', description: 'Get the current goal for this thread, including status, budgets, usage, and remaining token budget.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, policy: 'on-request', readOnly: true, run: (_a, ctx) => getGoal(ctx) },
  {
    name: 'create_goal', description: 'Create a goal only when explicitly requested by the user or system/developer instructions; do not infer goals from ordinary tasks. Set token_budget only when an explicit token budget is requested. Fails if a goal exists; use update_goal only for status.',
    inputSchema: { type: 'object', properties: { objective: str('Required. The concrete objective to start pursuing. This starts a new active goal only when no goal is currently defined.'), token_budget: { type: 'integer', description: 'Optional positive token budget for the new active goal.' } }, required: ['objective'], additionalProperties: false },
    policy: 'on-request', run: (a, ctx) => createGoal(a, ctx),
  },
  {
    name: 'update_goal', description: 'Update the existing goal. Use this tool only to mark the goal achieved or blocked. Set status to complete only when the objective has actually been achieved and no required work remains. Set status to blocked only when the goal cannot currently proceed until something external changes. Do not mark a goal complete merely because the budget is nearly exhausted or because you are stopping work. You cannot use this tool to pause, resume, or budget-limit a goal; those status changes are controlled by the user or system.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['complete', 'blocked'], description: 'Required. Set to complete only when achieved; set to blocked only when externally blocked.' } }, required: ['status'], additionalProperties: false },
    policy: 'on-request', run: (a, ctx) => updateGoal(a, ctx),
  },
  { name: 'todo_list', description: 'Return the current thread todo list. Use this to inspect structured progress state.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, policy: 'on-request', readOnly: true, run: (_a, ctx) => todoList(ctx) },
  {
    name: 'todo_write', description: 'Replace the current thread todo list with the supplied full list. Use it for visible task tracking in both Agent and Plan modes. At most one item may be in_progress; if more than one is supplied, only the first in_progress item is kept active. Plan mode must still save the plan with create_plan; todo_write does not replace create_plan.',
    inputSchema: {
      type: 'object', required: ['todos'], additionalProperties: false,
      properties: {
        todos: {
          type: 'array', description: 'Complete replacement todo table for this thread.', maxItems: 200,
          items: {
            type: 'object', required: ['content', 'status'], additionalProperties: false,
            properties: {
              id: { type: 'string' }, content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              source: { type: 'object', properties: { kind: { type: 'string', enum: ['plan'] }, planId: { type: 'string' }, relativePath: { type: 'string' }, ordinal: { type: 'integer', minimum: 0 }, contentHash: { type: 'string' } }, required: ['kind', 'planId', 'relativePath', 'ordinal', 'contentHash'], additionalProperties: false },
            },
          },
        },
      },
    },
    policy: 'on-request', run: (a, ctx) => todoWrite(a, ctx),
  },
  {
    name: 'create_plan', description: 'Create or replace a juscite-owned implementation plan. Available in Plan mode: investigate first, then call this once you understand the task to save the full Markdown plan. Writes the supplied Markdown to a reserved plan artifact under .juscitesdd/plan and returns structured metadata. Call again to revise.',
    inputSchema: {
      type: 'object', required: ['markdown', 'operation'], additionalProperties: false,
      properties: {
        markdown: str('Complete Markdown plan content to save.'), source_request: str('Original user request that this plan answers.'),
        title: str('Short display title for the plan.'), operation: { type: 'string', enum: ['draft', 'refine'], description: 'Use "draft" for a new plan, "refine" when revising an existing one.' },
        plan_id: str('Optional reserved plan id; when supplied, must match the juscite plan context.'), plan_relative_path: str('Optional reserved relative path; must live directly under .juscitesdd/plan.'),
      },
    },
    policy: 'on-request', run: (a, ctx) => createPlan(a, ctx),
  },
  { name: 'user_input', description: 'Ask the GUI user a structured question and wait for the answer. Use questions[] for structured fields (each {question, options?[{label,description}], header?, id?}); without it the free-text prompt/question/message becomes one text field. The tool suspends until the user answers or cancels; a cancelled ask returns isError.', inputSchema: USER_INPUT_SCHEMA, policy: 'on-request', run: (a, ctx) => userInputAsk(a, ctx) },
  { name: 'request_user_input', description: 'Ask the GUI user a structured question and wait for the answer (legacy alias of user_input - identical behavior).', inputSchema: USER_INPUT_SCHEMA, policy: 'on-request', run: (a, ctx) => userInputAsk(a, ctx) },
  {
    name: 'create_text_card', description: "Display copy-ready text in a read-only card inline at this point in the response. Use for drafted clauses, emails, letters, or other text the user will copy and paste. Supply only the intended text, preserving paragraphs and line breaks; put explanations and citations outside the card. This does not create a file or modify a document. Do not repeat the card's text in the surrounding response.",
    inputSchema: { type: 'object', properties: { title: { type: 'string', minLength: 1, maxLength: 200, description: 'Short descriptive card title.' }, text: { type: 'string', minLength: 1, maxLength: 100_000, description: 'Complete plain text to copy, without code fences or commentary.' } }, required: ['text'], additionalProperties: false },
    policy: 'on-request', run: (a, ctx) => createTextCard(a, ctx),
  },
  {
    name: 'request_office_fallback', description: "Unlock Office MCP for the current turn only after Juscite's trusted document_skill_execute tool recorded a genuine structural limitation. Model-created tickets/files cannot unlock it.",
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }, policy: 'auto',
    run: async (_a, ctx) => outcome(await requestOfficeFallback(ctx)),
  },
  {
    name: 'fact_verification_finalize', description: 'Finalize a fact-checking task as a structured claim-by-claim evidence ledger. Every non-unverified conclusion needs source titles and URLs actually returned by prior research tools.',
    inputSchema: {
      type: 'object', required: ['claims'], additionalProperties: false,
      properties: {
        claims: {
          type: 'array',
          items: {
            type: 'object', required: ['statement', 'verdict', 'rationale', 'evidence'], additionalProperties: false,
            properties: {
              statement: { type: 'string' }, verdict: { type: 'string', enum: ['verified', 'contradicted', 'mixed', 'unverified'] }, rationale: { type: 'string' },
              evidence: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' }, support: { type: 'string' } }, required: ['title', 'url'], additionalProperties: false } },
            },
          },
        },
        unresolved: { type: 'array', items: { type: 'string' } },
      },
    },
    policy: 'auto', run: async (a) => factVerificationFinalize(a),
  },
  {
    name: 'compress_context',
    description: '当对话历史较长、token 消耗较大时，显式压缩上下文以降低后续请求的费用。\n压缩后旧的对话记录会被替换为一段摘要，减少后续请求的输入 token 数量。\n\n建议在以下时机调用：\n- 完成一个重要子任务后\n- 开始新的工作阶段前\n- 你觉得上下文已较为庞大时\n\n参数说明：\n- `keep_recent`：保留最近多少条完整的对话记录，默认 4。\n- `mode`：压缩模式，"normal"=普通（保留最近 4 条）、"aggressive"=激进（保留最近 2 条）、"force"=强制（只保留最近 1 条）。\n\n调用后会返回节省的 token 数量和预估费用。',
    inputSchema: { type: 'object', properties: { keep_recent: { type: 'number', description: '保留最近多少条完整的对话记录（默认 4）', default: 4 }, mode: { type: 'string', enum: ['normal', 'aggressive', 'force'], description: '压缩模式：normal=普通(保留4条), aggressive=激进(保留2条), force=强制(保留1条)' } }, additionalProperties: false },
    policy: 'auto', run: (a, ctx) => compressContextTool(a, ctx),
  },
  {
    name: 'knowledge_legal_external_sources', description: 'Search authoritative legal external sources for current regulations, cases, and legal interpretations. For National Laws and Regulations Database citations, use the verified canonical records.path returned by this tool; never cite flk.npc.gov.cn/index?... as a statute detail page.',
    inputSchema: { type: 'object', properties: { query: str('The legal topic to search for externally') }, required: ['query'], additionalProperties: false },
    policy: 'auto', run: (a) => knowledgeLegalExternalSources(a),
  },
  {
    name: 'knowledge_writing_style', description: 'Get the team writing style guide including legal syllogism structure, argumentation rhythm, citation requirements, document type templates (complaint, defense, legal opinion, agency opinion), and risk warning templates. Use this when drafting any legal document to ensure consistent team style.',
    inputSchema: { type: 'object', properties: { documentType: str('Optional document type: "complaint", "defense", "legalOpinion", "agencyOpinion"') }, additionalProperties: false },
    policy: 'auto', run: async (a) => knowledgeWritingStyle(a),
  },
  {
    name: 'memory_search', description: 'Search active long-term memories before creating, updating, or forgetting one.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, scope: { type: 'string', enum: MEM_SCOPES }, category: { type: 'string', enum: MEM_CATS }, include_deleted: { type: 'boolean' }, limit: { type: 'number', minimum: 1, maximum: 50 } }, required: ['query'], additionalProperties: false },
    policy: 'auto', run: (a, ctx) => memorySearch(a, ctx),
  },
  {
    name: 'memory_create', description: 'Create or deduplicate a long-term memory. Automatic captures are policy-checked and may require confirmation.',
    inputSchema: { type: 'object', properties: { content: { type: 'string' }, scope: { type: 'string', enum: MEM_SCOPES }, category: { type: 'string', enum: MEM_CATS }, recall_policy: { type: 'string', enum: ['always', 'relevant'] }, capture_source: { type: 'string', enum: ['automatic', 'explicit', 'confirmed', 'manual'] }, confidence: { type: 'number', minimum: 0, maximum: 1 }, workspace: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['content'], additionalProperties: false },
    policy: 'auto', run: (a, ctx) => memoryCreate(a, ctx),
  },
  {
    name: 'memory_update', description: 'Update or disable an existing long-term memory. Pass expectedRevision from the latest memory_search read; a stale value returns memory_revision_conflict (409) and the draft is kept.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, expectedRevision: { type: 'number', description: 'Revision read from the latest memory_search/list (CAS guard).' }, content: { type: 'string' }, scope: { type: 'string', enum: MEM_SCOPES }, category: { type: 'string', enum: MEM_CATS }, recall_policy: { type: 'string', enum: ['always', 'relevant'] }, tags: { type: 'array', items: { type: 'string' } }, confidence: { type: 'number', minimum: 0, maximum: 1 }, disabled: { type: 'boolean' }, restore: { type: 'boolean' } }, required: ['id'], additionalProperties: false },
    policy: 'on-request', run: (a, ctx) => memoryUpdate(a, ctx),
  },
  {
    name: 'memory_delete', description: 'Delete a long-term memory by writing a tombstone.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, expectedRevision: { type: 'number', description: 'Revision read from the latest memory_search/list (CAS guard; optional - server deletes at the current revision when omitted).' } }, required: ['id'], additionalProperties: false },
    policy: 'on-request', run: (a, ctx) => memoryDelete(a, ctx),
  },
  {
    name: 'attachment_get', description: 'Read an attachment metadata record by id (name, MIME type, byte size, sha256 hash, image dimensions when present, thread/workspace scope). Use attachment_read_content for the bytes or extracted text.',
    inputSchema: { type: 'object', properties: { id: str('Attachment id (att_…, from the user message context or attachment diagnostics).') }, required: ['id'], additionalProperties: false },
    policy: 'auto', run: (a) => attachmentGet(a),
  },
  {
    name: 'attachment_read_content', description: 'Read a user-uploaded attachment this thread is scoped for. mode="text" (default) reads UTF-8 text by 1-based line offset/limit; mode="grep" returns matching line numbers + previews for a query (use this first to locate a clause/案号 in a large document); mode="base64" returns the raw bytes bounded. This is the reading tool the <uploaded_document_map> block references.',
    inputSchema: { type: 'object', properties: { id: str('Attachment id (att_…).'), mode: { type: 'string', enum: ['text', 'grep', 'base64'], description: 'text (default): line window; grep: locate lines by query; base64: raw bytes.' }, query: str('Required with mode="grep".'), offset: { type: 'number', description: '1-based start line for mode="text". Default 1.' }, limit: { type: 'number', description: 'Max lines for mode="text". Default 200, max 2000.' } }, required: ['id'], additionalProperties: false },
    policy: 'auto', run: (a, ctx) => attachmentReadContent(a, ctx),
  },
  { name: 'attachment_diagnostics', description: 'Report the attachment store face: enabled, rootDir, count, totalBytes. Use this to check which attachments exist before referencing ids.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, policy: 'auto', run: () => attachmentDiagnostics() },
  {
    name: 'delegate_task', description: 'Read-only child task in the current workspace and model. No tools or user questions. Only selected document IDs are available. Recheck the summary before relying on it.',
    inputSchema: { type: 'object', properties: { label: str('Short label for the child run; it names the child session (renderer chip + thread title).'), documentIds: { type: 'array', items: { type: 'string' }, description: 'Selected documents of this case. Empty means no documents.' }, continueChildId: str('Prior child id of this parent thread. Rechecks scope and counts as another run.'), prompt: str('Required. The complete task for the child agent; it runs in its own session and returns a summary.'), workspace: str("Only the canonical equivalent of this thread's workspace."), model: str("Only the current turn model or inherited thread's model.") }, required: ['prompt'], additionalProperties: false },
    policy: 'auto', run: (a, ctx) => delegateTask(a, ctx),
  },
];

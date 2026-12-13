import { win32, posix } from 'node:path';
import { access } from 'node:fs/promises';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { CodemodeResult } from '@earendil-works/pi-codemode';
import type { PiToolDeclaration } from '../delegate/pi-delegate.js';

const SCRIPT_TOOLS = new Set(['case_files_list', 'case_file_read', 'workspace_search']);
const maxCodeChars = 24_000;
let runningScripts = 0;

interface ScriptScope {
  caseId: string;
  activeTools: () => PiToolDeclaration[];
  currentCase: () => string | undefined;
  admit: (name: string, args: Record<string, unknown>) => boolean;
}

export async function createScriptTool(scope: ScriptScope): Promise<PiToolDeclaration | undefined> {
  const tools = scope.activeTools().filter(tool => SCRIPT_TOOLS.has(tool.name));
  if (process.env.SCRIPT_TOOL !== 'on' || !scope.caseId || !tools.length) return;
  try {
    const { loadQuickJSWasm, renderDeclarations } = await import('@earendil-works/pi-codemode');
    await Promise.all([
      access(new URL(import.meta.resolve('@earendil-works/pi-codemode/worker'))),
      loadQuickJSWasm(),
    ]);
    const declarations = renderDeclarations({
      tools: tools.map(tool => {
        const schema = tool.parameters as { properties?: Record<string, unknown>; required?: string[] };
        const { case_id: _caseId, ...properties } = schema.properties ?? {};
        return {
          name: tool.name,
          description: tool.description,
          inputSchema: { ...schema, properties, required: schema.required?.filter(name => name !== 'case_id') ?? [] },
          execute: () => undefined,
        };
      }),
    });
    return {
      name: 'run_script',
      requestLocal: true,
      description: 'Run JavaScript in an isolated worker for repeated read-only searches in the current case.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['code'],
        properties: {
          code: {
            type: 'string',
            maxLength: maxCodeChars,
            description: 'Async function body. Call await tools.<name>(args). Omit case_id. Return small JSON results. Up to 200 calls and 120 seconds.\n' + declarations,
          },
        },
      },
      execute: (callId, args, signal) => runScript(scope, tools, callId, args.code, signal),
    };
  } catch {
    process.stderr.write('[juscite runtime] run_script sandbox initialization failed\n');
    return undefined;
  }
}

export async function runScript(
  scope: ScriptScope,
  declaredTools: PiToolDeclaration[],
  callId: string,
  code: unknown,
  signal?: AbortSignal,
  timeoutMs = 120_000,
): ReturnType<PiToolDeclaration['execute']> {
  let calls = 0;
  const finish = (status: string, output?: unknown, isError = true) => {
    const payload = { ok: !isError, status, tool_calls: calls, ...(output !== undefined ? { output } : {}) };
    const content = JSON.stringify(payload);
    if (content.length > 40_000) {
      process.stderr.write(`[juscite runtime] run_script status=script_result_limit calls=${calls}\n`);
      return { content: JSON.stringify({ ok: false, status: 'script_result_limit', tool_calls: calls }), isError: true };
    }
    process.stderr.write(`[juscite runtime] run_script status=${status} calls=${calls}\n`);
    return { content, ...(isError ? { isError: true } : {}) };
  };
  const stillAdmitted = () => process.env.SCRIPT_TOOL === 'on' && !!scope.caseId && scope.currentCase() === scope.caseId;
  const eligible = declaredTools.filter(tool => SCRIPT_TOOLS.has(tool.name) && scope.activeTools().some(current => current.name === tool.name));
  if (!stillAdmitted() || !eligible.length) return finish('script_not_admitted');
  if (signal?.aborted) return finish('script_aborted');
  if (typeof code !== 'string' || !code.trim() || code.length > maxCodeChars) return finish('script_invalid_code');
  // The runtime has one desktop profile. Its per-user limit of two is tighter than the process limit of four.
  if (runningScripts >= 2) return finish('script_concurrency_limit');
  runningScripts += 1;
  let queue = Promise.resolve();
  const stop = new AbortController();
  const combined = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  let workerExited: Promise<void> | undefined;
  let failure: string | undefined;
  const fail = (reason: string): never => {
    failure ??= reason;
    stop.abort();
    throw new Error(reason);
  };
  let sandbox: InstanceType<typeof import('@earendil-works/pi-codemode').CodemodeSandbox> | undefined;
  let result: CodemodeResult;
  try {
    const { CodemodeSandbox } = await import('@earendil-works/pi-codemode');
    if (combined.aborted) return finish('script_aborted');
    sandbox = new CodemodeSandbox({
      memoryLimitBytes: 64 * 1024 * 1024,
      timeoutMs,
      onWorkerStarted: exited => { workerExited = exited; },
      acquireWorker: () => {
        if (combined.aborted) throw new Error('script already ended');
        return () => undefined;
      },
      tools: eligible.map(tool => ({
        name: tool.name,
        execute: (input, { signal: ended }) => {
          if (ended.aborted || combined.aborted) throw new Error('script already ended');
          if (calls >= 200) return fail('script_call_limit');
          calls += 1;
          const innerCallId = `${callId}:${calls}`;
          const next = queue.then(async () => {
            if (ended.aborted || combined.aborted) throw new Error('script already ended');
            const currentTarget = () => scope.activeTools().find(candidate => candidate.name === tool.name);
            const target = currentTarget();
            if (!target || !stillAdmitted()) return fail('script_scope_revoked');
            const assertAdmission = () => {
              if (!stillAdmitted() || !currentTarget()) fail('script_scope_revoked');
            };
            if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('script_invalid_arguments');
            const requested = input as Record<string, unknown>;
            if (Object.hasOwn(requested, 'case_id') && requested.case_id !== scope.caseId) return fail('script_case_out_of_scope');
            const scopedArgs = { ...requested, case_id: scope.caseId };
            if (JSON.stringify(scopedArgs).length > 8_000) return fail('script_argument_limit');
            let args: Record<string, unknown>;
            try {
              args = validateToolArguments(target, { type: 'toolCall', id: innerCallId, name: tool.name, arguments: scopedArgs });
            } catch {
              return fail('script_schema_refused');
            }
            for (const key of ['path', 'subpath'] as const) {
              const path = args[key];
              if (typeof path === 'string' && (posix.isAbsolute(path) || win32.isAbsolute(path) ||
                /[:\x00]/.test(path) || path.split(/[\\/]/).includes('..'))) return fail('script_path_out_of_scope');
            }
            if (!scope.admit(tool.name, args)) return fail('script_turn_budget');
            const receipt = await target.execute(innerCallId, args, AbortSignal.any([combined, ended]), assertAdmission);
            if (ended.aborted || combined.aborted) throw new Error('script already ended');
            assertAdmission();
            if (receipt.isError) return fail('script_tool_refused');
            if (typeof receipt.content !== 'string') return fail('script_tool_requires_text');
            try {
              return JSON.parse(receipt.content) as unknown;
            } catch {
              return receipt.content;
            }
          });
          queue = next.then(() => undefined, () => undefined);
          return next;
        },
      })),
    });
    result = await sandbox.execute(code, { signal: combined });
  } catch {
    return finish('script_sandbox_failed');
  } finally {
    stop.abort();
    try {
      try {
        await sandbox?.close();
      } finally {
        await queue;
      }
    } finally {
      if (workerExited) void workerExited.then(() => { runningScripts -= 1; });
      else runningScripts -= 1;
    }
  }
  if (signal?.aborted) return finish('script_aborted');
  if (failure) return finish(failure);
  if (!result.ok) {
    if (result.error.kind !== 'script') return finish(`script_${result.error.kind}`);
    return finish('script_refused', { untrusted_material: result.error.message.slice(0, 500) });
  }
  return finish('script_complete', { untrusted_material: result.value ?? null }, false);
}

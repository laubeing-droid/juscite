/**
 * C1 注入通道的架构翻译 (audit named-caliber-1.md §C1 ②-3 "唯一决策点"):
 * the original (Kun) assembled memory instructions in its own model-request
 * layer (dist/loop/agent-loop.js memoryInstructions + retrieveMemories, turn-
 * cached to protect the provider prefix cache). This runtime's conversation
 * runs on the turn delegate (#165 S2 起生产核=PiDelegate，pi-tool-catalog 同链；
 * 旧 opencode 内核措辞随 #165 S2 清退退役), so the injection rides the
 * DELEGATE-side prompt assembly (same channel as the D3 skill injection): the
 * block is appended to the model-facing prompt once per turn, the stored user
 * item keeps the original text, and diagnostics.lastInjectedIds is updated here.
 *
 * Injection format (verbatim from the original agent-loop.js:5030-5039):
 *   Relevant long-term memories for this turn:
 *   - [{id}] ({scope}) {content}
 */
import { requestCredentials } from '../server/request-context.js';
import type { FileMemoryStore } from './memory-store.js';
import type { MemoryRecord } from './contracts.js';

export interface MemoryTurnResolution {
  memories: MemoryRecord[];
  memoryIds: string[];
  omittedIds?: string[];
  /** One element = the whole instruction block (original memoryInstructions
   * shape); empty when nothing matched (zero prompt change). */
  instructions: string[];
  injectionText: string;
}

export interface MemoryTurnResolver {
  resolveTurn(input: {
    prompt: string;
    threadId: string;
    turnId: string;
    workspace?: string;
    /** P15-W01：可选取消信号——现 pi-delegate 调用点不传（fail-open 姿态不变），
     * P 侧 3 秒预算兜底；传入时透传给 loopback fetch。 */
    signal?: AbortSignal;
  }): Promise<MemoryTurnResolution>;
}

export function buildMemoryInstructions(memories: MemoryRecord[]): string[] {
  if (memories.length === 0) return [];
  return [
    [
      'Relevant long-term memories for this turn:',
      ...memories.map((memory) => `- [${memory.id}] (${memory.scope}) ${memory.content}`),
    ].join('\n'),
  ];
}

/** Wire the delegate injection channel. P15-W01：检索实现换为 loopback 转发——
 * POST /v1/dsh/plugin-api/api/juscite-memory/turn/resolve（memory 插件 G2 面；
 * threadPolicy=none / 插件缺席由 P 侧具名返回空），body={prompt,threadId,turnId,workspace}，
 * 请求头带本回合已授权 cookie（requestCredentials ALS；turn-manager 在 runTurn 外
 * requestCredentials.run({cookie},…)），signal 透传本回合取消信号。响应用 P 返回的
 * {memories,memoryIds,instructions,injectionText}（同 MemoryTurnResolution 形状；
 * instructions 按 buildMemoryInstructions 原格式重算，注入格式逐字节不变），
 * setLastInjected 时点不变。Retrieve happens ONCE per turn（pi-delegate execute 内
 * 恰一次；fail-open：转发失败=注入跳过，不阻写稿）。 */
export function createFileMemoryTurnResolver(store: FileMemoryStore): MemoryTurnResolver {
  const RESOLVE_ROUTE = '/v1/dsh/plugin-api/api/juscite-memory/turn/resolve';
  return {
    async resolveTurn(input): Promise<MemoryTurnResolution> {
      let memories: MemoryRecord[] = [];
      let omittedIds: string[] = [];
      try {
        const runtimeUrl = process.env.JUSCITE_RUNTIME_URL;
        if (runtimeUrl) {
          const headers: Record<string, string> = { 'content-type': 'application/json' };
          const cookie = requestCredentials.getStore()?.cookie;
          if (cookie) headers.cookie = cookie;
          const response = await fetch(new URL(RESOLVE_ROUTE, runtimeUrl), {
            method: 'POST',
            headers,
            body: JSON.stringify({
              prompt: input.prompt,
              threadId: input.threadId,
              turnId: input.turnId,
              ...(input.workspace ? { workspace: input.workspace } : {}),
            }),
            ...(input.signal ? { signal: input.signal } : {}),
          });
          const payload = await response.json().catch(() => null);
          if (response.ok && payload && Array.isArray(payload.memories)) {
            memories = payload.memories as MemoryRecord[];
            omittedIds = Array.isArray(payload.omittedIds) ? payload.omittedIds.filter((id: unknown) => typeof id === "string") : [];
          }
        }
      } catch (error) {
        // fail-open（原 retrieve 姿态）：P 缺席/超预算不阻写稿。
        process.stderr.write(`[juscite runtime] memory injection skipped: ${error instanceof Error ? error.message : String(error)}\n`);
        memories = [];
      }
      const memoryIds = memories.map((memory) => memory.id);
      store.setLastInjected(memoryIds, input.threadId, input.turnId);
      const instructions = buildMemoryInstructions(memories);
      return {
        memories,
        memoryIds,
        omittedIds,
        instructions,
        injectionText: instructions.join('\n\n'),
      };
    },
  };
}

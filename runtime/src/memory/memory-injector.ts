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
import type { FileMemoryStore } from './memory-store.js';
import type { MemoryRecord } from './contracts.js';

export interface MemoryTurnResolution {
  memories: MemoryRecord[];
  memoryIds: string[];
  /** One element = the whole instruction block (original memoryInstructions
   * shape); empty when nothing matched (zero prompt change). */
  instructions: string[];
  injectionText: string;
}

export interface MemoryTurnResolver {
  resolveTurn(input: { prompt: string; threadId: string; turnId: string; workspace?: string }): Promise<MemoryTurnResolution>;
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

/** Wire the FileMemoryStore to the delegate injection channel. Retrieve happens
 * ONCE per turn (the delegate calls resolveTurn exactly once in execute();
 * steer exchanges reuse live.seedPrompt), setLastInjected runs at the same
 * point - the original retrieveMemories semantics. */
export function createFileMemoryTurnResolver(store: FileMemoryStore): MemoryTurnResolver {
  return {
    async resolveTurn(input): Promise<MemoryTurnResolution> {
      const memories = await store.retrieve({
        query: input.prompt,
        ...(input.workspace ? { workspace: input.workspace } : {}),
      });
      store.setLastInjected(memories.map((memory) => memory.id));
      const instructions = buildMemoryInstructions(memories);
      return {
        memories,
        memoryIds: memories.map((memory) => memory.id),
        instructions,
        injectionText: instructions.join('\n\n'),
      };
    },
  };
}

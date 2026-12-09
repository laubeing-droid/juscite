// 来源登记（许可义务，见 PROVENANCE/SOURCE.md）：
//   来源仓库：mike（MIT，Copyright (c) 2026 Open Legal Products, Inc.）
//   原文件：backend/src/lib/llm/pi/webSearch.ts（TurnSearch 1–467 的纯载荷/事件
//   逻辑）与 backend/src/modules/chat/engine/tools/providerWebSearch.ts（tracker
//   计数函数），P05-W21（A0625）复制后适配。
//   改了什么：擦 TS 泛型依赖（不搬 mike modelLayer/PiAi 命名空间，消息形状直接用
//   pi-ai 的 AssistantMessage）；tracker 的预算扣账改为注入 hooks（预算账归
//   workspace 插件的 web-research.mjs，runtime 不持账）；handle 的 mike
//   WebToolEvent 映射改名为本仓 turn 工具/来源事件形状（mapNativeEvents）；
//   token 前缀改 juscite-provider-search-item:。其余请求构造/占位重放/三协议
//   step 观察逻辑逐函数对应保留。
//
// Provider 原生搜索的纯载荷/事件转换（runtime 侧无业务逻辑）：
//   - patch：把 provider 的 server search 工具定义加进请求载荷，并把上一轮
//     占位 token 换回 provider 原始搜索条目（下一轮重放）；
//   - observe：读 provider 原始流事件里的搜索活动（Pi 不保留它们）；
//   - finish：步骤结束时把未交付事件交付，并在消息里给每个搜索条目放占位。
// pi-ai 的 SimpleStreamOptions 原生保留 onPayload / onProviderStreamEvent
// （dist/api/simple-options.js buildBaseOptions），pi-delegate 只需传回调。

import { randomUUID } from 'node:crypto';

/** 提供 server 搜索路径的 provider API（外加 OpenRouter 的同形工具）。 */
export type ProviderSearchKind = 'openai' | 'anthropic' | 'openrouter';

export type WebSource = { url: string; title?: string };

/** provider 原生搜索事件（从 provider 原始流事件中读出，Pi 不保留）。 */
export type ProviderWebSearchEvent =
  | { kind: 'search_started'; id: string; query?: string }
  | { kind: 'search_finished'; id: string; query?: string; results: WebSource[]; failed: boolean }
  | { kind: 'cited_source'; source: WebSource }
  | { kind: 'unavailable'; reason: string };

/** 现 turn 工具/来源事件形状（与 workspace 插件 web-research 的 SSE 事件同形）。 */
export type NativeTurnToolEvent =
  | { type: 'web_search_start'; search_id: string; query?: string }
  | { type: 'web_search'; search_id: string; query: string; results: WebSource[]; error_code?: string; error?: string };

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** A search event placed among the step's blocks: before Pi's block `before`. */
type Placed = { before: number; event: ProviderWebSearchEvent };

/** One step's search activity, read off the provider's raw events. */
export interface StepSearch {
  /** Reads one raw provider event; true when it is search activity. */
  observe(event: unknown): boolean;
  /** Events that come before Pi's block `index`, in order; each is handed over once. */
  take(index: number): ProviderWebSearchEvent[];
  /**
   * The step has ended: every event not yet handed over, and the step's
   * message with a placeholder where each search item stood.
   */
  finish(message: { content: unknown[] }): ProviderWebSearchEvent[];
}

const PLACEHOLDER_PREFIX = 'juscite-provider-search-item:';

/** Sources with a URL, as webSourcesFrom reads them on the web. */
function sourcesOf(items: unknown): WebSource[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const { url, title } = (isRecord(item) ? item : {}) as { url?: unknown; title?: unknown };
    if (typeof url !== 'string') return [];
    return [{ url, ...(typeof title === 'string' ? { title } : {}) }];
  });
}

/** What an OpenAI search looked for, as webSearchQueryFrom reads its action. */
function openAIQuery(action: unknown): string | undefined {
  if (!isRecord(action)) return undefined;
  const candidates = [
    action.query,
    Array.isArray(action.queries) ? action.queries.join(', ') : undefined,
    action.url,
  ];
  return candidates.find((value): value is string => typeof value === 'string' && value !== '');
}

/**
 * A completed OpenAI search as the Responses API sends it back when nothing is
 * stored: the call and its action, without the provider's other fields.
 */
function openAIReplayItem(item: Raw, stored: boolean): Raw | null {
  if (typeof item.id !== 'string') return null;
  if (stored) return { type: 'item_reference', id: item.id };
  if (item.status !== 'completed' || !isRecord(item.action)) return null;
  const action = item.action;
  const replayed: Raw = { type: action.type };
  if (action.type === 'search') {
    if (action.query != null) replayed.query = action.query;
    if (action.queries != null) replayed.queries = action.queries;
    if (action.sources != null) replayed.sources = action.sources;
  } else if (action.type === 'open_page') {
    replayed.url = action.url;
  } else if (action.type === 'find_in_page') {
    replayed.url = action.url;
    replayed.pattern = action.pattern;
  } else {
    return null;
  }
  return { type: 'web_search_call', id: item.id, status: 'completed', action: replayed };
}

export type TurnSearchOptions = {
  kind: ProviderSearchKind;
  maxSearches: number;
  /** The provider keeps responses (OpenAI with retention allowed): replay by reference. */
  stored: boolean;
};

/**
 * One turn's provider search: the tool each request defines, the search
 * items of its steps, and the step observers that report what was searched.
 */
export class TurnSearch {
  /** Placeholder token → the provider's items it stands for. */
  private readonly items = new Map<string, Raw[]>();
  /** Anthropic search calls' queries by id, for a result in a later step. */
  private readonly queries = new Map<string, string | undefined>();
  private searchedAny = false;

  constructor(private readonly options: TurnSearchOptions) {}

  /** Whether any step of the turn has searched. */
  get searched(): boolean {
    return this.searchedAny;
  }

  /** A new observer for one attempt at one step. */
  step(): StepSearch {
    switch (this.options.kind) {
      case 'openai':
        return this.openAIStep();
      case 'anthropic':
        return this.anthropicStep();
      case 'openrouter':
        return this.openRouterStep();
    }
  }

  /** The tool definition this provider's search is asked for with. */
  private tool(): Raw {
    switch (this.options.kind) {
      case 'openai':
        // Responses API 的 web_search 工具：无选项即不发任何选项。
        return { type: 'web_search' };
      case 'anthropic':
        return { type: 'web_search_20250305', name: 'web_search', max_uses: this.options.maxSearches };
      case 'openrouter':
        return { type: 'openrouter:web_search', parameters: { max_uses: this.options.maxSearches } };
    }
  }

  /**
   * The request with the search tool defined (when `defineTool`) and each
   * placeholder replaced by the provider's items.
   */
  patch(payload: Raw, defineTool: boolean): Raw {
    let body = this.restore(payload);
    if (!defineTool) return body;
    const tools = Array.isArray(body.tools) ? body.tools : [];
    body = { ...body, tools: [...tools, this.tool()] };
    if (this.options.kind === 'openai') {
      const sources = 'web_search_call.action.sources';
      const include = Array.isArray(body.include) ? body.include.filter((entry) => entry !== sources) : [];
      body.include = [sources, ...include];
    }
    return body;
  }

  private restore(payload: Raw): Raw {
    if (!this.items.size) return payload;
    if (this.options.kind === 'anthropic' && Array.isArray(payload.messages)) {
      return {
        ...payload,
        messages: payload.messages.map((message: unknown) => {
          if (!isRecord(message) || message.role !== 'assistant' || !Array.isArray(message.content)) {
            return message;
          }
          return {
            ...message,
            content: message.content.flatMap((block: unknown) => {
              const token = isRecord(block) && block.type === 'text' ? block.text : undefined;
              return typeof token === 'string' && this.items.has(token) ? this.items.get(token)! : [block];
            }),
          };
        }),
      };
    }
    if (this.options.kind === 'openai' && Array.isArray(payload.input)) {
      return {
        ...payload,
        input: payload.input.flatMap((item: unknown) => {
          if (!isRecord(item) || item.type !== 'message' || item.role !== 'assistant') return [item];
          const [part] = Array.isArray(item.content) ? item.content : [];
          const token = isRecord(part) ? part.text : undefined;
          return typeof token === 'string' && this.items.has(token) ? this.items.get(token)! : [item];
        }),
      };
    }
    return payload;
  }

  /** Placeholders for the step's items, each before Pi's block at `before`. */
  private placeholders(message: { content: unknown[] }, kept: Array<{ before: number; item: Raw }>) {
    if (!kept.length) return;
    // Consecutive items at one position share a placeholder.
    const groups: Array<{ before: number; items: Raw[] }> = [];
    for (const { before, item } of kept) {
      const last = groups.at(-1);
      if (last && last.before === before) last.items.push(item);
      else groups.push({ before, items: [item] });
    }
    for (const group of [...groups].reverse()) {
      const token = `${PLACEHOLDER_PREFIX}${randomUUID()}`;
      this.items.set(token, group.items);
      message.content.splice(Math.min(group.before, message.content.length), 0, { type: 'text', text: token });
    }
  }

  private queue() {
    const placed: Placed[] = [];
    return {
      add: (before: number, event: ProviderWebSearchEvent) => {
        if (event.kind === 'search_started') this.searchedAny = true;
        placed.push({ before, event });
      },
      take: (index: number) => {
        const ready: ProviderWebSearchEvent[] = [];
        while (placed.length && placed[0]!.before <= index) ready.push(placed.shift()!.event);
        return ready;
      },
      rest: () => placed.splice(0).map((entry) => entry.event),
    };
  }

  /**
   * OpenAI Responses as the SDK streams it: a search starts when its
   * web_search_call item is added and finishes when the item is done, with
   * the sources it read; the answer's url_citation annotations count as
   * cited sources only when no search reported its sources.
   */
  private openAIStep(): StepSearch {
    const queue = this.queue();
    // Pi makes a block of each reasoning, message and function call item.
    const blockItems = new Set<number>();
    const kept: Array<{ before: number; item: Raw }> = [];
    const annotations: WebSource[] = [];
    let actionSources = false;
    const BLOCK_ITEMS = new Set(['reasoning', 'message', 'function_call', 'custom_tool_call']);
    return {
      observe: (event) => {
        if (!isRecord(event)) return false;
        const item = isRecord(event.item) ? event.item : undefined;
        const index = typeof event.output_index === 'number' ? event.output_index : -1;
        if (
          (event.type === 'response.output_item.added' || event.type === 'response.output_item.done') &&
          item &&
          typeof item.type === 'string' &&
          BLOCK_ITEMS.has(item.type)
        ) {
          blockItems.add(index);
          return false;
        }
        if (event.type === 'response.output_item.added' && item?.type === 'web_search_call') {
          queue.add(blockItems.size, { kind: 'search_started', id: String(item.id) });
          return true;
        }
        if (event.type === 'response.output_item.done' && item?.type === 'web_search_call') {
          const id = String(item.id);
          const action = isRecord(item.action) ? item.action : undefined;
          if (item.status === 'completed') {
            queue.add(blockItems.size, {
              kind: 'search_finished',
              id,
              query: openAIQuery(action),
              results: sourcesOf(action?.sources),
              failed: false,
            });
            if (action?.type === 'search' && Array.isArray(action.sources)) {
              for (const source of action.sources) {
                if (isRecord(source) && source.type === 'url' && typeof source.url === 'string') {
                  actionSources = true;
                  queue.add(blockItems.size, { kind: 'cited_source', source: { url: source.url } });
                }
              }
            }
          } else {
            queue.add(blockItems.size, { kind: 'search_finished', id, results: [], failed: true });
          }
          const replayed = openAIReplayItem(item, this.options.stored);
          if (replayed) kept.push({ before: blockItems.size, item: replayed });
          return true;
        }
        if (event.type === 'response.output_text.annotation.added' && isRecord(event.annotation)) {
          const annotation = event.annotation;
          if (annotation.type === 'url_citation' && typeof annotation.url === 'string') {
            annotations.push({
              url: annotation.url,
              ...(typeof annotation.title === 'string' && annotation.title ? { title: annotation.title } : {}),
            });
          }
        }
        return false;
      },
      take: queue.take,
      finish: (message) => {
        this.placeholders(message, kept);
        const rest = queue.rest();
        if (!actionSources) {
          for (const source of annotations) rest.push({ kind: 'cited_source', source });
        }
        return rest;
      },
    };
  }

  /**
   * Anthropic Messages as the SDK streams it: a search starts when its
   * server_tool_use block ends (its query is then known) and finishes
   * with its web_search_tool_result; the answer's web citations count as
   * cited sources only when no search returned results.
   */
  private anthropicStep(): StepSearch {
    const queue = this.queue();
    // Pi makes a block of each of these; it skips every other type.
    const BLOCK_TYPES = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use']);
    let blocks = 0;
    const open = new Map<number, { block: Raw; input: string; before: number }>();
    const kept: Array<{ before: number; item: Raw }> = [];
    const citations: WebSource[] = [];
    // A text block's citations by Pi's block index: Pi keeps only the text.
    const textBlocks = new Map<number, number>();
    const cited = new Map<number, Raw[]>();
    let results = false;
    return {
      observe: (event) => {
        if (!isRecord(event)) return false;
        const index = typeof event.index === 'number' ? event.index : -1;
        if (event.type === 'content_block_start' && isRecord(event.content_block)) {
          const block = event.content_block;
          if (typeof block.type === 'string' && BLOCK_TYPES.has(block.type)) {
            if (block.type === 'text') textBlocks.set(index, blocks);
            blocks += 1;
            return false;
          }
          if (block.type === 'server_tool_use') {
            open.set(index, { block, input: '', before: blocks });
            return true;
          }
          if (block.type === 'web_search_tool_result') {
            const id = String(block.tool_use_id);
            const query = this.queries.get(id);
            if (Array.isArray(block.content)) {
              if (block.content.length) results = true;
              queue.add(blocks, {
                kind: 'search_finished',
                id,
                ...(query !== undefined ? { query } : {}),
                results: sourcesOf(block.content),
                failed: false,
              });
            } else {
              queue.add(blocks, {
                kind: 'search_finished',
                id,
                ...(query !== undefined ? { query } : {}),
                results: [],
                failed: true,
              });
            }
            kept.push({ before: blocks, item: block });
            return true;
          }
          return false;
        }
        if (event.type === 'content_block_delta' && isRecord(event.delta)) {
          const delta = event.delta;
          const server = open.get(index);
          if (server && delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            server.input += delta.partial_json;
            return true;
          }
          if (delta.type === 'citations_delta' && isRecord(delta.citation)) {
            const citation = delta.citation;
            const block = textBlocks.get(index);
            if (block !== undefined) cited.set(block, [...(cited.get(block) ?? []), citation]);
            if (citation.type === 'web_search_result_location' && typeof citation.url === 'string') {
              citations.push({
                url: citation.url,
                ...(typeof citation.title === 'string' && citation.title ? { title: citation.title } : {}),
              });
            }
          }
          return false;
        }
        if (event.type === 'content_block_stop') {
          const server = open.get(index);
          if (!server) return false;
          open.delete(index);
          let input: unknown = isRecord(server.block.input) ? server.block.input : {};
          if (server.input.trim()) {
            try {
              input = JSON.parse(server.input);
            } catch {
              input = {};
            }
          }
          const id = String(server.block.id);
          const block = { ...server.block, input };
          kept.push({ before: server.before, item: block });
          if (server.block.name !== 'web_search') return true;
          const query = isRecord(input) && typeof input.query === 'string' && input.query ? input.query : undefined;
          this.queries.set(id, query);
          queue.add(server.before, { kind: 'search_started', id, ...(query !== undefined ? { query } : {}) });
          return true;
        }
        return false;
      },
      take: queue.take,
      finish: (message) => {
        // A cited text block goes back with its citations, as the web sends
        // it; Pi would send its text alone.
        for (const [index, list] of cited) {
          const block = message.content[index] as Raw | undefined;
          if (!block || block.type !== 'text') continue;
          const token = `${PLACEHOLDER_PREFIX}${randomUUID()}`;
          this.items.set(token, [{ type: 'text', text: block.text, citations: list }]);
          message.content[index] = { type: 'text', text: token };
        }
        // Placed in stream order: a result after its call at one position.
        kept.sort((a, b) => a.before - b.before);
        this.placeholders(message, kept);
        const rest = queue.rest();
        if (!results) {
          for (const source of citations) rest.push({ kind: 'cited_source', source });
        }
        return rest;
      },
    };
  }

  /**
   * OpenRouter's server tool on Chat Completions runs inside the request and
   * streams no search activity, only url_citation annotations on the
   * answer. A step that cites the web is reported as one search, when it
   * ends, with the sources it cited.
   */
  private openRouterStep(): StepSearch {
    const sources = new Map<string, WebSource>();
    return {
      observe: (event) => {
        if (!isRecord(event) || !Array.isArray(event.choices)) return false;
        for (const choice of event.choices) {
          if (!isRecord(choice)) continue;
          const carrier = isRecord(choice.delta) ? choice.delta : isRecord(choice.message) ? choice.message : undefined;
          if (!carrier || !Array.isArray(carrier.annotations)) continue;
          for (const annotation of carrier.annotations) {
            if (!isRecord(annotation) || annotation.type !== 'url_citation') continue;
            const citation = isRecord(annotation.url_citation) ? annotation.url_citation : undefined;
            if (typeof citation?.url !== 'string' || sources.has(citation.url)) continue;
            sources.set(citation.url, {
              url: citation.url,
              ...(typeof citation.title === 'string' && citation.title ? { title: citation.title } : {}),
            });
          }
        }
        return false;
      },
      take: () => [],
      finish: () => {
        if (!sources.size) return [];
        this.searchedAny = true;
        const id = `openrouter-search-${randomUUID()}`;
        const results = [...sources.values()];
        return [
          { kind: 'search_started', id },
          { kind: 'search_finished', id, results, failed: false },
        ];
      },
    };
  }
}

/**
 * provider 原生事件 → 现 turn 工具/来源事件（providerWebSearch.ts handle 的
 * 镜像；预算不在此扣——账归 workspace 插件的 web-research.mjs）。
 */
export function mapNativeEvents(ev: ProviderWebSearchEvent): NativeTurnToolEvent | null {
  switch (ev.kind) {
    case 'search_started':
      return {
        type: 'web_search_start',
        search_id: ev.id,
        ...(ev.query ? { query: ev.query } : {}),
      };
    case 'search_finished':
      return {
        type: 'web_search',
        search_id: ev.id,
        query: ev.query ?? '',
        results: ev.results,
        ...(ev.failed ? { error_code: 'failed', error: 'Provider native search failed.' } : {}),
      };
    case 'cited_source':
      // 来源事件本身不产生工具帧——cited source 已随 search_finished 的 results 呈现。
      return null;
    case 'unavailable':
      return {
        type: 'web_search',
        search_id: 'provider-unavailable',
        query: '',
        results: [],
        error_code: 'unavailable',
        error: 'Web search is unavailable for this model.',
      };
  }
}

/** Anthropic Messages 的每次请求搜索上限（provider 侧每次请求硬限）。 */
export const PROVIDER_MAX_SEARCHES = 5;

/**
 * tracker 计数（providerWebSearch.ts 复制适配）：预算账经注入 hooks 归
 * workspace 插件（web-research.mjs 的回合账本）；runtime 不持账。Anthropic
 * 的五次/请求在 patch 的 max_uses 上体现；总回合预算由 hooks 面的宿主账本计。
 */
export function createProviderWebSearchTracker(hooks: {
  reserve?: (max: number) => number;
  release?: (unspent: number) => void;
} = {}) {
  let reserved = 0;
  let started = 0;
  return {
    /** Takes the stream's searches from the budget before it starts. */
    reserve(): number {
      reserved = hooks.reserve ? hooks.reserve(PROVIDER_MAX_SEARCHES) : PROVIDER_MAX_SEARCHES;
      return reserved;
    },
    /** Gives back what the stream didn't search. */
    release() {
      hooks.release?.(reserved - started);
      reserved = started = 0;
    },
    handle(event: ProviderWebSearchEvent): {
      frame?: NativeTurnToolEvent;
    } {
      switch (event.kind) {
        case 'search_started':
          started += 1;
          return { frame: mapNativeEvents(event) ?? undefined };
        case 'search_finished':
          return { frame: mapNativeEvents(event) ?? undefined };
        case 'cited_source':
          return {};
        case 'unavailable':
          return { frame: mapNativeEvents(event) ?? undefined };
      }
    },
  };
}

/**
 * One turn's provider-native search face for pi-delegate's streamFn: the
 * payload patcher (server tool definition + next-step replay) and the raw
 * event observers, with events mapped to the current turn tool/source events.
 * `defineTool` flips off after the endpoint has declined once (only one
 * fallback attempt when nothing was output yet); a step that already output
 * never re-runs.
 */
export function createProviderNativeSearch(profile: TurnSearchOptions) {
  const search = new TurnSearch(profile);
  const tracker = createProviderWebSearchTracker();
  let declined = false;
  let searched = false;
  tracker.reserve();
  let step: StepSearch | null = null;
  return {
    /** True once the endpoint has declined the search tool (one retry, then off). */
    get declined(): boolean {
      return declined;
    },
    get searched(): boolean {
      return searched;
    },
    /**
     * onPayload hook: patch the outgoing request (tool definition + replay).
     * Returns undefined when nothing should change (Off-like states).
     */
    onPayload(payload: unknown): Raw | undefined {
      if (!isRecord(payload)) return undefined;
      if (declined) return search.patch(payload, false);
      return search.patch(payload, true);
    },
    /**
     * onProviderStreamEvent hook: observe raw provider events. Returns the
     * turn tool/source events this raw event produced (in order).
     */
    onProviderStreamEvent(event: unknown): NativeTurnToolEvent[] {
      if (!step) step = search.step();
      const consumed = step.observe(event);
      const out: NativeTurnToolEvent[] = [];
      if (consumed) {
        for (const native of step.take(Number.MAX_SAFE_INTEGER)) {
          const mapped = tracker.handle(native).frame;
          if (mapped) out.push(mapped);
        }
      }
      return out;
    },
    /**
     * Step finished (message_end): deliver the rest, place replay
     * placeholders, and give the unused reservation back to the budget hooks.
     */
    finishStep(message: { content: unknown[] }): NativeTurnToolEvent[] {
      if (!step) return [];
      const rest = step.finish(message).map((native) => tracker.handle(native).frame).filter((e): e is NativeTurnToolEvent => !!e);
      step = null;
      if (search.searched) searched = true;
      return rest;
    },
    /** Marks the endpoint as having declined the search tool (fallback once). */
    markDeclined(): void {
      declined = true;
    },
    /** End of the turn: release the unused reservation. */
    release(): void {
      tracker.release();
    },
  };
}

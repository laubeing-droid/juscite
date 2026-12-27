/**
 * Provider 原生搜索协议步观察器（OpenAI Responses / Anthropic Messages / OpenRouter）。
 */
import { randomUUID } from 'node:crypto';
import type { ProviderWebSearchEvent, StepSearch, WebSource } from './provider-native-search.js';

export type Raw = Record<string, unknown>;
export const PLACEHOLDER_PREFIX = 'juscite-provider-search-item:';
export const isRawRecord = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

export interface SearchQueue {
  add: (before: number, event: ProviderWebSearchEvent) => void;
  take: (index: number) => ProviderWebSearchEvent[];
  rest: () => ProviderWebSearchEvent[];
}

export interface StepHost {
  stored: boolean;
  queries: Map<string, string | undefined>;
  items: Map<string, Raw[]>;
  markSearched: () => void;
  queue: () => SearchQueue;
  placeholders: (message: { content: unknown[] }, kept: Array<{ before: number; item: Raw }>) => void;
}

function sourcesOf(items: unknown): WebSource[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const { url, title } = (isRawRecord(item) ? item : {}) as { url?: unknown; title?: unknown };
    return typeof url === 'string' ? [{ url, ...(typeof title === 'string' ? { title } : {}) }] : [];
  });
}

function openAIQuery(action: unknown): string | undefined {
  if (!isRawRecord(action)) return undefined;
  return [action.query, Array.isArray(action.queries) ? action.queries.join(', ') : undefined, action.url]
    .find((v): v is string => typeof v === 'string' && v !== '');
}

function openAIReplayItem(item: Raw, stored: boolean): Raw | null {
  if (typeof item.id !== 'string') return null;
  if (stored) return { type: 'item_reference', id: item.id };
  if (item.status !== 'completed' || !isRawRecord(item.action)) return null;
  const a = item.action, replayed: Raw = { type: a.type };
  if (a.type === 'search') {
    if (a.query != null) replayed.query = a.query;
    if (a.queries != null) replayed.queries = a.queries;
    if (a.sources != null) replayed.sources = a.sources;
  } else if (a.type === 'open_page') replayed.url = a.url;
  else if (a.type === 'find_in_page') { replayed.url = a.url; replayed.pattern = a.pattern; }
  else return null;
  return { type: 'web_search_call', id: item.id, status: 'completed', action: replayed };
}

const OPENAI_BLOCK_ITEMS = new Set(['reasoning', 'message', 'function_call', 'custom_tool_call']);

export function createOpenAIStep(host: StepHost): StepSearch {
  const q = host.queue(), blockItems = new Set<number>();
  const kept: Array<{ before: number; item: Raw }> = [], annotations: WebSource[] = [];
  let actionSources = false;
  const onDoneSearch = (item: Raw) => {
    const id = String(item.id), action = isRawRecord(item.action) ? item.action : undefined;
    if (item.status === 'completed') {
      q.add(blockItems.size, { kind: 'search_finished', id, query: openAIQuery(action), results: sourcesOf(action?.sources), failed: false });
      if (action?.type === 'search' && Array.isArray(action.sources)) {
        for (const s of action.sources) {
          if (isRawRecord(s) && s.type === 'url' && typeof s.url === 'string') { actionSources = true; q.add(blockItems.size, { kind: 'cited_source', source: { url: s.url } }); }
        }
      }
    } else q.add(blockItems.size, { kind: 'search_finished', id, results: [], failed: true });
    const replayed = openAIReplayItem(item, host.stored);
    if (replayed) kept.push({ before: blockItems.size, item: replayed });
  };
  return {
    observe: (event) => {
      if (!isRawRecord(event)) return false;
      const item = isRawRecord(event.item) ? event.item : undefined;
      const idx = typeof event.output_index === 'number' ? event.output_index : -1;
      if ((event.type === 'response.output_item.added' || event.type === 'response.output_item.done') && item && typeof item.type === 'string' && OPENAI_BLOCK_ITEMS.has(item.type)) {
        blockItems.add(idx); return false;
      }
      if (event.type === 'response.output_item.added' && item?.type === 'web_search_call') { q.add(blockItems.size, { kind: 'search_started', id: String(item.id) }); return true; }
      if (event.type === 'response.output_item.done' && item?.type === 'web_search_call') { onDoneSearch(item); return true; }
      if (event.type === 'response.output_text.annotation.added' && isRawRecord(event.annotation)) {
        const a = event.annotation;
        if (a.type === 'url_citation' && typeof a.url === 'string') annotations.push({ url: a.url, ...(typeof a.title === 'string' && a.title ? { title: a.title } : {}) });
      }
      return false;
    },
    take: q.take,
    finish: (message) => {
      host.placeholders(message, kept);
      const rest = q.rest();
      if (!actionSources) for (const source of annotations) rest.push({ kind: 'cited_source', source });
      return rest;
    },
  };
}

const ANTHROPIC_BLOCK_TYPES = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use']);

interface AnthropicState {
  blocks: number; results: boolean;
  open: Map<number, { block: Raw; input: string; before: number }>;
  kept: Array<{ before: number; item: Raw }>; citations: WebSource[];
  textBlocks: Map<number, number>; cited: Map<number, Raw[]>;
}

function handleAnthropicStart(host: StepHost, q: SearchQueue, st: AnthropicState, index: number, block: Raw): boolean {
  if (typeof block.type === 'string' && ANTHROPIC_BLOCK_TYPES.has(block.type)) {
    if (block.type === 'text') st.textBlocks.set(index, st.blocks);
    st.blocks += 1; return false;
  }
  if (block.type === 'server_tool_use') { st.open.set(index, { block, input: '', before: st.blocks }); return true; }
  if (block.type !== 'web_search_tool_result') return false;
  const id = String(block.tool_use_id), query = host.queries.get(id);
  const ok = Array.isArray(block.content);
  if (ok && (block.content as unknown[]).length) st.results = true;
  q.add(st.blocks, { kind: 'search_finished', id, ...(query !== undefined ? { query } : {}), results: ok ? sourcesOf(block.content) : [], failed: !ok });
  st.kept.push({ before: st.blocks, item: block });
  return true;
}

function handleAnthropicStop(host: StepHost, q: SearchQueue, st: AnthropicState, index: number): boolean {
  const server = st.open.get(index);
  if (!server) return false;
  st.open.delete(index);
  let input: unknown = isRawRecord(server.block.input) ? server.block.input : {};
  if (server.input.trim()) { try { input = JSON.parse(server.input); } catch { input = {}; } }
  const id = String(server.block.id);
  st.kept.push({ before: server.before, item: { ...server.block, input } });
  if (server.block.name !== 'web_search') return true;
  const query = isRawRecord(input) && typeof input.query === 'string' && input.query ? input.query : undefined;
  host.queries.set(id, query);
  q.add(server.before, { kind: 'search_started', id, ...(query !== undefined ? { query } : {}) });
  return true;
}

export function createAnthropicStep(host: StepHost): StepSearch {
  const q = host.queue();
  const st: AnthropicState = { blocks: 0, results: false, open: new Map(), kept: [], citations: [], textBlocks: new Map(), cited: new Map() };
  return {
    observe: (event) => {
      if (!isRawRecord(event)) return false;
      const idx = typeof event.index === 'number' ? event.index : -1;
      if (event.type === 'content_block_start' && isRawRecord(event.content_block)) return handleAnthropicStart(host, q, st, idx, event.content_block);
      if (event.type === 'content_block_delta' && isRawRecord(event.delta)) {
        const delta = event.delta, server = st.open.get(idx);
        if (server && delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') { server.input += delta.partial_json; return true; }
        if (delta.type === 'citations_delta' && isRawRecord(delta.citation)) {
          const c = delta.citation, blk = st.textBlocks.get(idx);
          if (blk !== undefined) st.cited.set(blk, [...(st.cited.get(blk) ?? []), c]);
          if (c.type === 'web_search_result_location' && typeof c.url === 'string') st.citations.push({ url: c.url, ...(typeof c.title === 'string' && c.title ? { title: c.title } : {}) });
        }
        return false;
      }
      return event.type === 'content_block_stop' ? handleAnthropicStop(host, q, st, idx) : false;
    },
    take: q.take,
    finish: (message) => {
      for (const [index, list] of st.cited) {
        const block = message.content[index] as Raw | undefined;
        if (!block || block.type !== 'text') continue;
        const token = `${PLACEHOLDER_PREFIX}${randomUUID()}`;
        host.items.set(token, [{ type: 'text', text: block.text, citations: list }]);
        message.content[index] = { type: 'text', text: token };
      }
      st.kept.sort((a, b) => a.before - b.before);
      host.placeholders(message, st.kept);
      const rest = q.rest();
      if (!st.results) for (const source of st.citations) rest.push({ kind: 'cited_source', source });
      return rest;
    },
  };
}

export function createOpenRouterStep(host: StepHost): StepSearch {
  const sources = new Map<string, WebSource>();
  return {
    observe: (event) => {
      if (!isRawRecord(event) || !Array.isArray(event.choices)) return false;
      for (const choice of event.choices) {
        if (!isRawRecord(choice)) continue;
        const carrier = isRawRecord(choice.delta) ? choice.delta : isRawRecord(choice.message) ? choice.message : undefined;
        if (!carrier || !Array.isArray(carrier.annotations)) continue;
        for (const a of carrier.annotations) {
          if (!isRawRecord(a) || a.type !== 'url_citation') continue;
          const c = isRawRecord(a.url_citation) ? a.url_citation : undefined;
          if (typeof c?.url !== 'string' || sources.has(c.url)) continue;
          sources.set(c.url, { url: c.url, ...(typeof c.title === 'string' && c.title ? { title: c.title } : {}) });
        }
      }
      return false;
    },
    take: () => [],
    finish: () => {
      if (!sources.size) return [];
      host.markSearched();
      const id = `openrouter-search-${randomUUID()}`;
      return [{ kind: 'search_started', id }, { kind: 'search_finished', id, results: [...sources.values()], failed: false }];
    },
  };
}

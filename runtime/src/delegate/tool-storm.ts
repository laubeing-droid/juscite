import type { AgentToolResult } from '@earendil-works/pi-agent-core';

export function toolArgumentKey(name: string, args: unknown): string {
  return JSON.stringify([name, args], (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value);
}

type Receipt = AgentToolResult & { isError?: boolean };
type Entry = {
  attempts: number;
  status: 'pending' | 'success' | 'transient' | 'failed';
  result: Promise<Receipt>;
  resolve: (receipt: Receipt) => void;
};

const failure = (code: string): Receipt => ({
  content: [{ type: 'text', text: code }], details: { code }, isError: true,
});

export function createToolStormGuard() {
  const entries = new Map<string, Entry>();
  const calls = new Map<string, { entry: Entry; key: string; owner: boolean }>();

  return {
    gate(key: string, callId: string, admit: () => boolean): boolean {
      const previous = entries.get(key);
      if (previous && !(previous.status === 'transient' && previous.attempts < 2)) {
        calls.set(callId, { entry: previous, key, owner: false });
        return true;
      }
      if (!admit()) return false;
      let resolve!: (receipt: Receipt) => void;
      const promise = new Promise<Receipt>(done => { resolve = done; });
      const entry: Entry = { attempts: (previous?.attempts ?? 0) + 1, status: 'pending', result: promise, resolve };
      entries.set(key, entry);
      calls.set(callId, { entry, key, owner: true });
      return true;
    },
    reuse(callId: string): Promise<Receipt> | undefined {
      const call = calls.get(callId);
      return call && !call.owner ? call.entry.result : undefined;
    },
    settle(callId: string, result: Receipt, isError: boolean): void {
      const call = calls.get(callId);
      calls.delete(callId);
      if (!call?.owner) return;
      const { entry, key } = call;
      let details: unknown = result.details;
      if (typeof details === 'string' && details.startsWith('{')) {
        try { details = JSON.parse(details); } catch { details = undefined; }
      }
      const data = details as { code?: string; status?: string; error?: string } | undefined;
      const denied = isError && (data?.status === 'cancelled' || data?.code === 'tool_cancelled'
        || /^tool .+ not approved \(/.test(data?.error ?? ''));
      if (denied) entries.delete(key);
      const transient = ['ETIMEDOUT', 'EAGAIN', 'ECONNRESET', 'temporarily_unavailable'].includes(data?.code ?? '');
      entry.status = !isError ? 'success' : transient ? 'transient' : 'failed';
      entry.resolve({ ...result, isError });
    },
    clear(): void {
      for (const entry of entries.values()) {
        if (entry.status === 'pending') entry.resolve(failure('tool_cancelled'));
      }
      calls.clear();
      entries.clear();
    },
  };
}

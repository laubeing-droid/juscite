/**
 * Event bus: the single exit point for all runtime events.
 * Allocates per-thread monotonic seq, persists for SSE replay, and fans out
 * to live subscribers. Mirrors the original runtime-event-recorder semantics
 * (docs/archaeology/01 §2.2, §6).
 */
import type { ContractEvent, EventKind, RuntimeEvent } from '../contract/types.js';
import type { Store } from '../store/db.js';

export interface EventSubscriber {
  /** Called for every live event of the subscribed thread. */
  (ev: RuntimeEvent): void;
}

export class EventBus {
  private subscribers = new Map<string, Set<EventSubscriber>>();

  constructor(private store: Store) {}

  /** Record + publish. Returns the event with its allocated seq. */
  emit(
    threadId: string,
    kind: EventKind,
    fields: Record<string, unknown> = {},
    opts: { turnId?: string; itemId?: string } = {},
  ): ContractEvent {
    const seq = this.nextSeq(threadId);
    const ev: ContractEvent = {
      seq,
      timestamp: new Date().toISOString(),
      threadId,
      ...(opts.turnId ? { turnId: opts.turnId } : {}),
      ...(opts.itemId ? { itemId: opts.itemId } : {}),
      kind,
      ...fields,
    };
    this.store.appendEvent(ev as unknown as RuntimeEvent);
    const subs = this.subscribers.get(threadId);
    if (subs) for (const s of subs) s(ev as unknown as RuntimeEvent);
    return ev;
  }

  /** Heartbeat frame (original contract: full event frame, kind=heartbeat). */
  heartbeatFrame(threadId: string): string {
    const frame: ContractEvent = {
      seq: this.nextSeq(threadId),
      timestamp: new Date().toISOString(),
      threadId,
      kind: 'heartbeat',
    };
    // persist the frame: heartbeat seqs must hold their place in the watermark,
    // else a runtime restart restores the seq cache below an already-emitted
    // heartbeat and the reused seq silently skips a real event for clients
    // reconnecting with Last-Event-ID=<heartbeat seq> (review 2026-11-15)
    this.store.appendEvent(frame as unknown as RuntimeEvent);
    return `id: ${frame.seq}\nevent: ${frame.kind}\ndata: ${JSON.stringify(frame)}\n\n`;
  }

  private seqCache = new Map<string, number>();
  private nextSeq(threadId: string): number {
    // Resume from the stored watermark once per thread per process: a respawned
    // runtime must not restart threads at seq 1 - events PK(thread_id, seq)
    // collision on any pre-existing thread (visual probe 2026-11-14).
    // MAX(seq) rides the PK index; the cache keeps the hot emit path free of
    // per-event full-history scans (SPEC §11 cost guardrail).
    let last = this.seqCache.get(threadId);
    if (last === undefined) {
      last = this.store.maxSeqOf(threadId);
      this.seqCache.set(threadId, last);
    }
    const n = last + 1;
    this.seqCache.set(threadId, n);
    return n;
  }

  subscribe(threadId: string, sub: EventSubscriber): () => void {
    let set = this.subscribers.get(threadId);
    if (!set) {
      set = new Set();
      this.subscribers.set(threadId, set);
    }
    set.add(sub);
    return () => {
      set!.delete(sub);
      if (set!.size === 0) this.subscribers.delete(threadId);
    };
  }
}

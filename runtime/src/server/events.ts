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

/** 进程级旁听（不绑线程；批2-01 架-2 DSH shim 订阅面）。 */
export interface GlobalEventSubscriber {
  (threadId: string, ev: RuntimeEvent): void;
}

/** events PK(thread_id, seq) UNIQUE failure from better-sqlite3 (code
 * SQLITE_CONSTRAINT_PRIMARYKEY); matched by code first, message as fallback
 * so the heal never fires on unrelated constraint errors. */
function isEventsSeqUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') return true;
  return /UNIQUE constraint failed: events\.thread_id, events\.seq/i.test(String(e?.message ?? ''));
}

export class EventBus {
  private subscribers = new Map<string, Set<EventSubscriber>>();
  /** 进程级旁听者（批2-01 架-2：DSH shim ctx.on 的实接线；只读面——
   * 只在 emit 扇出处追加通知，不改 emit/persist 语义）。 */
  private globalSubscribers = new Set<GlobalEventSubscriber>();

  constructor(private store: Store) {}

  /** Record + publish. Returns the event with its allocated seq. */
  emit(
    threadId: string,
    kind: EventKind,
    fields: Record<string, unknown> = {},
    opts: { turnId?: string; itemId?: string } = {},
  ): ContractEvent {
    const ev = this.persist(threadId, (seq) => ({
      seq,
      timestamp: new Date().toISOString(),
      threadId,
      ...(opts.turnId ? { turnId: opts.turnId } : {}),
      ...(opts.itemId ? { itemId: opts.itemId } : {}),
      kind,
      ...fields,
    }));
    const subs = this.subscribers.get(threadId);
    if (subs) for (const s of subs) s(ev as unknown as RuntimeEvent);
    for (const g of this.globalSubscribers) g(threadId, ev as unknown as RuntimeEvent);
    return ev;
  }

  /** Heartbeat frame (original contract: full event frame, kind=heartbeat). */
  heartbeatFrame(threadId: string): string {
    const frame = this.persist(threadId, (seq) => ({
      seq,
      timestamp: new Date().toISOString(),
      threadId,
      kind: 'heartbeat' as EventKind,
      // heartbeat seqs must hold their place in the watermark, else a runtime
      // restart restores the seq cache below an already-emitted heartbeat and
      // the reused seq silently skips a real event for clients reconnecting
      // with Last-Event-ID=<heartbeat seq> (review 2026-11-15)
    }));
    return `id: ${frame.seq}\nevent: ${frame.kind}\ndata: ${JSON.stringify(frame)}\n\n`;
  }

  // Single-writer assumption + self-heal boundary (FIX-04 / BH-04):
  // the shell spawns exactly ONE runtime per dataDir and this cache-once
  // watermark is only correct under that assumption. Abnormal topologies -
  // watchdog kill race or port fallback leaving two runtimes alive on one
  // dataDir, or two EventBus instances over one store - make the stale
  // writer's cache permanently behind, and every later INSERT hits
  // events PK(thread_id, seq); before FIX-04 that poisoned the process into a
  // 500 on every turn (probe-bug-bh04). Self-heal: on exactly that UNIQUE
  // conflict, drop the thread's cached watermark, re-read MAX(seq) from the
  // shared store (via the nextSeq cache miss) and retry the insert ONCE. One
  // retry suffices: the conflicting row was written by the other writer, so
  // the re-read watermark is already past our attempted seq. Boundary: a
  // second consecutive collision (sustained same-instant write racing) is
  // outside the heal and still throws - fail loud, no silent seq gaps.
  private persist(threadId: string, build: (seq: number) => ContractEvent): ContractEvent {
    let frame = build(this.nextSeq(threadId));
    try {
      this.store.appendEvent(frame as unknown as RuntimeEvent);
      return frame;
    } catch (err) {
      if (!isEventsSeqUniqueViolation(err)) throw err;
      this.seqCache.delete(threadId);
      frame = build(this.nextSeq(threadId));
      this.store.appendEvent(frame as unknown as RuntimeEvent);
      return frame;
    }
  }

  private seqCache = new Map<string, number>();
  private nextSeq(threadId: string): number {
    // Resume from the stored watermark once per thread per process: a respawned
    // runtime must not restart threads at seq 1 - events PK(thread_id, seq)
    // collision on any pre-existing thread (visual probe 2026-11-14).
    // MAX(seq) rides the PK index; the cache keeps the hot emit path free of
    // per-event full-history scans (SPEC §11 cost guardrail). The cache is
    // dropped ONLY by the persist() UNIQUE-conflict self-heal above - that is
    // the single sanctioned re-read path for a stale multi-writer watermark.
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

  /** 进程级旁听订阅（追加式增量，批2-01 架-2）：每个 emit 扇出到旁听者。
   * 只订阅既有 kind 的机检在调用方（host/event-directory），本方法不做 kind
   * 判断（bus 面语义不变）。返回 disposer。 */
  subscribeAll(sub: GlobalEventSubscriber): () => void {
    this.globalSubscribers.add(sub);
    return () => {
      this.globalSubscribers.delete(sub);
    };
  }
}

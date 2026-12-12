export type ModelAdmissionObserver = { start(): void; end(): void };
type Waiter = { scope: string; cancel(): void; grant(): void };

export const MODEL_STREAM_CONCURRENCY = (() => {
  const value = Number(process.env.JUSCITE_MODEL_STREAM_CONCURRENCY);
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : 4;
})();

/** FIFO model dispatch. Tool execution and orchestration never own a permit. */
export class ModelAdmission {
  private active = 0;
  private waiting: Waiter[] = [];
  private blockedUntil = new Map<string, number>();
  private wake?: ReturnType<typeof setTimeout>;

  constructor(readonly limit: number) {}

  acquire(scope: string, signal?: AbortSignal, observer?: ModelAdmissionObserver): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const waiter: Waiter = {
        scope,
        cancel: () => {
          this.waiting = this.waiting.filter(item => item !== waiter);
          reject(signal?.reason);
          this.pump();
        },
        grant: () => {
          signal?.removeEventListener('abort', waiter.cancel);
          this.active++;
          observer?.start();
          let released = false;
          resolve(() => {
            if (released) return;
            released = true;
            this.active--;
            observer?.end();
            this.pump();
          });
        },
      };
      this.waiting.push(waiter);
      signal?.addEventListener('abort', waiter.cancel, { once: true });
      this.pump();
    });
  }

  defer(scope: string, retryAfter: string | null): void {
    const now = Date.now();
    const retryMs = retryAfter === null ? 2_000
      : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now;
    if (!Number.isFinite(retryMs)) return;
    const until = now + Math.min(15 * 60_000, Math.max(0, retryMs));
    this.blockedUntil.set(scope, Math.max(until, this.blockedUntil.get(scope) ?? now));
    this.pump();
  }

  private pump(): void {
    clearTimeout(this.wake);
    this.wake = undefined;
    const now = Date.now();
    for (const [scope, until] of this.blockedUntil) {
      if (until <= now) this.blockedUntil.delete(scope);
    }
    while (this.active < this.limit && this.waiting.length) {
      const next = this.waiting.findIndex(waiter => !this.blockedUntil.has(waiter.scope));
      if (next < 0) {
        const nextWake = Math.min(...this.waiting.map(waiter => this.blockedUntil.get(waiter.scope)!));
        this.wake = setTimeout(() => this.pump(), nextWake - now);
        return;
      }
      this.waiting.splice(next, 1)[0]!.grant();
    }
  }
}

export function createModelAdmission(limit = MODEL_STREAM_CONCURRENCY): ModelAdmission {
  return new ModelAdmission(limit);
}

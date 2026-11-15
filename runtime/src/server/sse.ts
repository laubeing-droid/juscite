/**
 * SSE wire format: `id: <seq>\nevent: <kind>\ndata: <json>\n\n`
 * 15s heartbeat as full event frames - the shell proxy's parseSseData cannot
 * parse comment lines, so comments never mark the connection healthy
 * (improvement-log 2026-11-15 载荷形状条目; docs/archaeology/01 §2.2).
 */
import type { ServerResponse } from 'node:http';
import type { RuntimeEvent } from '../contract/types.js';

// BH-19/FIX-18: a single write() === false is NOT a dead-consumer verdict - a
// healthy reader hits it transiently on every large replay burst (the sync
// replay loop outruns the reader for a moment and the socket buffer crosses
// highWaterMark). Only a subscriber whose buffer NEVER drains is dead (the
// shell-proxy 15s-timeout corpse scenario). So: on the first false arm a grace
// timer; any later successful write (buffer drained below the mark) disarms
// it; when the timer fires with data still stranded, drop the connection.
// Frames are all persisted in the event store - the shell proxy reconnects
// with Last-Event-ID and replays from the ledger, so dropping loses nothing.
const NO_DRAIN_GRACE_MS = 5_000;
const pendingDrop = new WeakMap<ServerResponse, ReturnType<typeof setTimeout>>();
const dropped = new WeakSet<ServerResponse>();

export function writeSseEvent(res: ServerResponse, ev: RuntimeEvent): void {
  if (dropped.has(res)) return;
  if (res.write(`id: ${ev.seq}\nevent: ${ev.kind}\ndata: ${JSON.stringify(ev)}\n\n`)) {
    const timer = pendingDrop.get(res);
    if (timer) {
      clearTimeout(timer);
      pendingDrop.delete(res);
    }
    return;
  }
  if (!pendingDrop.has(res)) {
    const timer = setTimeout(() => {
      pendingDrop.delete(res);
      if ((res.socket?.writableLength ?? 0) > 0) {
        dropped.add(res);
        res.destroy();
      }
    }, NO_DRAIN_GRACE_MS);
    timer.unref?.();
    pendingDrop.set(res, timer);
  }
}

export function initSseResponse(res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  res.flushHeaders?.();
}

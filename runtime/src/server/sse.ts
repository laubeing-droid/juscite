/**
 * SSE wire format: `id: <seq>\nevent: <kind>\ndata: <json>\n\n`
 * 15s heartbeat as full event frames - the shell proxy's parseSseData cannot
 * parse comment lines, so comments never mark the connection healthy
 * (improvement-log 2026-11-15 载荷形状条目; docs/archaeology/01 §2.2).
 */
import type { ServerResponse } from 'node:http';
import type { RuntimeEvent } from '../contract/types.js';

export function writeSseEvent(res: ServerResponse, ev: RuntimeEvent): void {
  res.write(`id: ${ev.seq}\nevent: ${ev.kind}\ndata: ${JSON.stringify(ev)}\n\n`);
}

export function initSseResponse(res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  res.flushHeaders?.();
}

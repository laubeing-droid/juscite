import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';

export async function saveDocumentZip(
  choose: () => Promise<string | undefined>,
  request: (signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal,
) {
  const destination = await choose();
  if (!destination) return { ok: false, canceled: true };
  signal.throwIfAborted();
  const response = await request(signal);
  if (!response.ok || !response.body || !/^application\/zip(?:;|$)/i.test(response.headers.get('content-type') || '') ||
      !/^attachment(?:;|$)/i.test(response.headers.get('content-disposition') || '')) {
    await response.body?.cancel();
    throw new Error('案件文书 ZIP 不可下载，或打包结果已过期。');
  }
  const temporary = join(dirname(destination), '.' + basename(destination) + '.' + randomUUID() + '.partial');
  try {
    await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), createWriteStream(temporary, { flags: 'wx' }), { signal });
    signal.throwIfAborted();
    await rename(temporary, destination);
    return { ok: true };
  } finally {
    await rm(temporary, { force: true });
  }
}

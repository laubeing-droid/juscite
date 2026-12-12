import { appendFile, lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MiB = 1024 * 1024;
const SEGMENT = /^\d{4}-\d{2}-\d{2}\.\d+\.jsonl$/;

function localDay(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

export class DiagnosticJournal {
  private readonly marker: string;
  private started = false;
  private segment?: { day: string; path: string; bytes: number };

  constructor(private readonly root: string, private readonly now = () => new Date()) {
    this.marker = join(root, 'active-session.json');
  }

  /** Called serially from LogSink's asynchronous drain. */
  async append(lines: readonly string[], dropped: number): Promise<void> {
    const now = this.now();
    const events = [...lines];
    if (!this.started) {
      await mkdir(this.root, { recursive: true });
      const marker = await lstat(this.marker).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (marker?.isFile()) {
        events.unshift(JSON.stringify({ ts: now.toISOString(), code: 'UNCLEAN_EXIT', level: 'fatal' }) + '\n');
      }
      await writeFile(`${this.marker}.tmp`, JSON.stringify({ startedAt: now.toISOString() }), { flag: 'w' });
      await rename(`${this.marker}.tmp`, this.marker);
      this.started = true;
    }
    if (dropped) events.push(JSON.stringify({ ts: now.toISOString(), code: 'JOURNAL_OVERFLOW', dropped }) + '\n');

    const day = localDay(now);
    const segments = (await readdir(this.root, { withFileTypes: true }))
      .filter(entry => entry.isFile() && SEGMENT.test(entry.name)).map(entry => entry.name);
    let sequence = segments.reduce((max, name) => name.startsWith(`${day}.`)
      ? Math.max(max, Number(name.split('.')[1])) : max, 0);
    let batch = '';
    let bytes = 0;
    for (const event of events) {
      const size = Buffer.byteLength(event);
      if (this.segment?.day !== day || this.segment.bytes + bytes + size > MiB) {
        if (batch && this.segment) await appendFile(this.segment.path, batch, 'utf8');
        this.segment = { day, path: join(this.root, `${day}.${++sequence}.jsonl`), bytes: 0 };
        batch = '';
        bytes = 0;
      }
      batch += event;
      bytes += size;
    }
    if (batch && this.segment) {
      await appendFile(this.segment.path, batch, 'utf8');
      this.segment.bytes += bytes;
    }

    const firstDay = new Date(now);
    firstDay.setDate(firstDay.getDate() - 6);
    const cutoff = localDay(firstDay);
    const files = await Promise.all((await readdir(this.root, { withFileTypes: true }))
      .filter(entry => entry.isFile() && SEGMENT.test(entry.name))
      .map(async entry => ({ name: entry.name, size: (await lstat(join(this.root, entry.name))).size })));
    files.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
    let total = 0;
    for (const file of files) {
      if (file.name.slice(0, 10) < cutoff || total + file.size > 7 * MiB) {
        await rm(join(this.root, file.name));
      } else {
        total += file.size;
      }
    }
  }

  async closeActiveSession(): Promise<void> {
    if (this.started) await rm(this.marker, { force: true });
  }
}

/**
 * Shell logs: one append-only file under userData, plus the three channels the
 * renderer uses (`log:error`, `log:get-path`, `log:open-dir`).
 *
 * Reversed behavior: the 0.2.0 artifact exposed only those three channels, so
 * reading/filtering is out of scope for the shell; the runtime owns its own
 * logs. Keep it that way: adding a shell-side log reader would duplicate the
 * runtime's diagnostics surface.
 */
import { app, shell } from 'electron';
import { appendFile, mkdir } from 'node:fs/promises';
import { DiagnosticJournal } from './diagnostic-journal.js';
import { redactDiagnosticDetail } from '../shared/secret-redaction.js';
import { dirname, join } from 'node:path';

export const LOG_FILE_NAME = 'shell.log';

export interface LogEntry {
  category: string;
  message: string;
  detail?: unknown;
}

export class LogSink {
  readonly path: string;
  private queue: string[] = [];
  private flushPending?: Promise<void>;
  private readonly journal: DiagnosticJournal;
  private journalOpen = false;
  private pendingJournal: string[] = [];
  private droppedJournal = 0;

  constructor(userDataPath: string = app.getPath('userData')) {
    this.path = join(userDataPath, LOG_FILE_NAME);
    this.journal = new DiagnosticJournal(join(userDataPath, 'diagnostic-journal'));
  }

  startDiagnosticJournal(): void {
    this.journalOpen = true;
    this.scheduleFlush();
  }

  async closeActiveSession(): Promise<void> {
    this.journalOpen = false;
    this.scheduleFlush();
    await this.flushPending;
    await this.journal.closeActiveSession();
  }

  /**
   * Queue a line. NEVER does synchronous file IO: this sink is called from the
   * runtime child's stdout/stderr `data` handlers, and a blocking append there
   * stalled the Electron main event loop (defect CD-3: the very first child
   * output froze boot at "awaiting health", no heartbeat, no window events).
   */
  append(entry: LogEntry): void {
    // A1081: every detail is sanitized at this single write point, so the raw
    // shell.log face and the exportable diagnostic summary share one redaction
    // source (URL slimming, credential/query/business-value/path redaction,
    // UTF-8 safe truncation). Summary fields are not widened here.
    const detail = entry.detail === undefined ? undefined : redactDiagnosticDetail(entry.detail);
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      category: entry.category,
      message: entry.message,
      ...(detail === undefined ? {} : { detail })
    });
    this.queue.push(`${line}\n`);
    if (this.journalOpen) {
      if (this.pendingJournal.length === 2048) {
        this.pendingJournal.shift();
        this.droppedJournal++;
      }
      // Shell log remains the detailed local log. The journal tracks activity
      // without duplicating renderer strings or runtime stdout.
      this.pendingJournal.push(JSON.stringify({ ts: new Date().toISOString(), code: 'SHELL_ACTIVITY' }) + '\n');
    }
    this.scheduleFlush();
    // NEVER write to stderr unconditionally (defect CD-3): this app is usually
    // launched detached, so no process drains its stderr pipe. A chatty child
    // (the runtime logs every boot line) then fills the pipe and the NEXT
    // synchronous write blocks the Electron main thread forever - the window
    // freezes mid-boot and no file log is ever flushed. Mirror to the console
    // only when a terminal is actually attached.
    if (process.stderr.isTTY) {
      try {
        process.stderr.write(`[juscite ${entry.category}] ${entry.message}\n`);
      } catch {
        /* a closed console must never take the app down */
      }
    }
  }

  private scheduleFlush(): void {
    this.flushPending ??= new Promise<void>(done => setImmediate(done)).then(() => this.flush())
      .finally(() => {
        this.flushPending = undefined;
        if (this.queue.length) this.scheduleFlush();
      });
  }

  private async flush(): Promise<void> {
    do {
      const batch = this.queue.join('');
      this.queue.length = 0;
      const lines = this.pendingJournal;
      this.pendingJournal = [];
      const dropped = this.droppedJournal;
      this.droppedJournal = 0;
      if (batch) {
        try {
          await mkdir(dirname(this.path), { recursive: true });
          await appendFile(this.path, batch, 'utf8');
        } catch (error) {
          process.stderr.write(`[juscite log] write failed: ${String(error)}\n`);
        }
      }
      if (this.journalOpen || lines.length) {
        try {
          await this.journal.append(lines, dropped);
        } catch (error) {
          process.stderr.write(`[juscite diagnostic journal] write failed: ${String(error)}\n`);
        }
      }
    } while (this.queue.length);
  }

  getPath(): string {
    return this.path;
  }

  async openDir(): Promise<void> {
    await shell.openPath(dirname(this.path));
  }
}

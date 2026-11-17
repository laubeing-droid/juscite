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
import { appendFile, mkdirSync } from 'node:fs';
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
  private flushing = false;

  constructor(userDataPath: string = app.getPath('userData')) {
    this.path = join(userDataPath, LOG_FILE_NAME);
  }

  /**
   * Queue a line. NEVER does synchronous file IO: this sink is called from the
   * runtime child's stdout/stderr `data` handlers, and a blocking append there
   * stalled the Electron main event loop (defect CD-3: the very first child
   * output froze boot at "awaiting health", no heartbeat, no window events).
   */
  append(entry: LogEntry): void {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      category: entry.category,
      message: entry.message,
      ...(entry.detail === undefined ? {} : { detail: entry.detail })
    });
    this.queue.push(`${line}\n`);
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
    if (this.flushing) return;
    this.flushing = true;
    setImmediate(() => this.flush());
  }

  private flush(): void {
    const batch = this.queue.join('');
    this.queue.length = 0;
    if (!batch) {
      this.flushing = false;
      return;
    }
    try {
      mkdirSync(dirname(this.path), { recursive: true });
    } catch {
      /* ignore */
    }
    appendFile(this.path, batch, 'utf8', (error) => {
      if (error) {
        // Logging must never take the app down.
        process.stderr.write(`[juscite log] write failed: ${error.message}\n`);
      }
      if (this.queue.length > 0) {
        setImmediate(() => this.flush());
      } else {
        this.flushing = false;
      }
    });
  }

  getPath(): string {
    return this.path;
  }

  async openDir(): Promise<void> {
    await shell.openPath(dirname(this.path));
  }
}

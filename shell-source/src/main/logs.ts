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
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const LOG_FILE_NAME = 'shell.log';

export interface LogEntry {
  category: string;
  message: string;
  detail?: unknown;
}

export class LogSink {
  readonly path: string;

  constructor(userDataPath: string = app.getPath('userData')) {
    this.path = join(userDataPath, LOG_FILE_NAME);
  }

  append(entry: LogEntry): void {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      category: entry.category,
      message: entry.message,
      ...(entry.detail === undefined ? {} : { detail: entry.detail })
    });
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, `${line}\n`, 'utf8');
    } catch {
      // Logging must never take the app down.
    }
    // Mirror to stderr so an attached console sees it too.
    process.stderr.write(`[juscite ${entry.category}] ${entry.message}\n`);
  }

  getPath(): string {
    return this.path;
  }

  async openDir(): Promise<void> {
    await shell.openPath(dirname(this.path));
  }
}

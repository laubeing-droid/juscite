import { lstat, readdir, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';

const MiB = 1024 * 1024;
const MAX_DEPTH = 2;
const CRASHPAD_DIRS = new Set(['reports', 'pending', 'completed', 'new']);

export const LOCAL_CRASH_REPORT_OPTIONS = { uploadToServer: false, compress: true } as const;

export async function pruneCrashDumps(root: string, now = Date.now()): Promise<void> {
  const cutoff = now - 3 * 24 * 60 * 60 * 1000;
  const files: { path: string; modified: number; bytes: number }[] = [];

  async function visit(dir: string, depth: number): Promise<void> {
    const info = await lstat(dir).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info?.isDirectory()) return;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory() && depth < MAX_DEPTH && CRASHPAD_DIRS.has(entry.name)) {
        await visit(path, depth + 1);
      } else if (entry.isFile() && extname(entry.name).toLowerCase() === '.dmp') {
        const file = await lstat(path).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (file?.isFile()) files.push({ path, modified: file.mtimeMs, bytes: file.size });
      }
    }
  }

  await visit(root, 0);
  files.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
  let count = 0;
  let bytes = 0;
  for (const file of files) {
    if (file.modified <= cutoff || file.bytes > 10 * MiB || count >= 3 || bytes + file.bytes > 30 * MiB) {
      await unlink(file.path).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    } else {
      count++;
      bytes += file.bytes;
    }
  }
}

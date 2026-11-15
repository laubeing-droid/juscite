/**
 * Local workspace inspector for GET /v1/workspace/status (feature H3).
 * Port of the original LocalWorkspaceInspector (juscite-Kun版
 * dist/adapters/workspace/local-workspace-inspector.js, read-only dig):
 * shells out to `git` (when present) to report branch, head SHA and
 * dirtiness; never mutates the workspace. One deviation, on purpose: the
 * original's runGit dropped its cwd argument (execed in the server process
 * cwd), so its report targeted the wrong directory - we pass cwd so the
 * report actually targets the requested workspace, the evident intent.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { WorkspaceStatus } from '../contract/types.js';

const execFileAsync = promisify(execFile);

function statusShell(path: string, exists: boolean): WorkspaceStatus {
  return {
    path,
    exists,
    isGitRepository: false,
    branch: null,
    headSha: null,
    isDirty: null,
    fileChangeCount: null,
    checkedAt: new Date().toISOString(),
  };
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

export async function workspaceStatus(path?: string | null): Promise<WorkspaceStatus> {
  // no ?path= -> empty status (original buildWorkspaceStatusResponse)
  if (!path) return statusShell('', false);
  const abs = resolve(path);
  if (!existsSync(abs)) return statusShell(abs, false);
  // git failure at any step degrades to the not-a-repo shape (best-effort null)
  const inside = await runGit(abs, ['rev-parse', '--is-inside-work-tree']).catch(() => null);
  if (inside !== 'true') return { ...statusShell(abs, true) };
  const branch = await runGit(abs, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => null);
  const headSha = await runGit(abs, ['rev-parse', 'HEAD']).catch(() => null);
  const statusOutput = await runGit(abs, ['status', '--porcelain']).catch(() => null);
  const fileChangeCount = statusOutput ? statusOutput.split('\n').filter(Boolean).length : 0;
  return {
    path: abs,
    exists: true,
    isGitRepository: true,
    branch,
    headSha,
    isDirty: fileChangeCount > 0,
    fileChangeCount,
    checkedAt: new Date().toISOString(),
  };
}

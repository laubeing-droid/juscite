/**
 * Git integration for the three channels the renderer uses:
 * `git:branches`, `git:switch-branch`, `git:create-and-switch-branch`.
 *
 * The 0.2.0 artifact ran git through `execFile` with an explicit cwd. That cwd
 * bug is recorded in the project history (the runtime's own workspace port had
 * to fix a dropped cwd), so this reconstruction ALWAYS passes `cwd` and treats
 * its absence as a programming error rather than defaulting to process.cwd().
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(message: string, readonly stderr?: string) {
    super(message);
    this.name = 'GitError';
  }
}

async function git(cwd: string, args: string[]): Promise<string> {
  if (!cwd) throw new GitError('git requires an explicit cwd');
  if (!existsSync(cwd)) throw new GitError(`workspace root does not exist: ${cwd}`);
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    return stdout;
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    throw new GitError(`git ${args.join(' ')} failed`, err.stderr ?? err.message);
  }
}

export interface BranchList {
  current: string;
  branches: string[];
  isRepository: boolean;
}

export async function listBranches(workspaceRoot: string): Promise<BranchList> {
  try {
    const raw = await git(workspaceRoot, ['branch', '--format=%(refname:short)%09%(HEAD)']);
    const branches: string[] = [];
    let current = '';
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [name, head] = trimmed.split('\t');
      if (!name) continue;
      branches.push(name);
      if (head === '*') current = name;
    }
    return { current, branches, isRepository: true };
  } catch {
    // Not a repo is a legitimate answer, not an error.
    return { current: '', branches: [], isRepository: false };
  }
}

export async function switchBranch(workspaceRoot: string, branch: string): Promise<{ branch: string }> {
  if (!branch.trim()) throw new GitError('branch name is required');
  await git(workspaceRoot, ['checkout', branch]);
  return { branch };
}

export async function createAndSwitchBranch(
  workspaceRoot: string,
  branch: string
): Promise<{ branch: string }> {
  if (!branch.trim()) throw new GitError('branch name is required');
  await git(workspaceRoot, ['checkout', '-b', branch]);
  return { branch };
}

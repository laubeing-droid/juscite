import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { ResolvedHome } from "../../core/config/index.js";

const LOCK_DIRNAME = "host-bridge-runtime.lock";
const OWNER_FILENAME = "owner.json";
const UNWRITTEN_OWNER_STALE_MS = 30_000;
const heldRuntimeLockDirs = new Set<string>();

export interface HostBridgeRuntimeLockOwner {
  pluginId: string;
  version: string;
  pid: number;
  token: string;
  startedAt: number;
  dbFile: string;
  viewerPort: number;
}

export interface HostBridgeRuntimeLockHandle {
  lockDir: string;
  owner: HostBridgeRuntimeLockOwner;
  release(): void;
}

export interface AcquireHostBridgeRuntimeLockOptions {
  home: ResolvedHome;
  pluginId: string;
  version: string;
  viewerPort: number;
  pid?: number;
  now?: () => number;
  unwrittenOwnerStaleMs?: number;
  /**
   * Skip lock acquisition for read-only diagnostic processes (e.g., `host_bridge doctor`).
   * When true, returns a no-op lock handle that doesn't create lock files.
   */
  skipLock?: boolean;
}

export class DuplicateHostBridgeRuntimeError extends Error {
  readonly code = "duplicate_instance";
  readonly lockDir: string;
  readonly owner: HostBridgeRuntimeLockOwner | null;

  constructor(lockDir: string, owner: HostBridgeRuntimeLockOwner | null) {
    const detail = owner
      ? `pid=${owner.pid} startedAt=${new Date(owner.startedAt).toISOString()}`
      : "owner=unknown";
    super(`memos-local HostBridge runtime is already active (${detail})`);
    this.name = "DuplicateHostBridgeRuntimeError";
    this.lockDir = lockDir;
    this.owner = owner;
  }
}

export function hostBridgeRuntimeLockDir(home: ResolvedHome): string {
  return path.join(home.daemonDir, LOCK_DIRNAME);
}

export function acquireHostBridgeRuntimeLock(
  options: AcquireHostBridgeRuntimeLockOptions,
): HostBridgeRuntimeLockHandle {
  const lockDir = hostBridgeRuntimeLockDir(options.home);
  const pid = options.pid ?? process.pid;
  const now = options.now ?? Date.now;

  // Skip lock acquisition for diagnostic processes (e.g., host_bridge doctor)
  if (options.skipLock) {
    const noopOwner: HostBridgeRuntimeLockOwner = {
      pluginId: options.pluginId,
      version: options.version,
      pid,
      token: "diagnostic-noop",
      startedAt: now(),
      dbFile: options.home.dbFile,
      viewerPort: options.viewerPort,
    };
    return {
      lockDir,
      owner: noopOwner,
      release() {
        // No-op: diagnostic mode doesn't hold a lock
      },
    };
  }

  const ownerFile = path.join(lockDir, OWNER_FILENAME);
  const unwrittenOwnerStaleMs =
    options.unwrittenOwnerStaleMs ?? UNWRITTEN_OWNER_STALE_MS;

  fs.mkdirSync(options.home.daemonDir, { recursive: true });

  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      break;
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code !== "EEXIST") throw err;

      const owner = readOwner(ownerFile);
      if (heldRuntimeLockDirs.has(lockDir)) {
        throw new DuplicateHostBridgeRuntimeError(lockDir, owner);
      }
      // A live self PID without a locally held lock can only be a stale owner
      // from an earlier process lifecycle whose PID was recycled by the OS.
      if (owner && owner.pid !== pid && pidIsAlive(owner.pid)) {
        throw new DuplicateHostBridgeRuntimeError(lockDir, owner);
      }
      if (!owner && !lockLooksStale(lockDir, now(), unwrittenOwnerStaleMs)) {
        throw new DuplicateHostBridgeRuntimeError(lockDir, null);
      }

      fs.rmSync(lockDir, { recursive: true, force: true });
    }
  }

  const owner: HostBridgeRuntimeLockOwner = {
    pluginId: options.pluginId,
    version: options.version,
    pid,
    token: randomUUID(),
    startedAt: now(),
    dbFile: options.home.dbFile,
    viewerPort: options.viewerPort,
  };

  try {
    fs.writeFileSync(ownerFile, JSON.stringify(owner, null, 2), "utf8");
  } catch (err) {
    fs.rmSync(lockDir, { recursive: true, force: true });
    throw err;
  }
  heldRuntimeLockDirs.add(lockDir);

  let released = false;
  const releaseSync = () => {
    if (released) return;
    released = true;
    heldRuntimeLockDirs.delete(lockDir);
    const current = readOwner(ownerFile);
    if (current?.token !== owner.token) return;
    fs.rmSync(lockDir, { recursive: true, force: true });
  };
  const onExit = () => releaseSync();
  process.once("exit", onExit);

  return {
    lockDir,
    owner,
    release() {
      releaseSync();
      process.off("exit", onExit);
    },
  };
}

function readOwner(ownerFile: string): HostBridgeRuntimeLockOwner | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(ownerFile, "utf8")) as Partial<HostBridgeRuntimeLockOwner>;
    if (
      typeof parsed.pluginId !== "string" ||
      typeof parsed.version !== "string" ||
      typeof parsed.pid !== "number" ||
      typeof parsed.token !== "string" ||
      typeof parsed.startedAt !== "number" ||
      typeof parsed.dbFile !== "string" ||
      typeof parsed.viewerPort !== "number"
    ) {
      return null;
    }
    return parsed as HostBridgeRuntimeLockOwner;
  } catch {
    return null;
  }
}

function pidIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

function lockLooksStale(lockDir: string, now: number, staleMs: number): boolean {
  try {
    const stat = fs.statSync(lockDir);
    return now - stat.mtimeMs >= staleMs;
  } catch {
    return true;
  }
}

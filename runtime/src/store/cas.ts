/**
 * 批5-02（issue #9）纪律补强件 2：CAS 内容寻址存储。
 *
 * 逻辑移植自 legal-harness src/legal_harness/state/cas_store.py（86 行 Python，
 * 只抄逻辑不搬文件、零 import）：sha256 前两位分桶、临时件 fsync+原子 replace、
 * read_once 读回即验哈（返回给调用方的字节与哈希验证是同一份）、全库 audit()。
 *
 * 诚实边界（与 harness 同款）：put_bytes 已存在路径走 verify 后幂等返回；
 * verify/audit 只保证「读到或已落盘的字节等于其地址」，不承诺抗全目录删除。
 * 错误全部具名（Fail-Fast，异常直接抛——本类是内部模块，互信契约不做层层判空；
 * cas_sha256_invalid/cas_artifact_missing/cas_artifact_corrupt 三码供调用方与
 * 探针逐位断言）。
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const HEX_RE = /^[0-9a-f]{64}$/;

export class CasError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CasError';
    this.code = code;
  }
}

export interface CasPutResult {
  sha256: string;
  bytes: number;
  /** 落盘绝对路径（诊断/回执用；消费面一律经 readOnce 按 sha256 取）。 */
  path: string;
  /** cas:// 引用形态（与 harness cas_ref 同形）。 */
  ref: string;
}

export class CasStore {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
    mkdirSync(join(root, 'sha256'), { recursive: true });
  }

  static digest(content: Buffer): string {
    return createHash('sha256').update(content).digest('hex');
  }

  /** sha256 前两位分桶：root/sha256/<2hex>/<64hex>。非法地址具名拒。 */
  pathFor(sha256: string): string {
    if (typeof sha256 !== 'string' || !HEX_RE.test(sha256)) {
      throw new CasError('cas_sha256_invalid', `cas address must be 64 lowercase hex chars: ${JSON.stringify(sha256).slice(0, 80)}`);
    }
    return join(this.root, 'sha256', sha256.slice(0, 2), sha256);
  }

  putBytes(content: Buffer): CasPutResult {
    const sha256 = CasStore.digest(content);
    const target = this.pathFor(sha256);
    mkdirSync(join(this.root, 'sha256', sha256.slice(0, 2)), { recursive: true });
    if (existsSync(target)) {
      // 幂等：同址已存在 → 验哈后原样返回（不重写，harness 同款）。
      this.verify(sha256);
      return { sha256, bytes: content.length, path: target, ref: `cas://${sha256}` };
    }
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    const fd = openSync(temporary, 'w');
    try {
      writeSync(fd, content);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // 原子 replace（node renameSync = MoveFileEx REPLACE_EXISTING；同址竞写
    // 覆盖同内容字节，幂等无害）。
    renameSync(temporary, target);
    // 写后读回验哈（与 harness put_bytes 尾部 verify 同款）。
    this.verify(sha256);
    return { sha256, bytes: content.length, path: target, ref: `cas://${sha256}` };
  }

  /** 单次读 + 同字节验哈：返回给调用方的内容就是哈希验证过的内容。 */
  readOnce(sha256: string): Buffer {
    const path = this.pathFor(sha256);
    let content: Buffer;
    try {
      content = readFileSync(path);
    } catch {
      throw new CasError('cas_artifact_missing', `cas artifact missing: ${sha256}`);
    }
    if (CasStore.digest(content) !== sha256) {
      throw new CasError('cas_artifact_corrupt', `cas_artifact_corrupt (read-once hash mismatch): ${sha256}`);
    }
    return content;
  }

  /** 落盘字节逐文件验哈（不读内容给调用方）。 */
  verify(sha256: string): void {
    const path = this.pathFor(sha256);
    let content: Buffer;
    try {
      content = readFileSync(path);
    } catch {
      throw new CasError('cas_artifact_missing', `cas_artifact_missing: ${sha256}`);
    }
    const actual = CasStore.digest(content);
    if (actual !== sha256) {
      throw new CasError('cas_artifact_corrupt', `cas_artifact_corrupt: ${sha256} (actual ${actual})`);
    }
  }

  /** 全库 audit：逐文件 verify，返回 {checked, errors, ok}（坏件具名进 errors，不抛）。 */
  audit(): { checked: number; errors: string[]; ok: boolean } {
    const base = join(this.root, 'sha256');
    const errors: string[] = [];
    let checked = 0;
    let buckets: string[] = [];
    try {
      buckets = readdirSync(base);
    } catch {
      return { checked: 0, errors: [], ok: true };
    }
    for (const bucket of buckets) {
      let names: string[] = [];
      try {
        names = readdirSync(join(base, bucket));
      } catch (err) {
        errors.push(`bucket_unreadable:${bucket}:${String(err)}`);
        continue;
      }
      for (const name of names) {
        if (!isFileSafe(join(base, bucket, name))) continue;
        checked += 1;
        try {
          this.verify(name);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
    return { checked, errors, ok: errors.length === 0 };
  }
}

function isFileSafe(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

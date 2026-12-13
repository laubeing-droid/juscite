/**
 * Tiny key/value store. Values are JSON-serialized; keys are arbitrary strings.
 *
 * Use this for housekeeping that doesn't deserve its own table:
 *   - last_trace_ts, installed_version
 *   - hub.last_sync_at, telemetry.last_batch_id
 *   - debug toggles
 *
 * [juscite] 来源：开源记忆候选 MemOS apps/memos-local-plugin @ 3a16e5fe3048a209f722806f4123fa2e533588fd
 * 原文件 core/storage/repos/kv.ts；P15-W01 改动：新增 listPrefix 前缀分页查询（供 legacy 列表/统计/历史分页）。
 */

import { now } from "../../time.js";
import type { StorageDb } from "../types.js";
import { fromJsonText, toJsonText } from "./_helpers.js";

export function makeKvRepo(db: StorageDb) {
  const upsert = db.prepare<{ key: string; value: string; updated: number }>(
    `INSERT INTO kv (key, value_json, updated_at) VALUES (@key, @value, @updated)
     ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`,
  );
  const select = db.prepare<{ key: string }, { value_json: string; updated_at: number }>(
    `SELECT value_json, updated_at FROM kv WHERE key=@key`,
  );
  const del = db.prepare<{ key: string }>(`DELETE FROM kv WHERE key=@key`);
  const list = db.prepare<unknown, { key: string; value_json: string; updated_at: number }>(
    `SELECT key, value_json, updated_at FROM kv ORDER BY key`,
  );
  // [juscite] P15-W01：前缀分页，参数化绑定 prefix，避免每刷新 all() 全量加载。
  const listByPrefix = db.prepare<
    { prefix: string; limit: number; offset: number },
    { key: string; value_json: string; updated_at: number }
  >(
    `SELECT key, value_json, updated_at FROM kv WHERE key LIKE @prefix || '%' ORDER BY key LIMIT @limit OFFSET @offset`,
  );

  return {
    set<T>(key: string, value: T): void {
      upsert.run({ key, value: toJsonText(value), updated: now() });
    },

    get<T = unknown>(key: string, fallback: T): T {
      const row = select.get({ key });
      if (!row) return fallback;
      return fromJsonText<T>(row.value_json, fallback);
    },

    getWithMeta<T = unknown>(
      key: string,
      fallback: T,
    ): { value: T; updatedAt: number | null } {
      const row = select.get({ key });
      if (!row) return { value: fallback, updatedAt: null };
      return {
        value: fromJsonText<T>(row.value_json, fallback),
        updatedAt: row.updated_at,
      };
    },

    del(key: string): void {
      del.run({ key });
    },

    all(): Array<{ key: string; value: unknown; updatedAt: number }> {
      return list.all().map((r) => ({
        key: r.key,
        value: fromJsonText<unknown>(r.value_json, null),
        updatedAt: r.updated_at,
      }));
    },

    // [juscite] P15-W01：按前缀分页列出原始 kv 行（value 不反序列化），供 legacy 列表/统计/历史分页。
    listPrefix(
      prefix: string,
      opts: { limit?: number; offset?: number } = {},
    ): Array<{ key: string; valueJson: string; updatedAt: number }> {
      const limit = Math.max(1, Math.min(10_000, Math.floor(opts.limit ?? 200)));
      const offset = Math.max(0, Math.floor(opts.offset ?? 0));
      return listByPrefix.all({ prefix, limit, offset }).map((r) => ({
        key: r.key,
        valueJson: r.value_json,
        updatedAt: r.updated_at,
      }));
    },
  };
}

export function guardDerivationSources(kv: ReturnType<typeof makeKvRepo> | undefined, ids: readonly string[]) {
  if (!kv?.get("juscite.memory.derivation.guard", false)) return (_ids: readonly string[] = ids) => true;
  const revision = (id: string) => {
    const meta = kv.get<{ revision: number; state: string } | null>(`juscite.memory.${id}`, null);
    return meta?.state === "active" && Number.isSafeInteger(meta.revision) ? meta.revision : null;
  };
  const captured = new Map(ids.map((id) => [id, revision(id)]));
  return (sources: readonly string[] = ids) => sources.length > 0 && sources.every((id) => {
    const prior = captured.get(id);
    return prior !== undefined && prior !== null && revision(id) === prior;
  });
}

/**
 * P13-W44 (U0254): 知识库派生页投影预览、四态 hash/revision 差异与人手激活服务。
 *
 * 来源：legal_sidecar（20261206 克隆快照）src/legal_sidecar/projection/builder.py & incremental.py
 * 许可：Apache-2.0（全文见 upstream/knowledge-sidecar/LICENSE.txt；不得改标为 MIT）
 * 规则：
 * - 页面 identity / input_refs 指向当前源 revision，metadata.authority='derived'、legal_authority=false。
 * - 四态差异 {created, updated, deleted, unchanged} 是 hash-level diff（不宣称依赖图），源变仅标相关投影 stale。
 * - 旧别名解析：零命中 unresolved、多命中 ambiguous（绝不猜测）。
 * - 激活须由人手显式触发；同名手工文件拒绝覆写；写入失败保留旧已发布页并具名报错。
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const sha256 = (value) => createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');

const normalizeRelPath = (raw) => {
  const cleaned = String(raw ?? '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw Object.assign(new Error(`projection_path_invalid: ${raw}`), { code: 'projection_path_invalid', status: 400 });
  }
  return cleaned;
};

/**
 * 解析旧别名到稳定源 ID：零命中 unresolved，多命中 ambiguous，绝不猜测。
 */
export function resolveProjectionAlias(alias, aliasMap = {}) {
  const key = String(alias ?? '').trim();
  if (!key) return { ok: false, status: 'unresolved', alias: key, sourceId: null };
  const raw = aliasMap && typeof aliasMap === 'object' ? aliasMap[key] : undefined;
  const list = Array.isArray(raw) ? [...new Set(raw.map(String).filter(Boolean))] : (raw ? [String(raw)] : []);
  if (list.length === 0) return { ok: false, status: 'unresolved', alias: key, sourceId: null };
  if (list.length > 1) return { ok: false, status: 'ambiguous', alias: key, sourceId: null, candidates: list };
  return { ok: true, status: 'resolved', alias: key, sourceId: list[0] };
}

/**
 * 计算新旧 manifest 的四态真实差异（hash/revision diff，不宣称依赖图）。
 */
export function applyProjectionDiff(oldManifest, newManifest) {
  const oldPages = new Map((oldManifest?.pages ?? []).map((p) => [p.path, p]));
  const newPages = new Map((newManifest?.pages ?? []).map((p) => [p.path, p]));
  const created = [];
  const updated = [];
  const deleted = [];
  const unchanged = [];
  const stale = [];
  const allPaths = [...new Set([...oldPages.keys(), ...newPages.keys()])].sort();
  for (const path of allPaths) {
    const o = oldPages.get(path);
    const n = newPages.get(path);
    if (!o && n) {
      created.push({ path, identity: n.identity, sha256: n.sha256, input_refs: n.input_refs, stale: false });
    } else if (o && !n) {
      deleted.push({ path, identity: o.identity, old_sha256: o.sha256, stale: true });
      stale.push(path);
    } else if (o.sha256 === n.sha256 && o.byte_size === n.byte_size) {
      unchanged.push({ path, identity: n.identity, sha256: n.sha256, stale: false });
    } else {
      updated.push({ path, identity: n.identity, old_sha256: o.sha256, sha256: n.sha256, input_refs: n.input_refs, stale: true });
      stale.push(path);
    }
  }
  return {
    algorithm: 'hash-level-diff/not-dependency-graph',
    created,
    updated,
    deleted,
    unchanged,
    stale,
  };
}

/**
 * 生成派生页 manifest 预览与相对 previousManifest 的四态差异。
 * @param {Array<{sourceId: string, revision: number|string, title?: string, content: string, path?: string}>} sources
 * @param {{previousManifest?: object|null, aliases?: Record<string, string|string[]>}} [opts]
 */
export function buildProjectionPreview(sources = [], { previousManifest = null, aliases = {} } = {}) {
  const pages = (Array.isArray(sources) ? sources : []).map((src) => {
    const sourceId = String(src?.sourceId ?? src?.source_key ?? src?.id ?? '');
    const revision = src?.revision ?? src?.source_revision ?? 1;
    const relPath = normalizeRelPath(src?.path ?? `wiki/derived/${sourceId}.md`);
    const content = String(src?.content ?? '');
    const digest = sha256(JSON.stringify({ sourceId, revision, content }));
    const identity = `proj_${sha256(`${sourceId}:${relPath}`).slice(0, 20)}`;
    const inputRef = { source_key: sourceId, revision, content_sha256: sha256(content) };
    return {
      path: relPath,
      identity,
      title: String(src?.title ?? sourceId),
      content,
      sha256: digest,
      byte_size: Buffer.byteLength(content, 'utf8'),
      input_refs: [inputRef],
      metadata: {
        authority: 'derived',
        legal_authority: false,
        official_evidence: false,
        verification: 'projection_only',
      },
    };
  }).sort((a, b) => a.path.localeCompare(b.path));

  const manifest = {
    schema: 'juscite.projection-manifest/v1',
    authority: 'derived',
    pages,
  };
  const diff = applyProjectionDiff(previousManifest, manifest);
  const aliasChecks = Object.keys(aliases || {}).map((k) => resolveProjectionAlias(k, aliases));
  return {
    ok: true,
    manifest,
    diff,
    stale: diff.stale,
    aliasChecks,
  };
}

/**
 * 同插件 knowledge.db 内的派生页持久存储（与 patrol_candidates 同库）。
 */
export function createProjectionStore({ dataDir = null } = {}) {
  let dbPath = ':memory:';
  if (typeof dataDir === 'string' && dataDir.trim()) {
    mkdirSync(dataDir, { recursive: true });
    dbPath = join(dataDir, 'knowledge.db');
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS projection_pages (
      path TEXT PRIMARY KEY,
      identity TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      sha256 TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      content TEXT NOT NULL,
      input_refs_json TEXT NOT NULL,
      authority TEXT NOT NULL DEFAULT 'derived',
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )
  `);
  const listStmt = db.prepare('SELECT * FROM projection_pages ORDER BY path ASC');
  const getStmt = db.prepare('SELECT * FROM projection_pages WHERE path = ?');
  const upsertStmt = db.prepare(`
    INSERT INTO projection_pages (path, identity, title, sha256, byte_size, content, input_refs_json, authority, revision, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'derived', ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      identity = excluded.identity,
      title = excluded.title,
      sha256 = excluded.sha256,
      byte_size = excluded.byte_size,
      content = excluded.content,
      input_refs_json = excluded.input_refs_json,
      authority = 'derived',
      revision = excluded.revision,
      updated_at = excluded.updated_at
  `);
  return {
    dbPath,
    getManifest() {
      const rows = listStmt.all();
      return {
        schema: 'juscite.projection-manifest/v1',
        authority: 'derived',
        pages: rows.map((r) => ({
          path: r.path,
          identity: r.identity,
          title: r.title,
          sha256: r.sha256,
          byte_size: r.byte_size,
          content: r.content,
          input_refs: JSON.parse(r.input_refs_json || '[]'),
          revision: r.revision,
          metadata: { authority: 'derived', legal_authority: false, official_evidence: false, verification: 'projection_only' },
        })),
      };
    },
    getPage(path) {
      return getStmt.get(path) ?? null;
    },
    savePage(page) {
      const prev = getStmt.get(page.path);
      const rev = prev ? Number(prev.revision) + 1 : 1;
      upsertStmt.run(
        page.path,
        page.identity,
        page.title ?? page.path,
        page.sha256,
        page.byte_size,
        page.content,
        JSON.stringify(page.input_refs ?? []),
        rev,
        new Date().toISOString(),
      );
      return rev;
    },
    close() {
      try { db.close(); } catch { /* idempotent */ }
    },
  };
}

/**
 * 人手激活派生页：
 * - 同名手工文件存在 → 具名拒绝 projection_manual_overwrite_refused（零覆写）。
 * - 写入失败 → 保留旧已发布页，返回具名错误 projection_activation_failed。
 * - 所有写入页强制 metadata.authority='derived'、legal_authority=false。
 */
export async function activateProjection(preview, { wiki = null, store = null, selectedPaths = null, manualPaths = [] } = {}) {
  const pages = Array.isArray(preview?.manifest?.pages)
    ? preview.manifest.pages
    : (Array.isArray(preview?.pages) ? preview.pages : []);
  const selected = Array.isArray(selectedPaths) && selectedPaths.length > 0 ? new Set(selectedPaths) : null;
  const targets = selected ? pages.filter((p) => selected.has(p.path)) : pages;
  const manualSet = new Set(Array.isArray(manualPaths) ? manualPaths : []);

  const activated = [];
  const refused = [];
  const failed = [];
  const preserved = [];

  for (const page of targets) {
    const isManual = manualSet.has(page.path) || (typeof wiki?.isManualPage === 'function' && await wiki.isManualPage(page.path));
    if (isManual) {
      refused.push({ path: page.path, code: 'projection_manual_overwrite_refused', reason: '同名手工文件存在，拒绝覆写' });
      continue;
    }
    const derivedPage = {
      ...page,
      metadata: {
        ...(page.metadata || {}),
        authority: 'derived',
        legal_authority: false,
        official_evidence: false,
        verification: 'projection_only',
      },
    };
    const prevPage = store?.getPage?.(page.path) ?? null;
    try {
      if (typeof wiki?.writePage === 'function') {
        await wiki.writePage(derivedPage);
      }
      const revision = store?.savePage ? store.savePage(derivedPage) : 1;
      activated.push({ path: derivedPage.path, identity: derivedPage.identity, revision, authority: 'derived' });
    } catch (err) {
      if (prevPage) preserved.push({ path: page.path, previousRevision: prevPage.revision, previousSha256: prevPage.sha256 });
      failed.push({
        path: page.path,
        code: 'projection_activation_failed',
        error: err instanceof Error ? err.message : String(err),
        preserved: Boolean(prevPage),
      });
    }
  }

  return {
    ok: refused.length === 0 && failed.length === 0,
    authority: 'derived',
    activated,
    refused,
    failed,
    preserved,
  };
}

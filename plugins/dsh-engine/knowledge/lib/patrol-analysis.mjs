/**
 * Patrol contradiction lint, weighted label-propagation community detection,
 * and patrol_candidates SQLite store (Apache-2.0, legal_sidecar adapted).
 */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NEGATION_RE = /(?:\bnot\b|\bnever\b|\bno\b|\bcannot\b|\bfalse\b|不(?:是|会|能|应|得)|没有|从未|禁止)/gi;
const hasNegation = (text) => new RegExp(NEGATION_RE.source, 'i').test(String(text ?? ''));
const stripNegation = (text) => String(text ?? '').replace(new RegExp(NEGATION_RE.source, 'gi'), '').replace(/\s+/g, ' ').trim().toLowerCase();
const normIdentity = (v) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const stablePatrolId = (prefix, ...parts) => `${prefix}_${createHash('sha256').update(JSON.stringify([prefix, ...parts])).digest('hex').slice(0, 24)}`;

export function likelyContradiction(a, b) {
  const isObjA = a && typeof a === 'object';
  const isObjB = b && typeof b === 'object';
  const srcRefA = isObjA ? String(a.sourceRef ?? a.source_ref ?? a.ref ?? '') : '';
  const srcRefB = isObjB ? String(b.sourceRef ?? b.source_ref ?? b.ref ?? '') : '';
  if (isObjA && isObjB && a.subject && a.predicate && a.subject === b.subject && a.predicate === b.predicate) {
    const valA = a.object ?? a.value ?? null;
    const valB = b.object ?? b.value ?? null;
    const polA = a.polarity ?? 'positive';
    const polB = b.polarity ?? 'positive';
    if ((valA === valB && polA !== polB) || (valA !== valB && polA === polB)) {
      const reasonParts = [valA === valB ? 'polarity_negation' : 'value_difference_candidate'];
      if ((a.effectiveDate || b.effectiveDate) && a.effectiveDate !== b.effectiveDate) reasonParts.push('effective_date_differs');
      if ((a.unit || b.unit) && a.unit !== b.unit) reasonParts.push('unit_differs');
      return {
        subject: String(a.subject), predicate: String(a.predicate),
        objectA: valA === null ? '' : String(valA), objectB: valB === null ? '' : String(valB),
        sourceRefA: srcRefA, sourceRefB: srcRefB, reason: reasonParts.join(','),
        note: '仅作人工复核候选，未考虑全部时间/单位语境，不构成法律结论，不自动修改事实', authority: 'none',
      };
    }
    return null;
  }
  const textA = isObjA ? String(a.text ?? a.statement ?? '') : String(a ?? '');
  const textB = isObjB ? String(b.text ?? b.statement ?? '') : String(b ?? '');
  const cleanA = stripNegation(textA);
  if (cleanA && cleanA === stripNegation(textB) && hasNegation(textA) !== hasNegation(textB)) {
    return {
      subject: isObjA ? String(a.subject ?? '') : '', predicate: isObjA ? String(a.predicate ?? '') : '',
      objectA: textA, objectB: textB, sourceRefA: srcRefA, sourceRefB: srcRefB, reason: 'exact_negation_pair',
      note: '仅作人工复核候选（除否定词外表述一致），不构成法律结论，不自动修改事实', authority: 'none',
    };
  }
  return null;
}

export function semanticLint(relations = []) {
  const list = Array.isArray(relations) ? relations : [];
  const candidates = [];
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const hit = likelyContradiction(list[i], list[j]);
      if (hit) {
        candidates.push({
          id: stablePatrolId('pcand', hit.subject, hit.predicate, hit.objectA, hit.objectB, hit.sourceRefA, hit.sourceRefB),
          status: 'pending', ...hit,
        });
      }
    }
  }
  return candidates;
}

function buildAdjacency(nodes, relations, semanticKeys) {
  const adj = new Map(nodes.map((n) => [n, new Map()]));
  const addWeight = (u, v, w) => {
    if (!adj.has(u) || !adj.has(v) || u === v) return;
    adj.get(u).set(v, (adj.get(u).get(v) || 0) + w);
    adj.get(v).set(u, (adj.get(v).get(u) || 0) + w);
  };
  for (const rel of Array.isArray(relations) ? relations : []) {
    if (!rel || typeof rel !== 'object') continue;
    const left = String(rel.subject_knowledge_id ?? rel.source ?? rel.from ?? '');
    const right = String(rel.object_knowledge_id ?? rel.target ?? rel.to ?? '');
    const weight = rel.predicate === 'same_as' || rel.predicate === 'alias_of' ? 2.0 : (Number(rel.weight) > 0 ? Number(rel.weight) : 1.0);
    addWeight(left, right, weight);
  }
  if (semanticKeys && typeof semanticKeys === 'object') {
    const buckets = new Map();
    for (const [node, key] of Object.entries(semanticKeys)) {
      const norm = normIdentity(key || '');
      if (norm.length >= 3) {
        const prefix = norm.slice(0, 8);
        if (!buckets.has(prefix)) buckets.set(prefix, []);
        buckets.get(prefix).push(node);
      }
    }
    for (const members of buckets.values()) {
      if (members.length > 100) continue;
      const sorted = [...members].sort();
      for (let i = 0; i < sorted.length; i += 1) {
        for (let j = i + 1; j < sorted.length; j += 1) addWeight(sorted[i], sorted[j], 0.35);
      }
    }
  }
  return adj;
}

export function detectCommunities(nodeIds = [], relations = [], semanticKeys = {}) {
  const nodes = [...new Set(Array.from(nodeIds, String))].sort();
  const adj = buildAdjacency(nodes, relations, semanticKeys);
  const labels = new Map(nodes.map((n) => [n, n]));
  for (let round = 0; round < 25; round += 1) {
    let changed = false;
    for (const node of nodes) {
      const scores = new Map();
      for (const [nb, w] of adj.get(node).entries()) {
        const lbl = labels.get(nb);
        scores.set(lbl, (scores.get(lbl) || 0) + w);
      }
      if (!scores.size) continue;
      let bestLabel = labels.get(node);
      let bestScore = -1;
      for (const [lbl, sc] of scores.entries()) {
        if (sc > bestScore || (sc === bestScore && lbl < bestLabel)) { bestScore = sc; bestLabel = lbl; }
      }
      if (bestLabel !== labels.get(node)) { labels.set(node, bestLabel); changed = true; }
    }
    if (!changed) break;
  }
  const grouped = new Map();
  for (const node of nodes) {
    const lbl = labels.get(node);
    if (!grouped.has(lbl)) grouped.set(lbl, []);
    grouped.get(lbl).push(node);
  }
  return [...grouped.values()].map((members) => {
    const sorted = [...members].sort();
    return {
      community_id: stablePatrolId('community', ...sorted), knowledge_ids: sorted,
      algorithm: 'weighted-label-propagation+semantic-bridges/1', authority: 'none', navigation_only: true,
    };
  }).sort((a, b) => a.community_id.localeCompare(b.community_id));
}

function openPatrolDb(dataDir) {
  let dbPath = ':memory:';
  if (typeof dataDir === 'string' && dataDir.trim()) {
    mkdirSync(dataDir, { recursive: true });
    dbPath = join(dataDir, 'knowledge.db');
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE IF NOT EXISTS patrol_candidates (
    id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'pending',subject TEXT NOT NULL DEFAULT '',
    predicate TEXT NOT NULL DEFAULT '',objectA TEXT NOT NULL DEFAULT '',objectB TEXT NOT NULL DEFAULT '',
    sourceRefA TEXT NOT NULL DEFAULT '',sourceRefB TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',
    community TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL)`);
  return { db, dbPath };
}

export function createPatrolService({ ks = null, config = {} } = {}) {
  const { db, dbPath } = openPatrolDb(config?.dataDir ?? ks?.cfg?.dataDir ?? null);
  const insertStmt = db.prepare(
    'INSERT OR IGNORE INTO patrol_candidates (id, status, subject, predicate, objectA, objectB, sourceRefA, sourceRefB, reason, community, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const listAllStmt = db.prepare('SELECT * FROM patrol_candidates ORDER BY created_at DESC, id ASC');
  const listByStatusStmt = db.prepare('SELECT * FROM patrol_candidates WHERE status = ? ORDER BY created_at DESC, id ASC');
  return {
    dbPath,
    runPatrol({ relations = [], nodeIds = [], semanticKeys = {} } = {}) {
      const candidates = semanticLint(relations);
      const communities = detectCommunities(nodeIds, relations, semanticKeys);
      const nodeToComm = new Map();
      for (const c of communities) for (const nid of c.knowledge_ids) nodeToComm.set(nid, c.community_id);
      const now = new Date().toISOString();
      const enriched = candidates.map((cand) => {
        const comm = nodeToComm.get(cand.subject) || nodeToComm.get(cand.sourceRefA) || '';
        insertStmt.run(cand.id, 'pending', cand.subject, cand.predicate, cand.objectA, cand.objectB, cand.sourceRefA, cand.sourceRefB, cand.reason, comm, now);
        return { ...cand, community: comm, created_at: now };
      });
      return { ok: true, candidates: enriched, communities, authority: 'none', similarity_label: 'hash_only_not_embedding', note: '候选仅作人工复核提示，未修改任何事实行' };
    },
    listCandidates: ({ status = null } = {}) => ({ ok: true, candidates: status ? listByStatusStmt.all(String(status)) : listAllStmt.all(), authority: 'none' }),
    close: () => { try { db.close(); } catch { /* idempotent */ } },
  };
}

/**
 * Playbooks service & HTTP surface (/api/juscite-cases/playbooks*).
 * P03-W10 (case_playbooks) + P04-W04 (builtin/imported playbooks, rungs, extraction, fit, debrief, proposals).
 */
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createBufferedRoute } from './lib/contracts/http.js'
import {
  PROPOSAL_LOOKBACK_MONTHS, PROPOSAL_THRESHOLD, RUNG_MAX_CHARS, createPlaybooksService,
  parsePlaybook, playbookOf, presentPlaybook, presentProposal, presentRun, presentRung,
  rungsOf, scanPlaybookProposals, seedBuiltinPlaybooks, toFitPositions, validateFit,
} from './lib/contracts/playbooks-core.js'
import {
  addPlaybookRungs, annotateDeviation, decideProposal, deletePlaybook, previewExtract,
  runPlaybookDebrief, runPlaybookFit, saveExtract, savePlaybook, scanProposalsHandler,
} from './lib/contracts/playbooks-ops.js'

export {
  createPlaybooksService, PROPOSAL_THRESHOLD, PROPOSAL_LOOKBACK_MONTHS, RUNG_MAX_CHARS,
  parsePlaybook, toFitPositions, validateFit, scanPlaybookProposals,
}

/**
 * 挂载立场规则集库面（/api/juscite-cases/playbooks*）：六表建表 + 首挂导入五套
 * builtin 原件（幂等）+ CRUD/rung CAS/提取/fit/复盘/提案 12 条路由。
 */
export function mountPlaybooks(ctx, workspace, business = {}) {
  const db = workspace.db
  const audit = typeof business.appendAudit === 'function' ? business.appendAudit.bind(business) : () => {}
  db.exec(`CREATE TABLE IF NOT EXISTS playbooks(id TEXT PRIMARY KEY, name TEXT NOT NULL, contract_type TEXT NOT NULL, jurisdiction TEXT NOT NULL, side TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'imported', body_md TEXT NOT NULL, rules_json TEXT NOT NULL DEFAULT '[]', builtin INTEGER NOT NULL DEFAULT 0, bound_cases INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_rungs(id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, clause_key TEXT NOT NULL, level INTEGER NOT NULL, text TEXT NOT NULL, when_json TEXT NOT NULL DEFAULT '{}', floor INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, rationale TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(playbook_id,clause_key,level));
    CREATE TABLE IF NOT EXISTS playbook_deviations(id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, clause_key TEXT NOT NULL, rule_revision INTEGER NOT NULL, direction TEXT NOT NULL, signed_on TEXT NOT NULL, evidence_id TEXT NOT NULL, one_off INTEGER NOT NULL DEFAULT 0, basis TEXT NOT NULL DEFAULT 'not_provided', debrief_run_id TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_proposals(id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, clause_key TEXT NOT NULL, proposal_json TEXT NOT NULL, supporting_json TEXT NOT NULL DEFAULT '[]', source_revision INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_at INTEGER, decided_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_fits(id TEXT PRIMARY KEY, review_id TEXT NOT NULL, playbook_id TEXT NOT NULL, playbook_revision INTEGER NOT NULL, result_json TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_debrief_runs(id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, window_from TEXT NOT NULL, window_to TEXT NOT NULL, denominator_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL)`)
  seedBuiltinPlaybooks(db, join(dirname(fileURLToPath(import.meta.url)), 'upstream', 'chronology-engine', 'playbooks'))
  const extractRuns = new Map()
  const route = createBufferedRoute(ctx, '/api/juscite-cases/playbooks', { abortMessage: '操作已取消，未保存' })

  route('/list', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams
    const ct = q.get('contract_type') ?? '', jur = q.get('jurisdiction') ?? '', side = q.get('side') ?? ''
    const rows = db.prepare('SELECT id,name,contract_type,jurisdiction,side,source,builtin,bound_cases,revision,created_at,updated_at FROM playbooks ORDER BY builtin DESC, name, id').all()
      .filter((r) => (!ct || r.contract_type === ct) && (!jur || r.jurisdiction === jur) && (!side || r.side === side))
    return { playbooks: rows.map((r) => ({ ...r, builtin: !!Number(r.builtin) })) }
  })
  route('/item', ['GET', 'HEAD'], (req) => {
    const row = playbookOf(db, new URL(req.url).searchParams.get('id'))
    return { playbook: presentPlaybook(row), rungs: rungsOf(db, row.id).map(presentRung) }
  })
  route('/save', ['POST'], (_, input) => savePlaybook(db, workspace, audit, input))
  route('/delete', ['POST'], (_, input) => deletePlaybook(db, workspace, audit, input))
  route('/rung/add', ['POST'], (_, input) => addPlaybookRungs(db, audit, input))
  route('/extract/preview', ['POST'], (req, input) => previewExtract(extractRuns, req, input, req.headers))
  route('/extract/save', ['POST'], (_, input) => saveExtract(db, workspace, audit, input))
  route('/fit', ['POST'], (req, input) => runPlaybookFit(db, audit, req, input, req.headers))
  route('/fits', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams, pbId = q.get('playbookId') ?? '', revId = q.get('reviewId') ?? ''
    const rows = db.prepare('SELECT * FROM playbook_fits ORDER BY created_at DESC, id').all().filter((r) => (!pbId || r.playbook_id === pbId) && (!revId || r.review_id === revId))
    return { fits: rows.map((r) => ({ ...r, results: JSON.parse(r.result_json || '[]') })) }
  })
  route('/debrief/run', ['POST'], (req, input) => runPlaybookDebrief(db, workspace, audit, req, input, req.headers))
  route('/runs', ['GET', 'HEAD'], (req) => ({ runs: db.prepare('SELECT * FROM playbook_debrief_runs WHERE playbook_id=? ORDER BY created_at DESC, id').all(new URL(req.url).searchParams.get('playbookId') ?? '').map(presentRun) }))
  route('/deviations', ['GET', 'HEAD'], (req) => ({ deviations: db.prepare('SELECT * FROM playbook_deviations WHERE playbook_id=? ORDER BY signed_on DESC, id').all(new URL(req.url).searchParams.get('playbookId') ?? '') }))
  route('/deviation/annotate', ['POST'], (_, input) => annotateDeviation(db, input))
  route('/proposals/scan', ['POST'], (_, input) => scanProposalsHandler(db, workspace, audit, input))
  route('/proposals', ['GET', 'HEAD'], (req) => ({ proposals: db.prepare('SELECT * FROM playbook_proposals WHERE playbook_id=? ORDER BY created_at DESC, id').all(new URL(req.url).searchParams.get('playbookId') ?? '').map(presentProposal) }))
  route('/proposals/decide', ['POST'], (_, input) => decideProposal(db, audit, input))
}

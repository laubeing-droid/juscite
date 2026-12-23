/**
 * 源链接编年史挂载面（A1135/A1137）：把 upstream-docs 三件上游模块接到 registry.cases.db
 * 单表 case_chronology 与受控案卷公开面，按原 chronology-routes.ts 动词族改挂
 * /api/juscite-cases/chronology/*。
 *
 * deps 注入（施工单改法 1）：
 *   db      = registry.cases.db（case_chronology(case_id,revision,state_json)，
 *             BEGIN IMMEDIATE + revision CAS 写回）；
 *   pi      = contract-reviews.js execute() 同款 businessRequest 空侧会话：
 *             POST /v1/threads（mode:'agent'）→ POST /threads/:id/turns
 *             （mode:'agent', toolPolicy:'none', memoryPolicy:'none',
 *             clientRequestId）→ GET turns/:id 读 assistant_text（P10-W04 口径，
 *             不绑案件、不继承跨案记忆）；
 *   tokenizer = knowledge 现有 CJK tokenizer 纯函数（segmentCjkForFts 同族件，
 *             经本插件 upstream/case-notes-engine 同文件族，见 PROVENANCE）；
 *   sources = 受控案卷已登记源（本插件 evidence 公开路由回环；P05-W19 引文坐标
 *             叶未就绪时的施工单降级路=手工指定已登记源）。
 * caseId 从受控案件/会话范围解析，跨案拒；ctx.effect 卸载时取消活动 run
 * （已落段保留）。写 proposal 不改 state，decision 仅律师 UI 确认。
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'
import { createCaseMaterialsFace } from './facts.js'
import { segmentCjkForFts } from './upstream/case-notes-engine/main/knowledge/retrieval/textSearch.shared.js'
import { isSuppliedChronologySource } from './upstream/chronology-engine/chronology-contract.js'
import { createChronologyStore } from './upstream/chronology-engine/chronology-store.js'
import { createChronologyEngine } from './upstream/chronology-engine/chronology-generation.js'

const SECTION_SIZE = 10000
const OVERLAP = 700
const invalid = (message) => new NamedApiError('invalid_request', message, 400)

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ cases: import('./registry.js').CasesRegistryStore, access: object }} registry
 */
export function mountChronology(ctx, registry) {
  const db = registry.cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS case_chronology (
    case_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    state_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL)`)

  const face = createCaseMaterialsFace(registry)

  function readState(caseId) {
    const row = db.prepare('SELECT state_json FROM case_chronology WHERE case_id = ?').get(caseId)
    return row ? JSON.parse(row.state_json) : undefined
  }

  function writeState(caseId, expectedRevision, next) {
    // BEGIN IMMEDIATE 单写者；revision CAS 行级再核（并发改写 → 具名 409 不覆盖）。
    const current = db.prepare('SELECT revision FROM case_chronology WHERE case_id = ?').get(caseId)
    const previous = expectedRevision ?? 0
    if (current && current.revision !== previous)
      throw new NamedApiError('chronology_conflict', '编年史已被并发修改，请刷新后重试。', 409)
    db.prepare(
      `INSERT INTO case_chronology (case_id, revision, state_json, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(case_id) DO UPDATE SET revision = excluded.revision, state_json = excluded.state_json, updated_at = excluded.updated_at`,
    ).run(caseId, next.revision, JSON.stringify(next), Date.now())
  }

  /** 按案绑定的受控案卷快照（材料行+全文+回环请求头）。路由进入时装载；run 的
   * 整个生命周期沿用同一快照（与上游「每次 run 固定源集」同语义），提案/裁决按
   * 快照版本核对，源变更 → 具名 409 保已有状态。 */
  const snapshotsByCase = new Map()

  async function prepare(caseId, headers, signal) {
    const rows = await face.materials(caseId, headers, signal)
    const texts = {}
    for (const row of rows) texts[row.id] = await face.text(row.id, headers, signal).catch(() => null)
    const snapshot = {
      materialRows: rows,
      texts,
      headers,
      signal,
      loadText: async (id) => {
        if (typeof texts[id] === 'string') return texts[id]
        const fresh = await face.text(id, headers, signal).catch(() => null)
        return fresh
      },
    }
    snapshotsByCase.set(caseId, snapshot)
    return snapshot
  }

  /** 已授权源（CurrentSource，上游 chronology-store 同形）：已登记材料 =
   * sourceId/documentName/version/全文/textExtracted/provenance。
   * 版本信号 = 登记字节摘要 +（已登记全文时的登记时刻）——字节与全文两处任一
   * 变更都能被提案/裁决的版本核对发现（陈旧→具名 409，已有状态保留）；
   * chronology.md 等供给编年史按名单识别（isSuppliedChronologySource），字节不变。 */
  function authorizedSources(caseId) {
    const snapshot = snapshotsByCase.get(caseId)
    if (!snapshot) return []
    return snapshot.materialRows.map((row) => ({
      sourceId: row.id,
      documentName: row.name,
      version: (row.sha256 ?? '') + (row.hasText ? ':' + row.updatedAt : ''),
      docPath: null,
      text: typeof snapshot.texts[row.id] === 'string' ? snapshot.texts[row.id] : null,
      textExtracted: Boolean(row.hasText),
      provenance: isSuppliedChronologySource(row.name, null) ? 'supplied-chronology' : 'source',
    }))
  }

  const store = createChronologyStore({ readState, writeState, currentSources: authorizedSources })

  /** ChronologySource 投影（generation preflight/run 用）。 */
  function chronologySources(caseId) {
    return authorizedSources(caseId).map((source) => {
      const chars = typeof source.text === 'string' ? source.text.length : 0
      return {
        sourceId: source.sourceId,
        documentName: source.documentName,
        version: source.version,
        kind: source.provenance,
        extraction: !source.version
          ? 'unavailable'
          : typeof source.text === 'string' && source.text.trim()
            ? 'readable'
            : source.textExtracted
              ? 'unreadable'
              : 'pending',
        estimatedSections: chars ? Math.max(1, Math.ceil(chars / (SECTION_SIZE - OVERLAP))) : 0,
      }
    })
  }

  /** 挂载期单例引擎：active run 锁、卸载取消、per-case deps 全在此实例内。 */
  const engine = createChronologyEngine({
    store,
    chronologySources,
    readText: async (caseId, source) => {
      void caseId
      const text = await snapshotsByCase.get(caseId)?.loadText(source.sourceId)
      if (typeof text !== 'string') throw new Error('源文本读取未接通（材料全文未登记）')
      return text
    },
    pi: {
      createTurn: async (prompt, signal, context) => {
        const caseId = String(context?.caseId ?? '')
        const snapshot = snapshotsByCase.get(caseId)
        // P10-W04 口径空侧会话：新 thread 不绑案件、无跨案记忆、无工具。
        const thread = await businessRequest('/v1/threads', { title: '编年史提取', mode: 'agent' }, snapshot?.headers, signal)
        const receipt = await businessRequest(
          `/v1/threads/${encodeURIComponent(thread.id)}/turns`,
          {
            prompt,
            displayText: '编年史分节提取',
            mode: 'agent',
            toolPolicy: 'none',
            memoryPolicy: 'none',
            clientRequestId: 'chr_' + randomUUID(),
          },
          snapshot?.headers,
          signal,
        )
        if (!receipt?.turnId) throw new NamedApiError('turn_unavailable', '编年史回合未被接纳', 502)
        const turn = await businessRequest(
          `/v1/threads/${encodeURIComponent(thread.id)}/turns/${encodeURIComponent(receipt.turnId)}`,
          undefined,
          snapshot?.headers,
          signal,
        )
        return (turn?.items ?? []).filter((item) => item.kind === 'assistant_text').at(-1)?.text ?? ''
      },
    },
    model: () => (process.env.JUSCITE_RUNTIME_URL ? { providerID: 'runtime', modelID: 'chronology' } : null),
    matterContext: (caseId) => {
      const row = registry.cases.get(caseId)
      return {
        title: row?.title ?? caseId,
        instructions: '',
        framing: row?.party
          ? `Acting for ${row.party}. Significance is assessed against the recorded matter instructions; factual accounts remain neutral.`
          : 'Client framing is not recorded. The chronology is neutral; significance needs lawyer review.',
        framingKnown: Boolean(row?.party),
      }
    },
    tokenizer: segmentCjkForFts,
  })

  // 回合发起按 context.caseId 沿该案受控快照回环（snapshotsByCase 在 run 期间保留）。

  // ── 路由族（原 chronology-routes.ts 动词 → /api/juscite-cases/chronology/*） ──
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
      try {
        const post = request.method === 'POST'
        const input = post ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
        const caseId = String(input?.caseId ?? '').trim()
        if (!caseId || /[\\/\0]/.test(caseId)) throw invalid('需要合法的 caseId')
        await registry.access.asActor(request.signal, async () => {
          await registry.access.must(caseId, post ? 'edit' : 'view')
        })
        const snapshot = await prepare(caseId, request.headers, request.signal)
        return await handler(input, { caseId, snapshot, signal: request.signal, json })
      } catch (error) {
        // ChronologyError（上游 store/generation 自带 code/status）与 NamedApiError
        // 同路映射；其余 400 具名回显。
        const status = error instanceof NamedApiError
          ? error.status
          : Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599
            ? error.status
            : 400
        return json({ ok: false, code: error?.code, error: error instanceof Error ? error.message : String(error), ...(error?.extra ?? {}) }, status)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)

  const projected = (caseId, state) => {
    const next = store.projectChronologySources(caseId, state)
    for (const coverage of next.coverage) {
      delete coverage.docPath
      delete coverage.text
    }
    return next
  }

  route('/chronology/state', ['GET', 'HEAD'], async (input, { caseId, json }) =>
    json({ ok: true, title: registry.cases.get(caseId)?.title ?? caseId, ...projected(caseId) }))

  route('/chronology/preflight', ['GET', 'HEAD'], async (input, { caseId, json }) =>
    json({ ok: true, ...engine.chronologyPreflight(caseId) }))

  route('/chronology/assess', ['POST'], async (input, { caseId, json }) =>
    json({ ok: true, ...projected(caseId, await engine.assessChronology(caseId)) }))

  route('/chronology/actions', ['POST'], async (input, { caseId, json }) => {
    const action = input?.action
    if (!action || !Number.isSafeInteger(input?.expectedRevision))
      throw invalid('需要 expectedRevision 与合法 chronology action')
    const result = store.actOnChronology(caseId, input.expectedRevision, action)
    if ('preview' in result) {
      const state = store.readChronology(caseId)
      return json({ ok: true, preview: projected(caseId, { ...state, events: result.preview, proposals: [] }).events })
    }
    return json({ ok: true, ...projected(caseId, result) })
  })

  route('/chronology/proposals', ['POST'], async (input, { caseId, json }) => {
    if (!Number.isSafeInteger(input?.expectedRevision)) throw invalid('需要 expectedRevision')
    const proposals = store.chronologyProposalDrafts(input.proposals, store.readChronology(caseId))
    await store.verifyChronologyProposals(caseId, proposals)
    return json({ ok: true, ...projected(caseId, store.stageChronologyProposals(caseId, input.expectedRevision, proposals)) })
  })

  route('/chronology/proposals/batch', ['POST'], async (input, { caseId, json }) => {
    if (!Number.isSafeInteger(input?.expectedRevision) || !Array.isArray(input?.proposalIds))
      throw invalid('选择仅简单 addition 并携带当前 revision')
    return json({ ok: true, ...projected(caseId, store.batchChronologyProposals(caseId, input.expectedRevision, input.proposalIds)) })
  })

  route('/chronology/proposals/decision', ['POST'], async (input, { caseId, json }) => {
    if (!Number.isSafeInteger(input?.expectedRevision) || !['accept', 'keep', 'defer'].includes(String(input?.decision)))
      throw invalid('选择 Accept/Keep current/Skip for later 并携带当前 revision')
    return json({
      ok: true,
      ...projected(caseId, store.decideChronologyProposal(caseId, input.expectedRevision, String(input.proposalId ?? ''), input.decision)),
    })
  })

  route('/chronology/run', ['POST'], async (input, { caseId, json }) => {
    if (
      !Number.isSafeInteger(input?.expectedRevision) ||
      !['all-cleared', 'mixed', 'stop'].includes(String(input?.privilege)) ||
      !['initial', 'refresh', 'resume'].includes(String(input?.mode))
    )
      throw invalid('选择新的 privilege 姿态与运行模式并携带当前 revision')
    const state = await engine.startChronologyRun(caseId, {
      expectedRevision: input.expectedRevision,
      privilege: input.privilege,
      mode: input.mode,
      ...(typeof input.requestId === 'string' ? { requestId: input.requestId } : {}),
    })
    return json({ ok: true, ...projected(caseId, state) })
  })

  route('/chronology/run/stop', ['POST'], async (input, { caseId, json }) => {
    if (!Number.isSafeInteger(input?.expectedRevision)) throw invalid('携带当前 revision 以停止本次 run')
    return json({ ok: true, ...projected(caseId, engine.stopChronologyRun(caseId, input.expectedRevision)) })
  })

  // 卸载：取消活动 run（已落段保留；stop 语义在 generation 内完成状态落库）。
  ctx.effect(() => () => engine.disposeAll())

  return { store, engine }
}

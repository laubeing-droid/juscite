/**
 * Juscite cases — Host half（批7-09，主仓 issue #27；作用域挂载面）。
 *
 * 案件风险体检（caseRisk，G-⑧）的插件化整合面。能力单一事实源 =
 * `upstream/index.js`：engine fork `juscite/rc5 @ 2eeefb3c50` 的
 * `packages/juscite/cases`（@juscite/dsh-cases）**整包逐字节驻留**
 * （index.js/package.json/cordis.patch.yml 三件，SHA-256 见 PROVENANCE.md；
 * 本入口经其模块面 `openCaseDatabase` + `createCaseService` 调用能力，
 * 零复制零转写）。salvage-engine.md 逐行表 S6 / 补丁链 #24（业主圈定
 * 2026-11-21「捞」；执行口径=票 #27 器官移植禁令更正评论「插件化整合」，
 * 晚于票面原文平推口径）。
 *
 * 挂载面（本票能力，仅此两件）：
 *   - `case_risk` 工具：9 类可解释规则 → 0–100 分 + low/medium/high 等级
 *     + findings（code/label/weight/detail）+ suggestions；规则判定纯确定性
 *     零模型（案号缺/当事人缺/承办人缺/案卷目录缺或不存在/当事人子表空/
 *     阶段空/任务空/任务逾期/冲突未核查/超 30 天未更新）；
 *   - `GET /api/juscite-cases/cases/risk`：同一能力的同源 HTTP 读面
 *     （缺 id 400 / 未知案件 404，与上游逐位同语义）。
 *
 * 冗余面不挂载即治理（票 #27 口径评注；PROVENANCE.md 具名清单）：上游
 * apply() 另注册的 20 工具（case_list/get/create/bind/update/delete、
 * client_*、case_detail、party/stage/note/task_add、conflict_check、
 * evidence_*）与 26 条路由（state/health/session、cases/clients CRUD、
 * detail、parties/stages/notes/tasks/conflicts/bind 写面、evidence 面）
 * = 主仓 M01/M02 cases-registry、M03 clients-book、M05 evidence-board、
 * M10 tasks-board 已有等价物（salvage-engine.md §1.1 建议「宿主包主体
 * 不捞」同判）→ 本入口不注册；case_detail.risk 聚合与 client-cases 风险
 * 区块消费接线属后续票。整包挂载可随时由 upstream 原样 apply 承接
 * （upstream/package.json main=index.js 原样在档）。
 *
 * 数据面：风险判定读 engine 案件库自身 schema（cases/case_parties/
 * case_stage_events/case_tasks/conflict_checks）；库文件定位 =
 * `config.dataDir` > `JUSCITE_CASES_DIR` > `$DSH_HOME/data/juscite-cases`
 * （上游 resolveDataDir 同款，见 PROVENANCE「偏差记账」节）。主仓案件
 * 数据进 engine 库的接线属后续票/业主拍板（残项具名，不静默）。
 *
 * @module @juscite/dsh-cases
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { openCaseDatabase, createCaseService } from './upstream/index.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-cases'

/** 工具面 + 同源 HTTP 读面（G2 柜台 connection.fetch）。 */
export const inject = ['tools', 'connection']

/** Risk picture of one case (G-⑧)。上游 index.js:270 `CASE_RISK_SCHEMA`
 * 原样重述（上游未导出该常量；宿主 translate 面 output.schema/render
 * 丢弃=具名残项 notes，仅 DSH 定义面保真）。 */
const CASE_RISK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    case_id: { type: 'string', required: true },
    score: { type: 'integer', required: true, description: '0–100 风险分.' },
    level: { type: 'string', required: true, description: 'low / medium / high.' },
    findings: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          code: { type: 'string', required: true, description: '规则代号.' },
          label: { type: 'string', required: true, description: '中文标题.' },
          weight: { type: 'integer', required: true, description: '该条权重.' },
          detail: { type: 'string', required: true, description: '补充说明.' },
        },
      },
    },
    suggestions: { type: 'array', required: true, items: { type: 'string' }, description: '下一步建议.' },
  },
}

/**
 * Register the scoped case-risk face: the `case_risk` tool and its
 * same-origin HTTP read route. Tool definition 与路由 handler 文本 =
 * 上游 apply()（index.js:2304 起 / 2362 起 / 2413 起）原样。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ dataDir?: string }} [config] - optional deployment configuration.
 */
export function apply(ctx, config) {
  const dataDir = resolveDataDir(config)
  const db = openCaseDatabase(dataDir)
  const cases = createCaseService(db)

  // Engine-owned resources are released with this plugin fiber.
  ctx.effect(() => () => { try { db.close() } catch {} })

  ctx.tools.register(defineTool({
    name: 'case_risk',
    description:
      '给某个案件做风险体检：返回 0–100 分、等级（low/medium/high）、问题清单（缺案号/缺当事人/目录缺失/'
      + '任务逾期/冲突未核查/长期未更新…）与下一步建议。规则判定、可解释；用户问「这个案子有什么风险」'
      + '「下一步该做什么」时使用。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { risk: CASE_RISK_SCHEMA } },
      render: (_args, value) => [{
        type: 'text',
        text: `风险 ${value.risk.score}/100（${value.risk.level}）\n`
          + (value.risk.findings.length === 0
            ? '没有发现问题。'
            : value.risk.findings.map((finding) => `- ${finding.label}（+${finding.weight}）`
              + `${finding.detail === '' ? '' : `：${finding.detail}`}`).join('\n')),
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ risk: cases.caseRisk(caseId) })
    },
    presentCall: () => ({ card: 'generic', title: '案件风险', kind: 'read' }),
  }))

  /**
   * Register one authenticated JSON route on the shared API channel
   * （上游 apiRoute 同款；真实 HTTP 分派 = #21 serve-entry 具名残项）。
   * @param {string} path - suffix below `/api/juscite-cases`.
   * @param {ReadonlyArray<'GET' | 'HEAD'>} methods - owned methods.
   * @param {(request: Request) => Promise<Response>} handler - route body.
   */
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)

  apiRoute('/cases/risk', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('id') ?? ''
    if (caseId === '') return json({ ok: false, error: '缺少案件 id' }, 400)
    if (cases.getCase(caseId) === undefined) return json({ ok: false, error: `案件不存在: ${caseId}` }, 404)
    return json({ ok: true, risk: cases.caseRisk(caseId) })
  })
}

/** 上游 `str()` 同款（宿主半内两处使用；上游未导出）。 */
function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

/** 上游 json 同款（路由状态映射用）。 */
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/** 库文件定位：上游 resolveDataDir（index.js:451）同款逐行。 */
function resolveDataDir(config) {
  if (typeof config?.dataDir === 'string' && config.dataDir.trim() !== '') return config.dataDir
  if (typeof process.env.JUSCITE_CASES_DIR === 'string' && process.env.JUSCITE_CASES_DIR !== '') {
    return process.env.JUSCITE_CASES_DIR
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-cases')
}

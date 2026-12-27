/**
 * Skill tools registration and domain HTTP route groups for @juscite/dsh-skills.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { writeZipEntries } from '../zipWrite.mjs'
import { previewSkillManifest } from '../catalog.js'
import { createWorkflowSharing, inspectWorkflowPacks } from '../sharing.js'
import { str } from './constants.js'
import {
  SKILLS_DIR,
  SKILL_VIEW_SCHEMA,
  TRASH_VIEW_SCHEMA,
  catalog,
  inspectDir,
  inspectZip,
  packageRiskFacts,
  packageView,
  protectAsset,
  readManifest,
  skillDetail,
  skillView,
  unzipSkillPackage,
  validateName,
  walkFiles,
} from './skills-package.js'

const SKILL_RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
}

export function registerSkillManagementTools(ctx, { refreshed, uninstallAndRefresh, runInstallInput, runInstallZip, runSaveCustom, runRestore }) {
  ctx.tools.register(defineTool({
    name: 'skill_catalog',
    description: '列出本机可安装/已安装的法律技能包（$DSH_HOME/skill-market 与 $DSH_HOME/skills）。用户问「有哪些技能」「装了什么」「能不能更新」时使用；安装/卸载用 skill_install / skill_uninstall。',
    parameters: {},
    execute: async () => ({ ok: true, ...catalog() }),
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          skills: { type: 'array', required: true, items: SKILL_VIEW_SCHEMA },
          categories: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { key: { type: 'string', required: true }, count: { type: 'integer', required: true } } } },
          installedCount: { type: 'integer', required: true }, marketCount: { type: 'integer', required: true },
          skillsDir: { type: 'string', required: true }, marketDir: { type: 'string', required: true },
          trash: { type: 'array', required: true, items: TRASH_VIEW_SCHEMA },
        },
      },
      render: (v) => `技能：已装 ${v.installedCount} / 可装 ${v.marketCount}`,
    },
  }))
  ctx.tools.register(defineTool({
    name: 'skill_get',
    description: '读取一个已安装技能的 SKILL.md 全文（用于确认它要求什么、引用哪些资源）。',
    parameters: { name: { type: 'string', required: true, description: '技能名（lowercase-hyphen）.' } },
    execute: async (args) => { const detail = await skillDetail(str(args?.name)); return { ok: true, skill: { ...detail, content: undefined }, content: detail.content } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean', required: true }, skill: { type: 'object', required: true, additionalProperties: false, properties: { ...SKILL_VIEW_SCHEMA.properties, content: { type: 'string', required: true } } } } },
      render: (v) => v.skill.content.slice(0, 1200),
    },
  }))
  registerSkillMutationTools(ctx, { refreshed, uninstallAndRefresh, runInstallInput, runInstallZip, runSaveCustom, runRestore })
}

function registerSkillMutationTools(ctx, { refreshed, uninstallAndRefresh, runInstallInput, runInstallZip, runSaveCustom, runRestore }) {
  ctx.tools.register(defineTool({
    name: 'skill_install',
    description: '安装一个法律技能包：给 name 从本地市场目录装，或给 path 从任意本地目录装。装到 $DSH_HOME/skills 后，DSH 原生 skill 工具可直接按名字加载。',
    parameters: {
      name: { type: 'string', description: '市场目录里的技能名（与 path 二选一）.' },
      path: { type: 'string', description: '本地技能包目录的绝对路径（与 name 二选一）.' },
      overwrite: { type: 'boolean', description: '已安装时覆盖（原包进回收站，可恢复）.' },
    },
    execute: async (args) => refreshed(runInstallInput(args ?? {})),
    output: { schema: SKILL_RESULT_SCHEMA, render: (v) => `已安装技能：${v.skill.name}` },
  }))
  ctx.tools.register(defineTool({
    name: 'skill_uninstall',
    description: '卸载一个技能（移入回收站，可用返回的 token 通过 skill_restore 恢复）。',
    parameters: { name: { type: 'string', required: true, description: '技能名.' } },
    execute: async (args) => uninstallAndRefresh(str(args?.name)),
    output: { schema: { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean', required: true }, token: { type: 'string', required: true, description: '恢复凭据.' } } }, render: (v) => `已卸载（可恢复：${v.token}）` },
  }))
  ctx.tools.register(defineTool({
    name: 'skill_restore',
    description: '把回收站里的技能恢复到 $DSH_HOME/skills。',
    parameters: { token: { type: 'string', required: true, description: 'skill_uninstall 返回的恢复凭据.' } },
    execute: async (args) => refreshed(runRestore(str(args?.token))),
    output: { schema: SKILL_RESULT_SCHEMA, render: (v) => `已恢复技能：${v.skill.name}` },
  }))
  ctx.tools.register(defineTool({
    name: 'skill_import_zip',
    description: '导入一个 `.zip` 技能包（包内需有 SKILL.md；≤25MB、解压 ≤50MB、≤500 文件）。',
    parameters: { path: { type: 'string', required: true, description: 'zip 文件绝对路径.' }, overwrite: { type: 'boolean', description: '已安装时覆盖.' } },
    execute: async (args) => {
      const file = resolve(str(args?.path))
      if (!existsSync(file)) throw new Error(`技能包不存在：${file}`)
      if (!file.toLowerCase().endsWith('.zip')) throw new Error('请选择 .zip 技能包')
      return refreshed(runInstallZip(readFileSync(file), { overwrite: args?.overwrite === true }))
    },
    output: { schema: SKILL_RESULT_SCHEMA, render: (v) => `已导入技能：${v.skill.name}` },
  }))
  ctx.tools.register(defineTool({
    name: 'skill_save_custom',
    description: '新建或更新一个自定义技能：写 SKILL.md（缺 frontmatter 时自动补 name/description），落 $DSH_HOME/skills。适合把一类反复用到的办案要求固化成技能。',
    parameters: {
      name: { type: 'string', required: true, description: '技能显示名（中文可用；落盘会转成 lowercase-hyphen）.' },
      instruction: { type: 'string', required: true, description: 'SKILL.md 全文（Markdown，可带 frontmatter）.' },
      description: { type: 'string', description: '没有 frontmatter 时用的描述.' },
      category: { type: 'string', description: '分类，默认「我的技能」.' },
    },
    execute: async (args) => refreshed(runSaveCustom(args ?? {})),
    output: { schema: SKILL_RESULT_SCHEMA, render: (v) => `已保存技能：${v.skill.name}` },
  }))
}

export function mountAssetsRoutesAndTools(ctx, { apiRoute, json, assets }) {
  apiRoute('/assets', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams
    return json({ ok: true, ...await assets.read(q.get('type'), q.get('id'), q.get('pack')) })
  })
  apiRoute('/method-counts', ['GET', 'HEAD'], async (request) => json(await assets.methodCounts((new URL(request.url).searchParams.get('areas') || '').split(',').filter(Boolean))))
  for (const action of ['create', 'update', 'delete', 'prepare-role-turn', 'adopt-workshop-draft', 'instantiate-template']) {
    apiRoute('/assets/' + action, ['POST'], async (request) => {
      const headers = ctx.connection.requestHeaders?.() ?? request.headers
      const body = await request.json()
      if (action === 'create' && body.packPath) return json(await assets.importPack(body.packPath))
      return json(await assets.execute(action, body, headers, request.signal))
    })
  }
  apiRoute('/assets/import', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await assets.importAsset(str(body.sourcePath), { overwrite: body.overwrite === true, confirm: body.confirm === true }))
  })
  apiRoute('/assets/list', ['POST'], async () => json({ ok: true, assets: await assets.listImported() }))
  apiRoute('/assets/copy', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await assets.copyAsset(str(body.assetId)))
  })
  for (const type of ['skill', 'workflow', 'agent', 'playbook']) {
    for (const action of ['list', 'get', 'create', 'update']) {
      ctx.tools.register(defineTool({
        name: 'asset_' + action + '_' + type, policy: 'on-request',
        description: '本机方法资产 ' + action + ' ' + type + '。写入需审批，不执行工作流或授予权限。',
        parameters: {
          assetId: { type: 'string', required: action !== 'list', description: '稳定资产编号' },
          expectedRevision: { type: 'integer', required: action === 'update', description: '编辑前版本' },
          fields: { type: 'object', additionalProperties: true, description: '标题 title、正文 body 及本类型元数据' },
        },
        async execute(args, exec) {
          if (action === 'list' || action === 'get') return assets.read(type, action === 'get' ? args.assetId : null)
          return assets.execute(action, { ...args.fields, assetType: type, assetId: args.assetId, expectedRevision: args.expectedRevision }, ctx.connection.requestHeaders?.() ?? {}, exec?.signal)
        },
      }))
    }
  }
}

function channelDeclaredOf(files) {
  const entry = files.find((file) => file.relative === 'catalog.json')
  if (!entry) return false
  try {
    const channel = JSON.parse(entry.data.toString('utf8'))?.channel
    return channel === 'public' || channel === 'controlled'
  } catch { return false }
}

export function mountInstallJobAndPreviewRoutes({ apiRoute, json, installJobs, skillsCatalog }) {
  apiRoute('/install-jobs/start', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const job = installJobs.start(str(body.sourcePath), body.overwrite === true)
    return json({ ok: true, jobId: job.jobId, status: job.status })
  })
  apiRoute('/install-jobs/status', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const jobId = str(body.jobId)
    return json(jobId === '' ? { ok: true, jobs: installJobs.status() } : { ok: true, job: installJobs.status(jobId) })
  })
  apiRoute('/preview', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const sourcePath = resolve(str(body.path))
    if (!existsSync(sourcePath)) return json({ ok: false, error: `技能包路径不存在：${sourcePath}` }, 400)
    let report, channelDeclared = false
    if (sourcePath.toLowerCase().endsWith('.zip')) {
      const buffer = readFileSync(sourcePath)
      report = inspectZip(buffer)
      channelDeclared = channelDeclaredOf(unzipSkillPackage(buffer).files)
    } else {
      await skillsCatalog.catalog.ensureLoaded()
      previewSkillManifest(sourcePath, skillsCatalog.catalog.skills)
      report = inspectDir(sourcePath)
      const declarationPath = join(sourcePath, 'catalog.json')
      channelDeclared = existsSync(declarationPath) && channelDeclaredOf([{ relative: 'catalog.json', data: readFileSync(declarationPath) }])
    }
    const title = str(report.title) || str(report.name)
    if (/[\u0000-\u001F\u007F]/.test(title)) {
      process.stderr.write('[juscite-skills] preview refused: skill_title_control_char (field name; 原值不回显)\n')
      return json({ error: 'skill_title_control_char', field: 'name' }, 400)
    }
    return json({
      ok: true, name: report.name, title, version: report.version, fileCount: report.fileCount,
      files: report.files.slice(0, 200), risks: { scripts: report.scripts, riskHints: report.riskHints },
      channelDeclared, shadowsInstalled: report.shadowsInstalled,
    })
  })
}

export function mountAdminRoutes(ctx, { apiRoute, json, skillsCatalog, assets }) {
  const catalogIdOf = async (skillName) => {
    await skillsCatalog.catalog.ensureLoaded()
    const id = skillView(skillName).name
    if (!skillsCatalog.catalog.skills.some((skill) => skill.id === id)) await skillsCatalog.catalog.refresh()
    return id
  }
  const requireSkillDir = (body) => {
    const skillName = str(body.name)
    if (skillName === '') throw new Error('请提供技能名')
    validateName(skillName)
    const dir = join(SKILLS_DIR, skillName)
    if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
    return { skillName, dir }
  }
  apiRoute('/inspect', ['POST'], async (request) => {
    const file = resolve(str(((await request.json()) ?? {}).path))
    if (!existsSync(file)) return json({ ok: false, error: `技能包路径不存在：${file}` }, 400)
    return json({ ok: true, inspect: file.toLowerCase().endsWith('.zip') ? inspectZip(readFileSync(file)) : inspectDir(file) })
  })
  apiRoute('/rename', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillName = str(body.name), title = str(body.title)
    if (skillName === '' || title === '') throw new Error('请提供技能名与新标题')
    validateName(skillName)
    const dir = join(SKILLS_DIR, skillName)
    if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
    protectAsset(dir)
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify({ ...(readManifest(dir) ?? {}), title }, null, 2)}\n`, 'utf8')
    return json({ ok: true, skill: skillView(skillName) })
  })
  apiRoute('/export', ['POST'], async (request) => {
    const { skillName, dir } = requireSkillDir((await request.json()) ?? {})
    const view = packageView(dir)
    const files = walkFiles(view.root).map((file) => ({ relative: file.relative, data: readFileSync(file.path) }))
    return json({ ok: true, zip: writeZipEntries(files).toString('base64'), fileCount: files.length, contentHash: view.contentHash })
  })
  apiRoute('/disable', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const { skillName } = requireSkillDir(body)
    await assets.setEnabled(await catalogIdOf(skillName), body.enabled === true, ctx.connection.requestHeaders?.() ?? request.headers, request.signal)
    return json({ ok: true, skill: skillView(skillName), enabled: body.enabled === true })
  })
  apiRoute('/hidden', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const { skillName } = requireSkillDir(body)
    skillsCatalog.catalog.setHidden(await catalogIdOf(skillName), body.hidden === true)
    return json({ ok: true, skill: skillView(skillName), hidden: body.hidden === true })
  })
  apiRoute('/authorize', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const { skillName, dir } = requireSkillDir(body)
    const view = packageView(dir), manifest = readManifest(dir) ?? {}, facts = packageRiskFacts(walkFiles(view.root), view.content)
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify({
      ...manifest, scriptsAuthorized: body.scriptsAuthorized === true,
      scripts: facts.scripts.map((f) => f.relative), contentHash: view.contentHash, version: Number(manifest.version) || view.version,
    }, null, 2)}\n`, 'utf8')
    return json({ ok: true, skill: skillView(skillName) })
  })
}

export function mountSharingAndPacksRoutes(ctx, { apiRoute, json, dataRoot, config, skillsCatalog }) {
  const sharing = createWorkflowSharing({ dataDir: dataRoot })
  ctx.effect(() => () => sharing.close())
  const candidates = [
    typeof config.packsRoot === 'string' && config.packsRoot.trim() !== '' ? config.packsRoot.trim() : '',
    skillsCatalog.locations.assetsSkillRoot ? join(skillsCatalog.locations.assetsSkillRoot, 'packs') : '',
    process.env.JUSCITE_ASSETS_SKILL_ROOT ? join(process.env.JUSCITE_ASSETS_SKILL_ROOT, 'packs') : '',
    resolve(process.cwd(), 'packaging/assets-src/skills/packs'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../../packaging/assets-src/skills/packs'),
  ].filter(Boolean)
  const packsRoot = candidates.find((p) => existsSync(p)) || candidates[candidates.length - 1]
  const actorOf = (request, body = {}) => ({
    actorId: str(request.headers.get('x-juscite-actor') || body.actorId || 'local-owner'),
    actorEmail: str(request.headers.get('x-juscite-actor-email') || body.actorEmail || ''),
  })
  const shareReply = (fn) => async (request) => {
    try { return json({ ok: true, ...(await fn(request)) }) }
    catch (error) {
      if (error?.shareError) return json({ ok: false, error: error.code }, error.status || 400)
      return json({ ok: false, error: error?.message || 'share_error' }, 400)
    }
  }
  apiRoute('/shares/upsert', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}, { actorId, actorEmail } = actorOf(request, body)
    return sharing.upsertShare({ workflowId: str(body.workflowId), actorId, actorEmail, email: body.email, allowEdit: body.allowEdit === true, isSystem: body.isSystem === true })
  }))
  apiRoute('/shares/read', ['GET', 'HEAD'], shareReply(async (request) => {
    const { actorId, actorEmail } = actorOf(request)
    return sharing.readShares({ workflowId: str(new URL(request.url).searchParams.get('workflowId')), actorId, actorEmail })
  }))
  apiRoute('/shares/update', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}, { actorId, actorEmail } = actorOf(request, body)
    return sharing.updateShare({ workflowId: str(body.workflowId), actorId, actorEmail, email: body.email, allowEdit: body.allowEdit === true })
  }))
  apiRoute('/shares/revoke', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}, { actorId, actorEmail } = actorOf(request, body)
    return sharing.revokeShare({ workflowId: str(body.workflowId), actorId, actorEmail, email: body.email })
  }))
  apiRoute('/shares/copy', ['POST'], shareReply(async (request) => {
    const body = (await request.json()) ?? {}, { actorId } = actorOf(request, body), workflowId = str(body.workflowId)
    if (!workflowId) throw new Error('workflow_id_required')
    let zipBase64 = null
    if (existsSync(join(SKILLS_DIR, workflowId))) {
      const view = packageView(join(SKILLS_DIR, workflowId))
      const files = walkFiles(view.root).map((entry) => ({ path: entry.relative, data: readFileSync(entry.path) }))
      zipBase64 = writeZipEntries(files).toString('base64')
    }
    return { ...sharing.describeCopyDelivery({ workflowId, actorId, email: body.email || null, draftCreated: body.draft === true }), zip: zipBase64 }
  }))
  apiRoute('/packs', ['GET', 'HEAD'], async () => {
    const installedNames = existsSync(SKILLS_DIR) ? readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []
    const configuredPacksDir = typeof config.packsRoot === 'string' && config.packsRoot.trim() !== '' ? config.packsRoot.trim() : packsRoot
    const packs = inspectWorkflowPacks({
      packsRoot: configuredPacksDir, installedSkills: installedNames,
      configuredConnectors: Array.isArray(config.configuredConnectors) ? config.configuredConnectors : [],
      localOverrides: Array.isArray(config.localPackOverrides) ? config.localPackOverrides : [],
    })
    return json({ ok: true, count: packs.length, packs })
  })
}

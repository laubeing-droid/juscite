import { useEffect, useState, type ReactElement } from 'react'
import { rendererRuntimeClient } from '../agent/runtime-client'

const styles = {
  length: ['篇幅', { concise: '简洁', balanced: '适中', detailed: '详细' }],
  tone: ['语气', { neutral: '中性', professional: '专业', plain: '通俗' }],
  format: ['排版', { paragraphs: '段落', bullets: '要点', tables: '表格' }],
  riskExplanation: ['风险说明', { brief: '简要', thorough: '充分展开' }]
} as const
type Key = keyof typeof styles
type Preferences = {
  revision: number
  onboardingVersion: number
  customInstructions: string
  responseStyle: Record<Key, string | null>
}
const keys = Object.keys(styles) as Key[]
const example = '先给简洁结论，再列依据。需要补充资料时主动指出缺口，检索仅限已授权范围。保护私密材料，外发前先征得同意。修改后说明改了哪里和原因。'
const path = '/v1/juscite.settings.book/personalisation'
const control = 'rounded-md border border-ds-border bg-transparent px-3 py-2 text-[13px] disabled:opacity-50'

async function read(): Promise<Preferences> {
  const response = await rendererRuntimeClient.runtimeRequest(path, 'GET')
  if (!response.ok) throw new Error('无法读取个性化设置，请重试。')
  return JSON.parse(response.body)
}

async function patchPersonalisation(previous: Preferences, draft: Preferences, skip: boolean): Promise<Preferences> {
  const changed = skip ? [] : keys.filter(key => previous.responseStyle[key] !== draft.responseStyle[key])
  const text = !skip && previous.customInstructions !== draft.customInstructions
  const patch = skip ? { onboardingVersion: 1 } : {
    ...(previous.onboardingVersion < 1 ? { onboardingVersion: 1 } : {}),
    ...(text ? { customInstructions: draft.customInstructions } : {}),
    responseStyle: Object.fromEntries(changed.map(key => [key, draft.responseStyle[key]]))
  }
  let revision = previous.revision
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await rendererRuntimeClient.runtimeRequest(path, 'PATCH', JSON.stringify({ patch, expectedRevision: revision }))
    if (result.ok) return JSON.parse(result.body)
    if (result.status !== 409) throw new Error('未保存。请检查指令长度与选项后重试。')
    const current = await read()
    if ((text && current.customInstructions !== previous.customInstructions) ||
        changed.some(key => current.responseStyle[key] !== previous.responseStyle[key])) break
    revision = current.revision
  }
  throw new Error('另一窗口刚修改了设置。请复制本页待保存内容，再重新读取并核对。')
}

export function PersonalisationSection({ onModels }: { onModels: () => void }): ReactElement {
  const [saved, setSaved] = useState<Preferences>()
  const [draft, setDraft] = useState<Preferences>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  function adopt(value: Preferences) { setSaved(value); setDraft(value) }
  useEffect(() => {
    let active = true
    setBusy(true)
    setError('')
    read().then(value => { if (active) adopt(value) }).catch(() => {
      if (active) setError('未能读取当前设置。')
    }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [reload])
  const dirty = saved !== draft
  async function save(skip = false) {
    if (!saved || !draft || busy) return
    setBusy(true); setNotice(''); setError('')
    try {
      adopt(await patchPersonalisation(saved, draft, skip))
      setNotice(skip ? '已跳过向导。你可以继续使用所有已授权工具。' : '已保存，下回合生效。当前回合沿用原设置。')
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。')
    } finally { setBusy(false) }
  }
  const problem = error && <div role="alert">{error} <button type="button" className={control} disabled={busy} onClick={() => setReload(n => n + 1)}>重新读取</button></div>
  if (!draft) return <div>{problem || '正在读取个性化设置…'}</div>
  return <section className="max-w-2xl space-y-5 text-[13px] leading-6 text-ds-ink" onChange={() => setNotice('')}>
    <h2 className="text-lg font-semibold">个性化</h2>
    {draft.onboardingVersion < 1 && <div className="rounded-lg bg-ds-subtle p-4">
      设置常用偏好，或直接跳过向导。跳过不影响文档和工具。
      <button className={control + ' ml-3'} type="button" disabled={busy || dirty} onClick={() => void save(true)}>跳过向导</button>
    </div>}
    <fieldset disabled={busy} className="space-y-4">
      <label className="block">自定义指令
        <textarea className={control + ' mt-2 block w-full resize-y'} rows={6} maxLength={8000} value={draft.customInstructions}
          onChange={event => setDraft({ ...draft, customInstructions: event.target.value })} />
      </label>
      <div className="flex items-center justify-between">
        <button className={control} type="button" disabled={!!draft.customInstructions}
          onClick={() => { setDraft({ ...draft, customInstructions: example }); setNotice('示例可编辑，保存后生效。') }}>填入示例</button>
        <span>{draft.customInstructions.length} / 8000</span>
      </div>
      <p className="text-ds-muted">指令会随对话交给当前模型。请勿填写密钥或敏感案情。本次明确要求优先，长期偏好不能改变权限或替代外发审批。</p>
      <div className="grid grid-cols-2 gap-4">{keys.map(key => <label key={key}>{styles[key][0]}
        <select className={control + ' block w-full'} value={draft.responseStyle[key] ?? ''}
          onChange={e => setDraft({ ...draft, responseStyle: { ...draft.responseStyle, [key]: e.target.value || null } })}>
          <option value="">不限定</option>
          {Object.entries(styles[key][1]).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>)}</div>
      <p>模型原生网络搜索由<button className="mx-1 underline" type="button" disabled={dirty} onClick={onModels}>模型网关</button>控制。独立检索工具仍按原权限和审批执行。</p>
      <button type="button" className={control + ' mr-3 bg-ds-subtle font-medium'} disabled={!dirty} onClick={() => void save()}>保存偏好</button>
      <button type="button" className={control} onClick={() => {
        setDraft({ ...draft, customInstructions: '', responseStyle: { length: null, tone: null, format: null, riskExplanation: null } })
        setNotice('已清空草稿，保存后恢复默认。')
      }}>恢复默认</button>
      {dirty && <button type="button" className={control + ' ml-3'} onClick={() => { setDraft(saved); setNotice('') }}>放弃更改</button>}
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {problem}
  </section>
}

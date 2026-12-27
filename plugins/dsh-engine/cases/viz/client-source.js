import React from 'react'
import { RedrawSection } from './client/src/redraw.tsx'
import { NlvTimelineSection } from './client/src/timeline-workbench.tsx'
import { TimelineJob } from './client/src/timeline-job.tsx'
import { CaseGraphHost } from './client/src/casegraph-host.tsx'
import { SelfprintPanel } from './client/src/selfprint.tsx'
import { SceneLibrary } from './client/src/scene-library.tsx'
import { ChartDirectory } from './client/src/chart-directory.tsx'
import { BriefSection, ConfrontationSection, vizApi } from './client/src/viz-brief-confrontation.js'
import { AdvancedScripts, CoursewareSection, FactBoardSection, LegacyVizPage } from './client/src/viz-legacy-sections.js'

const h = React.createElement, { useState } = React

const VIZ_CSS = `.jv-page{padding:28px;max-width:1600px;margin:auto;color:var(--ds-text);font:inherit}.jv-page h1{font-size:24px;font-weight:600}.jv-page h2{font-size:17px;font-weight:600;margin:20px 0 12px}.jv-page p{line-height:1.6;font-size:13px}.jv-header{display:flex;justify-content:space-between;align-items:start;margin-bottom:24px}.jv-header p,.jv-header>span,.jv-muted{color:var(--ds-text-muted)}.jv-tabs,.jv-actions,.jv-downloads{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.jv-tabs{border-bottom:1px solid var(--ds-border);padding-bottom:12px}.jv-page button{font:inherit;font-size:13px;min-height:34px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card);cursor:pointer}.jv-page button:disabled{opacity:.45;cursor:default}.jv-page button[aria-pressed=true],.jv-primary{background:var(--ds-accent)!important;color:var(--ds-accent-foreground)!important}.jv-page :focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}.jv-columns{display:grid;grid-template-columns:minmax(320px,440px) minmax(0,1fr);gap:32px}.jv-field{display:flex;flex-direction:column;gap:6px;margin:12px 0;font-size:13px}.jv-field input,.jv-field select,.jv-field textarea{width:100%;box-sizing:border-box;font:inherit;line-height:1.5;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px}.jv-field textarea{resize:vertical}.jv-page fieldset{min-width:0;border:1px solid var(--ds-border);border-radius:8px;padding:12px 16px;margin:16px 0}.jv-page legend{font-size:13px;font-weight:600;padding:0 4px}.jv-page summary{cursor:pointer;font-size:14px;margin-top:20px}.jv-check{font-size:13px;display:flex;gap:8px;align-items:start;margin:12px 0}.jv-check input{margin-top:3px}.jv-saved{display:flex;gap:12px;align-items:end;border-bottom:1px solid var(--ds-border);padding-bottom:16px;margin-bottom:20px}.jv-saved .jv-field{margin:0;flex:1;max-width:420px}.jv-canvas{overflow:auto;max-height:75vh;background:var(--ds-surface-subtle);border:1px solid var(--ds-border);padding:12px}.jv-canvas img{display:block;height:auto}.jv-capacity{background:var(--ds-surface-subtle);padding:10px;border-radius:6px;color:var(--ds-text-muted)}.jv-error,.jv-notice{padding:12px 16px;background:var(--ds-surface-subtle);border-left:3px solid var(--ds-danger);margin:12px 0}.jv-notice{border-color:var(--ds-text)}.jv-empty{padding:40px 24px;border:1px dashed var(--ds-border);color:var(--ds-text-muted)}.jv-preview,.jv-editor{min-width:0}.jv-branch{padding-left:16px;border-left:2px solid var(--ds-border)}@media(max-width:950px){.jv-columns{grid-template-columns:1fr}.jv-page{padding:20px}.jv-header{gap:16px}.jv-saved{align-items:stretch;flex-direction:column}.jv-canvas{max-height:65vh}}`

function VizPage(props) {
  const [entered, setEntered] = useState(''), [closed, setClosed] = useState(null), [nlvTab, setNlvTab] = useState('main')
  const caseId = props?.navigationTarget?.caseId || props?.caseId || entered
  const nav = h('nav', { className: 'jv-tabs', 'aria-label': '可视化视图' },
    h('button', { type: 'button', 'aria-pressed': nlvTab === 'main', onClick: () => setNlvTab('main') }, '可视化图件'),
    h('button', { type: 'button', 'aria-pressed': nlvTab === 'brief', onClick: () => setNlvTab('brief') }, '呈报简表'),
    h('button', { type: 'button', 'aria-pressed': nlvTab === 'courseware', onClick: () => setNlvTab('courseware') }, '课件画布'),
    h('button', { type: 'button', 'aria-pressed': nlvTab === 'confrontation', onClick: () => setNlvTab('confrontation') }, '对抗主图'))
  if (caseId && closed !== caseId && nlvTab !== 'brief' && nlvTab !== 'courseware' && nlvTab !== 'confrontation') {
    return h(React.Fragment, null, nav, h(CaseGraphHost, { caseId, key: caseId, onClose: () => setClosed(caseId) }))
  }
  const tid = props?.activeThreadId
  return h(React.Fragment, null, nav,
    nlvTab === 'brief' ? h(BriefSection, { key: 'brief-' + tid, threadId: tid, caseId })
      : nlvTab === 'courseware' ? h(CoursewareSection, { key: 'courseware-' + tid, threadId: tid, caseId })
        : nlvTab === 'confrontation' ? h(ConfrontationSection, { key: 'confrontation-' + tid, threadId: tid, caseId })
          : h(React.Fragment, null,
            props?.navigationTarget?.caseId || props?.caseId
              ? h('button', { onClick: () => setClosed(null) }, '返回本案可视化板')
              : h('form', { className: 'jv-page', onSubmit: (e) => { e.preventDefault(); setClosed(null); setEntered(e.currentTarget.elements.caseId.value.trim()) } },
                h('label', { className: 'jv-field' }, '案件编号', h('input', { name: 'caseId', required: true, defaultValue: entered })),
                h('button', { type: 'submit' }, '打开本案可视化板')),
            h(NlvTimelineSection, { api: vizApi, key: 'workbench-' + tid, threadId: tid }),
            h(TimelineJob, { api: vizApi, attachSourcePage: props?.attachSourcePage, key: 'timeline-' + tid, threadId: tid }),
            h(SelfprintPanel, { key: 'print-' + tid, threadId: tid, api: vizApi }),
            h(SceneLibrary, { key: 'library-' + tid, threadId: tid, api: vizApi }),
            h(RedrawSection, { key: 'redraw-' + tid, threadId: tid, api: vizApi }),
            h(ChartDirectory, { key: 'charts-' + tid, threadId: tid, api: vizApi }),
            h(FactBoardSection, { key: 'factboard-' + tid, threadId: tid, caseId }),
            h(AdvancedScripts, { key: tid, threadId: tid }),
            h(LegacyVizPage, { threadId: tid, key: tid })))
}

export default {
  name: 'juscite-viz-client',
  inject: ['slots'],
  apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = VIZ_CSS; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'case-visualization', id: 'case-visualization', scope: 'application', category: 'cases', label: '案件可视化', order: 60 }, (props) => h(VizPage, props))
  },
}

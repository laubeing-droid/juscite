import { describe, expect, it } from 'vitest'
import type { ChatBlock, ToolBlock } from '../agent/types'
import {
  classifyArtifactDomain,
  deriveArtifacts,
  listWorkspaceArtifacts,
  registerThreadArtifacts
} from './artifact-index'

// #152 U3 产物索引：四业务域归类（计算/图表/文书/巡检）+ 过程件过滤 +
// 工作区作用域登记面。

function toolBlock(overrides: Partial<ToolBlock>): ChatBlock {
  return {
    kind: 'tool',
    id: overrides.id ?? 'item_t1',
    createdAt: overrides.createdAt ?? '2026-11-30T10:00:00.000Z',
    summary: overrides.summary ?? '工具',
    status: overrides.status ?? 'success',
    ...overrides
  } as ChatBlock
}

describe('artifact-index', () => {
  it('classifyArtifactDomain 归类四业务域', () => {
    expect(classifyArtifactDomain('利息计算完成', 'legal_calc', '报告.pdf')).toBe('calc')
    expect(classifyArtifactDomain('时间线图已生成', 'viz_render', 'chart.png')).toBe('viz')
    expect(classifyArtifactDomain('导出文书', 'doc_export', '起诉状.docx')).toBe('doc')
    expect(classifyArtifactDomain('每日巡检报告', 'butler_patrol', 'patrol.md')).toBe('patrol')
    expect(classifyArtifactDomain('整理证据', undefined, '证据清单.xlsx')).toBe('evidence')
    expect(classifyArtifactDomain('其他交付', undefined, 'notes.txt')).toBe('other')
  })

  it('deriveArtifacts 提取带文件交付物的工具卡并按新→旧排序', () => {
    const blocks: ChatBlock[] = [
      toolBlock({ id: 'a', filePath: 'reports/利息计算.pdf', summary: '计算报告', createdAt: '2026-11-30T10:00:00Z' }),
      { kind: 'assistant', id: 'b', text: '普通回复，提到 scratch/tmp 不算产物' },
      toolBlock({ id: 'c', filePath: 'scratch/tmp/中间件.json', summary: '过程件不算', createdAt: '2026-11-30T11:00:00Z' }),
      toolBlock({ id: 'd', filePath: '文书/起诉状.docx', summary: '文书导出', createdAt: '2026-11-30T09:00:00Z' })
    ]
    const entries = deriveArtifacts([{ threadId: 'thread-1', blocks }])
    expect(entries.map((entry) => entry.filePath)).toEqual(['reports/利息计算.pdf', '文书/起诉状.docx'])
    expect(entries[0].threadId).toBe('thread-1')
  })

  it('跨线程登记+工作区作用域过滤；回到原任务携带来源线程', () => {
    registerThreadArtifacts('thread-1', 'D:/案卷/甲案件', [
      toolBlock({ id: 'x1', filePath: '计算.pdf', summary: '计算' })
    ])
    registerThreadArtifacts('thread-2', 'D:/案卷/乙案件', [
      toolBlock({ id: 'x2', filePath: '巡检.md', summary: '巡检报告' })
    ])
    const wsA = listWorkspaceArtifacts('D:/案卷/甲案件')
    expect(wsA).toHaveLength(1)
    expect(wsA[0].threadId).toBe('thread-1')
    expect(wsA[0].id).toBe('artifact_x1')
    const wsB = listWorkspaceArtifacts('d:/案卷/乙案件/')
    expect(wsB).toHaveLength(1)
    expect(wsB[0].threadId).toBe('thread-2')
  })
})

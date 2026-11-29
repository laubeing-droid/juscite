import { describe, expect, it } from 'vitest'
import {
  extractDaysUntil,
  gradeDeadlineDays,
  gradeRow,
  patrolDesktopTitle,
  sortPatrolRows
} from './patrol-notifications'

// #129 巡检通知：30／14／7／0 天合成期限分级 + 排序 + 桌面标题。

describe('patrol-notifications', () => {
  it('gradeDeadlineDays 分级边界（合成期限 30/14/7/0 天与过期）', () => {
    expect(gradeDeadlineDays(45)).toBe('info')
    expect(gradeDeadlineDays(30)).toBe('info')
    expect(gradeDeadlineDays(14)).toBe('notice')
    expect(gradeDeadlineDays(8)).toBe('notice')
    expect(gradeDeadlineDays(7)).toBe('urgent')
    expect(gradeDeadlineDays(1)).toBe('urgent')
    expect(gradeDeadlineDays(0)).toBe('today')
    expect(gradeDeadlineDays(-3)).toBe('overdue')
    expect(gradeDeadlineDays(null)).toBeNull()
    expect(gradeDeadlineDays(undefined)).toBeNull()
    expect(gradeDeadlineDays(Number.NaN)).toBeNull()
  })

  it('extractDaysUntil 从 butler 文案抽取天数（N 天后/已过期 N 天/今日）', () => {
    expect(extractDaysUntil({ title: '期限提醒', body: '2027-01-05（30 天后，临期窗口 7 天）' })).toBe(30)
    expect(extractDaysUntil({ title: '期限提醒', body: '2026-12-14（14 天后，临期窗口 7 天）' })).toBe(14)
    expect(extractDaysUntil({ title: '期限已过期：举证', body: '2026-11-23（已过期 7 天）' })).toBe(-7)
    expect(extractDaysUntil({ title: '期限提醒', body: '2026-11-30（今日，临期窗口 7 天）' })).toBe(0)
    expect(extractDaysUntil({ title: '证据缺口', body: '缺少付款凭证' })).toBeNull()
  })

  it('gradeRow 优先用显式 daysUntil，否则从文案抽取', () => {
    expect(gradeRow({ id: 'a', kind: 'deadline', title: 't', body: '（7 天后）', daysUntil: 0 })).toBe('today')
    expect(gradeRow({ id: 'b', kind: 'deadline', title: 't', body: '（14 天后）' })).toBe('notice')
    expect(gradeRow({ id: 'c', kind: 'evidence_gap', title: '缺证' })).toBeNull()
  })

  it('sortPatrolRows 待办优先排序：overdue→today→urgent→notice→info→无分级', () => {
    const sorted = sortPatrolRows([
      { id: 'info', kind: 'deadline', title: '（30 天后）' },
      { id: 'none', kind: 'evidence_gap', title: '缺证' },
      { id: 'today', kind: 'deadline', title: '（今日）' },
      { id: 'overdue', kind: 'deadline_overdue', title: '（已过期 2 天）' },
      { id: 'urgent', kind: 'deadline', title: '（7 天后）' },
      { id: 'notice', kind: 'deadline', title: '（14 天后）' }
    ])
    expect(sorted.map((row) => row.id)).toEqual(['overdue', 'today', 'urgent', 'notice', 'info', 'none'])
  })

  it('patrolDesktopTitle 桌面通知标题带分级前缀', () => {
    expect(patrolDesktopTitle({ id: 'a', kind: 'deadline', title: '（今日）' })).toContain('今日到期')
    expect(patrolDesktopTitle({ id: 'b', kind: 'evidence_gap', title: '缺证' })).toBe('巡检提醒')
  })
})

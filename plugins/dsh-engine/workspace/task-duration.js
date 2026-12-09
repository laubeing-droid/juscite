/**
 * C005 本机任务耗时采样（P workspace 新增轻量采样表；不上传案卷、不恢复云总体基准）。
 *
 * 登记义务：本文件为新建自研代码（无外部复制原件），表结构与键名按施工单 D5 差异：
 * task_duration(job_id, attempt, kind, phase, format, duration_ms, terminal_status,
 * finished_at)，PRIMARY KEY(job_id, attempt, phase)。不存案名与正文。
 *
 * 口径：begin 记单调时钟起点；end 仅当结果被接受（成功且非空且非缓存命中）才落行——
 * 失败/取消/空抽取/缓存命中/无起点的重放信号不入样本；同一 (job, attempt, phase)
 * 主键幂等，重放完成信号不产生第二行。summarize 按 kind 取最近 N（默认 50）条
 * 有效样本算 avg/samples；无样本返回 {avg_ms: null, samples: 0}，不显示 0 秒。
 *
 * @module @juscite/dsh-workspace/task-duration
 */

/**
 * @param {import('node:sqlite').DatabaseSync} db - 调用方现开的 SQLite 连接（幂等建表）。
 */
export function createTaskDurationSampler(db) {
  if (!db) throw new Error('task-duration: 需要 SQLite 连接')
  db.exec(`CREATE TABLE IF NOT EXISTS task_duration (
    job_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    kind TEXT NOT NULL,
    phase TEXT NOT NULL,
    format TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    terminal_status TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    PRIMARY KEY (job_id, attempt, phase)
  )`)
  const pending = new Map()
  const key = (job, phase) => `${job.id}:${Number(job.attempt) || 1}:${phase}`

  return {
    /** 记单调时钟起点（phase 形如 parse:<materialId> / recognize:<materialId>）。 */
    begin(job, phase) {
      pending.set(key(job, phase), process.hrtime.bigint())
    },

    /** 仅当 accepted 才落行；返回是否真正落了样本（重放完成信号主键幂等，不重复计）。 */
    end(job, phase, { accepted = false, kind = '', format = '', terminalStatus = '' } = {}) {
      const start = pending.get(key(job, phase))
      pending.delete(key(job, phase))
      if (start === undefined || accepted !== true) return false
      const durationMs = Math.max(0, Math.round(Number(process.hrtime.bigint() - start) / 1e6))
      const result = db.prepare('INSERT OR IGNORE INTO task_duration (job_id, attempt, kind, phase, format, duration_ms, terminal_status, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(String(job.id), Number(job.attempt) || 1, String(kind), String(phase), String(format ?? ''), durationMs, String(terminalStatus ?? 'completed'), new Date().toISOString())
      return Number(result?.changes) > 0
    },

    /** 按 kind 取最近 limit 条有效样本：{avg_ms, samples}；无样本 {avg_ms: null, samples: 0}。 */
    summarize(kind, limit = 50) {
      const rows = db.prepare('SELECT duration_ms FROM task_duration WHERE kind = ? ORDER BY finished_at DESC, rowid DESC LIMIT ?')
        .all(String(kind ?? ''), Math.max(1, Math.min(Number(limit) || 50, 200)))
      if (rows.length === 0) return { avg_ms: null, samples: 0 }
      const avg = rows.reduce((sum, row) => sum + row.duration_ms, 0) / rows.length
      return { avg_ms: Math.round(avg), samples: rows.length }
    },
  }
}

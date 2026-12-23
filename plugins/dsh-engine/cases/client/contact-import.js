/**
 * P12-W52（A0361）：联系人 CSV/XLSX 批量导入纯解析器 + 映射/分批/失败 CSV 导出向导。
 * 参考语义：esign-ref apps/EsignRef/src/reports/contact/ImportContact.jsx（只引用设计，未复制 AGPL 源码）。
 * 说明：零外部依赖实现 RFC-4180 CSV（含 UTF-8 BOM、引号内逗号与换行、前导零文本保留）；
 * 分批默认 100 行提交 POST /api/juscite-cases/clients/contacts/batch。
 * 本文件零顶层 `import React` 依赖，可直接被 Node 单测与 esbuild 客户端共用。
 */

export const HEADER_ALIASES = {
  name: ['name', '姓名', '名称', '联系人'],
  email: ['email', '邮箱', '电子邮箱', 'e-mail'],
  phone: ['phone', '电话', '手机号', '联系电话', 'mobile'],
  org: ['org', 'organization', '单位', '公司', '工作单位'],
  title: ['title', 'position', '职务', '职位'],
}

/** RFC-4180 CSV 解析：剥除 UTF-8 BOM，完整支持双引号转义、字段内逗号及换行，所有值保持文本（保前导零）。 */
export function parseCsvRows(rawText) {
  const text = String(rawText ?? '').replace(/^\ufeff/, '')
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1 }
        else inQuotes = false
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1
      row.push(field); rows.push(row); row = []; field = ''
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''))
}

export function autoMapHeaders(headerRow = []) {
  const mapping = {}
  headerRow.forEach((raw, idx) => {
    const norm = String(raw ?? '').trim().toLowerCase()
    for (const [target, aliases] of Object.entries(HEADER_ALIASES)) {
      if (mapping[target] === undefined && aliases.includes(norm)) mapping[target] = idx
    }
  })
  return mapping
}

export function mapRowsForImport(matrix = [], mapping = {}) {
  const dataRows = matrix.slice(1)
  return dataRows.map((cells, idx) => ({
    rowNo: idx + 2, // 真实源行号（含表头第 1 行）
    name: mapping.name !== undefined ? String(cells[mapping.name] ?? '') : '',
    email: mapping.email !== undefined ? String(cells[mapping.email] ?? '') : '',
    phone: mapping.phone !== undefined ? String(cells[mapping.phone] ?? '') : '',
    org: mapping.org !== undefined ? String(cells[mapping.org] ?? '') : '',
    title: mapping.title !== undefined ? String(cells[mapping.title] ?? '') : '',
    action: 'create',
  }))
}

export function chunkBatches(items = [], size = 100) {
  const step = Math.max(1, Number(size) || 100)
  const out = []
  for (let i = 0; i < items.length; i += step) out.push(items.slice(i, i + step))
  return out
}

export function buildFailedRowsCsv(originalRows = [], results = []) {
  const failedMap = new Map(results.filter((r) => r.status === 'error').map((r) => [r.rowNo, r.error || 'error']))
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`
  const lines = [['源行号', '姓名', '邮箱', '电话', '单位', '职务', '错误原因'].map(esc).join(',')]
  for (const row of originalRows) {
    if (!failedMap.has(row.rowNo)) continue
    lines.push([row.rowNo, row.name, row.email, row.phone, row.org, row.title, failedMap.get(row.rowNo)].map(esc).join(','))
  }
  return '\ufeff' + lines.join('\r\n')
}

export function createContactImportWizard(React) {
  const h = React.createElement
  return function ContactImportWizard({ api, onDone } = {}) {
    const [csvText, setCsvText] = React.useState('')
    const [preview, setPreview] = React.useState([])
    const [progress, setProgress] = React.useState('')
    const [report, setReport] = React.useState(null)
    const [error, setError] = React.useState('')
    const doPreview = () => {
      setError(''); setReport(null)
      const matrix = parseCsvRows(csvText)
      if (matrix.length < 2) { setError('需要表头与至少一行数据'); return }
      const map = autoMapHeaders(matrix[0])
      if (map.name === undefined) { setError('缺少必填列：姓名 / Name'); return }
      setPreview(mapRowsForImport(matrix, map))
    }
    const doSubmit = async () => {
      if (!api) return
      setError('')
      const batches = chunkBatches(preview, 100)
      const allResults = []
      let created = 0, updated = 0, skipped = 0, errCnt = 0
      for (let i = 0; i < batches.length; i += 1) {
        setProgress(`第 ${i + 1} 批 / 共 ${batches.length} 批`)
        const res = await api('/clients/contacts/batch', { rows: batches[i] })
        allResults.push(...(res.results || []))
        created += Number(res.created || 0)
        updated += Number(res.updated || 0)
        skipped += Number(res.skipped || 0)
        errCnt += Number(res.error || 0)
      }
      const finalReport = { results: allResults, created, updated, skipped, error: errCnt }
      setReport(finalReport)
      setProgress('')
      onDone?.(finalReport)
    }
    return h('section', { 'data-contact-import-wizard': true },
      h('h3', null, '联系人批量导入（CSV / XLSX）'),
      h('textarea', { placeholder: '粘贴 CSV 内容（支持中文表头、引号换行、前导零文本）', value: csvText, onChange: (e) => setCsvText(e.target.value), style: { width: '100%', minHeight: 80 } }),
      h('div', { style: { display: 'flex', gap: 8, margin: '8px 0' } },
        h('button', { type: 'button', onClick: doPreview }, '预览映射'),
        h('button', { type: 'button', disabled: !preview.length, onClick: doSubmit }, '分批提交（每批 100 行）')),
      progress && h('p', null, progress),
      error && h('p', { role: 'alert' }, error),
      preview.length > 0 && h('p', null, `待导入预览 ${preview.length} 行`),
      report && h('p', { 'data-contact-import-report': true }, `成功新建 ${report.created} · 更新 ${report.updated} · 跳过 ${report.skipped} · 失败 ${report.error}`))
  }
}

export function ContactImportWizard(props = {}) {
  const R = props.React || globalThis.React
  if (!R) throw new Error('React is required to render ContactImportWizard')
  return createContactImportWizard(R)(props)
}

/**
 * P01-W16（A0276 / A0446）：esign PDF 页操作控件映射与批量下载组包纯函数。
 *
 * 来源：esign/apps/esign/src/constant/Utils.js（handleRemoveWidgets/deletePdfPage/reorderPdfPages）
 *      与 PageReorderModal.jsx。
 * 许可：**AGPL-3.0**（见同目录 LICENSE.txt，不得标为 MIT）。
 * 改法：纯函数无 React/Parse 依赖；修正 PageReorderModal 反复开合累积错位问题；错误显式上抛不吞异常。
 */

/** 校验并规范化 1-based 页面排列（无重复、无越界）。 */
export function normalizePageOrder(totalPages, order) {
  const n = Number(totalPages)
  if (!Number.isInteger(n) || n < 1) throw new Error('invalid_total_pages')
  if (!Array.isArray(order) || order.length !== n) {
    throw new Error(`page_order_length_mismatch: expected ${n}`)
  }
  const seen = new Set()
  const normalized = []
  for (const raw of order) {
    const p = Number(raw)
    if (!Number.isInteger(p) || p < 1 || p > n || seen.has(p)) {
      throw new Error(`invalid_page_order_entry: ${raw}`)
    }
    seen.add(p)
    normalized.push(p)
  }
  return normalized
}

/**
 * 按新页序同步重映射所有角色的控件 pageNumber。
 * 例：order = [3, 1, 2] 表示原第 3 页变为新第 1 页，原第 1 页变为新第 2 页，原第 2 页变为新第 3 页。
 */
export function reorderWidgets(signerPos = [], totalPages, order) {
  const perm = normalizePageOrder(totalPages, order)
  const oldToNew = new Map()
  for (let newIdx = 0; newIdx < perm.length; newIdx += 1) {
    oldToNew.set(perm[newIdx], newIdx + 1)
  }
  const mapList = (list = []) => list.map((w) => {
    const nextPage = oldToNew.get(Number(w?.pageNumber))
    return nextPage ? { ...w, pageNumber: nextPage } : { ...w }
  })
  return (Array.isArray(signerPos) ? signerPos : []).map((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) {
      return { ...entry, placeHolder: mapList(entry.placeHolder) }
    }
    const nextPage = oldToNew.get(Number(entry?.pageNumber))
    return nextPage ? { ...entry, pageNumber: nextPage } : { ...entry }
  })
}

/**
 * 删除指定页并移除该页控件、将后续页控件 pageNumber 减 1（保留 esign handleRemoveWidgets 语义）。
 */
export function removeWidgetsForDeletedPage(signerPos = [], pageNumber) {
  const delPage = Number(pageNumber)
  if (!Number.isInteger(delPage) || delPage < 1) throw new Error('invalid_delete_page')
  const filterAndShift = (list = []) => list
    .filter((w) => Number(w?.pageNumber) !== delPage)
    .map((w) => {
      const p = Number(w?.pageNumber)
      return p > delPage ? { ...w, pageNumber: p - 1 } : { ...w }
    })
  return (Array.isArray(signerPos) ? signerPos : []).map((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) {
      return { ...entry, placeHolder: filterAndShift(entry.placeHolder) }
    }
    return entry
  }).filter((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) return true
    return Number(entry?.pageNumber) !== delPage
  }).map((entry) => {
    if (entry && Array.isArray(entry.placeHolder)) return entry
    const p = Number(entry?.pageNumber)
    return p > delPage ? { ...entry, pageNumber: p - 1 } : { ...entry }
  })
}

/**
 * 重入安全的 PageReorderModal 状态机：
 * 每次打开始终从当前已提交的 pageMap 快照初始化，关闭/取消不残留未保存变更，
 * 避免反复开合弹层产生累积错位。
 */
export function computeReorderModalState(committedPageMap = []) {
  const snapshot = [...committedPageMap]
  return {
    initialOrder: [...snapshot],
    workingOrder: [...snapshot],
    move(index, dir) {
      const swap = index + dir
      if (swap < 0 || swap >= this.workingOrder.length) return this.workingOrder
      const next = [...this.workingOrder]
      ;[next[index], next[swap]] = [next[swap], next[index]]
      this.workingOrder = next
      return this.workingOrder
    },
    cancel() {
      this.workingOrder = [...this.initialOrder]
      return [...this.initialOrder]
    },
    commit() {
      const perm = this.workingOrder.map((pageId) => this.initialOrder.indexOf(pageId) + 1)
      return { nextPageMap: [...this.workingOrder], permutation: perm }
    },
  }
}

/** 仅允许未发送草稿（draft）执行页面修改；已发/已签状态必须冻结拒绝。 */
export function assertDraftEditable(status) {
  const s = String(status || 'draft')
  if (s !== 'draft') {
    throw Object.assign(new Error(`请求状态为 ${s}，已冻结，禁止修改页面或控件`), {
      docsStatus: 409,
      code: 'draft_frozen',
    })
  }
}

function safeSegment(raw) {
  const cleaned = String(raw ?? 'document').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  return cleaned.slice(0, 80) || 'document'
}

/**
 * 批量下载 ZIP 组包规划（A0446）：
 * - scope = 'signed' | 'certificates' | 'both'
 * - 每个请求独立目录 `<stableId>_<safeTitle>/`，同名文书永不覆盖
 * - scope='both' 且任一请求缺证书：默认 partial=false 整体失败并返回 code:'certificates_missing'
 */
export function buildBatchZipPlan(requests = [], { scope = 'both', partial = false } = {}) {
  const mode = ['signed', 'certificates', 'both'].includes(scope) ? scope : 'both'
  const entries = []
  const missing = []
  const manifestItems = []

  for (const req of requests) {
    const dir = `${safeSegment(req.id)}_${safeSegment(req.title)}`
    const rec = {
      requestId: req.id,
      documentId: req.document_id ?? req.documentId ?? '',
      revision: req.document_revision ?? req.revision ?? 1,
      title: req.title,
      dir,
      signed: null,
      certificate: null,
      missing: [],
    }
    if (mode === 'signed' || mode === 'both') {
      if (req.signedExists) {
        const arc = `${dir}/${safeSegment(req.title)}_signed.pdf`
        entries.push({ name: arc, sourcePath: req.signed_pdf_path, kind: 'signed', requestId: req.id })
        rec.signed = arc
      } else {
        rec.missing.push('signed_pdf')
        missing.push({ requestId: req.id, title: req.title, missing: 'signed_pdf' })
      }
    }
    if (mode === 'certificates' || mode === 'both') {
      if (req.certExists) {
        const arc = `${dir}/${safeSegment(req.title)}_certificate.pdf`
        entries.push({ name: arc, sourcePath: req.certificate_pdf_path, kind: 'certificate', requestId: req.id })
        rec.certificate = arc
      } else {
        rec.missing.push('certificate_pdf')
        missing.push({ requestId: req.id, title: req.title, missing: 'certificate_pdf' })
      }
    }
    manifestItems.push(rec)
  }

  const hasMissingCert = missing.some((m) => m.missing === 'certificate_pdf')
  if (missing.length > 0 && !partial) {
    return {
      ok: false,
      code: hasMissingCert ? 'certificates_missing' : 'signed_artifacts_missing',
      status: 409,
      scope: mode,
      missing,
      items: manifestItems,
    }
  }
  return {
    ok: true,
    status: missing.length > 0 ? 'PARTIAL' : 'complete',
    scope: mode,
    entries,
    missing,
    manifest: {
      version: 1,
      status: missing.length > 0 ? 'PARTIAL' : 'complete',
      scope: mode,
      partial: Boolean(partial),
      generatedAt: new Date().toISOString(),
      items: manifestItems,
      missing,
    },
  }
}

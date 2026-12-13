import {
  MAX_BINARY_FILE_BYTES, MAX_TEXT_FILE_BYTES, MAX_CASE_FILES, MAX_CASE_TEXT_CHARS,
  MIN_FREE_MEM_BYTES, LOW_MEMORY_RENDER_SCALE_BYTES, OCR_RENDER_SCALES
} from './video/shared/admissionLimits.js'

export function storageScale(freeMemBytes) {
  if (freeMemBytes < MIN_FREE_MEM_BYTES) return null
  return OCR_RENDER_SCALES[freeMemBytes <= LOW_MEMORY_RENDER_SCALE_BYTES ? 1 : 0]
}

export function evaluateImport(file, state = {}) {
  const {size, name = ''} = file
  const text = file.kind === 'text' || /\.(?:txt|md|markdown|json|xml|csv)$/i.test(name)
  const pdf = file.kind === 'pdf' || /\.pdf$/i.test(name)
  const scale = storageScale(state.freeMemBytes)
  const estimate = Math.ceil(size * (text ? 1 : pdf ? 0.1 : 0.5))
  const decision = {name, size, scale, estimate, kind:'admit', parse:true,
    estimateSeconds:Math.ceil(size / (1048576 * (text ? 8 : pdf ? 6 : 4)))}
  if (state.caseFileCount >= MAX_CASE_FILES) return {...decision,kind:'defer',parse:false,
    code:'material_case_limit',notice:'本案已达 5000 份，请整理后分批导入。'}
  if (!text && size > MAX_BINARY_FILE_BYTES && file.archiveOnly !== true) {
    return {...decision,kind:'confirm-archive',parse:false,code:'material_archive_confirm',notice:'超过 500 MiB，需确认仅归档，拆分后再解析。'}
  }
  if (size > MAX_TEXT_FILE_BYTES) return {...decision,kind:'defer',parse:false,
    code:text?'material_text_limit':'material_parse_limit',notice:'仅保留原件。请拆分为 20 MiB 以内再解析。'}
  if (scale === null) return {...decision,kind:'defer',parse:false,code:'material_memory_low',
    notice:'空闲内存不足 512 MiB。释放内存后可重试。'}
  if (state.occupiedTextChars + estimate > MAX_CASE_TEXT_CHARS) {
    decision.notice = '预计超出本案文本额度，保留原件与正文，按实际字数判断能否建索引。'
  } else if (scale < OCR_RENDER_SCALES[0]) decision.notice = '内存较少，降低渲染倍率。'
  return decision
}

export function evaluateBatch(files, quota = {}) {
  let {caseFileCount = 0, occupiedTextChars = 0} = quota
  const items = files.map(file=>{
    const row = evaluateImport(file,{...quota,caseFileCount,occupiedTextChars})
    if (row.code !== 'material_case_limit') {
      caseFileCount++
      if (row.parse) occupiedTextChars += row.estimate
    }
    return {...row,caseFileCount,occupiedTextChars}
  })
  return {items,caseFileCount,occupiedTextChars,estimateSeconds:items.reduce((s,r)=>s+(r.parse?r.estimateSeconds:0),0)}
}

export function storageNotice(row) {
  if (row.overTextQuota) return '文字超出本案索引额度，正文仍保留，未建索引。'
  if (row.status === 'truncated') return row.pageLimited ? '页数超限，未读到末页。' : '文字截断，未读到文末。'
  if (row.status === 'needs_ocr') return '存在未识别页面，请核对原件。'
  if (row.status === 'not_read') return '未读到可用正文。'
}

export function evaluateScanFile(file, state = {}) {
  const admission = evaluateImport(file,state)
  const pageLimited = file.pageCount > 500 || file.pageTruncated === true
  const overTextQuota = (state.occupiedTextChars ?? 0) + (file.chars ?? 0) > MAX_CASE_TEXT_CHARS
  const status = !admission.parse ? 'not_read' : file.needs_ocr ? 'needs_ocr'
    : pageLimited || file.truncated || file.chars > 5_000_000 ? 'truncated'
    : !file.chars || file.quality?.status === 'no_readable_text' ? 'not_read' : 'read'
  const row = {status, pageLimited, overTextQuota, indexAllowed:status === 'read' && !overTextQuota}
  return {...row, notice:storageNotice(row)}
}

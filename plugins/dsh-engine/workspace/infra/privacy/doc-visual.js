/** Visual PDF redaction preview & irreversible burn helpers for doc-reviews.js. */
import { basename, join } from 'node:path'
import { copyFileSync, constants, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { assertOwnedExact } from './helpers.js'

async function visualEngine(root, fail) {
  try {
    const entry = pathToFileURL(realpathSync(join(root, 'packages/engine/dist/index.js'))).href
    const engine = await import(entry)
    if (typeof engine.renderVisualPage !== 'function' || typeof engine.rebuildVisualPdf !== 'function') throw new Error('visual export missing')
    return engine
  } catch { fail('privacy_visual_dependency_unavailable', 503) }
}

export function validateVisualBoxes(input, fail) {
  if (!Array.isArray(input)) fail('privacy_visual_box_invalid')
  return input.map(row => {
    if (!row || typeof row !== 'object') fail('privacy_visual_box_invalid')
    const page = Number(row.page), x = Number(row.x), y = Number(row.y), w = Number(row.w), h = Number(row.h)
    if (!Number.isSafeInteger(page) || page < 1 || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0) fail('privacy_visual_box_invalid')
    return { page, x, y, w, h }
  })
}

export async function startVisual(ctx, { id, input, bytes, submittedBy, visualBoxes }) {
  const { fail, resolveDocRuntime, snapshot } = ctx
  const c = resolveDocRuntime(ctx)
  const work = join(c.vault, 'gateway', 'juscite-document-review', id)
  const task = {
    id, submittedBy, sourceName: basename(input.fileName.replaceAll('\\', '/')), phase: 'previewing',
    visual: true, visualBoxes, visualConfirmed: false, visualPreview: null, sourceBase64: bytes.toString('base64'),
    outputExtension: '.pdf', textReview: false, work, runtime: c, views: [], restores: new Set(),
    ruleLineage: undefined, output: join(work, 'sanitized.pdf'), exited: false, exitCode: null, cancelled: false,
    url: '', reason: '', pendingLine: '', closed: Promise.resolve(),
  }
  const engine = await visualEngine(c.root, fail), scale = 2, byPage = new Map()
  for (const box of visualBoxes) { if (!byPage.has(box.page)) byPage.set(box.page, []); byPage.get(box.page).push(box) }
  const pages = []
  for (const pageNumber of [...byPage.keys()].sort((a, b) => a - b)) {
    let rendered
    try { rendered = await engine.renderVisualPage({ pdfBase64: task.sourceBase64, page: pageNumber - 1, scale }) }
    catch { fail('privacy_visual_preview_failed', 503) }
    const width = Number(rendered?.width), height = Number(rendered?.height)
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || typeof rendered.pngBase64 !== 'string') fail('privacy_visual_preview_failed', 503)
    const boxes = byPage.get(pageNumber).map(box => {
      const px = { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale }
      if (px.x < 0 || px.y < 0 || px.x + px.w > width || px.y + px.h > height) fail('privacy_visual_box_out_of_range')
      return px
    })
    pages.push({ page: pageNumber, width, height, pngBase64: rendered.pngBase64, boxes })
  }
  task.visualPreview = { scale, coordinateSpace: 'preview_pixels_top_left', sourceUnit: 'pdf_points_top_left', pages }
  task.phase = 'review'; ctx.jobs.set(id, task); ctx.active.delete(id)
  return snapshot(task)
}

async function resolveVisualPoints(task, engine, scale, options, fail) {
  const previewPages = new Map(task.visualPreview.pages.map(p => [Number(p.page), p]))
  const boxes = options.visualBoxes !== undefined
    ? validateVisualBoxes(options.visualBoxes, fail)
    : task.visualPreview.pages.flatMap(p => (p.boxes || []).map(b => ({ page: Number(p.page), x: Number(b.x), y: Number(b.y), w: Number(b.w), h: Number(b.h) })))
  if (!boxes.length) fail('privacy_visual_box_invalid')
  const points = []
  for (const box of boxes) {
    let page = previewPages.get(box.page)
    if (!page) {
      let rendered
      try { rendered = await engine.renderVisualPage({ pdfBase64: task.sourceBase64, page: box.page - 1, scale }) }
      catch { fail('privacy_visual_preview_failed', 503) }
      page = { page: box.page, width: Number(rendered.width), height: Number(rendered.height) }
      if (!Number.isSafeInteger(page.width) || !Number.isSafeInteger(page.height) || page.width <= 0 || page.height <= 0) fail('privacy_visual_preview_failed', 503)
      previewPages.set(box.page, page)
    }
    if (box.x + box.w > page.width || box.y + box.h > page.height) fail('privacy_visual_box_out_of_range')
    points.push({ page: box.page - 1, x: box.x / scale, y: page.height / scale - (box.y + box.h) / scale, w: box.w / scale, h: box.h / scale })
  }
  return { boxes, points }
}

export async function confirmVisual(ctx, task, options = {}) {
  const { fail, reserveSlot, snapshot } = ctx
  const owned = path => assertOwnedExact(path, fail)
  if (task.cancelled) fail('privacy_document_cancelled', 409)
  if (task.visualConfirmed) return snapshot(task)
  if (!task.visual || !task.visualPreview || typeof task.sourceBase64 !== 'string' || !task.sourceBase64) fail('privacy_visual_preview_unavailable', 409)
  const engine = await visualEngine(task.runtime.root, fail), scale = Number(task.visualPreview.scale) || 2
  const { boxes, points } = await resolveVisualPoints(task, engine, scale, options, fail)
  const slot = task.id + ':burn'
  reserveSlot(ctx, slot, task.submittedBy)
  try {
    let burned
    try { burned = await engine.rebuildVisualPdf({ pdfBase64: task.sourceBase64, boxes: points, scale }) }
    catch { task.visualFailed = true; task.reason = 'privacy_visual_burn_failed'; fail('privacy_visual_burn_failed', 503) }
    const output = typeof burned?.pdfBase64 === 'string' && burned.pdfBase64.length ? Buffer.from(burned.pdfBase64, 'base64') : null
    if (!output || output.length < 5 || output.subarray(0, 4).toString('ascii') !== '%PDF') {
      task.visualFailed = true; task.reason = 'privacy_visual_burn_failed'; fail('privacy_visual_burn_failed', 503)
    }
    mkdirSync(task.work, { recursive: true, mode: 0o700 }); owned(task.work)
    writeFileSync(task.output, output, { mode: 0o600 }); owned(task.output)
    const pinned = join(task.work, 'delivered.pdf')
    copyFileSync(task.output, pinned, constants.COPYFILE_EXCL)
    Object.assign(task, {
      output: pinned, outputPinned: true, exitCode: 0, exited: true, visualConfirmed: true, visualBoxesApplied: boxes,
      burnedPages: Number.isSafeInteger(Number(burned.pages)) ? Number(burned.pages) : null, sourceBase64: '', phase: 'done',
    })
    return snapshot(task)
  } finally { ctx.active.delete(slot); ctx.active.delete(task.id) }
}

const __vite__mapDeps = (
  i,
  m = __vite__mapDeps,
  d = m.f || (m.f = ['./node.browser-U-KyT5AW.js', './error-D9MtuG9s.js'])
) => i.map((i) => d[i])
import {
  A as e,
  C as t,
  D as n,
  E as r,
  O as i,
  S as a,
  T as o,
  _ as s,
  a as c,
  b as l,
  c as u,
  d,
  f,
  g as p,
  h as m,
  i as h,
  k as g,
  l as _,
  m as v,
  n as y,
  o as b,
  p as x,
  r as ee,
  s as te,
  t as S,
  u as C,
  v as ne,
  w as re,
  x as w,
  y as ie
} from './index-D9X-agdr.js'
import {
  a as T,
  c as ae,
  d as oe,
  f as se,
  g as E,
  h as ce,
  i as D,
  l as le,
  m as ue,
  n as O,
  o as de,
  p as fe,
  r as pe,
  s as me,
  t as he,
  u as ge
} from './error-D9MtuG9s.js'
var _e = Object.create,
  ve = Object.defineProperty,
  ye = Object.getOwnPropertyDescriptor,
  be = Object.getOwnPropertyNames,
  xe = Object.getPrototypeOf,
  Se = Object.prototype.hasOwnProperty,
  Ce = (e, t) => () => (t || (e((t = { exports: {} }).exports, t), (e = null)), t.exports),
  we = (e, t, n, r) => {
    if ((t && typeof t == `object`) || typeof t == `function`)
      for (var i = be(t), a = 0, o = i.length, s; a < o; a++)
        ((s = i[a]),
          !Se.call(e, s) &&
            s !== n &&
            ve(e, s, {
              get: ((e) => t[e]).bind(null, s),
              enumerable: !(r = ye(t, s)) || r.enumerable
            }))
    return e
  },
  k = (e, t, n) => (
    (n = e == null ? {} : _e(xe(e))),
    we(t || !e || !e.__esModule ? ve(n, `default`, { value: e, enumerable: !0 }) : n, e)
  ),
  Te = null,
  Ee = null,
  De = null
function Oe(e, t) {
  let n = t?.equals ?? Object.is,
    r = e,
    i = new Set()
  return [
    () => (Te && Ee && (i.add(Te), Ee.add(i)), r),
    (e) => {
      let t = typeof e == `function` ? e(r) : e
      if (!n(r, t))
        if (((r = t), De)) for (let e of i) De.add(e)
        else for (let e of i) e()
    }
  ]
}
function ke(e) {
  let t,
    n = !1,
    r = new Set(),
    i = () => {
      if (n) return
      t?.()
      for (let e of r) e.delete(i)
      r.clear()
      let a = Te,
        o = Ee
      ;((Te = i), (Ee = r))
      try {
        t = e() ?? void 0
      } finally {
        ;((Te = a), (Ee = o))
      }
    }
  return (
    i(),
    () => {
      ;((n = !0), t?.())
      for (let e of r) e.delete(i)
      r.clear()
    }
  )
}
var Ae = `frameEditor`
function je(e) {
  let t = e.editor ?? e.Asc?.editor
  return t && typeof t == `object` ? t : null
}
var Me = class extends Error {
  constructor(e = `OnlyOffice editor is not ready`) {
    ;(super(e), (this.name = `EditorNotReadyError`))
  }
}
function Ne() {
  if (typeof document > `u`) return null
  let e = document.querySelector(`iframe[name="${Ae}"]`),
    t = []
  e && t.push(e)
  for (let n of document.querySelectorAll(`iframe`)) n !== e && t.push(n)
  for (let e of t)
    try {
      let t = e.contentWindow
      if (t && je(t)) return t
    } catch {}
  return null
}
function Pe() {
  let e = Ne()
  return e ? je(e) : null
}
function Fe() {
  let e = Pe()
  if (!e) throw new Me()
  return e
}
function Ie() {
  let e = Ne()
  if (!e || !e.Asc) return null
  let t = je(e)
  return t ? { api: t, Asc: e.Asc } : null
}
function Le() {
  let e = Ie()
  if (!e) throw new Me()
  return e
}
function Re(e) {
  return i(e).replace(/\r\n|\r|\n/g, `<br />`)
}
var ze = {
    name: `insert_text`,
    description: `Insert plain text at the current cursor position in the document. Newlines are preserved as line breaks. Replaces the current selection if any text is selected.`,
    inputSchema: {
      type: `object`,
      properties: {
        text: { type: `string`, description: `The plain text to insert at the cursor.` }
      },
      required: [`text`],
      additionalProperties: !1
    },
    readOnlyHint: !1,
    execute: async ({ text: e }) => {
      if (typeof e != `string`) throw TypeError(`insert_text requires a string "text" parameter`)
      return (Fe().pluginMethod_PasteHtml(Re(e)), { inserted: !0, length: e.length })
    }
  },
  Be = {
    name: `get_selection`,
    description: `Read the current selection in the document. Returns the selection type ("none" when nothing is selected) and the selected plain text.`,
    inputSchema: { type: `object`, properties: {}, additionalProperties: !1 },
    readOnlyHint: !0,
    execute: async () => {
      let e = Fe()
      return {
        type: e.pluginMethod_GetSelectionType(),
        text: e.pluginMethod_GetSelectedText().replace(
          /\r\n/g,
          `
`
        )
      }
    }
  },
  Ve = {
    name: `replace_selection`,
    description: `Replace the currently selected text with new text. Does nothing useful if no text is selected — check get_selection first. In review mode the change is recorded as a tracked revision.`,
    inputSchema: {
      type: `object`,
      properties: { text: { type: `string`, description: `The replacement text.` } },
      required: [`text`],
      additionalProperties: !1
    },
    readOnlyHint: !1,
    execute: async ({ text: e }) => {
      if (typeof e != `string`)
        throw TypeError(`replace_selection requires a string "text" parameter`)
      return (
        Fe().pluginMethod_ReplaceTextSmart(e.split(/\r\n|\r|\n/)),
        { replaced: !0, length: e.length }
      )
    }
  },
  He = {
    name: `set_review_mode`,
    description: `Word documents only. Turn the document's track-changes (review) mode on or off. When on, every edit is recorded as a revision the user can accept or reject. Not available in spreadsheets or presentations.`,
    inputSchema: {
      type: `object`,
      properties: {
        enabled: { type: `boolean`, description: `True to enable review mode, false to disable.` }
      },
      required: [`enabled`],
      additionalProperties: !1
    },
    readOnlyHint: !1,
    execute: async ({ enabled: e }) => {
      if (typeof e != `boolean`)
        throw TypeError(`set_review_mode requires a boolean "enabled" parameter`)
      let t = Fe()
      if (
        typeof t.asc_SetTrackRevisions != `function` ||
        typeof t.asc_IsTrackRevisions != `function`
      )
        throw Error(`set_review_mode is only available in the Word editor`)
      return (t.asc_SetTrackRevisions(e), { enabled: t.asc_IsTrackRevisions() })
    }
  },
  Ue = 8e3,
  We = {
    name: `get_document_text`,
    description: `Read the full plain text of the document. Long documents are truncated (default 8000 characters). Side effect: this clears the current selection and moves the cursor — call it before editing, not mid-edit.`,
    inputSchema: {
      type: `object`,
      properties: {
        maxChars: { type: `number`, description: `Maximum characters to return (default 8000).` }
      },
      additionalProperties: !1
    },
    readOnlyHint: !0,
    execute: async ({ maxChars: e = Ue } = {}) => {
      let t = Fe()
      t.asc_EditSelectAll()
      let n = t.pluginMethod_GetSelectedText().replace(
        /\r\n/g,
        `
`
      )
      t.asc_RemoveSelection?.()
      let r = n.length > e
      return { text: r ? n.slice(0, e) : n, truncated: r }
    }
  },
  Ge = {
    name: `add_comment`,
    description: `Add a comment anchored to the current selection. Select the text to annotate first (see get_selection). Prefer this over editing when you want to suggest a change without altering the document text.`,
    inputSchema: {
      type: `object`,
      properties: {
        text: { type: `string`, description: `The comment text.` },
        author: { type: `string`, description: `Comment author name (default "Agent").` }
      },
      required: [`text`],
      additionalProperties: !1
    },
    readOnlyHint: !1,
    execute: async ({ text: e, author: t = `Agent` }) => {
      if (typeof e != `string`) throw TypeError(`add_comment requires a string "text" parameter`)
      let { api: n, Asc: r } = Le(),
        i = r.asc_CCommentDataWord ?? r.asc_CCommentData
      if (typeof i != `function`) throw Error(`add_comment is not supported in this editor`)
      let a = new i()
      return (a.asc_putText(e), a.asc_putUserName(t), n.asc_addComment(a), { added: !0 })
    }
  },
  Ke = {
    name: `set_cell`,
    description: `Spreadsheet (Excel) only. Write a value to a cell by address (e.g. "B2"). Moves the selection to that cell and sets its value. Use this instead of insert_text when you need to target a specific cell.`,
    inputSchema: {
      type: `object`,
      properties: {
        cell: { type: `string`, description: `Cell address, e.g. "A1".` },
        value: { type: `string`, description: `The value to write.` }
      },
      required: [`cell`, `value`],
      additionalProperties: !1
    },
    readOnlyHint: !1,
    execute: async ({ cell: e, value: t }) => {
      if (typeof e != `string` || typeof t != `string`)
        throw TypeError(`set_cell requires string "cell" and "value" parameters`)
      let n = Fe()
      if (typeof n.asc_findCell != `function` || typeof n.pluginMethod_PasteText != `function`)
        throw Error(`set_cell is only available in the spreadsheet (Excel) editor`)
      return (n.asc_findCell(e), n.pluginMethod_PasteText(t), { cell: e, value: t })
    }
  },
  qe = {
    name: `get_cell`,
    description: `Spreadsheet (Excel) only. Read the text of a cell by address (e.g. "B2").`,
    inputSchema: {
      type: `object`,
      properties: { cell: { type: `string`, description: `Cell address, e.g. "A1".` } },
      required: [`cell`],
      additionalProperties: !1
    },
    readOnlyHint: !0,
    execute: async ({ cell: e }) => {
      if (typeof e != `string`) throw TypeError(`get_cell requires a string "cell" parameter`)
      let t = Fe()
      if (typeof t.asc_findCell != `function` || typeof t.asc_getCellInfo != `function`)
        throw Error(`get_cell is only available in the spreadsheet (Excel) editor`)
      return (t.asc_findCell(e), { cell: e, text: t.asc_getCellInfo()?.asc_getText() ?? `` })
    }
  },
  Je = {
    [ze.name]: ze,
    [Be.name]: Be,
    [Ve.name]: Ve,
    [He.name]: He,
    [We.name]: We,
    [Ge.name]: Ge,
    [Ke.name]: Ke,
    [qe.name]: qe
  }
function Ye(e) {
  return Object.values(e).map((e) => ({
    name: e.name,
    description: e.description,
    inputSchema: e.inputSchema
  }))
}
async function Xe(e, t, n = {}) {
  let r = n.tools ?? {},
    i = n.maxIterations ?? 8,
    a = Ye(r),
    o = [...(n.history ?? []), { role: `user`, content: t }],
    s = 0
  for (let t = 0; t < i; t++) {
    if (n.signal?.aborted)
      return { text: ``, messages: o, toolCallCount: s, stoppedOnLimit: !1, aborted: !0 }
    let t = !1,
      i = e.chatStream
        ? await e.chatStream(
            o,
            a,
            (e) => {
              e && ((t = !0), n.onEvent?.({ type: `assistant_delta`, text: e }))
            },
            n.signal
          )
        : await e.chat(o, a, n.signal)
    if (
      (o.push(i.assistant),
      i.text && n.onEvent?.({ type: `assistant`, text: i.text, streamed: t }),
      i.toolCalls.length === 0)
    )
      return { text: i.text, messages: o, toolCallCount: s, stoppedOnLimit: !1, aborted: !1 }
    let c = []
    for (let e of i.toolCalls) {
      ;(s++, n.onEvent?.({ type: `tool_call`, name: e.name, input: e.input }))
      let { content: t, isError: i } = await Ze(r, e.name, e.input)
      ;(n.onEvent?.({ type: `tool_result`, name: e.name, content: t, isError: i }),
        c.push({ type: `tool_result`, toolUseId: e.id, content: t, isError: i }))
    }
    o.push({ role: `user`, content: c })
  }
  return { text: ``, messages: o, toolCallCount: s, stoppedOnLimit: !0, aborted: !1 }
}
async function Ze(e, t, n) {
  let r = e[t]
  if (!r) return { content: `Unknown tool: ${t}`, isError: !0 }
  try {
    let e = await r.execute(n)
    return { content: JSON.stringify(e ?? null), isError: !1 }
  } catch (e) {
    return { content: e instanceof Error ? e.message : String(e), isError: !0 }
  }
}
function A(e, t, n, r, i) {
  if (r === `m`) throw TypeError(`Private method is not writable`)
  if (r === `a` && !i) throw TypeError(`Private accessor was defined without a setter`)
  if (typeof t == `function` ? e !== t || !i : !t.has(e))
    throw TypeError(`Cannot write private member to an object whose class did not declare it`)
  return (r === `a` ? i.call(e, n) : i ? (i.value = n) : t.set(e, n), n)
}
function j(e, t, n, r) {
  if (n === `a` && !r) throw TypeError(`Private accessor was defined without a getter`)
  if (typeof t == `function` ? e !== t || !r : !t.has(e))
    throw TypeError(`Cannot read private member from an object whose class did not declare it`)
  return n === `m` ? r : n === `a` ? r.call(e) : r ? r.value : t.get(e)
}
var Qe = function () {
    let { crypto: e } = globalThis
    if (e?.randomUUID) return ((Qe = e.randomUUID.bind(e)), e.randomUUID())
    let t = new Uint8Array(1),
      n = e ? () => e.getRandomValues(t)[0] : () => (Math.random() * 255) & 255
    return `10000000-1000-4000-8000-100000000000`.replace(/[018]/g, (e) =>
      (e ^ (n() & (15 >> (e / 4)))).toString(16)
    )
  },
  $e = /^[a-z][a-z0-9+.-]*:/i,
  et = (e) => $e.test(e),
  M = (e) => ((M = Array.isArray), M(e)),
  tt = M
function nt(e) {
  return typeof e == `object` ? (e ?? {}) : {}
}
function rt(e) {
  if (!e) return !0
  for (let t in e) return !1
  return !0
}
function it(e, t) {
  return Object.prototype.hasOwnProperty.call(e, t)
}
var at = (e, t) => {
    if (typeof t != `number` || !Number.isInteger(t)) throw new T(`${e} must be an integer`)
    if (t < 0) throw new T(`${e} must be a positive integer`)
    return t
  },
  ot = (e) => {
    try {
      return JSON.parse(e)
    } catch {
      return
    }
  },
  st = (e, t) =>
    new Promise((n) => {
      if (t?.aborted) return n()
      let r = () => {
          ;(clearTimeout(i), n())
        },
        i = setTimeout(() => {
          ;(t?.removeEventListener(`abort`, r), n())
        }, e)
      t?.addEventListener(`abort`, r, { once: !0 })
    }),
  ct = `0.106.0`,
  lt = () => typeof window < `u` && window.document !== void 0 && typeof navigator < `u`
function ut() {
  return typeof Deno < `u` && Deno.build != null
    ? `deno`
    : typeof EdgeRuntime < `u`
      ? `edge`
      : Object.prototype.toString.call(globalThis.process === void 0 ? 0 : globalThis.process) ===
          `[object process]`
        ? `node`
        : `unknown`
}
var dt = () => {
  let e = ut()
  if (e === `deno`)
    return {
      'X-Stainless-Lang': `js`,
      'X-Stainless-Package-Version': ct,
      'X-Stainless-OS': mt(Deno.build.os),
      'X-Stainless-Arch': pt(Deno.build.arch),
      'X-Stainless-Runtime': `deno`,
      'X-Stainless-Runtime-Version':
        typeof Deno.version == `string` ? Deno.version : (Deno.version?.deno ?? `unknown`)
    }
  if (typeof EdgeRuntime < `u`)
    return {
      'X-Stainless-Lang': `js`,
      'X-Stainless-Package-Version': ct,
      'X-Stainless-OS': `Unknown`,
      'X-Stainless-Arch': `other:${EdgeRuntime}`,
      'X-Stainless-Runtime': `edge`,
      'X-Stainless-Runtime-Version': globalThis.process.version
    }
  if (e === `node`)
    return {
      'X-Stainless-Lang': `js`,
      'X-Stainless-Package-Version': ct,
      'X-Stainless-OS': mt(globalThis.process.platform ?? `unknown`),
      'X-Stainless-Arch': pt(globalThis.process.arch ?? `unknown`),
      'X-Stainless-Runtime': `node`,
      'X-Stainless-Runtime-Version': globalThis.process.version ?? `unknown`
    }
  let t = ft()
  return t
    ? {
        'X-Stainless-Lang': `js`,
        'X-Stainless-Package-Version': ct,
        'X-Stainless-OS': `Unknown`,
        'X-Stainless-Arch': `unknown`,
        'X-Stainless-Runtime': `browser:${t.browser}`,
        'X-Stainless-Runtime-Version': t.version
      }
    : {
        'X-Stainless-Lang': `js`,
        'X-Stainless-Package-Version': ct,
        'X-Stainless-OS': `Unknown`,
        'X-Stainless-Arch': `unknown`,
        'X-Stainless-Runtime': `unknown`,
        'X-Stainless-Runtime-Version': `unknown`
      }
}
function ft() {
  if (typeof navigator > `u` || !navigator) return null
  for (let { key: e, pattern: t } of [
    { key: `edge`, pattern: /Edge(?:\W+(\d+)\.(\d+)(?:\.(\d+))?)?/ },
    { key: `ie`, pattern: /MSIE(?:\W+(\d+)\.(\d+)(?:\.(\d+))?)?/ },
    { key: `ie`, pattern: /Trident(?:.*rv\:(\d+)\.(\d+)(?:\.(\d+))?)?/ },
    { key: `chrome`, pattern: /Chrome(?:\W+(\d+)\.(\d+)(?:\.(\d+))?)?/ },
    { key: `firefox`, pattern: /Firefox(?:\W+(\d+)\.(\d+)(?:\.(\d+))?)?/ },
    { key: `safari`, pattern: /(?:Version\W+(\d+)\.(\d+)(?:\.(\d+))?)?(?:\W+Mobile\S*)?\W+Safari/ }
  ]) {
    let n = t.exec(navigator.userAgent)
    if (n) return { browser: e, version: `${n[1] || 0}.${n[2] || 0}.${n[3] || 0}` }
  }
  return null
}
var pt = (e) =>
    e === `x32`
      ? `x32`
      : e === `x86_64` || e === `x64`
        ? `x64`
        : e === `arm`
          ? `arm`
          : e === `aarch64` || e === `arm64`
            ? `arm64`
            : e
              ? `other:${e}`
              : `unknown`,
  mt = (e) => (
    (e = e.toLowerCase()),
    e.includes(`ios`)
      ? `iOS`
      : e === `android`
        ? `Android`
        : e === `darwin`
          ? `MacOS`
          : e === `win32`
            ? `Windows`
            : e === `freebsd`
              ? `FreeBSD`
              : e === `openbsd`
                ? `OpenBSD`
                : e === `linux`
                  ? `Linux`
                  : e
                    ? `Other:${e}`
                    : `Unknown`
  ),
  ht,
  gt = () => (ht ??= dt())
function _t() {
  if (typeof fetch < `u`) return fetch
  throw Error(
    '`fetch` is not defined as a global; Either pass `fetch` to the client, `new Anthropic({ fetch })` or polyfill the global, `globalThis.fetch = fetch`'
  )
}
function vt(...e) {
  let t = globalThis.ReadableStream
  if (t === void 0)
    throw Error(
      '`ReadableStream` is not defined as a global; You will need to polyfill it, `globalThis.ReadableStream = ReadableStream`'
    )
  return new t(...e)
}
function yt(e) {
  let t = Symbol.asyncIterator in e ? e[Symbol.asyncIterator]() : e[Symbol.iterator]()
  return vt({
    start() {},
    async pull(e) {
      let { done: n, value: r } = await t.next()
      n ? e.close() : e.enqueue(r)
    },
    async cancel() {
      await t.return?.()
    }
  })
}
function bt(e) {
  if (e[Symbol.asyncIterator]) return e
  let t = e.getReader()
  return {
    async next() {
      try {
        let e = await t.read()
        return (e?.done && t.releaseLock(), e)
      } catch (e) {
        throw (t.releaseLock(), e)
      }
    },
    async return() {
      let e = t.cancel()
      return (t.releaseLock(), await e, { done: !0, value: void 0 })
    },
    [Symbol.asyncIterator]() {
      return this
    }
  }
}
async function xt(e) {
  if (typeof e != `object` || !e) return
  if (e[Symbol.asyncIterator]) {
    await e[Symbol.asyncIterator]().return?.()
    return
  }
  let t = e.getReader(),
    n = t.cancel()
  ;(t.releaseLock(), await n)
}
var St = ({ headers: e, body: t }) => ({
    bodyHeaders: { 'content-type': `application/json` },
    body: JSON.stringify(t)
  }),
  Ct = `RFC3986`,
  wt = (e) => String(e),
  Tt = { RFC1738: (e) => String(e).replace(/%20/g, `+`), RFC3986: wt },
  Et = (e, t) => (
    (Et = Object.hasOwn ?? Function.prototype.call.bind(Object.prototype.hasOwnProperty)),
    Et(e, t)
  ),
  Dt = (() => {
    let e = []
    for (let t = 0; t < 256; ++t) e.push(`%` + ((t < 16 ? `0` : ``) + t.toString(16)).toUpperCase())
    return e
  })(),
  Ot = 1024,
  kt = (e, t, n, r, i) => {
    if (e.length === 0) return e
    let a = e
    if (
      (typeof e == `symbol`
        ? (a = Symbol.prototype.toString.call(e))
        : typeof e != `string` && (a = String(e)),
      n === `iso-8859-1`)
    )
      return escape(a).replace(/%u[0-9a-f]{4}/gi, function (e) {
        return `%26%23` + parseInt(e.slice(2), 16) + `%3B`
      })
    let o = ``
    for (let e = 0; e < a.length; e += Ot) {
      let t = a.length >= Ot ? a.slice(e, e + Ot) : a,
        n = []
      for (let e = 0; e < t.length; ++e) {
        let r = t.charCodeAt(e)
        if (
          r === 45 ||
          r === 46 ||
          r === 95 ||
          r === 126 ||
          (r >= 48 && r <= 57) ||
          (r >= 65 && r <= 90) ||
          (r >= 97 && r <= 122) ||
          (i === `RFC1738` && (r === 40 || r === 41))
        ) {
          n[n.length] = t.charAt(e)
          continue
        }
        if (r < 128) {
          n[n.length] = Dt[r]
          continue
        }
        if (r < 2048) {
          n[n.length] = Dt[192 | (r >> 6)] + Dt[128 | (r & 63)]
          continue
        }
        if (r < 55296 || r >= 57344) {
          n[n.length] = Dt[224 | (r >> 12)] + Dt[128 | ((r >> 6) & 63)] + Dt[128 | (r & 63)]
          continue
        }
        ;((e += 1),
          (r = 65536 + (((r & 1023) << 10) | (t.charCodeAt(e) & 1023))),
          (n[n.length] =
            Dt[240 | (r >> 18)] +
            Dt[128 | ((r >> 12) & 63)] +
            Dt[128 | ((r >> 6) & 63)] +
            Dt[128 | (r & 63)]))
      }
      o += n.join(``)
    }
    return o
  }
function At(e) {
  return !e || typeof e != `object`
    ? !1
    : !!(e.constructor && e.constructor.isBuffer && e.constructor.isBuffer(e))
}
function jt(e, t) {
  if (M(e)) {
    let n = []
    for (let r = 0; r < e.length; r += 1) n.push(t(e[r]))
    return n
  }
  return t(e)
}
var Mt = {
    brackets(e) {
      return String(e) + `[]`
    },
    comma: `comma`,
    indices(e, t) {
      return String(e) + `[` + t + `]`
    },
    repeat(e) {
      return String(e)
    }
  },
  Nt = function (e, t) {
    Array.prototype.push.apply(e, M(t) ? t : [t])
  },
  Pt,
  N = {
    addQueryPrefix: !1,
    allowDots: !1,
    allowEmptyArrays: !1,
    arrayFormat: `indices`,
    charset: `utf-8`,
    charsetSentinel: !1,
    delimiter: `&`,
    encode: !0,
    encodeDotInKeys: !1,
    encoder: kt,
    encodeValuesOnly: !1,
    format: Ct,
    formatter: wt,
    indices: !1,
    serializeDate(e) {
      return (Pt ??= Function.prototype.call.bind(Date.prototype.toISOString))(e)
    },
    skipNulls: !1,
    strictNullHandling: !1
  }
function Ft(e) {
  return (
    typeof e == `string` ||
    typeof e == `number` ||
    typeof e == `boolean` ||
    typeof e == `symbol` ||
    typeof e == `bigint`
  )
}
var It = {}
function Lt(e, t, n, r, i, a, o, s, c, l, u, d, f, p, m, h, g, _) {
  let v = e,
    y = _,
    b = 0,
    x = !1
  for (; (y = y.get(It)) !== void 0 && !x;) {
    let t = y.get(e)
    if (((b += 1), t !== void 0)) {
      if (t === b) throw RangeError(`Cyclic object value`)
      x = !0
    }
    y.get(It) === void 0 && (b = 0)
  }
  if (
    (typeof l == `function`
      ? (v = l(t, v))
      : v instanceof Date
        ? (v = f?.(v))
        : n === `comma` &&
          M(v) &&
          (v = jt(v, function (e) {
            return e instanceof Date ? f?.(e) : e
          })),
    v === null)
  ) {
    if (a) return c && !h ? c(t, N.encoder, g, `key`, p) : t
    v = ``
  }
  if (Ft(v) || At(v)) {
    if (c) {
      let e = h ? t : c(t, N.encoder, g, `key`, p)
      return [m?.(e) + `=` + m?.(c(v, N.encoder, g, `value`, p))]
    }
    return [m?.(t) + `=` + m?.(String(v))]
  }
  let ee = []
  if (v === void 0) return ee
  let te
  if (n === `comma` && M(v))
    (h && c && (v = jt(v, c)), (te = [{ value: v.length > 0 ? v.join(`,`) || null : void 0 }]))
  else if (M(l)) te = l
  else {
    let e = Object.keys(v)
    te = u ? e.sort(u) : e
  }
  let S = s ? String(t).replace(/\./g, `%2E`) : String(t),
    C = r && M(v) && v.length === 1 ? S + `[]` : S
  if (i && M(v) && v.length === 0) return C + `[]`
  for (let t = 0; t < te.length; ++t) {
    let y = te[t],
      x = typeof y == `object` && y.value !== void 0 ? y.value : v[y]
    if (o && x === null) continue
    let S = d && s ? y.replace(/\./g, `%2E`) : y,
      ne = M(v) ? (typeof n == `function` ? n(C, S) : C) : C + (d ? `.` + S : `[` + S + `]`)
    _.set(e, b)
    let re = new WeakMap()
    ;(re.set(It, _),
      Nt(
        ee,
        Lt(
          x,
          ne,
          n,
          r,
          i,
          a,
          o,
          s,
          n === `comma` && h && M(v) ? null : c,
          l,
          u,
          d,
          f,
          p,
          m,
          h,
          g,
          re
        )
      ))
  }
  return ee
}
function Rt(e = N) {
  if (e.allowEmptyArrays !== void 0 && typeof e.allowEmptyArrays != `boolean`)
    throw TypeError('`allowEmptyArrays` option can only be `true` or `false`, when provided')
  if (e.encodeDotInKeys !== void 0 && typeof e.encodeDotInKeys != `boolean`)
    throw TypeError('`encodeDotInKeys` option can only be `true` or `false`, when provided')
  if (e.encoder !== null && e.encoder !== void 0 && typeof e.encoder != `function`)
    throw TypeError(`Encoder has to be a function.`)
  let t = e.charset || N.charset
  if (e.charset !== void 0 && e.charset !== `utf-8` && e.charset !== `iso-8859-1`)
    throw TypeError(`The charset option must be either utf-8, iso-8859-1, or undefined`)
  let n = Ct
  if (e.format !== void 0) {
    if (!Et(Tt, e.format)) throw TypeError(`Unknown format option provided.`)
    n = e.format
  }
  let r = Tt[n],
    i = N.filter
  ;(typeof e.filter == `function` || M(e.filter)) && (i = e.filter)
  let a
  if (
    ((a =
      e.arrayFormat && e.arrayFormat in Mt
        ? e.arrayFormat
        : `indices` in e
          ? e.indices
            ? `indices`
            : `repeat`
          : N.arrayFormat),
    `commaRoundTrip` in e && typeof e.commaRoundTrip != `boolean`)
  )
    throw TypeError('`commaRoundTrip` must be a boolean, or absent')
  let o = e.allowDots === void 0 ? (e.encodeDotInKeys ? !0 : N.allowDots) : !!e.allowDots
  return {
    addQueryPrefix: typeof e.addQueryPrefix == `boolean` ? e.addQueryPrefix : N.addQueryPrefix,
    allowDots: o,
    allowEmptyArrays:
      typeof e.allowEmptyArrays == `boolean` ? !!e.allowEmptyArrays : N.allowEmptyArrays,
    arrayFormat: a,
    charset: t,
    charsetSentinel: typeof e.charsetSentinel == `boolean` ? e.charsetSentinel : N.charsetSentinel,
    commaRoundTrip: !!e.commaRoundTrip,
    delimiter: e.delimiter === void 0 ? N.delimiter : e.delimiter,
    encode: typeof e.encode == `boolean` ? e.encode : N.encode,
    encodeDotInKeys: typeof e.encodeDotInKeys == `boolean` ? e.encodeDotInKeys : N.encodeDotInKeys,
    encoder: typeof e.encoder == `function` ? e.encoder : N.encoder,
    encodeValuesOnly:
      typeof e.encodeValuesOnly == `boolean` ? e.encodeValuesOnly : N.encodeValuesOnly,
    filter: i,
    format: n,
    formatter: r,
    serializeDate: typeof e.serializeDate == `function` ? e.serializeDate : N.serializeDate,
    skipNulls: typeof e.skipNulls == `boolean` ? e.skipNulls : N.skipNulls,
    sort: typeof e.sort == `function` ? e.sort : null,
    strictNullHandling:
      typeof e.strictNullHandling == `boolean` ? e.strictNullHandling : N.strictNullHandling
  }
}
function zt(e, t = {}) {
  let n = e,
    r = Rt(t),
    i,
    a
  typeof r.filter == `function`
    ? ((a = r.filter), (n = a(``, n)))
    : M(r.filter) && ((a = r.filter), (i = a))
  let o = []
  if (typeof n != `object` || !n) return ``
  let s = Mt[r.arrayFormat],
    c = s === `comma` && r.commaRoundTrip
  ;((i ||= Object.keys(n)), r.sort && i.sort(r.sort))
  let l = new WeakMap()
  for (let e = 0; e < i.length; ++e) {
    let t = i[e]
    ;(r.skipNulls && n[t] === null) ||
      Nt(
        o,
        Lt(
          n[t],
          t,
          s,
          c,
          r.allowEmptyArrays,
          r.strictNullHandling,
          r.skipNulls,
          r.encodeDotInKeys,
          r.encode ? r.encoder : null,
          r.filter,
          r.sort,
          r.allowDots,
          r.serializeDate,
          r.format,
          r.formatter,
          r.encodeValuesOnly,
          r.charset,
          l
        )
      )
  }
  let u = o.join(r.delimiter),
    d = r.addQueryPrefix === !0 ? `?` : ``
  return (
    r.charsetSentinel &&
      (r.charset === `iso-8859-1` ? (d += `utf8=%26%2310003%3B&`) : (d += `utf8=%E2%9C%93&`)),
    u.length > 0 ? d + u : ``
  )
}
function Bt(e) {
  return zt(e, { arrayFormat: `brackets` })
}
var Vt = `urn:ietf:params:oauth:grant-type:jwt-bearer`,
  Ht = `refresh_token`,
  Ut = `/v1/oauth/token`,
  Wt = `oauth-2025-04-20`,
  Gt = `oidc-federation-2026-04-01`,
  Kt = 1 << 20
function qt(e) {
  if (!e) return
  let t
  try {
    t = new URL(e)
  } catch (t) {
    throw new F(`Invalid token endpoint base URL "${e}": ${t}`)
  }
  if (t.protocol === `https:`) return
  let n = t.hostname.toLowerCase().replace(/^\[|\]$/g, ``)
  if (!(t.protocol === `http:` && (n === `localhost` || n === `127.0.0.1` || n === `::1`)))
    throw new F(`Refusing to send credential over non-https token endpoint "${e}"`)
}
async function Jt(e, t) {
  let n = await $t(e),
    r
  try {
    r = JSON.parse(n)
  } catch {
    throw new F(`Token endpoint returned non-JSON response (status ${e.status})`, e.status, P(n), t)
  }
  if (!r.access_token)
    throw new F(
      `Token endpoint response missing access_token: ${JSON.stringify(P(r))}`,
      e.status,
      P(r),
      t
    )
  if (r.token_type && r.token_type.toLowerCase() !== `bearer`)
    throw new F(
      `Token endpoint response: unsupported token_type "${r.token_type}" (want Bearer)`,
      e.status,
      P(r),
      t
    )
  return r
}
var Yt = 2e3,
  Xt = new Set([`error`, `error_description`, `error_uri`])
function P(e) {
  if (e == null) return e
  if (typeof e == `string`) {
    let t
    try {
      t = JSON.parse(e)
    } catch {
      return e.length <= Yt ? e : e.slice(0, Yt) + `... <${e.length - Yt} more chars>`
    }
    return JSON.stringify(P(t))
  }
  if (typeof e == `object` && !Array.isArray(e)) {
    let t = {}
    for (let [n, r] of Object.entries(e)) Xt.has(n) && (t[n] = r)
    return t
  }
  return null
}
async function Zt(e, t = (e) => console.warn(`anthropic-sdk: ${e}`)) {
  if (typeof process > `u` || process.platform === `win32`) return
  let n = await S(
      () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
      [],
      import.meta.url
    ),
    r = e,
    i
  try {
    ;((r = await n.promises.realpath(e)), (i = await n.promises.stat(r)))
  } catch {
    return
  }
  let a = i.mode & 511
  if (a & 18)
    throw new F(
      `Credentials file at ${r} is group/world-writable (mode 0o${a.toString(8)}); this allows other local users to plant tokens. Run \`chmod 600 ${r}\`.`
    )
  if (a & 36)
    throw new F(
      `Credentials file at ${r} is group/world-readable (mode 0o${a.toString(8)}); run \`chmod 600 ${r}\` before retrying.`
    )
  typeof process.getuid == `function` &&
    i.uid !== process.getuid() &&
    t(
      `credentials file at ${r} is owned by uid ${i.uid} (current process uid ${process.getuid()}); verify this is intentional.`
    )
}
async function Qt(e, t) {
  let n = await S(
      () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
      [],
      import.meta.url
    ),
    r = (
      await S(
        () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
        [],
        import.meta.url
      )
    ).dirname(e)
  await n.promises.mkdir(r, { recursive: !0, mode: 448 })
  let i = `${e}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    let r = await n.promises.open(i, `w`, 384)
    try {
      ;(await r.writeFile(JSON.stringify(t, null, 2)), await r.sync())
    } finally {
      await r.close()
    }
    await n.promises.rename(i, e)
  } catch (e) {
    throw (await n.promises.unlink(i).catch(() => {}), e)
  }
  try {
    let e = await n.promises.open(r, `r`)
    try {
      await e.sync()
    } finally {
      await e.close()
    }
  } catch {}
}
async function $t(e) {
  if (!e.body) return ``
  let t = e.body.getReader(),
    n = [],
    r = 0
  for (;;) {
    let { done: e, value: i } = await t.read()
    if (e) break
    if (r + i.length > Kt) {
      let e = Kt - r
      ;(e > 0 && n.push(i.subarray(0, e)), await t.cancel())
      break
    }
    ;(n.push(i), (r += i.length))
  }
  let i
  if (n.length === 1) i = n[0]
  else {
    i = new Uint8Array(n.reduce((e, t) => e + t.length, 0))
    let e = 0
    for (let t of n) (i.set(t, e), (e += t.length))
  }
  return new TextDecoder(`utf-8`).decode(i)
}
var F = class extends T {
  constructor(e, t = null, n = null, r = null) {
    ;(super(e), (this.statusCode = t), (this.body = n), (this.requestId = r))
  }
}
function en() {
  return Math.floor(Date.now() / 1e3)
}
var tn = class {
    constructor(e, t) {
      ;((this.cached = null),
        (this.pendingRefresh = null),
        (this.nextForce = !1),
        (this.lastAdvisoryError = 0),
        (this.provider = e),
        (this.onAdvisoryRefreshError = t))
    }
    async getToken() {
      let e = this.nextForce
      this.nextForce = !1
      let t = this.cached
      if (e || t == null) return (await this.refresh(e)).token
      if (t.expiresAt == null) return t.token
      let n = t.expiresAt - en()
      return n > 120
        ? t.token
        : n > 30
          ? (this.backgroundRefresh(), t.token)
          : (await this.refresh()).token
    }
    invalidate() {
      ;((this.cached = null), (this.nextForce = !0))
    }
    refresh(e = !1) {
      return this.pendingRefresh && !e ? this.pendingRefresh : this.doRefresh(e)
    }
    backgroundRefresh() {
      this.pendingRefresh ||
        en() - this.lastAdvisoryError < 5 ||
        this.doRefresh().catch((e) => {
          ;((this.lastAdvisoryError = en()), this.onAdvisoryRefreshError?.(e))
        })
    }
    doRefresh(e = !1) {
      return (
        (this.pendingRefresh = this.provider(e ? { forceRefresh: !0 } : void 0).then(
          (e) => ((this.cached = e), (this.pendingRefresh = null), e),
          (e) => {
            throw ((this.pendingRefresh = null), e)
          }
        )),
        this.pendingRefresh
      )
    }
  },
  I = (e) => {
    if (globalThis.process !== void 0) return {}[e]?.trim() || void 0
    if (globalThis.Deno !== void 0) return globalThis.Deno.env?.get?.(e)?.trim() || void 0
  }
function nn(e) {
  let t = 0
  for (let n of e) t += n.length
  let n = new Uint8Array(t),
    r = 0
  for (let t of e) (n.set(t, r), (r += t.length))
  return n
}
var rn
function an(e) {
  let t
  return (rn ??= ((t = new globalThis.TextEncoder()), t.encode.bind(t)))(e)
}
var on
function sn(e) {
  let t
  return (on ??= ((t = new globalThis.TextDecoder()), t.decode.bind(t)))(e)
}
var cn = `warn`,
  ln = { off: 0, error: 200, warn: 300, info: 400, debug: 500 },
  un = (e, t, n) => {
    if (e) {
      if (it(ln, e)) return e
      n.warn(
        `${t} was set to ${JSON.stringify(e)}, expected one of ${JSON.stringify(Object.keys(ln))}`
      )
    }
  }
function dn() {}
function fn(e, t, n) {
  return !t || ln[e] > ln[n] ? dn : t[e].bind(t)
}
var pn = { error: dn, warn: dn, info: dn, debug: dn },
  mn = new WeakMap()
function hn(e, t) {
  let n = mn.get(e)
  if (n && n[0] === t) return n[1]
  let r = {
    error: fn(`error`, e, t),
    warn: fn(`warn`, e, t),
    info: fn(`info`, e, t),
    debug: fn(`debug`, e, t)
  }
  return (mn.set(e, [t, r]), r)
}
function L(e) {
  let t = e.logger,
    n = e.logLevel ?? `off`
  return t ? hn(t, n) : pn
}
var gn, _n
function vn() {
  let e = I(`ANTHROPIC_LOG`)
  return (
    (!_n || e !== gn) &&
      ((gn = e),
      (_n = hn(console, un(e, `process.env['ANTHROPIC_LOG']`, hn(console, `warn`)) ?? `warn`))),
    _n
  )
}
var yn = (e) => (
    e.options && ((e.options = { ...e.options }), delete e.options.headers),
    (e.headers &&= Object.fromEntries(
      (e.headers instanceof Headers ? [...e.headers] : Object.entries(e.headers)).map(([e, t]) => [
        e,
        e.toLowerCase() === `authorization` ||
        e.toLowerCase() === `api-key` ||
        e.toLowerCase() === `x-api-key` ||
        e.toLowerCase() === `cookie` ||
        e.toLowerCase() === `set-cookie`
          ? `***`
          : t
      ])
    )),
    `retryOfRequestLogID` in e &&
      (e.retryOfRequestLogID && (e.retryOf = e.retryOfRequestLogID), delete e.retryOfRequestLogID),
    e
  ),
  bn = /^[A-Za-z0-9_.-]+$/
function xn(e) {
  if (!e) throw Error(`profile name is empty`)
  if (e === `.` || e === `..`) throw Error(`profile name "${e}" is not allowed`)
  if (e.includes(`/`) || e.includes(`\\`))
    throw Error(`profile name "${e}" must not contain path separators`)
  if (!bn.test(e))
    throw Error(
      `profile name "${e}" contains disallowed characters (allowed: letters, digits, '_', '.', '-')`
    )
}
var Sn = async (e) => {
    var t, n
    let r = await wn()
    if (r === null) return null
    let i = e ?? (await En())
    if (i === null) return null
    xn(i)
    let a = await S(
        () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
        [],
        import.meta.url
      ),
      o = (
        await S(
          () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
          [],
          import.meta.url
        )
      ).join(r, `configs`, `${i}.json`),
      s
    try {
      s = await a.promises.readFile(o, `utf-8`)
    } catch (e) {
      if (e?.code !== `ENOENT`) throw Error(`failed to read config file ${o}: ${e}`)
      s = null
    }
    if (s === null) {
      let e = I(`ANTHROPIC_ORGANIZATION_ID`),
        t = I(`ANTHROPIC_IDENTITY_TOKEN_FILE`),
        n = I(`ANTHROPIC_FEDERATION_RULE_ID`)
      return n && e
        ? {
            fromFile: !1,
            config: {
              organization_id: e,
              workspace_id: I(`ANTHROPIC_WORKSPACE_ID`),
              base_url: I(`ANTHROPIC_BASE_URL`),
              authentication: {
                type: `oidc_federation`,
                federation_rule_id: n,
                service_account_id: I(`ANTHROPIC_SERVICE_ACCOUNT_ID`),
                identity_token: t ? { source: `file`, path: t } : void 0,
                scope: I(`ANTHROPIC_SCOPE`)
              }
            }
          }
        : null
    }
    let c
    try {
      c = JSON.parse(s)
    } catch (e) {
      throw Error(`failed to parse config file ${o}: ${e}`)
    }
    if (!c.authentication) throw Error(`config file ${o} is missing "authentication"`)
    let l = c.authentication.type
    if (l !== `oidc_federation` && l !== `user_oauth`)
      throw Error(`authentication.type "${l}" is not a known authentication type`)
    if (
      ((c.organization_id ??= I(`ANTHROPIC_ORGANIZATION_ID`)),
      (c.workspace_id ??= I(`ANTHROPIC_WORKSPACE_ID`)),
      (c.base_url ??= I(`ANTHROPIC_BASE_URL`)),
      (t = c.authentication).scope ?? (t.scope = I(`ANTHROPIC_SCOPE`)),
      c.authentication.type === `oidc_federation`)
    ) {
      if (!c.authentication.identity_token) {
        let e = I(`ANTHROPIC_IDENTITY_TOKEN_FILE`)
        e && (c.authentication.identity_token = { source: `file`, path: e })
      }
      ;(c.authentication.federation_rule_id ||
        (c.authentication.federation_rule_id = I(`ANTHROPIC_FEDERATION_RULE_ID`) ?? ``),
        (n = c.authentication).service_account_id ??
          (n.service_account_id = I(`ANTHROPIC_SERVICE_ACCOUNT_ID`)))
    }
    return { config: c, fromFile: !0 }
  },
  Cn = async (e, t) => {
    if (e?.authentication.credentials_path) return e.authentication.credentials_path
    let n = await wn()
    if (!n) return null
    let r = t ?? (await En())
    return r
      ? (xn(r),
        (
          await S(
            () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
            [],
            import.meta.url
          )
        ).join(n, `credentials`, `${r}.json`))
      : null
  },
  wn = async () => {
    if (!Tn()) return null
    let e = await S(
        () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
        [],
        import.meta.url
      ),
      t = I(`ANTHROPIC_CONFIG_DIR`)
    if (t) return t
    if (gt()[`X-Stainless-OS`] === `Windows`) {
      let t = I(`APPDATA`)
      if (t) return e.join(t, `Anthropic`)
      let n = I(`USERPROFILE`)
      return n ? e.join(n, `AppData`, `Roaming`, `Anthropic`) : null
    }
    let n = I(`XDG_CONFIG_HOME`)
    if (n) return e.join(n, `anthropic`)
    let r = I(`HOME`)
    return r ? e.join(r, `.config`, `anthropic`) : null
  },
  Tn = () => {
    let e = gt()[`X-Stainless-Runtime`]
    return e === `node` || e === `deno`
  },
  En = async () => {
    let e = await wn()
    if (!e) return null
    let t = I(`ANTHROPIC_PROFILE`)
    if (t) return t
    let n = await S(
        () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
        [],
        import.meta.url
      ),
      r = (
        await S(
          () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
          [],
          import.meta.url
        )
      ).join(e, `active_config`)
    try {
      return (await n.promises.readFile(r, `utf-8`)).trim() || `default`
    } catch (e) {
      if (e?.code !== `ENOENT`) throw Error(`failed to read ${r}: ${e}`)
      return `default`
    }
  }
function Dn(e) {
  if (!e) throw new T(`Identity token file path is empty`)
  return async () => {
    let t = await S(
        () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
        [],
        import.meta.url
      ),
      n
    try {
      n = await t.promises.readFile(e, `utf-8`)
    } catch (t) {
      throw new T(`Failed to read identity token file at ${e}: ${t}`)
    }
    let r = n.trim()
    if (!r) throw new T(`Identity token file at ${e} is empty`)
    return r
  }
}
function On(e) {
  if (!e) throw new T(`Identity token value is empty`)
  return () => e
}
function kn(e) {
  return async () => {
    qt(e.baseURL)
    let t = await e.identityTokenProvider()
    if (t.length > 16 * 1024)
      throw new F(
        `Identity token is ${Math.ceil(t.length / 1024)} KiB, exceeds the 16 KiB assertion limit`
      )
    let n = {
      grant_type: Vt,
      assertion: t,
      federation_rule_id: e.federationRuleId,
      organization_id: e.organizationId
    }
    ;(e.serviceAccountId && (n.service_account_id = e.serviceAccountId),
      e.workspaceId && (n.workspace_id = e.workspaceId))
    let r = `${e.baseURL}${Ut}`,
      i
    try {
      i = await e.fetch(r, {
        method: `POST`,
        headers: {
          'Content-Type': `application/json`,
          'anthropic-beta': `${Wt},${Gt}`,
          'User-Agent': e.userAgent || `anthropic-sdk-typescript/0.106.0 oidcFederationProvider`
        },
        body: JSON.stringify(n)
      })
    } catch (e) {
      throw new F(`Failed to reach token endpoint ${r}: ${e}`)
    }
    let a = i.headers.get(`Request-Id`)
    if (!i.ok) {
      let t = P(await i.text().catch(() => ``)),
        n = ``
      throw (
        i.status === 401 &&
          (n = ` Ensure your federation rule matches your identity token. ${e.workspaceId ? `` : "If your federation rule is scoped to multiple workspaces, set the ANTHROPIC_WORKSPACE_ID environment variable, the 'workspace_id' config key, or the `workspaceId` option. "}View your authentication events in the Workload identity page of Claude Console for more details.`),
        new F(
          `Token exchange failed with status ${i.status}${a ? ` (request-id ${a})` : ``}: ${t}${n}`,
          i.status,
          t,
          a
        )
      )
    }
    let o = await Jt(i, a),
      s = Number(o.expires_in)
    if (!Number.isFinite(s))
      throw new F(
        `Token endpoint response missing required fields: ${JSON.stringify(P(o))}`,
        i.status,
        P(o),
        a
      )
    return { token: o.access_token, expiresAt: en() + s }
  }
}
function An(e) {
  return async (t) => {
    let n = await S(
      () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
      [],
      import.meta.url
    )
    await Zt(e.credentialsPath, e.onSafetyWarning)
    let r
    try {
      r = await n.promises.readFile(e.credentialsPath, `utf-8`)
    } catch (t) {
      throw new F(`Credentials file not found at ${e.credentialsPath}: ${t}`)
    }
    let i
    try {
      i = JSON.parse(r)
    } catch (t) {
      throw new F(`Credentials file at ${e.credentialsPath} is not valid JSON: ${t}`)
    }
    let a = i.access_token
    if (!a) throw new F(`Credentials file at ${e.credentialsPath} must include 'access_token'`)
    let o = i.expires_at
    if (!t?.forceRefresh && (o == null || en() < o - 30)) return { token: a, expiresAt: o ?? null }
    let s = i.refresh_token
    if (!e.clientId || !s)
      throw new F(
        `Access token at ${e.credentialsPath} has expired and no refresh is available (client_id ${e.clientId ? `set` : `empty`}, refresh_token ${s ? `set` : `empty`})`
      )
    qt(e.baseURL)
    let c = { grant_type: Ht, refresh_token: s, client_id: e.clientId },
      l = `${e.baseURL}${Ut}`,
      u
    try {
      u = await e.fetch(l, {
        method: `POST`,
        headers: {
          'Content-Type': `application/json`,
          'anthropic-beta': Wt,
          'User-Agent': e.userAgent || `anthropic-sdk-typescript/0.106.0 userOAuthProvider`
        },
        body: JSON.stringify(c)
      })
    } catch (e) {
      throw new F(`User OAuth refresh failed to reach token endpoint: ${e}`)
    }
    let d = u.headers.get(`Request-Id`)
    if (!u.ok) {
      let e = await u.text().catch(() => ``)
      throw new F(`User OAuth refresh failed (HTTP ${u.status}): ${P(e)}`, u.status, P(e), d)
    }
    let f = await Jt(u, d),
      p = Number(f.expires_in)
    if (!Number.isFinite(p))
      throw new F(
        `User OAuth refresh response missing or invalid expires_in: ${JSON.stringify(P(f))}`,
        u.status,
        P(f),
        d
      )
    let m = en() + p,
      h = f.refresh_token || s
    return (
      await Qt(e.credentialsPath, {
        ...i,
        version: `1.0`,
        type: `oauth_token`,
        access_token: f.access_token,
        expires_at: m,
        refresh_token: h
      }),
      { token: f.access_token, expiresAt: m }
    )
  }
}
function jn(e, t) {
  let n = Nn(
      e,
      e.authentication.credentials_path ?? null,
      (e.base_url || t.baseURL).replace(/\/+$/, ``),
      t
    ),
    r = {}
  return (
    e.workspace_id &&
      e.authentication.type === `user_oauth` &&
      (r[`anthropic-workspace-id`] = e.workspace_id),
    { provider: n, extraHeaders: r, baseURL: e.base_url || void 0 }
  )
}
async function Mn(e, t) {
  let n = await Sn(t)
  if (!n) return null
  let { config: r, fromFile: i } = n
  return jn(
    r.authentication.credentials_path || !i
      ? r
      : {
          ...r,
          authentication: { ...r.authentication, credentials_path: (await Cn(r, t)) ?? void 0 }
        },
    e
  )
}
function Nn(e, t, n, r) {
  switch (e.authentication.type) {
    case `oidc_federation`: {
      let i = e.authentication,
        a = Pn(i)
      if (!a)
        throw new F(
          `oidc_federation config requires an identity token (set authentication.identity_token, ANTHROPIC_IDENTITY_TOKEN_FILE, or ANTHROPIC_IDENTITY_TOKEN)`
        )
      if (!i.federation_rule_id)
        throw new F(
          `oidc_federation config requires 'federation_rule_id'. Set it in authentication.federation_rule_id in your profile, or via ANTHROPIC_FEDERATION_RULE_ID (profile takes precedence).`
        )
      if (!e.organization_id)
        throw new F(
          `oidc_federation config requires organization_id (set ANTHROPIC_ORGANIZATION_ID or config.organization_id)`
        )
      let o = kn({
        identityTokenProvider: a,
        federationRuleId: i.federation_rule_id,
        organizationId: e.organization_id,
        serviceAccountId: i.service_account_id,
        workspaceId: e.workspace_id,
        baseURL: n,
        fetch: r.fetch,
        userAgent: r.userAgent
      })
      return t ? Fn(o, t, r.onCacheWriteError, r.onSafetyWarning) : o
    }
    case `user_oauth`:
      if (!t)
        throw new F(
          `user_oauth config requires authentication.credentials_path (or load via a profile so it defaults to <config_dir>/credentials/<profile>.json)`
        )
      return An({
        credentialsPath: t,
        clientId: e.authentication.client_id,
        baseURL: n,
        fetch: r.fetch,
        userAgent: r.userAgent,
        onSafetyWarning: r.onSafetyWarning
      })
    default: {
      let t = e.authentication.type
      throw new F(`authentication.type "${t}" is not a known authentication type`)
    }
  }
}
function Pn(e) {
  if (e.identity_token) {
    let t = e.identity_token.source
    if (t !== `file`)
      throw new F(`identity_token.source "${t}" is not supported by this SDK version (only "file")`)
    if (!e.identity_token.path)
      throw new F(`identity_token.source "file" requires a non-empty path`)
    return Dn(e.identity_token.path)
  }
  let t = I(`ANTHROPIC_IDENTITY_TOKEN_FILE`)
  if (t) return Dn(t)
  let n = I(`ANTHROPIC_IDENTITY_TOKEN`)
  return n ? On(n) : null
}
function Fn(e, t, n, r) {
  return async (i) => {
    let a = await S(
      () => import(`./__vite-browser-external-S1UjAWH8.js`).then((e) => k(e.default, 1)),
      [],
      import.meta.url
    )
    await Zt(t, r)
    let o
    try {
      let e = await a.promises.readFile(t, `utf-8`)
      o = JSON.parse(e)
      let n = o?.access_token
      if (n && !i?.forceRefresh) {
        let e = o?.expires_at
        if (e == null || en() < e - 30) return { token: n, expiresAt: e ?? null }
      }
    } catch (e) {
      e?.code !== `ENOENT` && !(e instanceof SyntaxError) && n?.(e)
    }
    let s = await e(i)
    try {
      await Qt(t, {
        ...(o ?? {}),
        version: `1.0`,
        type: `oauth_token`,
        access_token: s.token,
        expires_at: s.expiresAt
      })
    } catch (e) {
      n?.(e)
    }
    return s
  }
}
var R,
  z,
  In = class {
    constructor() {
      ;(R.set(this, void 0),
        z.set(this, void 0),
        A(this, R, new Uint8Array(), `f`),
        A(this, z, null, `f`))
    }
    decode(e) {
      if (e == null) return []
      let t = e instanceof ArrayBuffer ? new Uint8Array(e) : typeof e == `string` ? an(e) : e
      A(this, R, nn([j(this, R, `f`), t]), `f`)
      let n = [],
        r
      for (; (r = Ln(j(this, R, `f`), j(this, z, `f`))) != null;) {
        if (r.carriage && j(this, z, `f`) == null) {
          A(this, z, r.index, `f`)
          continue
        }
        if (j(this, z, `f`) != null && (r.index !== j(this, z, `f`) + 1 || r.carriage)) {
          ;(n.push(sn(j(this, R, `f`).subarray(0, j(this, z, `f`) - 1))),
            A(this, R, j(this, R, `f`).subarray(j(this, z, `f`)), `f`),
            A(this, z, null, `f`))
          continue
        }
        let e = j(this, z, `f`) === null ? r.preceding : r.preceding - 1,
          t = sn(j(this, R, `f`).subarray(0, e))
        ;(n.push(t), A(this, R, j(this, R, `f`).subarray(r.index), `f`), A(this, z, null, `f`))
      }
      return n
    }
    flush() {
      return j(this, R, `f`).length
        ? this.decode(`
`)
        : []
    }
  }
;((R = new WeakMap()),
  (z = new WeakMap()),
  (In.NEWLINE_CHARS = new Set([
    `
`,
    `\r`
  ])),
  (In.NEWLINE_REGEXP = /\r\n|[\n\r]/g))
function Ln(e, t) {
  for (let n = t ?? 0; n < e.length; n++) {
    if (e[n] === 10) return { preceding: n, index: n + 1, carriage: !1 }
    if (e[n] === 13) return { preceding: n, index: n + 1, carriage: !0 }
  }
  return null
}
function Rn(e) {
  for (let t = 0; t < e.length - 1; t++) {
    if ((e[t] === 10 && e[t + 1] === 10) || (e[t] === 13 && e[t + 1] === 13)) return t + 2
    if (e[t] === 13 && e[t + 1] === 10 && t + 3 < e.length && e[t + 2] === 13 && e[t + 3] === 10)
      return t + 4
  }
  return -1
}
var zn,
  Bn = class e {
    constructor(e, t, n) {
      ;((this.iterator = e), zn.set(this, void 0), (this.controller = t), A(this, zn, n, `f`))
    }
    static rawEvents(e, t = new AbortController()) {
      return Vn(e, t)
    }
    static fromSSEResponse(t, n, r) {
      let i = !1,
        a = r ? L(r) : console
      async function* o() {
        if (i)
          throw new T('Cannot iterate over a consumed stream, use `.tee()` to split the stream.')
        i = !0
        let e = !1
        try {
          for await (let e of Vn(t, n)) {
            if (e.event === `completion`)
              try {
                yield JSON.parse(e.data)
              } catch (t) {
                throw (
                  a.error(`Could not parse message into JSON:`, e.data),
                  a.error(`From chunk:`, e.raw),
                  t
                )
              }
            if (
              e.event === `message_start` ||
              e.event === `message_delta` ||
              e.event === `message_stop` ||
              e.event === `content_block_start` ||
              e.event === `content_block_delta` ||
              e.event === `content_block_stop` ||
              e.event === `message` ||
              e.event === `user.message` ||
              e.event === `user.interrupt` ||
              e.event === `user.tool_confirmation` ||
              e.event === `user.custom_tool_result` ||
              e.event === `user.tool_result` ||
              e.event === `agent.message` ||
              e.event === `agent.thinking` ||
              e.event === `agent.tool_use` ||
              e.event === `agent.tool_result` ||
              e.event === `agent.mcp_tool_use` ||
              e.event === `agent.mcp_tool_result` ||
              e.event === `agent.custom_tool_use` ||
              e.event === `agent.thread_context_compacted` ||
              e.event === `session.status_running` ||
              e.event === `session.status_idle` ||
              e.event === `session.status_rescheduled` ||
              e.event === `session.status_terminated` ||
              e.event === `session.error` ||
              e.event === `session.deleted` ||
              e.event === `session.updated` ||
              e.event === `span.model_request_start` ||
              e.event === `span.model_request_end` ||
              e.event === `span.outcome_evaluation_start` ||
              e.event === `span.outcome_evaluation_ongoing` ||
              e.event === `span.outcome_evaluation_end` ||
              e.event === `user.define_outcome` ||
              e.event === `agent.thread_message_received` ||
              e.event === `agent.thread_message_sent` ||
              e.event === `agent.session_thread_message_received` ||
              e.event === `agent.session_thread_message_sent` ||
              e.event === `session.thread_created` ||
              e.event === `session.thread_status_created` ||
              e.event === `session.thread_status_running` ||
              e.event === `session.thread_status_idle` ||
              e.event === `session.thread_status_rescheduled` ||
              e.event === `session.thread_status_terminated` ||
              e.event === `system.message`
            )
              try {
                yield JSON.parse(e.data)
              } catch (t) {
                throw (
                  a.error(`Could not parse message into JSON:`, e.data),
                  a.error(`From chunk:`, e.raw),
                  t
                )
              }
            if (e.event !== `ping` && e.event === `error`) {
              let n = ot(e.data) ?? e.data,
                r = n?.error?.type
              throw new pe(void 0, n, void 0, t.headers, r)
            }
          }
          e = !0
        } catch (e) {
          if (E(e)) return
          throw e
        } finally {
          e || n.abort()
        }
      }
      return new e(o, n, r)
    }
    static fromReadableStream(t, n, r) {
      let i = !1
      async function* a() {
        let e = new In(),
          n = bt(t)
        for await (let t of n) for (let n of e.decode(t)) yield n
        for (let t of e.flush()) yield t
      }
      async function* o() {
        if (i)
          throw new T('Cannot iterate over a consumed stream, use `.tee()` to split the stream.')
        i = !0
        let e = !1
        try {
          for await (let t of a()) e || (t && (yield JSON.parse(t)))
          e = !0
        } catch (e) {
          if (E(e)) return
          throw e
        } finally {
          e || n.abort()
        }
      }
      return new e(o, n, r)
    }
    [((zn = new WeakMap()), Symbol.asyncIterator)]() {
      return this.iterator()
    }
    tee() {
      let t = [],
        n = [],
        r = this.iterator(),
        i = (e) => ({
          next: () => {
            if (e.length === 0) {
              let e = r.next()
              ;(t.push(e), n.push(e))
            }
            return e.shift()
          }
        })
      return [
        new e(() => i(t), this.controller, j(this, zn, `f`)),
        new e(() => i(n), this.controller, j(this, zn, `f`))
      ]
    }
    toReadableStream() {
      let e = this,
        t
      return vt({
        async start() {
          t = e[Symbol.asyncIterator]()
        },
        async pull(e) {
          try {
            let { value: n, done: r } = await t.next()
            if (r) return e.close()
            let i = an(
              JSON.stringify(n) +
                `
`
            )
            e.enqueue(i)
          } catch (t) {
            e.error(t)
          }
        },
        async cancel() {
          await t.return?.()
        }
      })
    }
  }
async function* Vn(e, t) {
  if (!e.body)
    throw (
      t.abort(),
      globalThis.navigator !== void 0 && globalThis.navigator.product === `ReactNative`
        ? new T(
            `The default react-native fetch implementation does not support streaming. Please use expo/fetch: https://docs.expo.dev/versions/latest/sdk/expo/#expofetch-api`
          )
        : new T(`Attempted to iterate over a response with no body`)
    )
  let n = new Un(),
    r = new In(),
    i = bt(e.body)
  for await (let e of Hn(i))
    for (let t of r.decode(e)) {
      let e = n.decode(t)
      e && (yield e)
    }
  for (let e of r.flush()) {
    let t = n.decode(e)
    t && (yield t)
  }
}
async function* Hn(e) {
  let t = new Uint8Array()
  for await (let n of e) {
    if (n == null) continue
    let e = n instanceof ArrayBuffer ? new Uint8Array(n) : typeof n == `string` ? an(n) : n,
      r = new Uint8Array(t.length + e.length)
    ;(r.set(t), r.set(e, t.length), (t = r))
    let i
    for (; (i = Rn(t)) !== -1;) (yield t.slice(0, i), (t = t.slice(i)))
  }
  t.length > 0 && (yield t)
}
var Un = class {
  constructor() {
    ;((this.event = null), (this.data = []), (this.chunks = []))
  }
  decode(e) {
    if ((e.endsWith(`\r`) && (e = e.substring(0, e.length - 1)), !e)) {
      if (!this.event && !this.data.length) return null
      let e = {
        event: this.event,
        data: this.data.join(`
`),
        raw: this.chunks
      }
      return ((this.event = null), (this.data = []), (this.chunks = []), e)
    }
    if ((this.chunks.push(e), e.startsWith(`:`))) return null
    let [t, n, r] = Wn(e, `:`)
    return (
      r.startsWith(` `) && (r = r.substring(1)),
      t === `event` ? (this.event = r) : t === `data` && this.data.push(r),
      null
    )
  }
}
function Wn(e, t) {
  let n = e.indexOf(t)
  return n === -1 ? [e, ``, ``] : [e.substring(0, n), t, e.substring(n + t.length)]
}
async function Gn(e, t) {
  let { response: n, requestLogID: r, retryOfRequestLogID: i, startTime: a } = t,
    o = await (async () => {
      if (t.options.stream)
        return (
          L(e).debug(`response`, n.status, n.url, n.headers, n.body),
          Bn.fromSSEResponse(n, t.controller)
        )
      if (n.status === 204) return null
      if (t.options.__binaryResponse) return n
      let r = n.headers.get(`content-type`)?.split(`;`)[0]?.trim()
      return r?.includes(`application/json`) || r?.endsWith(`+json`)
        ? n.headers.get(`content-length`) === `0`
          ? void 0
          : Kn(await n.json(), n)
        : await n.text()
    })()
  return (
    L(e).debug(
      `[${r}] response parsed`,
      yn({
        retryOfRequestLogID: i,
        url: n.url,
        status: n.status,
        body: o,
        durationMs: Date.now() - a
      })
    ),
    o
  )
}
function Kn(e, t) {
  return !e || typeof e != `object` || Array.isArray(e)
    ? e
    : Object.defineProperty(e, '_request_id', {
        value: t.headers.get(`request-id`),
        enumerable: !1
      })
}
var qn = new WeakSet()
function Jn(e) {
  return typeof e == `object` && !!e && qn.has(e)
}
function Yn(e) {
  let t = new Set()
  for (; typeof e == `object` && e && !t.has(e);) {
    if ((t.add(e), Jn(e) || E(e) || e instanceof he || e instanceof fe)) return !0
    e = e.cause
  }
  return !1
}
function Xn(e, t, n, r) {
  return async (i, a = {}) => {
    if (t.length === 0) return e.call(void 0, i, a)
    let o = a.headers instanceof Headers ? a.headers : new Headers(a.headers),
      s = await $n(
        e,
        t,
        n,
        r
      )({ ...a, headers: o, url: typeof i == `string` ? i : i instanceof URL ? i.href : i.url })
    if (s.bodyUsed || s.body?.locked)
      throw new T(
        `middleware consumed the response body; use response.clone() to inspect it, or return new Response(body, response) to consume and replace it`
      )
    return s
  }
}
function Zn(e, t) {
  let n = new WeakMap()
  return {
    options: e,
    logger: t ? L(t) : vn(),
    parse(t) {
      if (e?.stream && t.ok) return Qn(t, e)
      let r = n.get(t)
      return (r || ((r = Qn(t, e)), n.set(t, r)), r)
    }
  }
}
async function Qn(e, t) {
  if (e.bodyUsed || e.body?.locked)
    throw new T(
      `cannot ctx.parse() a response whose body was already consumed; call ctx.parse() instead of reading the body, or read via response.clone()`
    )
  if (t?.stream && e.ok) return Bn.fromSSEResponse(e.clone(), new AbortController())
  if (e.status === 204) return null
  if (t?.__binaryResponse) return e
  let n = e.headers.get(`content-type`)?.split(`;`)[0]?.trim()
  return n?.includes(`application/json`) || n?.endsWith(`+json`)
    ? e.headers.get(`content-length`) === `0`
      ? void 0
      : Kn(await e.clone().json(), e)
    : await e.clone().text()
}
function $n(e, t, n, r) {
  let i = async ({ url: t, ...n }) => {
      try {
        return await e.call(void 0, t, n)
      } catch (e) {
        let t = ce(e)
        throw (qn.add(t), t)
      }
    },
    a = Zn(n, r)
  for (let e = t.length - 1; e >= 0; e--) {
    let n = t[e],
      r = i
    i = async (e) => n(e, r, a)
  }
  return i
}
var er,
  tr = class e extends Promise {
    constructor(e, t, n = Gn) {
      ;(super((e) => {
        e(null)
      }),
        (this.responsePromise = t),
        (this.parseResponse = n),
        er.set(this, void 0),
        A(this, er, e, `f`))
    }
    _thenUnwrap(t) {
      return new e(j(this, er, `f`), this.responsePromise, async (e, n) =>
        Kn(t(await this.parseResponse(e, n), n), n.response)
      )
    }
    asResponse() {
      return this.responsePromise.then((e) => e.response)
    }
    async withResponse() {
      let [e, t] = await Promise.all([this.parse(), this.asResponse()])
      return { data: e, response: t, request_id: t.headers.get(`request-id`) }
    }
    parse() {
      return (
        (this.parsedPromise ||= this.responsePromise.then((e) =>
          this.parseResponse(j(this, er, `f`), e)
        )),
        this.parsedPromise
      )
    }
    then(e, t) {
      return this.parse().then(e, t)
    }
    catch(e) {
      return this.parse().catch(e)
    }
    finally(e) {
      return this.parse().finally(e)
    }
  }
er = new WeakMap()
var nr,
  rr = class {
    constructor(e, t, n, r) {
      ;(nr.set(this, void 0),
        A(this, nr, e, `f`),
        (this.options = r),
        (this.response = t),
        (this.body = n))
    }
    hasNextPage() {
      return this.getPaginatedItems().length ? this.nextPageRequestOptions() != null : !1
    }
    async getNextPage() {
      let e = this.nextPageRequestOptions()
      if (!e)
        throw new T(
          'No next page expected; please check `.hasNextPage()` before calling `.getNextPage()`.'
        )
      return await j(this, nr, `f`).requestAPIList(this.constructor, e)
    }
    async *iterPages() {
      let e = this
      for (yield e; e.hasNextPage();) ((e = await e.getNextPage()), yield e)
    }
    async *[((nr = new WeakMap()), Symbol.asyncIterator)]() {
      for await (let e of this.iterPages()) for (let t of e.getPaginatedItems()) yield t
    }
  },
  ir = class extends tr {
    constructor(e, t, n) {
      super(e, t, async (e, t) => new n(e, t.response, await Gn(e, t), t.options))
    }
    async *[Symbol.asyncIterator]() {
      let e = await this
      for await (let t of e) yield t
    }
  },
  ar = class extends rr {
    constructor(e, t, n, r) {
      ;(super(e, t, n, r),
        (this.data = n.data || []),
        (this.has_more = n.has_more || !1),
        (this.first_id = n.first_id || null),
        (this.last_id = n.last_id || null))
    }
    getPaginatedItems() {
      return this.data ?? []
    }
    hasNextPage() {
      return this.has_more === !1 ? !1 : super.hasNextPage()
    }
    nextPageRequestOptions() {
      if (this.options.query?.before_id) {
        let e = this.first_id
        return e ? { ...this.options, query: { ...nt(this.options.query), before_id: e } } : null
      }
      let e = this.last_id
      return e ? { ...this.options, query: { ...nt(this.options.query), after_id: e } } : null
    }
  },
  B = class extends rr {
    constructor(e, t, n, r) {
      ;(super(e, t, n, r), (this.data = n.data || []), (this.next_page = n.next_page || null))
    }
    getPaginatedItems() {
      return this.data ?? []
    }
    nextPageRequestOptions() {
      let e = this.next_page
      return e ? { ...this.options, query: { ...nt(this.options.query), page: e } } : null
    }
  },
  or = () => {
    if (typeof File > `u`) {
      let { process: e } = globalThis,
        t = typeof e?.versions?.node == `string` && parseInt(e.versions.node.split(`.`)) < 20
      throw Error(
        '`File` is not defined as a global, which is required for file uploads.' +
          (t
            ? " Update to Node 20 LTS or newer, or set `globalThis.File` to `import('node:buffer').File`."
            : ``)
      )
    }
  }
function sr(e, t, n) {
  return (or(), new File(e, t ?? `unknown_file`, n))
}
function cr(e, t) {
  let n =
    (typeof e == `object` &&
      !!e &&
      ((`name` in e && e.name && String(e.name)) ||
        (`url` in e && e.url && String(e.url)) ||
        (`filename` in e && e.filename && String(e.filename)) ||
        (`path` in e && e.path && String(e.path)))) ||
    ``
  return t ? n.split(/[\\/]/).pop() || void 0 : n
}
var lr = (e) => typeof e == `object` && !!e && typeof e[Symbol.asyncIterator] == `function`,
  ur = async (e, t, n = !0) => ({ ...e, body: await pr(e.body, t, n) }),
  dr = new WeakMap()
function fr(e) {
  let t = typeof e == `function` ? e : e.fetch,
    n = dr.get(t)
  if (n) return n
  let r = (async () => {
    try {
      let e = `Response` in t ? t.Response : (await t(`data:,`)).constructor,
        n = new FormData()
      return n.toString() !== (await new e(n).text())
    } catch {
      return !0
    }
  })()
  return (dr.set(t, r), r)
}
var pr = async (e, t, n = !0) => {
    if (!(await fr(t)))
      throw TypeError(
        `The provided fetch function does not support file uploads with the current global FormData class.`
      )
    let r = new FormData()
    return (await Promise.all(Object.entries(e || {}).map(([e, t]) => hr(r, e, t, n))), r)
  },
  mr = (e) => e instanceof Blob && `name` in e,
  hr = async (e, t, n, r) => {
    if (n !== void 0) {
      if (n == null)
        throw TypeError(
          `Received null for "${t}"; to pass null in FormData, you must use the string 'null'`
        )
      if (typeof n == `string` || typeof n == `number` || typeof n == `boolean`)
        e.append(t, String(n))
      else if (n instanceof Response) {
        let i = {},
          a = n.headers.get(`Content-Type`)
        ;(a && (i = { type: a }), e.append(t, sr([await n.blob()], cr(n, r), i)))
      } else if (lr(n)) e.append(t, sr([await new Response(yt(n)).blob()], cr(n, r)))
      else if (mr(n)) e.append(t, sr([n], cr(n, r), { type: n.type }))
      else if (Array.isArray(n)) await Promise.all(n.map((n) => hr(e, t + `[]`, n, r)))
      else if (typeof n == `object`)
        await Promise.all(Object.entries(n).map(([n, i]) => hr(e, `${t}[${n}]`, i, r)))
      else
        throw TypeError(
          `Invalid value given to form, expected a string, number, boolean, object, Array, File or Blob but got ${n} instead`
        )
    }
  },
  gr = (e) =>
    typeof e == `object` &&
    !!e &&
    typeof e.size == `number` &&
    typeof e.type == `string` &&
    typeof e.text == `function` &&
    typeof e.slice == `function` &&
    typeof e.arrayBuffer == `function`,
  _r = (e) =>
    typeof e == `object` &&
    !!e &&
    typeof e.name == `string` &&
    typeof e.lastModified == `number` &&
    gr(e),
  vr = (e) => typeof e == `object` && !!e && typeof e.url == `string` && typeof e.blob == `function`
async function yr(e, t, n) {
  if ((or(), (e = await e), (t ||= cr(e, !0)), _r(e)))
    return e instanceof File && t == null && n == null
      ? e
      : sr([await e.arrayBuffer()], t ?? e.name, {
          type: e.type,
          lastModified: e.lastModified,
          ...n
        })
  if (vr(e)) {
    let r = await e.blob()
    return ((t ||= new URL(e.url).pathname.split(/[\\/]/).pop()), sr(await br(r), t, n))
  }
  let r = await br(e)
  if (!n?.type) {
    let e = r.find((e) => typeof e == `object` && `type` in e && e.type)
    typeof e == `string` && (n = { ...n, type: e })
  }
  return sr(r, t, n)
}
async function br(e) {
  let t = []
  if (typeof e == `string` || ArrayBuffer.isView(e) || e instanceof ArrayBuffer) t.push(e)
  else if (gr(e)) t.push(e instanceof Blob ? e : await e.arrayBuffer())
  else if (lr(e)) for await (let n of e) t.push(...(await br(n)))
  else {
    let t = e?.constructor?.name
    throw Error(`Unexpected data type: ${typeof e}${t ? `; constructor: ${t}` : ``}${xr(e)}`)
  }
  return t
}
function xr(e) {
  return typeof e != `object` || !e
    ? ``
    : `; props: [${Object.getOwnPropertyNames(e)
        .map((e) => `"${e}"`)
        .join(`, `)}]`
}
var V = class {
    constructor(e) {
      this._client = e
    }
  },
  Sr = Symbol.for(`brand.privateNullableHeaders`)
function* Cr(e) {
  if (!e) return
  if (Sr in e) {
    let { values: t, nulls: n } = e
    yield* t.entries()
    for (let e of n) yield [e, null]
    return
  }
  let t = !1,
    n
  e instanceof Headers
    ? (n = e.entries())
    : tt(e)
      ? (n = e)
      : ((t = !0), (n = Object.entries(e ?? {})))
  for (let e of n) {
    let n = e[0]
    if (typeof n != `string`) throw TypeError(`expected header name to be a string`)
    let r = tt(e[1]) ? e[1] : [e[1]],
      i = !1
    for (let e of r) e !== void 0 && (t && !i && ((i = !0), yield [n, wr]), yield [n, e])
  }
}
var wr = Symbol(`clear`),
  Tr = new Set([`x-stainless-helper`]),
  Er = (e, t) => {
    let n = e
      ? e
          .split(`,`)
          .map((e) => e.trim())
          .filter(Boolean)
      : []
    for (let e of t.split(`,`).map((e) => e.trim())) e && !n.includes(e) && n.push(e)
    return n.join(`, `)
  },
  H = (e) => {
    let t = new Headers(),
      n = new Set()
    for (let r of e) {
      let e = new Set()
      for (let [i, a] of Cr(r)) {
        let r = i.toLowerCase()
        if (Tr.has(r)) {
          if (a === wr) continue
          a === null ? (t.delete(i), n.add(r)) : (t.set(i, Er(t.get(i), a)), n.delete(r))
          continue
        }
        ;((a === wr || !e.has(r)) && (t.delete(i), e.add(r), a === wr)) ||
          (a === null ? (t.delete(i), n.add(r)) : (t.append(i, a), n.delete(r)))
      }
    }
    return { [Sr]: !0, values: t, nulls: n }
  }
function Dr(e) {
  return e.replace(/[^A-Za-z0-9\-._~!$&'()*+,;=:@]+/g, encodeURIComponent)
}
var Or = Object.freeze(Object.create(null)),
  U = ((e = Dr) =>
    function (t, ...n) {
      if (t.length === 1) return t[0]
      let r = !1,
        i = [],
        a = t.reduce((t, a, o) => {
          ;/[?#]/.test(a) && (r = !0)
          let s = n[o],
            c = (r ? encodeURIComponent : e)(`` + s)
          return (
            o !== n.length &&
              (s == null ||
                (typeof s == `object` &&
                  s.toString ===
                    Object.getPrototypeOf(Object.getPrototypeOf(s.hasOwnProperty ?? Or) ?? Or)
                      ?.toString)) &&
              ((c = s + ``),
              i.push({
                start: t.length + a.length,
                length: c.length,
                error: `Value of type ${Object.prototype.toString.call(s).slice(8, -1)} is not a valid path parameter`
              })),
            t + a + (o === n.length ? `` : c)
          )
        }, ``),
        o = a.split(/[?#]/, 1)[0],
        s = /(?<=^|\/)(?:\.|%2e){1,2}(?=\/|$)/gi,
        c
      for (; (c = s.exec(o)) !== null;)
        i.push({
          start: c.index,
          length: c[0].length,
          error: `Value "${c[0]}" can\'t be safely passed as a path parameter`
        })
      if ((i.sort((e, t) => e.start - t.start), i.length > 0)) {
        let e = 0,
          t = i.reduce((t, n) => {
            let r = ` `.repeat(n.start - e),
              i = `^`.repeat(n.length)
            return ((e = n.start + n.length), t + r + i)
          }, ``)
        throw new T(
          `Path parameters result in path with invalid segments:\n${i.map((e) => e.error).join(`
`)}\n${a}\n${t}`
        )
      }
      return a
    })(Dr),
  kr = class extends V {
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/deployment_runs/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/deployment_runs?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
  },
  Ar = class extends V {
    create(e, t) {
      let { betas: n, ...r } = e
      return this._client.post(`/v1/deployments?beta=true`, {
        body: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/deployments/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/deployments/${e}?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/deployments?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    archive(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/deployments/${e}/archive?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    pause(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/deployments/${e}/pause?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    run(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/deployments/${e}/run?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    unpause(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/deployments/${e}/unpause?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  },
  jr = `x-stainless-helper`,
  Mr = `x-stainless-helper-method`
function Nr(e) {
  return { [jr]: e }
}
var Pr = Symbol(`anthropic.sdk.stainlessHelper`)
function Fr(e) {
  return typeof e == `object` && !!e && Pr in e
}
function Ir(e, t) {
  let n = new Set()
  if (e) for (let t of e) Fr(t) && n.add(t[Pr])
  if (t)
    for (let e of t) {
      Fr(e) && n.add(e[Pr])
      let t = e.content
      if (Array.isArray(t)) for (let e of t) Fr(e) && n.add(e[Pr])
    }
  return Array.from(n)
}
function Lr(e, t) {
  let n = Ir(e, t)
  return n.length === 0 ? {} : { [jr]: n.join(`, `) }
}
function Rr(e) {
  return Fr(e) ? { [jr]: e[Pr] } : {}
}
var zr = class extends V {
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/files?beta=true`, ar, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `files-api-2025-04-14`].toString() },
          t?.headers
        ])
      })
    }
    delete(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.delete(U`/v1/files/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `files-api-2025-04-14`].toString() },
          n?.headers
        ])
      })
    }
    download(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/files/${e}/content?beta=true`, {
        ...n,
        headers: H([
          {
            'anthropic-beta': [...(r ?? []), `files-api-2025-04-14`].toString(),
            Accept: `application/binary`
          },
          n?.headers
        ]),
        __binaryResponse: !0
      })
    }
    retrieveMetadata(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/files/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `files-api-2025-04-14`].toString() },
          n?.headers
        ])
      })
    }
    upload(e, t) {
      let { betas: n, ...r } = e
      return this._client.post(
        `/v1/files?beta=true`,
        ur(
          {
            body: r,
            ...t,
            headers: H([
              { 'anthropic-beta': [...(n ?? []), `files-api-2025-04-14`].toString() },
              Rr(r.file),
              t?.headers
            ])
          },
          this._client
        )
      )
    }
  },
  Br = class extends V {
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/models/${e}?beta=true`, {
        ...n,
        headers: H([
          { ...(r?.toString() == null ? void 0 : { 'anthropic-beta': r?.toString() }) },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/models?beta=true`, ar, {
        query: r,
        ...t,
        headers: H([
          { ...(n?.toString() == null ? void 0 : { 'anthropic-beta': n?.toString() }) },
          t?.headers
        ])
      })
    }
  },
  Vr = class extends V {
    create(e, t) {
      let { betas: n, ...r } = e
      return this._client.post(`/v1/user_profiles?beta=true`, {
        body: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `user-profiles-2026-03-24`].toString() },
          t?.headers
        ])
      })
    }
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/user_profiles/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `user-profiles-2026-03-24`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/user_profiles/${e}?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `user-profiles-2026-03-24`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/user_profiles?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `user-profiles-2026-03-24`].toString() },
          t?.headers
        ])
      })
    }
    createEnrollmentURL(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/user_profiles/${e}/enrollment_url?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `user-profiles-2026-03-24`].toString() },
          n?.headers
        ])
      })
    }
  },
  Hr = Ce((e) => {
    ;(Object.defineProperty(e, '__esModule', { value: !0 }), (e.timingSafeEqual = void 0))
    function t(e, t = ``) {
      if (!e) throw Error(t)
    }
    function n(e, n) {
      if (e.byteLength !== n.byteLength) return !1
      ;(e instanceof DataView || (e = new DataView(ArrayBuffer.isView(e) ? e.buffer : e)),
        n instanceof DataView || (n = new DataView(ArrayBuffer.isView(n) ? n.buffer : n)),
        t(e instanceof DataView),
        t(n instanceof DataView))
      let r = e.byteLength,
        i = 0,
        a = -1
      for (; ++a < r;) i |= e.getUint8(a) ^ n.getUint8(a)
      return i === 0
    }
    e.timingSafeEqual = n
  }),
  Ur = Ce((e) => {
    var t =
      (e && e.__extends) ||
      (function () {
        var e = function (t, n) {
          return (
            (e =
              Object.setPrototypeOf ||
              ({ __proto__: [] } instanceof Array &&
                function (e, t) {
                  e.__proto__ = t
                }) ||
              function (e, t) {
                for (var n in t) t.hasOwnProperty(n) && (e[n] = t[n])
              }),
            e(t, n)
          )
        }
        return function (t, n) {
          e(t, n)
          function r() {
            this.constructor = t
          }
          t.prototype = n === null ? Object.create(n) : ((r.prototype = n.prototype), new r())
        }
      })()
    Object.defineProperty(e, '__esModule', { value: !0 })
    var n = 256,
      r = (function () {
        function e(e) {
          ;(e === void 0 && (e = `=`), (this._paddingCharacter = e))
        }
        return (
          (e.prototype.encodedLength = function (e) {
            return this._paddingCharacter ? (((e + 2) / 3) * 4) | 0 : ((e * 8 + 5) / 6) | 0
          }),
          (e.prototype.encode = function (e) {
            for (var t = ``, n = 0; n < e.length - 2; n += 3) {
              var r = (e[n] << 16) | (e[n + 1] << 8) | e[n + 2]
              ;((t += this._encodeByte((r >>> 18) & 63)),
                (t += this._encodeByte((r >>> 12) & 63)),
                (t += this._encodeByte((r >>> 6) & 63)),
                (t += this._encodeByte((r >>> 0) & 63)))
            }
            var i = e.length - n
            if (i > 0) {
              var r = (e[n] << 16) | (i === 2 ? e[n + 1] << 8 : 0)
              ;((t += this._encodeByte((r >>> 18) & 63)),
                (t += this._encodeByte((r >>> 12) & 63)),
                i === 2
                  ? (t += this._encodeByte((r >>> 6) & 63))
                  : (t += this._paddingCharacter || ``),
                (t += this._paddingCharacter || ``))
            }
            return t
          }),
          (e.prototype.maxDecodedLength = function (e) {
            return this._paddingCharacter ? ((e / 4) * 3) | 0 : ((e * 6 + 7) / 8) | 0
          }),
          (e.prototype.decodedLength = function (e) {
            return this.maxDecodedLength(e.length - this._getPaddingLength(e))
          }),
          (e.prototype.decode = function (e) {
            if (e.length === 0) return new Uint8Array()
            for (
              var t = this._getPaddingLength(e),
                r = e.length - t,
                i = new Uint8Array(this.maxDecodedLength(r)),
                a = 0,
                o = 0,
                s = 0,
                c = 0,
                l = 0,
                u = 0,
                d = 0;
              o < r - 4;
              o += 4
            )
              ((c = this._decodeChar(e.charCodeAt(o + 0))),
                (l = this._decodeChar(e.charCodeAt(o + 1))),
                (u = this._decodeChar(e.charCodeAt(o + 2))),
                (d = this._decodeChar(e.charCodeAt(o + 3))),
                (i[a++] = (c << 2) | (l >>> 4)),
                (i[a++] = (l << 4) | (u >>> 2)),
                (i[a++] = (u << 6) | d),
                (s |= c & n),
                (s |= l & n),
                (s |= u & n),
                (s |= d & n))
            if (
              (o < r - 1 &&
                ((c = this._decodeChar(e.charCodeAt(o))),
                (l = this._decodeChar(e.charCodeAt(o + 1))),
                (i[a++] = (c << 2) | (l >>> 4)),
                (s |= c & n),
                (s |= l & n)),
              o < r - 2 &&
                ((u = this._decodeChar(e.charCodeAt(o + 2))),
                (i[a++] = (l << 4) | (u >>> 2)),
                (s |= u & n)),
              o < r - 3 &&
                ((d = this._decodeChar(e.charCodeAt(o + 3))),
                (i[a++] = (u << 6) | d),
                (s |= d & n)),
              s !== 0)
            )
              throw Error(`Base64Coder: incorrect characters for decoding`)
            return i
          }),
          (e.prototype._encodeByte = function (e) {
            var t = e
            return (
              (t += 65),
              (t += ((25 - e) >>> 8) & 6),
              (t += ((51 - e) >>> 8) & -75),
              (t += ((61 - e) >>> 8) & -15),
              (t += ((62 - e) >>> 8) & 3),
              String.fromCharCode(t)
            )
          }),
          (e.prototype._decodeChar = function (e) {
            var t = n
            return (
              (t += (((42 - e) & (e - 44)) >>> 8) & (-n + e - 43 + 62)),
              (t += (((46 - e) & (e - 48)) >>> 8) & (-n + e - 47 + 63)),
              (t += (((47 - e) & (e - 58)) >>> 8) & (-n + e - 48 + 52)),
              (t += (((64 - e) & (e - 91)) >>> 8) & (-n + e - 65 + 0)),
              (t += (((96 - e) & (e - 123)) >>> 8) & (-n + e - 97 + 26)),
              t
            )
          }),
          (e.prototype._getPaddingLength = function (e) {
            var t = 0
            if (this._paddingCharacter) {
              for (var n = e.length - 1; n >= 0 && e[n] === this._paddingCharacter; n--) t++
              if (e.length < 4 || t > 2) throw Error(`Base64Coder: incorrect padding`)
            }
            return t
          }),
          e
        )
      })()
    e.Coder = r
    var i = new r()
    function a(e) {
      return i.encode(e)
    }
    e.encode = a
    function o(e) {
      return i.decode(e)
    }
    e.decode = o
    var s = (function (e) {
      t(r, e)
      function r() {
        return (e !== null && e.apply(this, arguments)) || this
      }
      return (
        (r.prototype._encodeByte = function (e) {
          var t = e
          return (
            (t += 65),
            (t += ((25 - e) >>> 8) & 6),
            (t += ((51 - e) >>> 8) & -75),
            (t += ((61 - e) >>> 8) & -13),
            (t += ((62 - e) >>> 8) & 49),
            String.fromCharCode(t)
          )
        }),
        (r.prototype._decodeChar = function (e) {
          var t = n
          return (
            (t += (((44 - e) & (e - 46)) >>> 8) & (-n + e - 45 + 62)),
            (t += (((94 - e) & (e - 96)) >>> 8) & (-n + e - 95 + 63)),
            (t += (((47 - e) & (e - 58)) >>> 8) & (-n + e - 48 + 52)),
            (t += (((64 - e) & (e - 91)) >>> 8) & (-n + e - 65 + 0)),
            (t += (((96 - e) & (e - 123)) >>> 8) & (-n + e - 97 + 26)),
            t
          )
        }),
        r
      )
    })(r)
    e.URLSafeCoder = s
    var c = new s()
    function l(e) {
      return c.encode(e)
    }
    e.encodeURLSafe = l
    function u(e) {
      return c.decode(e)
    }
    ;((e.decodeURLSafe = u),
      (e.encodedLength = function (e) {
        return i.encodedLength(e)
      }),
      (e.maxDecodedLength = function (e) {
        return i.maxDecodedLength(e)
      }),
      (e.decodedLength = function (e) {
        return i.decodedLength(e)
      }))
  }),
  Wr = Ce((e, t) => {
    ;(function (e, n) {
      var r = {}
      n(r)
      var i = r.default
      for (var a in r) i[a] = r[a]
      typeof t == `object` && typeof t.exports == `object`
        ? (t.exports = i)
        : typeof define == `function` && define.amd
          ? define(function () {
              return i
            })
          : (e.sha256 = i)
    })(e, function (e) {
      ;((e.__esModule = !0), (e.digestLength = 32), (e.blockSize = 64))
      var t = new Uint32Array([
        1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748,
        2870763221, 3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206,
        2614888103, 3248222580, 3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122,
        1555081692, 1996064986, 2554220882, 2821834349, 2952996808, 3210313671, 3336571891,
        3584528711, 113926993, 338241895, 666307205, 773529912, 1294757372, 1396182291, 1695183700,
        1986661051, 2177026350, 2456956037, 2730485921, 2820302411, 3259730800, 3345764771,
        3516065817, 3600352804, 4094571909, 275423344, 430227734, 506948616, 659060556, 883997877,
        958139571, 1322822218, 1537002063, 1747873779, 1955562222, 2024104815, 2227730452,
        2361852424, 2428436474, 2756734187, 3204031479, 3329325298
      ])
      function n(e, n, r, i, a) {
        for (var o, s, c, l, u, d, f, p, m, h, g, _, v; a >= 64;) {
          for (
            o = n[0], s = n[1], c = n[2], l = n[3], u = n[4], d = n[5], f = n[6], p = n[7], h = 0;
            h < 16;
            h++
          )
            ((g = i + h * 4),
              (e[h] =
                ((r[g] & 255) << 24) |
                ((r[g + 1] & 255) << 16) |
                ((r[g + 2] & 255) << 8) |
                (r[g + 3] & 255)))
          for (h = 16; h < 64; h++)
            ((m = e[h - 2]),
              (_ = ((m >>> 17) | (m << 15)) ^ ((m >>> 19) | (m << 13)) ^ (m >>> 10)),
              (m = e[h - 15]),
              (v = ((m >>> 7) | (m << 25)) ^ ((m >>> 18) | (m << 14)) ^ (m >>> 3)),
              (e[h] = ((_ + e[h - 7]) | 0) + ((v + e[h - 16]) | 0)))
          for (h = 0; h < 64; h++)
            ((_ =
              ((((((u >>> 6) | (u << 26)) ^ ((u >>> 11) | (u << 21)) ^ ((u >>> 25) | (u << 7))) +
                ((u & d) ^ (~u & f))) |
                0) +
                ((p + ((t[h] + e[h]) | 0)) | 0)) |
              0),
              (v =
                ((((o >>> 2) | (o << 30)) ^ ((o >>> 13) | (o << 19)) ^ ((o >>> 22) | (o << 10))) +
                  ((o & s) ^ (o & c) ^ (s & c))) |
                0),
              (p = f),
              (f = d),
              (d = u),
              (u = (l + _) | 0),
              (l = c),
              (c = s),
              (s = o),
              (o = (_ + v) | 0))
          ;((n[0] += o),
            (n[1] += s),
            (n[2] += c),
            (n[3] += l),
            (n[4] += u),
            (n[5] += d),
            (n[6] += f),
            (n[7] += p),
            (i += 64),
            (a -= 64))
        }
        return i
      }
      var r = (function () {
        function t() {
          ;((this.digestLength = e.digestLength),
            (this.blockSize = e.blockSize),
            (this.state = new Int32Array(8)),
            (this.temp = new Int32Array(64)),
            (this.buffer = new Uint8Array(128)),
            (this.bufferLength = 0),
            (this.bytesHashed = 0),
            (this.finished = !1),
            this.reset())
        }
        return (
          (t.prototype.reset = function () {
            return (
              (this.state[0] = 1779033703),
              (this.state[1] = 3144134277),
              (this.state[2] = 1013904242),
              (this.state[3] = 2773480762),
              (this.state[4] = 1359893119),
              (this.state[5] = 2600822924),
              (this.state[6] = 528734635),
              (this.state[7] = 1541459225),
              (this.bufferLength = 0),
              (this.bytesHashed = 0),
              (this.finished = !1),
              this
            )
          }),
          (t.prototype.clean = function () {
            for (var e = 0; e < this.buffer.length; e++) this.buffer[e] = 0
            for (var e = 0; e < this.temp.length; e++) this.temp[e] = 0
            this.reset()
          }),
          (t.prototype.update = function (e, t) {
            if ((t === void 0 && (t = e.length), this.finished))
              throw Error(`SHA256: can't update because hash was finished.`)
            var r = 0
            if (((this.bytesHashed += t), this.bufferLength > 0)) {
              for (; this.bufferLength < 64 && t > 0;)
                ((this.buffer[this.bufferLength++] = e[r++]), t--)
              this.bufferLength === 64 &&
                (n(this.temp, this.state, this.buffer, 0, 64), (this.bufferLength = 0))
            }
            for (t >= 64 && ((r = n(this.temp, this.state, e, r, t)), (t %= 64)); t > 0;)
              ((this.buffer[this.bufferLength++] = e[r++]), t--)
            return this
          }),
          (t.prototype.finish = function (e) {
            if (!this.finished) {
              var t = this.bytesHashed,
                r = this.bufferLength,
                i = (t / 536870912) | 0,
                a = t << 3,
                o = t % 64 < 56 ? 64 : 128
              this.buffer[r] = 128
              for (var s = r + 1; s < o - 8; s++) this.buffer[s] = 0
              ;((this.buffer[o - 8] = (i >>> 24) & 255),
                (this.buffer[o - 7] = (i >>> 16) & 255),
                (this.buffer[o - 6] = (i >>> 8) & 255),
                (this.buffer[o - 5] = (i >>> 0) & 255),
                (this.buffer[o - 4] = (a >>> 24) & 255),
                (this.buffer[o - 3] = (a >>> 16) & 255),
                (this.buffer[o - 2] = (a >>> 8) & 255),
                (this.buffer[o - 1] = (a >>> 0) & 255),
                n(this.temp, this.state, this.buffer, 0, o),
                (this.finished = !0))
            }
            for (var s = 0; s < 8; s++)
              ((e[s * 4 + 0] = (this.state[s] >>> 24) & 255),
                (e[s * 4 + 1] = (this.state[s] >>> 16) & 255),
                (e[s * 4 + 2] = (this.state[s] >>> 8) & 255),
                (e[s * 4 + 3] = (this.state[s] >>> 0) & 255))
            return this
          }),
          (t.prototype.digest = function () {
            var e = new Uint8Array(this.digestLength)
            return (this.finish(e), e)
          }),
          (t.prototype._saveState = function (e) {
            for (var t = 0; t < this.state.length; t++) e[t] = this.state[t]
          }),
          (t.prototype._restoreState = function (e, t) {
            for (var n = 0; n < this.state.length; n++) this.state[n] = e[n]
            ;((this.bytesHashed = t), (this.finished = !1), (this.bufferLength = 0))
          }),
          t
        )
      })()
      e.Hash = r
      var i = (function () {
        function e(e) {
          ;((this.inner = new r()),
            (this.outer = new r()),
            (this.blockSize = this.inner.blockSize),
            (this.digestLength = this.inner.digestLength))
          var t = new Uint8Array(this.blockSize)
          if (e.length > this.blockSize) new r().update(e).finish(t).clean()
          else for (var n = 0; n < e.length; n++) t[n] = e[n]
          for (var n = 0; n < t.length; n++) t[n] ^= 54
          this.inner.update(t)
          for (var n = 0; n < t.length; n++) t[n] ^= 106
          ;(this.outer.update(t),
            (this.istate = new Uint32Array(8)),
            (this.ostate = new Uint32Array(8)),
            this.inner._saveState(this.istate),
            this.outer._saveState(this.ostate))
          for (var n = 0; n < t.length; n++) t[n] = 0
        }
        return (
          (e.prototype.reset = function () {
            return (
              this.inner._restoreState(this.istate, this.inner.blockSize),
              this.outer._restoreState(this.ostate, this.outer.blockSize),
              this
            )
          }),
          (e.prototype.clean = function () {
            for (var e = 0; e < this.istate.length; e++) this.ostate[e] = this.istate[e] = 0
            ;(this.inner.clean(), this.outer.clean())
          }),
          (e.prototype.update = function (e) {
            return (this.inner.update(e), this)
          }),
          (e.prototype.finish = function (e) {
            return (
              this.outer.finished
                ? this.outer.finish(e)
                : (this.inner.finish(e), this.outer.update(e, this.digestLength).finish(e)),
              this
            )
          }),
          (e.prototype.digest = function () {
            var e = new Uint8Array(this.digestLength)
            return (this.finish(e), e)
          }),
          e
        )
      })()
      e.HMAC = i
      function a(e) {
        var t = new r().update(e),
          n = t.digest()
        return (t.clean(), n)
      }
      ;((e.hash = a), (e.default = a))
      function o(e, t) {
        var n = new i(e).update(t),
          r = n.digest()
        return (n.clean(), r)
      }
      e.hmac = o
      function s(e, t, n, r) {
        var i = r[0]
        if (i === 0) throw Error(`hkdf: cannot expand more`)
        ;(t.reset(), i > 1 && t.update(e), n && t.update(n), t.update(r), t.finish(e), r[0]++)
      }
      var c = new Uint8Array(e.digestLength)
      function l(e, t, n, r) {
        ;(t === void 0 && (t = c), r === void 0 && (r = 32))
        for (
          var a = new Uint8Array([1]),
            l = new i(o(t, e)),
            u = new Uint8Array(l.digestLength),
            d = u.length,
            f = new Uint8Array(r),
            p = 0;
          p < r;
          p++
        )
          (d === u.length && (s(u, l, n, a), (d = 0)), (f[p] = u[d++]))
        return (l.clean(), u.fill(0), a.fill(0), f)
      }
      e.hkdf = l
      function u(e, t, n, r) {
        for (
          var a = new i(e),
            o = a.digestLength,
            s = new Uint8Array(4),
            c = new Uint8Array(o),
            l = new Uint8Array(o),
            u = new Uint8Array(r),
            d = 0;
          d * o < r;
          d++
        ) {
          var f = d + 1
          ;((s[0] = (f >>> 24) & 255),
            (s[1] = (f >>> 16) & 255),
            (s[2] = (f >>> 8) & 255),
            (s[3] = (f >>> 0) & 255),
            a.reset(),
            a.update(t),
            a.update(s),
            a.finish(l))
          for (var p = 0; p < o; p++) c[p] = l[p]
          for (var p = 2; p <= n; p++) {
            ;(a.reset(), a.update(l).finish(l))
            for (var m = 0; m < o; m++) c[m] ^= l[m]
          }
          for (var p = 0; p < o && d * o + p < r; p++) u[d * o + p] = c[p]
        }
        for (var d = 0; d < o; d++) c[d] = l[d] = 0
        for (var d = 0; d < 4; d++) s[d] = 0
        return (a.clean(), u)
      }
      e.pbkdf2 = u
    })
  }),
  Gr = Ce((e) => {
    ;(Object.defineProperty(e, '__esModule', { value: !0 }),
      (e.Webhook = e.WebhookVerificationError = void 0))
    var t = Hr(),
      n = Ur(),
      r = Wr(),
      i = 300,
      a = class e extends Error {
        constructor(t) {
          ;(super(t),
            Object.setPrototypeOf(this, e.prototype),
            (this.name = `ExtendableError`),
            (this.stack = Error(t).stack))
        }
      },
      o = class e extends a {
        constructor(t) {
          ;(super(t),
            Object.setPrototypeOf(this, e.prototype),
            (this.name = `WebhookVerificationError`))
        }
      }
    e.WebhookVerificationError = o
    var s = class e {
      constructor(t, r) {
        if (!t) throw Error(`Secret can't be empty.`)
        if (r?.format === `raw`)
          t instanceof Uint8Array
            ? (this.key = t)
            : (this.key = Uint8Array.from(t, (e) => e.charCodeAt(0)))
        else {
          if (typeof t != `string`) throw Error(`Expected secret to be of type string`)
          ;(t.startsWith(e.prefix) && (t = t.substring(e.prefix.length)), (this.key = n.decode(t)))
        }
      }
      verify(e, n) {
        let r = {}
        for (let e of Object.keys(n)) r[e.toLowerCase()] = n[e]
        let i = r[`webhook-id`],
          a = r[`webhook-signature`],
          s = r[`webhook-timestamp`]
        if (!a || !i || !s) throw new o(`Missing required headers`)
        let c = this.verifyTimestamp(s),
          l = this.sign(i, c, e).split(`,`)[1],
          u = a.split(` `),
          d = new globalThis.TextEncoder()
        for (let n of u) {
          let [r, i] = n.split(`,`)
          if (r === `v1` && (0, t.timingSafeEqual)(d.encode(i), d.encode(l)))
            return JSON.parse(e.toString())
        }
        throw new o(`No matching signature found`)
      }
      sign(e, t, i) {
        if (typeof i != `string`)
          if (i.constructor.name === `Buffer`) i = i.toString()
          else throw Error(`Expected payload to be of type string or Buffer.`)
        let a = new TextEncoder(),
          o = Math.floor(t.getTime() / 1e3),
          s = a.encode(`${e}.${o}.${i}`)
        return `v1,${n.encode(r.hmac(this.key, s))}`
      }
      verifyTimestamp(e) {
        let t = Math.floor(Date.now() / 1e3),
          n = parseInt(e, 10)
        if (isNaN(n)) throw new o(`Invalid Signature Headers`)
        if (t - n > i) throw new o(`Message timestamp too old`)
        if (n > t + i) throw new o(`Message timestamp too new`)
        return new Date(n * 1e3)
      }
    }
    ;((e.Webhook = s), (s.prefix = `whsec_`))
  })(),
  Kr = class extends V {
    unwrap(e, { headers: t, key: n }) {
      if (t !== void 0) {
        let r = n === void 0 ? this._client.webhookKey : n
        if (r === null) throw Error(`Webhook key must not be null in order to unwrap`)
        new Gr.Webhook(r).verify(e, t)
      }
      return JSON.parse(e)
    }
  },
  qr = class extends V {
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/agents/${e}/versions?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  },
  Jr = class extends V {
    constructor() {
      ;(super(...arguments), (this.versions = new qr(this._client)))
    }
    create(e, t) {
      let { betas: n, ...r } = e
      return this._client.post(`/v1/agents?beta=true`, {
        body: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    retrieve(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.get(U`/v1/agents/${e}?beta=true`, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/agents/${e}?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/agents?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    archive(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/agents/${e}/archive?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  }
Jr.Versions = qr
function Yr(e, t) {
  if (!e) return () => {}
  if (e.aborted) return (t.abort(), () => {})
  let n = () => t.abort()
  return (e.addEventListener(`abort`, n), () => e.removeEventListener(`abort`, n))
}
function Xr(e, t) {
  return e instanceof pe && e.status === t
}
function Zr(e) {
  return e instanceof pe && typeof e.status == `number` && e.status >= 400 && e.status < 500
}
function Qr(e) {
  return Zr(e) && !Xr(e, 408) && !Xr(e, 409) && !Xr(e, 429)
}
function $r(e, t, n) {
  return Math.min(t * 2 ** e, n)
}
function ei(e, t) {
  return e + Math.random() * (t - e)
}
function ti(e) {
  return e * (1 - Math.random() * 0.25)
}
function ni(e, { authToken: t, helper: n }) {
  if (!t)
    throw new T(
      `copyClientForHelper: expected a non-empty authToken but received ${JSON.stringify(t)}`
    )
  let r = e,
    i = r._options.defaultHeaders,
    a = r._authState?.extraHeaders,
    o = H([
      a
        ? Object.fromEntries(
            Object.entries(a).filter(([e]) => {
              let t = e.toLowerCase()
              return t !== `authorization` && t !== `x-api-key`
            })
          )
        : void 0,
      i,
      { [jr]: n }
    ])
  return e.withOptions({
    apiKey: null,
    authToken: t,
    baseURL: e.baseURL,
    credentials: void 0,
    defaultHeaders: o
  })
}
var ri,
  ii,
  W,
  ai,
  oi,
  si,
  ci,
  li,
  ui,
  di = 1e3,
  fi = 6e4,
  pi = class {
    constructor(e) {
      ;(ri.set(this, void 0),
        ii.set(this, !1),
        W.set(this, void 0),
        ai.set(this, void 0),
        oi.set(this, void 0),
        si.set(this, void 0),
        ci.set(this, void 0),
        li.set(this, void 0),
        ui.set(this, void 0),
        (this.client = e.client),
        (this.environmentId = e.environmentId),
        (this.environmentKey = e.environmentKey),
        (this.workerId = e.workerId ?? hi()),
        A(
          this,
          ri,
          ni(e.client, { authToken: e.environmentKey, helper: `environments-work-poller` }),
          `f`
        ),
        A(this, oi, e.autoStop ?? !0, `f`),
        A(this, si, e.drain ?? !1, `f`),
        A(this, ci, e.blockMs === void 0 ? 999 : e.blockMs, `f`),
        A(this, li, e.reclaimOlderThanMs ?? null, `f`),
        A(this, ui, e.requestOptions, `f`),
        A(this, W, new AbortController(), `f`),
        A(this, ai, Yr(e.signal, j(this, W, `f`)), `f`))
    }
    get signal() {
      return j(this, W, `f`).signal
    }
    abort() {
      j(this, W, `f`).abort()
    }
    async *[((ri = new WeakMap()),
    (ii = new WeakMap()),
    (W = new WeakMap()),
    (ai = new WeakMap()),
    (oi = new WeakMap()),
    (si = new WeakMap()),
    (ci = new WeakMap()),
    (li = new WeakMap()),
    (ui = new WeakMap()),
    Symbol.asyncIterator)]() {
      if (j(this, ii, `f`)) throw new T(`Cannot iterate over a consumed WorkPoller`)
      A(this, ii, !0, `f`)
      let e = L(this.client)
      e.info(`poller starting`, { component: `work-poller`, environment_id: this.environmentId })
      try {
        let t = 0
        for (; !j(this, W, `f`).signal.aborted;) {
          let n
          try {
            n = await j(this, ri, `f`).beta.environments.work.poll(
              this.environmentId,
              {
                'Anthropic-Worker-ID': this.workerId,
                ...(j(this, ci, `f`) === null ? {} : { block_ms: j(this, ci, `f`) }),
                ...(j(this, li, `f`) === null ? {} : { reclaim_older_than_ms: j(this, li, `f`) })
              },
              { headers: H([j(this, ui, `f`)?.headers]), signal: j(this, W, `f`).signal }
            )
          } catch (n) {
            if (j(this, W, `f`).signal.aborted) return
            if (Qr(n))
              throw (e.error(`poll failed permanently, stopping poller`, { error: String(n) }), n)
            let r = ti(mi(t))
            ;(e.warn(`poll failed, backing off`, { error: String(n), backoff_ms: r }),
              t++,
              await st(r, j(this, W, `f`).signal))
            continue
          }
          if (((t = 0), n == null)) {
            if (j(this, si, `f`)) return
            await st(ei(1e3, 3e3), j(this, W, `f`).signal)
            continue
          }
          e.info(`claimed work`, {
            component: `work-poller`,
            environment_id: this.environmentId,
            work_id: n.id,
            work_type: n.data.type
          })
          try {
            await j(this, ri, `f`).beta.environments.work.ack(
              n.id,
              { environment_id: n.environment_id },
              { headers: H([j(this, ui, `f`)?.headers]), signal: j(this, W, `f`).signal }
            )
          } catch (t) {
            e.error(`ack failed`, { work_id: n.id, error: String(t) })
            continue
          }
          try {
            yield n
          } finally {
            if (j(this, oi, `f`))
              try {
                await j(this, ri, `f`).beta.environments.work.stop(
                  n.id,
                  { environment_id: n.environment_id },
                  { headers: H([j(this, ui, `f`)?.headers]) }
                )
              } catch (t) {
                Xr(t, 409) || e.warn(`stop failed`, { work_id: n.id, error: String(t) })
              }
          }
        }
      } finally {
        j(this, ai, `f`).call(this)
      }
    }
  }
function mi(e) {
  return $r(e, di, fi)
}
function hi() {
  let e = {}.HOSTNAME
  return e ? `${e}-${Qe()}` : Qe()
}
var gi,
  _i,
  vi,
  yi = class {
    constructor() {
      ;(gi.set(this, []), _i.set(this, []), vi.set(this, !1))
    }
    push(e) {
      if (j(this, vi, `f`)) return !1
      let t = j(this, _i, `f`).shift()
      return (t ? t({ done: !1, value: e }) : j(this, gi, `f`).push(e), !0)
    }
    close() {
      if (!j(this, vi, `f`))
        for (A(this, vi, !0, `f`); j(this, _i, `f`).length > 0;)
          j(this, _i, `f`).shift()({ done: !0, value: void 0 })
    }
    next(e) {
      return j(this, gi, `f`).length > 0
        ? Promise.resolve({ done: !1, value: j(this, gi, `f`).shift() })
        : j(this, vi, `f`) || e?.aborted
          ? Promise.resolve({ done: !0, value: void 0 })
          : new Promise((t) => {
              let n = (n) => {
                  ;(e?.removeEventListener(`abort`, r), t(n))
                },
                r = () => {
                  let e = j(this, _i, `f`).indexOf(n)
                  ;(e >= 0 && j(this, _i, `f`).splice(e, 1), t({ done: !0, value: void 0 }))
                }
              ;(j(this, _i, `f`).push(n), e?.addEventListener(`abort`, r, { once: !0 }))
            })
    }
    tryShift() {
      return j(this, gi, `f`).shift()
    }
  }
;((gi = new WeakMap()), (_i = new WeakMap()), (vi = new WeakMap()))
var bi = class extends Error {
  constructor(e) {
    let t =
      typeof e == `string`
        ? e
        : e.map((e) => (e.type === `text` ? e.text : `[${e.type}]`)).join(` `)
    ;(super(t), (this.name = `ToolError`), (this.content = e))
  }
}
function xi(e) {
  return `name` in e ? e.name : e.mcp_server_name
}
function Si(e) {
  return e instanceof bi ? e.content : `Error: ${e instanceof Error ? e.message : String(e)}`
}
async function Ci(e, t, n) {
  try {
    let r = e.parse ? e.parse(t) : t
    return { content: await e.run(r, n), isError: !1 }
  } catch (e) {
    return { content: Si(e), isError: !0 }
  }
}
var G,
  wi,
  K,
  Ti,
  Ei,
  Di,
  q,
  Oi,
  ki,
  Ai,
  ji,
  Mi,
  Ni,
  Pi,
  Fi,
  Ii,
  Li,
  Ri,
  zi,
  Bi,
  Vi,
  Hi,
  Ui,
  Wi = 500,
  Gi = 1e4,
  Ki = 12e4,
  qi = 3e4,
  Ji = 3
function Yi(e) {
  return e.type === `session.status_idle` && e.stop_reason?.type === `end_turn`
}
var Xi = class {
  constructor(e, t) {
    ;(G.add(this),
      wi.set(this, !1),
      K.set(this, void 0),
      Ti.set(this, void 0),
      Ei.set(this, void 0),
      Di.set(this, void 0),
      q.set(this, void 0),
      Oi.set(this, new Set()),
      ki.set(this, new Set()),
      Ai.set(this, new yi()),
      ji.set(this, 0),
      Mi.set(this, null),
      Ni.set(this, void 0),
      (this.client = t.client),
      (this.sessionId = e),
      (this.tools = t.tools),
      (this.maxIdleMs = t.maxIdleMs ?? 6e4),
      A(this, q, L(t.client), `f`),
      A(this, Di, new Map(t.tools.map((e) => [xi(e), e])), `f`),
      A(this, K, new AbortController(), `f`),
      A(this, Ti, Yr(t.signal, j(this, K, `f`)), `f`),
      A(this, Ei, t.requestOptions, `f`))
  }
  get signal() {
    return j(this, K, `f`).signal
  }
  abort() {
    j(this, K, `f`).abort()
  }
  async *[((wi = new WeakMap()),
  (K = new WeakMap()),
  (Ti = new WeakMap()),
  (Ei = new WeakMap()),
  (Di = new WeakMap()),
  (q = new WeakMap()),
  (Oi = new WeakMap()),
  (ki = new WeakMap()),
  (Ai = new WeakMap()),
  (ji = new WeakMap()),
  (Mi = new WeakMap()),
  (Ni = new WeakMap()),
  (G = new WeakSet()),
  Symbol.asyncIterator)]() {
    if (j(this, wi, `f`)) throw new T(`Cannot iterate over a consumed SessionToolRunner`)
    ;(A(this, wi, !0, `f`),
      j(this, q, `f`).info(`session tool runner starting`, {
        component: `session-tool-runner`,
        session_id: this.sessionId
      }))
    let e = j(this, G, `m`, Fi)
      .call(this)
      .catch((e) => {
        ;(j(this, K, `f`).signal.aborted ||
          j(this, q, `f`).error(`stream loop failed`, { error: String(e) }),
          j(this, K, `f`).abort())
      })
    try {
      for (;;) {
        let e = await j(this, Ai, `f`).next(j(this, K, `f`).signal)
        if (e.done) break
        yield e.value
      }
      await e
      let t
      for (; (t = j(this, Ai, `f`).tryShift()) !== void 0;) yield t
    } finally {
      ;(j(this, K, `f`).abort(), j(this, G, `m`, Bi).call(this), await e)
      try {
        await j(this, G, `m`, Ui).call(this)
      } catch (e) {
        j(this, q, `f`).warn(`drain failed`, { error: String(e) })
      }
      j(this, Ai, `f`).close()
      for (let e of this.tools)
        try {
          await e.close?.()
        } catch (t) {
          j(this, q, `f`).warn(`tool.close failed`, { tool: xi(e), error: String(t) })
        }
      j(this, Ti, `f`).call(this)
    }
  }
}
;((Pi = function () {
  return {
    ...j(this, Ei, `f`),
    headers: H([Nr(`session-tool-runner`), j(this, Ei, `f`)?.headers]),
    signal: j(this, K, `f`).signal
  }
}),
  (Fi = async function () {
    let e = j(this, K, `f`),
      t = Wi
    for (; !e.signal.aborted;) {
      try {
        let e = await this.client.beta.sessions.events.stream(
          this.sessionId,
          {},
          j(this, G, `m`, Pi).call(this)
        )
        await j(this, G, `m`, Ii).call(this)
        for await (let n of e) if (((t = Wi), await j(this, G, `m`, Ri).call(this, n))) return
      } catch (n) {
        if ((e.signal.throwIfAborted(), Qr(n)))
          throw (
            j(this, q, `f`).error(`permanent stream failure, shutting down`, { error: String(n) }),
            e.abort(),
            n
          )
        j(this, q, `f`).warn(`stream disconnected, reconnecting`, {
          error: String(n),
          backoff_ms: t
        })
      }
      ;(e.signal.throwIfAborted(), await st(t, e.signal), (t = Math.min(t * 2, Gi)))
    }
  }),
  (Ii = async function () {
    let e = j(this, K, `f`),
      t = [],
      n = !1
    try {
      for await (let e of this.client.beta.sessions.events.list(
        this.sessionId,
        { limit: 1e3 },
        j(this, G, `m`, Pi).call(this)
      ))
        (j(this, G, `m`, Li).call(this, e, t), (n = Yi(e)))
    } catch (n) {
      ;(e.signal.throwIfAborted(),
        j(this, q, `f`).warn(`reconcile list failed`, { error: String(n) }))
      for (let e of t) j(this, Oi, `f`).delete(e.id)
      return
    }
    let r = t.filter((e) => !j(this, ki, `f`).has(e.id))
    n && r.length === 0 ? j(this, G, `m`, zi).call(this) : j(this, G, `m`, Bi).call(this)
    for (let e of r) await j(this, G, `m`, Vi).call(this, e)
  }),
  (Li = function (e, t) {
    e.type === `agent.tool_use` || e.type === `agent.custom_tool_use`
      ? (j(this, Oi, `f`).add(e.id), j(this, ki, `f`).has(e.id) || t.push(e))
      : e.type === `user.tool_result`
        ? j(this, ki, `f`).add(e.tool_use_id)
        : e.type === `user.custom_tool_result` && j(this, ki, `f`).add(e.custom_tool_use_id)
  }),
  (Ri = async function (e) {
    switch ((Yi(e) ? j(this, G, `m`, zi).call(this) : j(this, G, `m`, Bi).call(this), e.type)) {
      case `agent.tool_use`:
      case `agent.custom_tool_use`:
        return (
          j(this, Oi, `f`).has(e.id) ||
            (j(this, Oi, `f`).add(e.id), await j(this, G, `m`, Vi).call(this, e)),
          !1
        )
      case `user.tool_result`:
        return (j(this, ki, `f`).add(e.tool_use_id), !1)
      case `user.custom_tool_result`:
        return (j(this, ki, `f`).add(e.custom_tool_use_id), !1)
      case `session.status_terminated`:
      case `session.deleted`:
        return (
          j(this, q, `f`).info(`session terminated`, {
            component: `session-tool-runner`,
            session_id: this.sessionId
          }),
          j(this, K, `f`).abort(),
          !0
        )
      default:
        return !1
    }
  }),
  (zi = function () {
    ;(j(this, G, `m`, Bi).call(this),
      !(this.maxIdleMs <= 0) &&
        A(
          this,
          Ni,
          setTimeout(() => {
            ;(j(this, q, `f`).info(`session idle after end_turn; stopping`, {
              component: `session-tool-runner`,
              session_id: this.sessionId,
              max_idle_ms: this.maxIdleMs
            }),
              j(this, K, `f`).abort())
          }, this.maxIdleMs),
          `f`
        ))
  }),
  (Bi = function () {
    j(this, Ni, `f`) !== void 0 && (clearTimeout(j(this, Ni, `f`)), A(this, Ni, void 0, `f`))
  }),
  (Vi = async function (e) {
    var t, n
    if (!j(this, ki, `f`).has(e.id)) {
      ;(j(this, q, `f`).info(`executing tool`, {
        component: `session-tool-runner`,
        session_id: this.sessionId,
        tool: e.name,
        tool_use_id: e.id
      }),
        A(this, ji, ((t = j(this, ji, `f`)), t++, t), `f`))
      try {
        let t = j(this, Di, `f`).get(e.name)
        if (!t) {
          ;(j(this, q, `f`).info(
            `tool not owned by this runner; leaving the tool_use_id pending for its owner`,
            {
              component: `session-tool-runner`,
              session_id: this.sessionId,
              tool: e.name,
              tool_use_id: e.id
            }
          ),
            j(this, Ai, `f`).push({
              event: e,
              toolUseId: e.id,
              name: e.name,
              isError: !1,
              posted: !1
            }))
          return
        }
        let n,
          r,
          i = new AbortController(),
          a = Yr(j(this, K, `f`).signal, i),
          o = setTimeout(() => i.abort(), Ki)
        try {
          let a = await Ci(t, e.input, { toolUse: e, toolUseBlock: e, signal: i.signal })
          ;((n = a.content), (r = a.isError))
        } finally {
          ;(clearTimeout(o), a())
        }
        let s = Zi(e, r, Qi(n)),
          c = await j(this, G, `m`, Hi).call(this, s, e.id)
        j(this, Ai, `f`).push({
          event: e,
          result: s,
          toolUseId: e.id,
          name: e.name,
          isError: r,
          posted: c
        })
      } finally {
        ;(A(this, ji, ((n = j(this, ji, `f`)), n--, n), `f`),
          j(this, ji, `f`) === 0 && j(this, Mi, `f`)?.call(this))
      }
    }
  }),
  (Hi = async function (e, t) {
    let n = j(this, K, `f`),
      r
    for (let i = 0; i < Ji; i++) {
      n.signal.throwIfAborted()
      try {
        return (
          await this.client.beta.sessions.events.send(
            this.sessionId,
            { events: [e] },
            j(this, G, `m`, Pi).call(this)
          ),
          j(this, ki, `f`).add(t),
          !0
        )
      } catch (e) {
        if (((r = e), Qr(e))) break
        i < Ji - 1 && (await st((i + 1) * 1e3, n.signal))
      }
    }
    return (
      j(this, q, `f`).error(`failed to send tool result`, { tool_use_id: t, error: String(r) }),
      !1
    )
  }),
  (Ui = async function () {
    j(this, ji, `f`) !== 0 &&
      (await Promise.race([new Promise((e) => A(this, Mi, e, `f`)), st(qi)]),
      A(this, Mi, null, `f`),
      j(this, ji, `f`) > 0 && j(this, q, `f`).warn(`drain timeout exceeded`))
  }))
function Zi(e, t, n) {
  return e.type === `agent.custom_tool_use`
    ? { type: `user.custom_tool_result`, custom_tool_use_id: e.id, is_error: t, content: n }
    : { type: `user.tool_result`, tool_use_id: e.id, is_error: t, content: n }
}
function Qi(e) {
  if (typeof e == `string`) return [{ type: `text`, text: e || `(no output)` }]
  let t = e.map((e) =>
    e.type === `text`
      ? { type: `text`, text: e.text || `(no output)` }
      : e.type === `image` || e.type === `document`
        ? e
        : e.type === `search_result`
          ? {
              type: `search_result`,
              source: e.source,
              title: e.title,
              content: e.content.map((e) => ({ type: `text`, text: e.text })),
              citations: { enabled: e.citations?.enabled ?? !1 }
            }
          : { type: `text`, text: JSON.stringify(e) }
  )
  return t.length > 0 ? t : [{ type: `text`, text: `(no output)` }]
}
var $i,
  ea,
  ta,
  na = 3e4,
  ra = `NO_HEARTBEAT`,
  ia = class {
    constructor(e) {
      ;($i.add(this),
        ea.set(this, void 0),
        (this.client = e.client),
        (this.environmentId = e.environmentId),
        (this.environmentKey = e.environmentKey),
        (this.tools = e.tools),
        (this.workdir = e.workdir ?? process.cwd()),
        (this.unrestrictedPaths = e.unrestrictedPaths),
        (this.maxFileBytes = e.maxFileBytes),
        (this.maxIdleMs = e.maxIdleMs),
        (this.workerId = e.workerId),
        (this.requestOptions = e.requestOptions),
        A(this, ea, e.signal, `f`))
    }
    async run(e) {
      let { environmentId: t, environmentKey: n } = this
      if (t === void 0 || n === void 0)
        throw new T(
          `EnvironmentWorker.run: environmentId and environmentKey are required to poll for work`
        )
      let r = e ?? j(this, ea, `f`),
        i = new pi({
          client: this.client,
          environmentId: t,
          environmentKey: n,
          ...(this.workerId === void 0 ? {} : { workerId: this.workerId }),
          ...(r ? { signal: r } : {}),
          ...(this.requestOptions === void 0 ? {} : { requestOptions: this.requestOptions }),
          autoStop: !1
        })
      for await (let e of i) await j(this, $i, `m`, ta).call(this, e, n, i.signal)
    }
    async handleItem(e) {
      let t = e?.workId ?? I(`ANTHROPIC_WORK_ID`),
        n = e?.environmentId ?? I(`ANTHROPIC_ENVIRONMENT_ID`),
        r = e?.sessionId ?? I(`ANTHROPIC_SESSION_ID`),
        i = e?.environmentKey ?? this.environmentKey ?? I(`ANTHROPIC_ENVIRONMENT_KEY`)
      if (!t) throw new T(`handleItem: workId is required — pass it or set ANTHROPIC_WORK_ID`)
      if (!n)
        throw new T(
          `handleItem: environmentId is required — pass it or set ANTHROPIC_ENVIRONMENT_ID`
        )
      if (!r) throw new T(`handleItem: sessionId is required — pass it or set ANTHROPIC_SESSION_ID`)
      if (!i)
        throw new T(
          `handleItem: environmentKey is required — pass it, construct the worker with it, or set ANTHROPIC_ENVIRONMENT_KEY`
        )
      let a = { id: t, environment_id: n, data: { type: `session`, id: r } }
      await j(this, $i, `m`, ta).call(this, a, i, e?.signal ?? j(this, ea, `f`))
    }
  }
;((ea = new WeakMap()),
  ($i = new WeakSet()),
  (ta = async function (e, t, n) {
    let r = L(this.client),
      i = ni(this.client, { authToken: t, helper: `environments-worker` }),
      a = e.data.id,
      o = {
        workdir: this.workdir,
        client: this.client,
        sessionId: a,
        ...(this.unrestrictedPaths === void 0 ? {} : { unrestrictedPaths: this.unrestrictedPaths }),
        ...(this.maxFileBytes === void 0 ? {} : { maxFileBytes: this.maxFileBytes })
      },
      s = await S(
        () => import(`./node.browser-U-KyT5AW.js`),
        __vite__mapDeps([0, 1]),
        import.meta.url
      ),
      c = async () => {}
    try {
      c = await s.setupSkills(o)
    } catch (t) {
      r.warn(`skill setup failed`, { session_id: a, work_id: e.id, error: String(t) })
    }
    let l =
        typeof this.tools == `function`
          ? this.tools(o)
          : (this.tools ?? s.betaAgentToolset20260401(o)),
      u = new AbortController(),
      d = Yr(n, u),
      f = oa(i, e, u, r, this.requestOptions).catch((t) => {
        ;(u.signal.aborted || r.error(`heartbeat loop failed`, { work_id: e.id, error: String(t) }),
          u.abort())
      })
    try {
      let e = new Xi(a, {
        client: i,
        tools: l,
        ...(this.maxIdleMs === void 0 ? {} : { maxIdleMs: this.maxIdleMs }),
        ...(this.requestOptions === void 0 ? {} : { requestOptions: this.requestOptions }),
        signal: u.signal
      })
      for await (let t of e);
    } finally {
      ;(u.abort(),
        d(),
        await f,
        await c().catch((t) => {
          r.warn(`skill cleanup failed`, { session_id: a, work_id: e.id, error: String(t) })
        }),
        await aa(i, e, r, this.requestOptions))
    }
  }))
async function aa(e, t, n, r) {
  try {
    await e.beta.environments.work.stop(
      t.id,
      { environment_id: t.environment_id, force: !0 },
      { ...r, headers: H([r?.headers]) }
    )
  } catch (e) {
    Xr(e, 409) || n.error(`force-stop on exit failed`, { work_id: t.id, error: String(e) })
  }
}
async function oa(e, t, n, r, i) {
  let a = na,
    o = ra,
    s = async () => {
      try {
        let s = await e.beta.environments.work.heartbeat(
          t.id,
          { environment_id: t.environment_id, expected_last_heartbeat: o },
          { ...i, headers: H([i?.headers]), signal: n.signal }
        )
        ;((o = s.last_heartbeat),
          s.ttl_seconds > 0 && (a = Math.max(1e3, Math.min((s.ttl_seconds * 1e3) / 2, na))),
          (s.state === `stopping` || s.state === `stopped`) &&
            (r.info(`heartbeat signals shutdown`, { work_id: t.id, state: s.state }), n.abort()),
          s.lease_extended ||
            (r.warn(`lease not extended, shutting down`, { work_id: t.id }), n.abort()))
      } catch (e) {
        if ((n.signal.throwIfAborted(), Qr(e)))
          throw (
            r.error(`permanent heartbeat failure`, { work_id: t.id, error: String(e) }),
            n.abort(),
            e
          )
        r.warn(`transient heartbeat failure`, { work_id: t.id, error: String(e) })
      }
    }
  for (await s(); !n.signal.aborted;) (await st(a, n.signal), n.signal.throwIfAborted(), await s())
}
var sa = class extends V {
  retrieve(e, t, n) {
    let { environment_id: r, betas: i } = t
    return this._client.get(U`/v1/environments/${r}/work/${e}?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  update(e, t, n) {
    let { environment_id: r, betas: i, ...a } = t
    return this._client.post(U`/v1/environments/${r}/work/${e}?beta=true`, {
      body: a,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  list(e, t = {}, n) {
    let { betas: r, ...i } = t ?? {}
    return this._client.getAPIList(U`/v1/environments/${e}/work?beta=true`, B, {
      query: i,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  ack(e, t, n) {
    let { environment_id: r, betas: i } = t
    return this._client.post(U`/v1/environments/${r}/work/${e}/ack?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  heartbeat(e, t, n) {
    let { environment_id: r, desired_ttl_seconds: i, expected_last_heartbeat: a, betas: o } = t
    return this._client.post(U`/v1/environments/${r}/work/${e}/heartbeat?beta=true`, {
      query: { desired_ttl_seconds: i, expected_last_heartbeat: a },
      ...n,
      headers: H([
        { 'anthropic-beta': [...(o ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  poll(e, t = {}, n) {
    let { betas: r, 'Anthropic-Worker-ID': i, ...a } = t ?? {}
    return this._client.get(U`/v1/environments/${e}/work/poll?beta=true`, {
      query: a,
      ...n,
      headers: H([
        {
          'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString(),
          ...(i == null ? void 0 : { 'Anthropic-Worker-ID': i })
        },
        n?.headers
      ])
    })
  }
  stats(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.get(U`/v1/environments/${e}/work/stats?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  stop(e, t, n) {
    let { environment_id: r, betas: i, ...a } = t
    return this._client.post(U`/v1/environments/${r}/work/${e}/stop?beta=true`, {
      body: a,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  poller(e) {
    return new pi({ ...e, client: this._client })
  }
  worker(e) {
    return new ia({ ...e, client: this._client })
  }
}
;((sa.WorkPoller = pi), (sa.EnvironmentWorker = ia))
var ca = class extends V {
  constructor() {
    ;(super(...arguments), (this.work = new sa(this._client)))
  }
  create(e, t) {
    let { betas: n, ...r } = e
    return this._client.post(`/v1/environments?beta=true`, {
      body: r,
      ...t,
      headers: H([
        { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
        t?.headers
      ])
    })
  }
  retrieve(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.get(U`/v1/environments/${e}?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  update(e, t, n) {
    let { betas: r, ...i } = t
    return this._client.post(U`/v1/environments/${e}?beta=true`, {
      body: i,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  list(e = {}, t) {
    let { betas: n, ...r } = e ?? {}
    return this._client.getAPIList(`/v1/environments?beta=true`, B, {
      query: r,
      ...t,
      headers: H([
        { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
        t?.headers
      ])
    })
  }
  delete(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.delete(U`/v1/environments/${e}?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  archive(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.post(U`/v1/environments/${e}/archive?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
}
ca.Work = sa
var la = class extends V {
    create(e, t, n) {
      let { view: r, betas: i, ...a } = t
      return this._client.post(U`/v1/memory_stores/${e}/memories?beta=true`, {
        query: { view: r },
        body: a,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    retrieve(e, t, n) {
      let { memory_store_id: r, betas: i, ...a } = t
      return this._client.get(U`/v1/memory_stores/${r}/memories/${e}?beta=true`, {
        query: a,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { memory_store_id: r, view: i, betas: a, ...o } = t
      return this._client.post(U`/v1/memory_stores/${r}/memories/${e}?beta=true`, {
        query: { view: i },
        body: o,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(a ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/memory_stores/${e}/memories?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    delete(e, t, n) {
      let { memory_store_id: r, expected_content_sha256: i, betas: a } = t
      return this._client.delete(U`/v1/memory_stores/${r}/memories/${e}?beta=true`, {
        query: { expected_content_sha256: i },
        ...n,
        headers: H([
          { 'anthropic-beta': [...(a ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  },
  ua = class extends V {
    retrieve(e, t, n) {
      let { memory_store_id: r, betas: i, ...a } = t
      return this._client.get(U`/v1/memory_stores/${r}/memory_versions/${e}?beta=true`, {
        query: a,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/memory_stores/${e}/memory_versions?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    redact(e, t, n) {
      let { memory_store_id: r, betas: i } = t
      return this._client.post(U`/v1/memory_stores/${r}/memory_versions/${e}/redact?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  },
  da = class extends V {
    constructor() {
      ;(super(...arguments),
        (this.memories = new la(this._client)),
        (this.memoryVersions = new ua(this._client)))
    }
    create(e, t) {
      let { betas: n, ...r } = e
      return this._client.post(`/v1/memory_stores?beta=true`, {
        body: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/memory_stores/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/memory_stores/${e}?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/memory_stores?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    delete(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.delete(U`/v1/memory_stores/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    archive(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/memory_stores/${e}/archive?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  }
;((da.Memories = la), (da.MemoryVersions = ua))
var fa = class e {
    constructor(e, t) {
      ;((this.iterator = e), (this.controller = t))
    }
    async *decoder() {
      let e = new In()
      for await (let t of this.iterator) for (let n of e.decode(t)) yield JSON.parse(n)
      for (let t of e.flush()) yield JSON.parse(t)
    }
    [Symbol.asyncIterator]() {
      return this.decoder()
    }
    static fromResponse(t, n) {
      if (!t.body)
        throw (
          n.abort(),
          globalThis.navigator !== void 0 && globalThis.navigator.product === `ReactNative`
            ? new T(
                `The default react-native fetch implementation does not support streaming. Please use expo/fetch: https://docs.expo.dev/versions/latest/sdk/expo/#expofetch-api`
              )
            : new T(`Attempted to iterate over a response with no body`)
        )
      return new e(bt(t.body), n)
    }
  },
  pa = class extends V {
    create(e, t) {
      let { betas: n, user_profile_id: r, ...i } = e
      return this._client.post(`/v1/messages/batches?beta=true`, {
        body: i,
        ...t,
        headers: H([
          {
            'anthropic-beta': [...(n ?? []), `message-batches-2024-09-24`].toString(),
            ...(r == null ? void 0 : { 'anthropic-user-profile-id': r })
          },
          t?.headers
        ])
      })
    }
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/messages/batches/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `message-batches-2024-09-24`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/messages/batches?beta=true`, ar, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `message-batches-2024-09-24`].toString() },
          t?.headers
        ])
      })
    }
    delete(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.delete(U`/v1/messages/batches/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `message-batches-2024-09-24`].toString() },
          n?.headers
        ])
      })
    }
    cancel(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/messages/batches/${e}/cancel?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `message-batches-2024-09-24`].toString() },
          n?.headers
        ])
      })
    }
    async results(e, t = {}, n) {
      let r = await this.retrieve(e)
      if (!r.results_url)
        throw new T(
          `No batch \`results_url\`; Has it finished processing? ${r.processing_status} - ${r.id}`
        )
      let { betas: i } = t ?? {}
      return this._client
        .get(r.results_url, {
          ...n,
          headers: H([
            {
              'anthropic-beta': [...(i ?? []), `message-batches-2024-09-24`].toString(),
              Accept: `application/binary`
            },
            n?.headers
          ]),
          stream: !0,
          __binaryResponse: !0
        })
        ._thenUnwrap((e, t) => fa.fromResponse(t.response, t.controller))
    }
  },
  ma = {
    'claude-opus-4-20250514': 8192,
    'claude-opus-4-0': 8192,
    'claude-4-opus-20250514': 8192,
    'anthropic.claude-opus-4-20250514-v1:0': 8192,
    'claude-opus-4@20250514': 8192,
    'claude-opus-4-1-20250805': 8192,
    'anthropic.claude-opus-4-1-20250805-v1:0': 8192,
    'claude-opus-4-1@20250805': 8192
  }
function ha(e) {
  return e?.output_format ?? e?.output_config?.format
}
function ga(e, t, n) {
  let r = ha(t)
  return !t || !(`parse` in (r ?? {}))
    ? {
        ...e,
        content: e.content.map((e) => {
          if (e.type === `text`) {
            let t = Object.defineProperty({ ...e }, 'parsed_output', {
              value: null,
              enumerable: !1
            })
            return Object.defineProperty(t, 'parsed', {
              get() {
                return (
                  n.logger.warn(
                    'The `parsed` property on `text` blocks is deprecated, please use `parsed_output` instead.'
                  ),
                  null
                )
              },
              enumerable: !1
            })
          }
          return e
        }),
        parsed_output: null
      }
    : _a(e, t, n)
}
function _a(e, t, n) {
  let r = null,
    i = e.content.map((e) => {
      if (e.type === `text`) {
        let i = va(t, e.text)
        r === null && (r = i)
        let a = Object.defineProperty({ ...e }, 'parsed_output', { value: i, enumerable: !1 })
        return Object.defineProperty(a, 'parsed', {
          get() {
            return (
              n.logger.warn(
                'The `parsed` property on `text` blocks is deprecated, please use `parsed_output` instead.'
              ),
              i
            )
          },
          enumerable: !1
        })
      }
      return e
    })
  return { ...e, content: i, parsed_output: r }
}
function va(e, t) {
  let n = ha(e)
  if (n?.type !== `json_schema`) return null
  try {
    return `parse` in n ? n.parse(t) : JSON.parse(t)
  } catch (e) {
    throw new T(`Failed to parse structured output: ${e}`)
  }
}
var ya = (e) => {
    let t = 0,
      n = []
    for (; t < e.length;) {
      let r = e[t]
      if (r === `\\`) {
        t++
        continue
      }
      if (r === `{`) {
        ;(n.push({ type: `brace`, value: `{` }), t++)
        continue
      }
      if (r === `}`) {
        ;(n.push({ type: `brace`, value: `}` }), t++)
        continue
      }
      if (r === `[`) {
        ;(n.push({ type: `paren`, value: `[` }), t++)
        continue
      }
      if (r === `]`) {
        ;(n.push({ type: `paren`, value: `]` }), t++)
        continue
      }
      if (r === `:`) {
        ;(n.push({ type: `separator`, value: `:` }), t++)
        continue
      }
      if (r === `,`) {
        ;(n.push({ type: `delimiter`, value: `,` }), t++)
        continue
      }
      if (r === `"`) {
        let i = ``,
          a = !1
        for (r = e[++t]; r !== `"`;) {
          if (t === e.length) {
            a = !0
            break
          }
          if (r === `\\`) {
            if ((t++, t === e.length)) {
              a = !0
              break
            }
            ;((i += r + e[t]), (r = e[++t]))
          } else ((i += r), (r = e[++t]))
        }
        ;((r = e[++t]), a || n.push({ type: `string`, value: i }))
        continue
      }
      if (r && /\s/.test(r)) {
        t++
        continue
      }
      let i = /[0-9]/
      if ((r && i.test(r)) || r === `-` || r === `.`) {
        let a = ``
        for (
          r === `-` && ((a += r), (r = e[++t]));
          r &&
          (i.test(r) ||
            r === `.` ||
            r === `e` ||
            r === `E` ||
            ((r === `-` || r === `+`) && (a[a.length - 1] === `e` || a[a.length - 1] === `E`)));
        )
          ((a += r), (r = e[++t]))
        n.push({ type: `number`, value: a })
        continue
      }
      let a = /[a-z]/i
      if (r && a.test(r)) {
        let i = ``
        for (; r && a.test(r) && t !== e.length;) ((i += r), (r = e[++t]))
        if (i == `true` || i == `false` || i === `null`) n.push({ type: `name`, value: i })
        else {
          t++
          continue
        }
        continue
      }
      t++
    }
    return n
  },
  ba = (e) => {
    if (e.length === 0) return e
    let t = e[e.length - 1]
    switch (t.type) {
      case `separator`:
        return ((e = e.slice(0, e.length - 1)), ba(e))
      case `number`:
        let n = t.value[t.value.length - 1]
        if (n === `.` || n === `-` || n === `+` || n === `e` || n === `E`)
          return ((e = e.slice(0, e.length - 1)), ba(e))
      case `string`:
        let r = e[e.length - 2]
        if (r?.type === `delimiter` || (r?.type === `brace` && r.value === `{`))
          return ((e = e.slice(0, e.length - 1)), ba(e))
        break
      case `delimiter`:
        return ((e = e.slice(0, e.length - 1)), ba(e))
    }
    return e
  },
  xa = (e) => {
    let t = []
    return (
      e.map((e) => {
        ;(e.type === `brace` && (e.value === `{` ? t.push(`}`) : t.splice(t.lastIndexOf(`}`), 1)),
          e.type === `paren` && (e.value === `[` ? t.push(`]`) : t.splice(t.lastIndexOf(`]`), 1)))
      }),
      t.length > 0 &&
        t.reverse().map((t) => {
          t === `}`
            ? e.push({ type: `brace`, value: `}` })
            : t === `]` && e.push({ type: `paren`, value: `]` })
        }),
      e
    )
  },
  Sa = (e) => {
    let t = ``
    return (
      e.map((e) => {
        switch (e.type) {
          case `string`:
            t += `"` + e.value + `"`
            break
          default:
            t += e.value
            break
        }
      }),
      t
    )
  },
  Ca = (e) => JSON.parse(Sa(xa(ba(ya(e))))),
  wa = `__json_buf`
function Ta(e, t) {
  let n = {}
  for (let t of Object.keys(e)) t !== `input` && (n[t] = e[t])
  Object.defineProperty(n, wa, { value: t, enumerable: !1, writable: !0 })
  let r,
    i = !1
  return (
    Object.defineProperty(n, 'input', {
      enumerable: !0,
      configurable: !0,
      get() {
        return ((i ||= ((r = t ? Ca(t) : {}), !0)), r)
      }
    }),
    n
  )
}
var J,
  Ea,
  Da,
  Oa,
  ka,
  Aa,
  ja,
  Ma,
  Na,
  Pa,
  Fa,
  Ia,
  La,
  Ra,
  za,
  Ba,
  Va,
  Ha,
  Ua,
  Wa,
  Ga,
  Ka,
  qa,
  Ja,
  Ya
function Xa(e) {
  return e.type === `tool_use` || e.type === `server_tool_use` || e.type === `mcp_tool_use`
}
var Za = class e {
  constructor(e, t) {
    ;(J.add(this),
      (this.messages = []),
      (this.receivedMessages = []),
      Ea.set(this, void 0),
      Da.set(this, null),
      (this.controller = new AbortController()),
      Oa.set(this, void 0),
      ka.set(this, () => {}),
      Aa.set(this, () => {}),
      ja.set(this, void 0),
      Ma.set(this, () => {}),
      Na.set(this, () => {}),
      Pa.set(this, {}),
      Fa.set(this, !1),
      Ia.set(this, !1),
      La.set(this, !1),
      Ra.set(this, !1),
      za.set(this, void 0),
      Ba.set(this, void 0),
      Va.set(this, void 0),
      Wa.set(this, (e) => {
        if ((A(this, Ia, !0, `f`), E(e) && (e = new D()), e instanceof D))
          return (A(this, La, !0, `f`), this._emit(`abort`, e))
        if (e instanceof T) return this._emit(`error`, e)
        if (e instanceof Error) {
          let t = new T(e.message)
          return ((t.cause = e), this._emit(`error`, t))
        }
        return this._emit(`error`, new T(String(e)))
      }),
      A(
        this,
        Oa,
        new Promise((e, t) => {
          ;(A(this, ka, e, `f`), A(this, Aa, t, `f`))
        }),
        `f`
      ),
      A(
        this,
        ja,
        new Promise((e, t) => {
          ;(A(this, Ma, e, `f`), A(this, Na, t, `f`))
        }),
        `f`
      ),
      j(this, Oa, `f`).catch(() => {}),
      j(this, ja, `f`).catch(() => {}),
      A(this, Da, e, `f`),
      A(this, Va, t?.logger ?? console, `f`))
  }
  get response() {
    return j(this, za, `f`)
  }
  get request_id() {
    return j(this, Ba, `f`)
  }
  async withResponse() {
    A(this, Ra, !0, `f`)
    let e = await j(this, Oa, `f`)
    if (!e) throw Error('Could not resolve a `Response` object')
    return { data: this, response: e, request_id: e.headers.get(`request-id`) }
  }
  static fromReadableStream(t) {
    let n = new e(null)
    return (n._run(() => n._fromReadableStream(t)), n)
  }
  static createMessage(t, n, r, { logger: i } = {}) {
    let a = new e(n, { logger: i })
    for (let e of n.messages) a._addMessageParam(e)
    return (
      A(a, Da, { ...n, stream: !0 }, `f`),
      a._run(() =>
        a._createMessage(
          t,
          { ...n, stream: !0 },
          { ...r, headers: { ...r?.headers, [Mr]: `stream` } }
        )
      ),
      a
    )
  }
  _run(e) {
    e().then(
      () => {
        ;(this._emitFinal(), this._emit(`end`))
      },
      j(this, Wa, `f`)
    )
  }
  _addMessageParam(e) {
    this.messages.push(e)
  }
  _addMessage(e, t = !0) {
    ;(this.receivedMessages.push(e), t && this._emit(`message`, e))
  }
  async _createMessage(e, t, n) {
    let r = n?.signal,
      i
    r &&
      (r.aborted && this.controller.abort(),
      (i = this.controller.abort.bind(this.controller)),
      r.addEventListener(`abort`, i))
    try {
      j(this, J, `m`, Ga).call(this)
      let { response: r, data: i } = await e
        .create({ ...t, stream: !0 }, { ...n, signal: this.controller.signal })
        .withResponse()
      this._connected(r)
      for await (let e of i) j(this, J, `m`, Ka).call(this, e)
      if (i.controller.signal?.aborted) throw new D()
      j(this, J, `m`, qa).call(this)
    } finally {
      r && i && r.removeEventListener(`abort`, i)
    }
  }
  _connected(e) {
    this.ended ||
      (A(this, za, e, `f`),
      A(this, Ba, e?.headers.get(`request-id`), `f`),
      j(this, ka, `f`).call(this, e),
      this._emit(`connect`))
  }
  get ended() {
    return j(this, Fa, `f`)
  }
  get errored() {
    return j(this, Ia, `f`)
  }
  get aborted() {
    return j(this, La, `f`)
  }
  abort() {
    this.controller.abort()
  }
  on(e, t) {
    return ((j(this, Pa, `f`)[e] || (j(this, Pa, `f`)[e] = [])).push({ listener: t }), this)
  }
  off(e, t) {
    let n = j(this, Pa, `f`)[e]
    if (!n) return this
    let r = n.findIndex((e) => e.listener === t)
    return (r >= 0 && n.splice(r, 1), this)
  }
  once(e, t) {
    return (
      (j(this, Pa, `f`)[e] || (j(this, Pa, `f`)[e] = [])).push({ listener: t, once: !0 }),
      this
    )
  }
  emitted(e) {
    return new Promise((t, n) => {
      ;(A(this, Ra, !0, `f`), e !== `error` && this.once(`error`, n), this.once(e, t))
    })
  }
  async done() {
    ;(A(this, Ra, !0, `f`), await j(this, ja, `f`))
  }
  get currentMessage() {
    return j(this, Ea, `f`)
  }
  async finalMessage() {
    return (await this.done(), j(this, J, `m`, Ha).call(this))
  }
  async finalText() {
    return (await this.done(), j(this, J, `m`, Ua).call(this))
  }
  _emit(e, ...t) {
    if (j(this, Fa, `f`)) return
    e === `end` && (A(this, Fa, !0, `f`), j(this, Ma, `f`).call(this))
    let n = j(this, Pa, `f`)[e]
    if (
      (n &&
        ((j(this, Pa, `f`)[e] = n.filter((e) => !e.once)), n.forEach(({ listener: e }) => e(...t))),
      e === `abort`)
    ) {
      let e = t[0]
      ;(!j(this, Ra, `f`) && !n?.length && Promise.reject(e),
        j(this, Aa, `f`).call(this, e),
        j(this, Na, `f`).call(this, e),
        this._emit(`end`))
      return
    }
    if (e === `error`) {
      let e = t[0]
      ;(!j(this, Ra, `f`) && !n?.length && Promise.reject(e),
        j(this, Aa, `f`).call(this, e),
        j(this, Na, `f`).call(this, e),
        this._emit(`end`))
    }
  }
  _emitFinal() {
    this.receivedMessages.at(-1) && this._emit(`finalMessage`, j(this, J, `m`, Ha).call(this))
  }
  async _fromReadableStream(e, t) {
    let n = t?.signal,
      r
    n &&
      (n.aborted && this.controller.abort(),
      (r = this.controller.abort.bind(this.controller)),
      n.addEventListener(`abort`, r))
    try {
      ;(j(this, J, `m`, Ga).call(this), this._connected(null))
      let t = Bn.fromReadableStream(e, this.controller)
      for await (let e of t) j(this, J, `m`, Ka).call(this, e)
      if (t.controller.signal?.aborted) throw new D()
      j(this, J, `m`, qa).call(this)
    } finally {
      n && r && n.removeEventListener(`abort`, r)
    }
  }
  [((Ea = new WeakMap()),
  (Da = new WeakMap()),
  (Oa = new WeakMap()),
  (ka = new WeakMap()),
  (Aa = new WeakMap()),
  (ja = new WeakMap()),
  (Ma = new WeakMap()),
  (Na = new WeakMap()),
  (Pa = new WeakMap()),
  (Fa = new WeakMap()),
  (Ia = new WeakMap()),
  (La = new WeakMap()),
  (Ra = new WeakMap()),
  (za = new WeakMap()),
  (Ba = new WeakMap()),
  (Va = new WeakMap()),
  (Wa = new WeakMap()),
  (J = new WeakSet()),
  (Ha = function () {
    if (this.receivedMessages.length === 0)
      throw new T(`stream ended without producing a Message with role=assistant`)
    return this.receivedMessages.at(-1)
  }),
  (Ua = function () {
    if (this.receivedMessages.length === 0)
      throw new T(`stream ended without producing a Message with role=assistant`)
    let e = this.receivedMessages
      .at(-1)
      .content.filter((e) => e.type === `text`)
      .map((e) => e.text)
    if (e.length === 0) throw new T(`stream ended without producing a content block with type=text`)
    return e.join(` `)
  }),
  (Ga = function () {
    this.ended || A(this, Ea, void 0, `f`)
  }),
  (Ka = function (e) {
    if (this.ended) return
    let t = j(this, J, `m`, Ja).call(this, e)
    switch ((this._emit(`streamEvent`, e, t), e.type)) {
      case `content_block_delta`: {
        let n = t.content.at(-1)
        switch (e.delta.type) {
          case `text_delta`:
            n.type === `text` && this._emit(`text`, e.delta.text, n.text || ``)
            break
          case `citations_delta`:
            n.type === `text` && this._emit(`citation`, e.delta.citation, n.citations ?? [])
            break
          case `input_json_delta`:
            if (Xa(n) && j(this, Pa, `f`).inputJson?.length) {
              let t
              try {
                t = n.input
              } catch (e) {
                j(this, Wa, `f`).call(this, j(this, J, `m`, Ya).call(this, n, e))
                break
              }
              this._emit(`inputJson`, e.delta.partial_json, t)
            }
            break
          case `thinking_delta`:
            n.type === `thinking` && this._emit(`thinking`, e.delta.thinking, n.thinking)
            break
          case `signature_delta`:
            n.type === `thinking` && this._emit(`signature`, n.signature)
            break
          case `compaction_delta`:
            n.type === `compaction` && n.content && this._emit(`compaction`, n.content)
            break
          default:
            e.delta
        }
        break
      }
      case `message_stop`:
        ;(this._addMessageParam(t),
          this._addMessage(ga(t, j(this, Da, `f`), { logger: j(this, Va, `f`) }), !0))
        break
      case `content_block_stop`:
        this._emit(`contentBlock`, t.content.at(-1))
        break
      case `message_start`:
        A(this, Ea, t, `f`)
        break
      case `content_block_start`:
      case `message_delta`:
        break
    }
  }),
  (qa = function () {
    if (this.ended) throw new T(`stream has ended, this shouldn't happen`)
    let e = j(this, Ea, `f`)
    if (!e) throw new T(`request ended without sending any chunks`)
    return (A(this, Ea, void 0, `f`), ga(e, j(this, Da, `f`), { logger: j(this, Va, `f`) }))
  }),
  (Ja = function (e) {
    let t = j(this, Ea, `f`)
    if (e.type === `message_start`) {
      if (t) throw new T(`Unexpected event order, got ${e.type} before receiving "message_stop"`)
      return e.message
    }
    if (!t) throw new T(`Unexpected event order, got ${e.type} before "message_start"`)
    switch (e.type) {
      case `message_stop`:
        return t
      case `message_delta`:
        return (
          (t.container = e.delta.container),
          (t.stop_reason = e.delta.stop_reason),
          (t.stop_sequence = e.delta.stop_sequence),
          e.delta.stop_details != null && (t.stop_details = e.delta.stop_details),
          (t.usage.output_tokens = e.usage.output_tokens),
          (t.context_management = e.context_management),
          e.usage.input_tokens != null && (t.usage.input_tokens = e.usage.input_tokens),
          e.usage.cache_creation_input_tokens != null &&
            (t.usage.cache_creation_input_tokens = e.usage.cache_creation_input_tokens),
          e.usage.cache_read_input_tokens != null &&
            (t.usage.cache_read_input_tokens = e.usage.cache_read_input_tokens),
          e.usage.server_tool_use != null && (t.usage.server_tool_use = e.usage.server_tool_use),
          e.usage.iterations != null && (t.usage.iterations = e.usage.iterations),
          t
        )
      case `content_block_start`:
        return (
          t.content.push(e.content_block),
          e.content_block.type === `fallback` && (t.model = e.content_block.to.model),
          t
        )
      case `content_block_delta`: {
        let n = t.content.at(e.index)
        switch (e.delta.type) {
          case `text_delta`:
            n?.type === `text` &&
              (t.content[e.index] = { ...n, text: (n.text || ``) + e.delta.text })
            break
          case `citations_delta`:
            n?.type === `text` &&
              (t.content[e.index] = { ...n, citations: [...(n.citations ?? []), e.delta.citation] })
            break
          case `input_json_delta`:
            if (n && Xa(n)) {
              let r = (n.__json_buf || ``) + e.delta.partial_json
              t.content[e.index] = Ta(n, r)
            }
            break
          case `thinking_delta`:
            n?.type === `thinking` &&
              (t.content[e.index] = { ...n, thinking: n.thinking + e.delta.thinking })
            break
          case `signature_delta`:
            n?.type === `thinking` && (t.content[e.index] = { ...n, signature: e.delta.signature })
            break
          case `compaction_delta`:
            n?.type === `compaction` &&
              (t.content[e.index] = {
                ...n,
                content: (n.content || ``) + e.delta.content,
                encrypted_content: e.delta.encrypted_content
              })
            break
          default:
            e.delta
        }
        return t
      }
      case `content_block_stop`: {
        let n = t.content.at(e.index)
        if (n && Xa(n) && `__json_buf` in n) {
          let e
          try {
            e = n.input
          } catch (t) {
            ;((e = {}), j(this, Wa, `f`).call(this, j(this, J, `m`, Ya).call(this, n, t)))
          }
          Object.defineProperty(n, 'input', {
            value: e,
            enumerable: !0,
            configurable: !0,
            writable: !0
          })
        }
        return t
      }
    }
  }),
  (Ya = function (e, t) {
    let n = e[wa]
    return new T(
      `Unable to parse tool parameter JSON from model. Please retry your request or adjust your prompt. Error: ${t}. JSON: ${n}`
    )
  }),
  Symbol.asyncIterator)]() {
    let e = [],
      t = [],
      n = !1
    return (
      this.on(`streamEvent`, (n) => {
        let r = t.shift()
        r ? r.resolve(n) : e.push(n)
      }),
      this.on(`end`, () => {
        n = !0
        for (let e of t) e.resolve(void 0)
        t.length = 0
      }),
      this.on(`abort`, (e) => {
        n = !0
        for (let n of t) n.reject(e)
        t.length = 0
      }),
      this.on(`error`, (e) => {
        n = !0
        for (let n of t) n.reject(e)
        t.length = 0
      }),
      {
        next: async () =>
          e.length
            ? { value: e.shift(), done: !1 }
            : n
              ? { value: void 0, done: !0 }
              : new Promise((e, n) => t.push({ resolve: e, reject: n })).then((e) =>
                  e ? { value: e, done: !1 } : { value: void 0, done: !0 }
                ),
        return: async () => (this.abort(), { value: void 0, done: !0 })
      }
    )
  }
  toReadableStream() {
    return new Bn(this[Symbol.asyncIterator].bind(this), this.controller).toReadableStream()
  }
}
function Qa() {
  let e, t
  return {
    promise: new Promise((n, r) => {
      ;((e = n), (t = r))
    }),
    resolve: e,
    reject: t
  }
}
var $a = `You have been working on the task described above but have not yet completed it. Write a continuation summary that will allow you (or another instance of yourself) to resume work efficiently in a future context window where the conversation history will be replaced with this summary. Your summary should be structured, concise, and actionable. Include:
1. Task Overview
The user's core request and success criteria
Any clarifications or constraints they specified
2. Current State
What has been completed so far
Files created, modified, or analyzed (with paths if relevant)
Key outputs or artifacts produced
3. Important Discoveries
Technical constraints or requirements uncovered
Decisions made and their rationale
Errors encountered and how they were resolved
What approaches were tried that didn't work (and why)
4. Next Steps
Specific actions needed to complete the task
Any blockers or open questions to resolve
Priority order if multiple steps remain
5. Context to Preserve
User preferences or style requirements
Domain-specific details that aren't obvious
Any promises made to the user
Be concise but complete—err on the side of including information that would prevent duplicate work or repeated mistakes. Write in a way that enables immediate resumption of the task.
Wrap your summary in <summary></summary> tags.`,
  eo,
  to,
  no,
  Y,
  X,
  Z,
  ro,
  io,
  ao,
  oo,
  so,
  co = class {
    constructor(e, t, n) {
      ;(eo.add(this),
        (this.client = e),
        to.set(this, !1),
        no.set(this, !1),
        Y.set(this, void 0),
        X.set(this, void 0),
        Z.set(this, void 0),
        ro.set(this, void 0),
        io.set(this, void 0),
        ao.set(this, 0),
        A(this, Y, { params: { ...t, messages: structuredClone(t.messages) } }, `f`))
      let r = Ir(t.tools, t.messages)
      ;(A(
        this,
        X,
        {
          ...n,
          headers: H([Nr(`BetaToolRunner`), r.length ? { [jr]: r.join(`, `) } : void 0, n?.headers])
        },
        `f`
      ),
        A(this, io, Qa(), `f`),
        t.compactionControl?.enabled &&
          console.warn(
            'Anthropic: The `compactionControl` parameter is deprecated and will be removed in a future version. Use server-side compaction instead by passing `edits: [{ type: "compact_20260112" }]` in the params passed to `toolRunner()`. See https://platform.claude.com/docs/en/build-with-claude/compaction'
          ))
    }
    async *[((to = new WeakMap()),
    (no = new WeakMap()),
    (Y = new WeakMap()),
    (X = new WeakMap()),
    (Z = new WeakMap()),
    (ro = new WeakMap()),
    (io = new WeakMap()),
    (ao = new WeakMap()),
    (eo = new WeakSet()),
    (oo = async function () {
      let e = j(this, Y, `f`).params.compactionControl
      if (!e || !e.enabled) return !1
      let t = 0
      if (j(this, Z, `f`) !== void 0)
        try {
          let e = await j(this, Z, `f`)
          t =
            e.usage.input_tokens +
            (e.usage.cache_creation_input_tokens ?? 0) +
            (e.usage.cache_read_input_tokens ?? 0) +
            e.usage.output_tokens
        } catch {
          return !1
        }
      let n = e.contextTokenThreshold ?? 1e5
      if (t < n) return !1
      let r = e.model ?? j(this, Y, `f`).params.model,
        i = e.summaryPrompt ?? $a,
        a = j(this, Y, `f`).params.messages
      if (a[a.length - 1].role === `assistant`) {
        let e = a[a.length - 1]
        if (Array.isArray(e.content)) {
          let t = e.content.filter((e) => e.type !== `tool_use`)
          t.length === 0 ? a.pop() : (e.content = t)
        }
      }
      let o = await this.client.beta.messages.create(
        {
          model: r,
          messages: [...a, { role: `user`, content: [{ type: `text`, text: i }] }],
          max_tokens: j(this, Y, `f`).params.max_tokens
        },
        { signal: j(this, X, `f`).signal, headers: H([j(this, X, `f`).headers, Nr(`compaction`)]) }
      )
      if (o.content[0]?.type !== `text`) throw new T(`Expected text response for compaction`)
      return ((j(this, Y, `f`).params.messages = [{ role: `user`, content: o.content }]), !0)
    }),
    Symbol.asyncIterator)]() {
      var e
      if (j(this, to, `f`)) throw new T(`Cannot iterate over a consumed stream`)
      ;(A(this, to, !0, `f`), A(this, no, !0, `f`), A(this, ro, void 0, `f`))
      try {
        for (;;) {
          let t
          try {
            if (
              j(this, Y, `f`).params.max_iterations &&
              j(this, ao, `f`) >= j(this, Y, `f`).params.max_iterations
            )
              break
            ;(A(this, no, !1, `f`),
              A(this, ro, void 0, `f`),
              A(this, ao, ((e = j(this, ao, `f`)), e++, e), `f`),
              A(this, Z, void 0, `f`))
            let { max_iterations: n, compactionControl: r, ...i } = j(this, Y, `f`).params
            if (
              (i.stream
                ? ((t = this.client.beta.messages.stream({ ...i }, j(this, X, `f`))),
                  A(this, Z, t.finalMessage(), `f`),
                  j(this, Z, `f`).catch(() => {}),
                  yield t)
                : (A(
                    this,
                    Z,
                    this.client.beta.messages.create({ ...i, stream: !1 }, j(this, X, `f`)),
                    `f`
                  ),
                  yield j(this, Z, `f`)),
              !(await j(this, eo, `m`, oo).call(this)))
            ) {
              if (!j(this, no, `f`)) {
                let e = await j(this, Z, `f`)
                if (
                  (j(this, Y, `f`).params.messages.push({ role: e.role, content: e.content }),
                  e.stop_reason === `refusal`)
                )
                  break
              }
              let e = await j(this, eo, `m`, so).call(this, j(this, Y, `f`).params.messages.at(-1))
              if (e) j(this, Y, `f`).params.messages.push(e)
              else if (!j(this, no, `f`)) break
            }
          } finally {
            t && t.abort()
          }
        }
        if (!j(this, Z, `f`)) throw new T(`ToolRunner concluded without a message from the server`)
        j(this, io, `f`).resolve(await j(this, Z, `f`))
      } catch (e) {
        throw (
          A(this, to, !1, `f`),
          j(this, io, `f`).promise.catch(() => {}),
          j(this, io, `f`).reject(e),
          A(this, io, Qa(), `f`),
          e
        )
      }
    }
    setMessagesParams(e) {
      ;(typeof e == `function`
        ? (j(this, Y, `f`).params = e(j(this, Y, `f`).params))
        : (j(this, Y, `f`).params = e),
        A(this, no, !0, `f`),
        A(this, ro, void 0, `f`))
    }
    setRequestOptions(e) {
      typeof e == `function`
        ? A(this, X, e(j(this, X, `f`)), `f`)
        : A(this, X, { ...j(this, X, `f`), ...e }, `f`)
    }
    async generateToolResponse(e = j(this, X, `f`).signal) {
      let t = (await j(this, Z, `f`)) ?? this.params.messages.at(-1)
      return t ? j(this, eo, `m`, so).call(this, t, e) : null
    }
    done() {
      return j(this, io, `f`).promise
    }
    async runUntilDone() {
      if (!j(this, to, `f`)) for await (let e of this);
      return this.done()
    }
    get params() {
      return j(this, Y, `f`).params
    }
    pushMessages(...e) {
      this.setMessagesParams((t) => ({ ...t, messages: [...t.messages, ...e] }))
    }
    then(e, t) {
      return this.runUntilDone().then(e, t)
    }
  }
so = async function (e, t = j(this, X, `f`).signal) {
  return (
    j(this, ro, `f`) === void 0 &&
      A(this, ro, lo(j(this, Y, `f`).params, e, { ...j(this, X, `f`), signal: t }), `f`),
    j(this, ro, `f`)
  )
}
async function lo(e, t = e.messages.at(-1), n) {
  if (!t || t.role !== `assistant` || !t.content || typeof t.content == `string`) return null
  let r = t.content.filter((e) => e.type === `tool_use`)
  return r.length === 0
    ? null
    : {
        role: `user`,
        content: await Promise.all(
          r.map(async (t) => {
            let r = e.tools.find((e) => (`name` in e ? e.name : e.mcp_server_name) === t.name)
            if (!r || !(`run` in r))
              return {
                type: `tool_result`,
                tool_use_id: t.id,
                content: `Error: Tool '${t.name}' not found`,
                is_error: !0
              }
            try {
              let e = t.input
              ;`parse` in r && r.parse && (e = r.parse(e))
              let i = await r.run(e, { toolUse: t, toolUseBlock: t, signal: n?.signal })
              return { type: `tool_result`, tool_use_id: t.id, content: i }
            } catch (e) {
              return {
                type: `tool_result`,
                tool_use_id: t.id,
                content:
                  e instanceof bi
                    ? e.content
                    : `Error: ${e instanceof Error ? e.message : String(e)}`,
                is_error: !0
              }
            }
          })
        )
      }
}
var uo = {
    'claude-1.3': `November 6th, 2024`,
    'claude-1.3-100k': `November 6th, 2024`,
    'claude-instant-1.1': `November 6th, 2024`,
    'claude-instant-1.1-100k': `November 6th, 2024`,
    'claude-instant-1.2': `November 6th, 2024`,
    'claude-3-sonnet-20240229': `July 21st, 2025`,
    'claude-3-opus-20240229': `January 5th, 2026`,
    'claude-2.1': `July 21st, 2025`,
    'claude-2.0': `July 21st, 2025`,
    'claude-3-7-sonnet-latest': `February 19th, 2026`,
    'claude-3-7-sonnet-20250219': `February 19th, 2026`,
    'claude-3-5-haiku-latest': `February 19th, 2026`,
    'claude-3-5-haiku-20241022': `February 19th, 2026`,
    'claude-opus-4-0': `June 15th, 2026`,
    'claude-opus-4-20250514': `June 15th, 2026`,
    'claude-sonnet-4-0': `June 15th, 2026`,
    'claude-sonnet-4-20250514': `June 15th, 2026`,
    'claude-opus-4-1': `August 5th, 2026`,
    'claude-opus-4-1-20250805': `August 5th, 2026`,
    'claude-mythos-preview': `June 30th, 2026`
  },
  fo = [`claude-mythos-preview`, `claude-opus-4-6`],
  po = class extends V {
    constructor() {
      ;(super(...arguments), (this.batches = new pa(this._client)))
    }
    create(e, t) {
      let n = mo(e),
        { betas: r, user_profile_id: i, ...a } = n
      ;(a.model in uo &&
        console.warn(
          `The model '${a.model}' is deprecated and will reach end-of-life on ${uo[a.model]}\nPlease migrate to a newer model. Visit https://docs.anthropic.com/en/docs/resources/model-deprecations for more information.`
        ),
        fo.includes(a.model) &&
          a.thinking &&
          a.thinking.type === `enabled` &&
          console.warn(
            `Using Claude with ${a.model} and 'thinking.type=enabled' is deprecated. Use 'thinking.type=adaptive' instead which results in better model performance in our testing: https://platform.claude.com/docs/en/build-with-claude/adaptive-thinking`
          ))
      let o = this._client._options.timeout
      if (!a.stream && o == null) {
        let e = ma[a.model] ?? void 0
        o = this._client.calculateNonstreamingTimeout(a.max_tokens, e)
      }
      let s = Lr(a.tools, a.messages)
      return this._client.post(`/v1/messages?beta=true`, {
        body: a,
        timeout: o ?? 6e5,
        ...t,
        headers: H([
          {
            ...(r?.toString() == null ? void 0 : { 'anthropic-beta': r?.toString() }),
            ...(i == null ? void 0 : { 'anthropic-user-profile-id': i })
          },
          s,
          t?.headers
        ]),
        stream: n.stream ?? !1
      })
    }
    parse(e, t) {
      return (
        (t = {
          ...t,
          headers: H([
            { 'anthropic-beta': [...(e.betas ?? []), `structured-outputs-2025-12-15`].toString() },
            t?.headers
          ])
        }),
        this.create(e, t).then((t) => _a(t, e, { logger: this._client.logger ?? console }))
      )
    }
    stream(e, t) {
      return Za.createMessage(this, e, t)
    }
    countTokens(e, t) {
      let { betas: n, ...r } = mo(e)
      return this._client.post(`/v1/messages/count_tokens?beta=true`, {
        body: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `token-counting-2024-11-01`].toString() },
          t?.headers
        ])
      })
    }
    toolRunner(e, t) {
      return new co(this._client, e, t)
    }
  }
function mo(e) {
  if (!e.output_format) return e
  if (e.output_config?.format)
    throw new T(
      `Both output_format and output_config.format were provided. Please use only output_config.format (output_format is deprecated).`
    )
  let { output_format: t, ...n } = e
  return { ...n, output_config: { ...e.output_config, format: t } }
}
;((po.Batches = pa), (po.BetaToolRunner = co), (po.ToolError = bi))
var ho = class extends V {
  list(e, t = {}, n) {
    let { betas: r, ...i } = t ?? {}
    return this._client.getAPIList(U`/v1/sessions/${e}/events?beta=true`, B, {
      query: i,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  send(e, t, n) {
    let { betas: r, ...i } = t
    return this._client.post(U`/v1/sessions/${e}/events?beta=true`, {
      body: i,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  stream(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.get(U`/v1/sessions/${e}/events/stream?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ]),
      stream: !0
    })
  }
  toolRunner(e, t) {
    return new Xi(e, { ...t, client: this._client })
  }
}
ho.SessionToolRunner = Xi
var go = class extends V {
    retrieve(e, t, n) {
      let { session_id: r, betas: i } = t
      return this._client.get(U`/v1/sessions/${r}/resources/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { session_id: r, betas: i, ...a } = t
      return this._client.post(U`/v1/sessions/${r}/resources/${e}?beta=true`, {
        body: a,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/sessions/${e}/resources?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    delete(e, t, n) {
      let { session_id: r, betas: i } = t
      return this._client.delete(U`/v1/sessions/${r}/resources/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    add(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/sessions/${e}/resources?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  },
  _o = class extends V {
    list(e, t, n) {
      let { session_id: r, betas: i, ...a } = t
      return this._client.getAPIList(U`/v1/sessions/${r}/threads/${e}/events?beta=true`, B, {
        query: a,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    stream(e, t, n) {
      let { session_id: r, betas: i } = t
      return this._client.get(U`/v1/sessions/${r}/threads/${e}/stream?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ]),
        stream: !0
      })
    }
  },
  vo = class extends V {
    constructor() {
      ;(super(...arguments), (this.events = new _o(this._client)))
    }
    retrieve(e, t, n) {
      let { session_id: r, betas: i } = t
      return this._client.get(U`/v1/sessions/${r}/threads/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/sessions/${e}/threads?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    archive(e, t, n) {
      let { session_id: r, betas: i } = t
      return this._client.post(U`/v1/sessions/${r}/threads/${e}/archive?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  }
vo.Events = _o
var yo = class extends V {
  constructor() {
    ;(super(...arguments),
      (this.events = new ho(this._client)),
      (this.resources = new go(this._client)),
      (this.threads = new vo(this._client)))
  }
  create(e, t) {
    let { betas: n, ...r } = e
    return this._client.post(`/v1/sessions?beta=true`, {
      body: r,
      ...t,
      headers: H([
        { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
        t?.headers
      ])
    })
  }
  retrieve(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.get(U`/v1/sessions/${e}?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  update(e, t, n) {
    let { betas: r, ...i } = t
    return this._client.post(U`/v1/sessions/${e}?beta=true`, {
      body: i,
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  list(e = {}, t) {
    let { betas: n, ...r } = e ?? {}
    return this._client.getAPIList(`/v1/sessions?beta=true`, B, {
      query: r,
      ...t,
      headers: H([
        { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
        t?.headers
      ])
    })
  }
  delete(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.delete(U`/v1/sessions/${e}?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
  archive(e, t = {}, n) {
    let { betas: r } = t ?? {}
    return this._client.post(U`/v1/sessions/${e}/archive?beta=true`, {
      ...n,
      headers: H([
        { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
        n?.headers
      ])
    })
  }
}
;((yo.Events = ho), (yo.Resources = go), (yo.Threads = vo))
var bo = class extends V {
    create(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.post(
        U`/v1/skills/${e}/versions?beta=true`,
        ur(
          {
            body: i,
            ...n,
            headers: H([
              { 'anthropic-beta': [...(r ?? []), `skills-2025-10-02`].toString() },
              n?.headers
            ])
          },
          this._client,
          !1
        )
      )
    }
    retrieve(e, t, n) {
      let { skill_id: r, betas: i } = t
      return this._client.get(U`/v1/skills/${r}/versions/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `skills-2025-10-02`].toString() },
          n?.headers
        ])
      })
    }
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/skills/${e}/versions?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `skills-2025-10-02`].toString() },
          n?.headers
        ])
      })
    }
    delete(e, t, n) {
      let { skill_id: r, betas: i } = t
      return this._client.delete(U`/v1/skills/${r}/versions/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `skills-2025-10-02`].toString() },
          n?.headers
        ])
      })
    }
    download(e, t, n) {
      let { skill_id: r, betas: i } = t
      return this._client.get(U`/v1/skills/${r}/versions/${e}/content?beta=true`, {
        ...n,
        headers: H([
          {
            'anthropic-beta': [...(i ?? []), `skills-2025-10-02`].toString(),
            Accept: `application/binary`
          },
          n?.headers
        ]),
        __binaryResponse: !0
      })
    }
  },
  xo = class extends V {
    constructor() {
      ;(super(...arguments), (this.versions = new bo(this._client)))
    }
    create(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.post(
        `/v1/skills?beta=true`,
        ur(
          {
            body: r,
            ...t,
            headers: H([
              { 'anthropic-beta': [...(n ?? []), `skills-2025-10-02`].toString() },
              t?.headers
            ])
          },
          this._client,
          !1
        )
      )
    }
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/skills/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `skills-2025-10-02`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/skills?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `skills-2025-10-02`].toString() },
          t?.headers
        ])
      })
    }
    delete(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.delete(U`/v1/skills/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `skills-2025-10-02`].toString() },
          n?.headers
        ])
      })
    }
  }
xo.Versions = bo
var So = class extends V {
    create(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/vaults/${e}/credentials?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    retrieve(e, t, n) {
      let { vault_id: r, betas: i } = t
      return this._client.get(U`/v1/vaults/${r}/credentials/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { vault_id: r, betas: i, ...a } = t
      return this._client.post(U`/v1/vaults/${r}/credentials/${e}?beta=true`, {
        body: a,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e, t = {}, n) {
      let { betas: r, ...i } = t ?? {}
      return this._client.getAPIList(U`/v1/vaults/${e}/credentials?beta=true`, B, {
        query: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    delete(e, t, n) {
      let { vault_id: r, betas: i } = t
      return this._client.delete(U`/v1/vaults/${r}/credentials/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    archive(e, t, n) {
      let { vault_id: r, betas: i } = t
      return this._client.post(U`/v1/vaults/${r}/credentials/${e}/archive?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    mcpOAuthValidate(e, t, n) {
      let { vault_id: r, betas: i } = t
      return this._client.post(U`/v1/vaults/${r}/credentials/${e}/mcp_oauth_validate?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(i ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  },
  Co = class extends V {
    constructor() {
      ;(super(...arguments), (this.credentials = new So(this._client)))
    }
    create(e, t) {
      let { betas: n, ...r } = e
      return this._client.post(`/v1/vaults?beta=true`, {
        body: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/vaults/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    update(e, t, n) {
      let { betas: r, ...i } = t
      return this._client.post(U`/v1/vaults/${e}?beta=true`, {
        body: i,
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/vaults?beta=true`, B, {
        query: r,
        ...t,
        headers: H([
          { 'anthropic-beta': [...(n ?? []), `managed-agents-2026-04-01`].toString() },
          t?.headers
        ])
      })
    }
    delete(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.delete(U`/v1/vaults/${e}?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
    archive(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.post(U`/v1/vaults/${e}/archive?beta=true`, {
        ...n,
        headers: H([
          { 'anthropic-beta': [...(r ?? []), `managed-agents-2026-04-01`].toString() },
          n?.headers
        ])
      })
    }
  }
Co.Credentials = So
var Q = class extends V {
  constructor() {
    ;(super(...arguments),
      (this.models = new Br(this._client)),
      (this.messages = new po(this._client)),
      (this.agents = new Jr(this._client)),
      (this.environments = new ca(this._client)),
      (this.sessions = new yo(this._client)),
      (this.deployments = new Ar(this._client)),
      (this.deploymentRuns = new kr(this._client)),
      (this.vaults = new Co(this._client)),
      (this.memoryStores = new da(this._client)),
      (this.files = new zr(this._client)),
      (this.skills = new xo(this._client)),
      (this.webhooks = new Kr(this._client)),
      (this.userProfiles = new Vr(this._client)))
  }
}
;((Q.Models = Br),
  (Q.Messages = po),
  (Q.Agents = Jr),
  (Q.Environments = ca),
  (Q.Sessions = yo),
  (Q.Deployments = Ar),
  (Q.DeploymentRuns = kr),
  (Q.Vaults = Co),
  (Q.MemoryStores = da),
  (Q.Files = zr),
  (Q.Skills = xo),
  (Q.Webhooks = Kr),
  (Q.UserProfiles = Vr))
var wo = class extends V {
  create(e, t) {
    let { betas: n, ...r } = e
    return this._client.post(`/v1/complete`, {
      body: r,
      timeout: this._client._options.timeout ?? 6e5,
      ...t,
      headers: H([
        { ...(n?.toString() == null ? void 0 : { 'anthropic-beta': n?.toString() }) },
        t?.headers
      ]),
      stream: e.stream ?? !1
    })
  }
}
function To(e) {
  return e?.output_config?.format
}
function Eo(e, t, n) {
  let r = To(t)
  return !t || !(`parse` in (r ?? {}))
    ? {
        ...e,
        content: e.content.map((e) =>
          e.type === `text`
            ? Object.defineProperty({ ...e }, 'parsed_output', { value: null, enumerable: !1 })
            : e
        ),
        parsed_output: null
      }
    : Do(e, t, n)
}
function Do(e, t, n) {
  let r = null,
    i = e.content.map((e) => {
      if (e.type === `text`) {
        let n = Oo(t, e.text)
        return (
          r === null && (r = n),
          Object.defineProperty({ ...e }, 'parsed_output', { value: n, enumerable: !1 })
        )
      }
      return e
    })
  return { ...e, content: i, parsed_output: r }
}
function Oo(e, t) {
  let n = To(e)
  if (n?.type !== `json_schema`) return null
  try {
    return `parse` in n ? n.parse(t) : JSON.parse(t)
  } catch (e) {
    throw new T(`Failed to parse structured output: ${e}`)
  }
}
var ko, Ao, jo, Mo, No, Po, Fo, Io, Lo, Ro, zo, Bo, Vo, Ho, Uo, Wo, Go, Ko, qo, Jo, Yo, Xo, Zo, Qo
function $o(e) {
  return e.type === `tool_use` || e.type === `server_tool_use`
}
var es = class e {
    constructor(e, t) {
      ;(ko.add(this),
        (this.messages = []),
        (this.receivedMessages = []),
        Ao.set(this, void 0),
        jo.set(this, null),
        (this.controller = new AbortController()),
        Mo.set(this, void 0),
        No.set(this, () => {}),
        Po.set(this, () => {}),
        Fo.set(this, void 0),
        Io.set(this, () => {}),
        Lo.set(this, () => {}),
        Ro.set(this, {}),
        zo.set(this, !1),
        Bo.set(this, !1),
        Vo.set(this, !1),
        Ho.set(this, !1),
        Uo.set(this, void 0),
        Wo.set(this, void 0),
        Go.set(this, void 0),
        Jo.set(this, (e) => {
          if ((A(this, Bo, !0, `f`), E(e) && (e = new D()), e instanceof D))
            return (A(this, Vo, !0, `f`), this._emit(`abort`, e))
          if (e instanceof T) return this._emit(`error`, e)
          if (e instanceof Error) {
            let t = new T(e.message)
            return ((t.cause = e), this._emit(`error`, t))
          }
          return this._emit(`error`, new T(String(e)))
        }),
        A(
          this,
          Mo,
          new Promise((e, t) => {
            ;(A(this, No, e, `f`), A(this, Po, t, `f`))
          }),
          `f`
        ),
        A(
          this,
          Fo,
          new Promise((e, t) => {
            ;(A(this, Io, e, `f`), A(this, Lo, t, `f`))
          }),
          `f`
        ),
        j(this, Mo, `f`).catch(() => {}),
        j(this, Fo, `f`).catch(() => {}),
        A(this, jo, e, `f`),
        A(this, Go, t?.logger ?? console, `f`))
    }
    get response() {
      return j(this, Uo, `f`)
    }
    get request_id() {
      return j(this, Wo, `f`)
    }
    async withResponse() {
      A(this, Ho, !0, `f`)
      let e = await j(this, Mo, `f`)
      if (!e) throw Error('Could not resolve a `Response` object')
      return { data: this, response: e, request_id: e.headers.get(`request-id`) }
    }
    static fromReadableStream(t) {
      let n = new e(null)
      return (n._run(() => n._fromReadableStream(t)), n)
    }
    static createMessage(t, n, r, { logger: i } = {}) {
      let a = new e(n, { logger: i })
      for (let e of n.messages) a._addMessageParam(e)
      return (
        A(a, jo, { ...n, stream: !0 }, `f`),
        a._run(() =>
          a._createMessage(
            t,
            { ...n, stream: !0 },
            { ...r, headers: { ...r?.headers, [Mr]: `stream` } }
          )
        ),
        a
      )
    }
    _run(e) {
      e().then(
        () => {
          ;(this._emitFinal(), this._emit(`end`))
        },
        j(this, Jo, `f`)
      )
    }
    _addMessageParam(e) {
      this.messages.push(e)
    }
    _addMessage(e, t = !0) {
      ;(this.receivedMessages.push(e), t && this._emit(`message`, e))
    }
    async _createMessage(e, t, n) {
      let r = n?.signal,
        i
      r &&
        (r.aborted && this.controller.abort(),
        (i = this.controller.abort.bind(this.controller)),
        r.addEventListener(`abort`, i))
      try {
        j(this, ko, `m`, Yo).call(this)
        let { response: r, data: i } = await e
          .create({ ...t, stream: !0 }, { ...n, signal: this.controller.signal })
          .withResponse()
        this._connected(r)
        for await (let e of i) j(this, ko, `m`, Xo).call(this, e)
        if (i.controller.signal?.aborted) throw new D()
        j(this, ko, `m`, Zo).call(this)
      } finally {
        r && i && r.removeEventListener(`abort`, i)
      }
    }
    _connected(e) {
      this.ended ||
        (A(this, Uo, e, `f`),
        A(this, Wo, e?.headers.get(`request-id`), `f`),
        j(this, No, `f`).call(this, e),
        this._emit(`connect`))
    }
    get ended() {
      return j(this, zo, `f`)
    }
    get errored() {
      return j(this, Bo, `f`)
    }
    get aborted() {
      return j(this, Vo, `f`)
    }
    abort() {
      this.controller.abort()
    }
    on(e, t) {
      return ((j(this, Ro, `f`)[e] || (j(this, Ro, `f`)[e] = [])).push({ listener: t }), this)
    }
    off(e, t) {
      let n = j(this, Ro, `f`)[e]
      if (!n) return this
      let r = n.findIndex((e) => e.listener === t)
      return (r >= 0 && n.splice(r, 1), this)
    }
    once(e, t) {
      return (
        (j(this, Ro, `f`)[e] || (j(this, Ro, `f`)[e] = [])).push({ listener: t, once: !0 }),
        this
      )
    }
    emitted(e) {
      return new Promise((t, n) => {
        ;(A(this, Ho, !0, `f`), e !== `error` && this.once(`error`, n), this.once(e, t))
      })
    }
    async done() {
      ;(A(this, Ho, !0, `f`), await j(this, Fo, `f`))
    }
    get currentMessage() {
      return j(this, Ao, `f`)
    }
    async finalMessage() {
      return (await this.done(), j(this, ko, `m`, Ko).call(this))
    }
    async finalText() {
      return (await this.done(), j(this, ko, `m`, qo).call(this))
    }
    _emit(e, ...t) {
      if (j(this, zo, `f`)) return
      e === `end` && (A(this, zo, !0, `f`), j(this, Io, `f`).call(this))
      let n = j(this, Ro, `f`)[e]
      if (
        (n &&
          ((j(this, Ro, `f`)[e] = n.filter((e) => !e.once)),
          n.forEach(({ listener: e }) => e(...t))),
        e === `abort`)
      ) {
        let e = t[0]
        ;(!j(this, Ho, `f`) && !n?.length && Promise.reject(e),
          j(this, Po, `f`).call(this, e),
          j(this, Lo, `f`).call(this, e),
          this._emit(`end`))
        return
      }
      if (e === `error`) {
        let e = t[0]
        ;(!j(this, Ho, `f`) && !n?.length && Promise.reject(e),
          j(this, Po, `f`).call(this, e),
          j(this, Lo, `f`).call(this, e),
          this._emit(`end`))
      }
    }
    _emitFinal() {
      this.receivedMessages.at(-1) && this._emit(`finalMessage`, j(this, ko, `m`, Ko).call(this))
    }
    async _fromReadableStream(e, t) {
      let n = t?.signal,
        r
      n &&
        (n.aborted && this.controller.abort(),
        (r = this.controller.abort.bind(this.controller)),
        n.addEventListener(`abort`, r))
      try {
        ;(j(this, ko, `m`, Yo).call(this), this._connected(null))
        let t = Bn.fromReadableStream(e, this.controller)
        for await (let e of t) j(this, ko, `m`, Xo).call(this, e)
        if (t.controller.signal?.aborted) throw new D()
        j(this, ko, `m`, Zo).call(this)
      } finally {
        n && r && n.removeEventListener(`abort`, r)
      }
    }
    [((Ao = new WeakMap()),
    (jo = new WeakMap()),
    (Mo = new WeakMap()),
    (No = new WeakMap()),
    (Po = new WeakMap()),
    (Fo = new WeakMap()),
    (Io = new WeakMap()),
    (Lo = new WeakMap()),
    (Ro = new WeakMap()),
    (zo = new WeakMap()),
    (Bo = new WeakMap()),
    (Vo = new WeakMap()),
    (Ho = new WeakMap()),
    (Uo = new WeakMap()),
    (Wo = new WeakMap()),
    (Go = new WeakMap()),
    (Jo = new WeakMap()),
    (ko = new WeakSet()),
    (Ko = function () {
      if (this.receivedMessages.length === 0)
        throw new T(`stream ended without producing a Message with role=assistant`)
      return this.receivedMessages.at(-1)
    }),
    (qo = function () {
      if (this.receivedMessages.length === 0)
        throw new T(`stream ended without producing a Message with role=assistant`)
      let e = this.receivedMessages
        .at(-1)
        .content.filter((e) => e.type === `text`)
        .map((e) => e.text)
      if (e.length === 0)
        throw new T(`stream ended without producing a content block with type=text`)
      return e.join(` `)
    }),
    (Yo = function () {
      this.ended || A(this, Ao, void 0, `f`)
    }),
    (Xo = function (e) {
      if (this.ended) return
      let t = j(this, ko, `m`, Qo).call(this, e)
      switch ((this._emit(`streamEvent`, e, t), e.type)) {
        case `content_block_delta`: {
          let n = t.content.at(-1)
          switch (e.delta.type) {
            case `text_delta`:
              n.type === `text` && this._emit(`text`, e.delta.text, n.text || ``)
              break
            case `citations_delta`:
              n.type === `text` && this._emit(`citation`, e.delta.citation, n.citations ?? [])
              break
            case `input_json_delta`:
              $o(n) &&
                j(this, Ro, `f`).inputJson?.length &&
                this._emit(`inputJson`, e.delta.partial_json, n.input)
              break
            case `thinking_delta`:
              n.type === `thinking` && this._emit(`thinking`, e.delta.thinking, n.thinking)
              break
            case `signature_delta`:
              n.type === `thinking` && this._emit(`signature`, n.signature)
              break
            default:
              e.delta
          }
          break
        }
        case `message_stop`:
          ;(this._addMessageParam(t),
            this._addMessage(Eo(t, j(this, jo, `f`), { logger: j(this, Go, `f`) }), !0))
          break
        case `content_block_stop`:
          this._emit(`contentBlock`, t.content.at(-1))
          break
        case `message_start`:
          A(this, Ao, t, `f`)
          break
        case `content_block_start`:
        case `message_delta`:
          break
      }
    }),
    (Zo = function () {
      if (this.ended) throw new T(`stream has ended, this shouldn't happen`)
      let e = j(this, Ao, `f`)
      if (!e) throw new T(`request ended without sending any chunks`)
      return (A(this, Ao, void 0, `f`), Eo(e, j(this, jo, `f`), { logger: j(this, Go, `f`) }))
    }),
    (Qo = function (e) {
      let t = j(this, Ao, `f`)
      if (e.type === `message_start`) {
        if (t) throw new T(`Unexpected event order, got ${e.type} before receiving "message_stop"`)
        return e.message
      }
      if (!t) throw new T(`Unexpected event order, got ${e.type} before "message_start"`)
      switch (e.type) {
        case `message_stop`:
          return t
        case `message_delta`:
          return (
            (t.stop_reason = e.delta.stop_reason),
            (t.stop_sequence = e.delta.stop_sequence),
            e.delta.stop_details != null && (t.stop_details = e.delta.stop_details),
            (t.usage.output_tokens = e.usage.output_tokens),
            e.usage.input_tokens != null && (t.usage.input_tokens = e.usage.input_tokens),
            e.usage.cache_creation_input_tokens != null &&
              (t.usage.cache_creation_input_tokens = e.usage.cache_creation_input_tokens),
            e.usage.cache_read_input_tokens != null &&
              (t.usage.cache_read_input_tokens = e.usage.cache_read_input_tokens),
            e.usage.server_tool_use != null && (t.usage.server_tool_use = e.usage.server_tool_use),
            t
          )
        case `content_block_start`:
          return (t.content.push({ ...e.content_block }), t)
        case `content_block_delta`: {
          let n = t.content.at(e.index)
          switch (e.delta.type) {
            case `text_delta`:
              n?.type === `text` &&
                (t.content[e.index] = { ...n, text: (n.text || ``) + e.delta.text })
              break
            case `citations_delta`:
              n?.type === `text` &&
                (t.content[e.index] = {
                  ...n,
                  citations: [...(n.citations ?? []), e.delta.citation]
                })
              break
            case `input_json_delta`:
              if (n && $o(n)) {
                let r = (n.__json_buf || ``) + e.delta.partial_json
                t.content[e.index] = Ta(n, r)
              }
              break
            case `thinking_delta`:
              n?.type === `thinking` &&
                (t.content[e.index] = { ...n, thinking: n.thinking + e.delta.thinking })
              break
            case `signature_delta`:
              n?.type === `thinking` &&
                (t.content[e.index] = { ...n, signature: e.delta.signature })
              break
            default:
              e.delta
          }
          return t
        }
        case `content_block_stop`: {
          let n = t.content.at(e.index)
          return (
            n &&
              $o(n) &&
              `__json_buf` in n &&
              Object.defineProperty(n, 'input', {
                value: n.input,
                enumerable: !0,
                configurable: !0,
                writable: !0
              }),
            t
          )
        }
      }
    }),
    Symbol.asyncIterator)]() {
      let e = [],
        t = [],
        n = !1
      return (
        this.on(`streamEvent`, (n) => {
          let r = t.shift()
          r ? r.resolve(n) : e.push(n)
        }),
        this.on(`end`, () => {
          n = !0
          for (let e of t) e.resolve(void 0)
          t.length = 0
        }),
        this.on(`abort`, (e) => {
          n = !0
          for (let n of t) n.reject(e)
          t.length = 0
        }),
        this.on(`error`, (e) => {
          n = !0
          for (let n of t) n.reject(e)
          t.length = 0
        }),
        {
          next: async () =>
            e.length
              ? { value: e.shift(), done: !1 }
              : n
                ? { value: void 0, done: !0 }
                : new Promise((e, n) => t.push({ resolve: e, reject: n })).then((e) =>
                    e ? { value: e, done: !1 } : { value: void 0, done: !0 }
                  ),
          return: async () => (this.abort(), { value: void 0, done: !0 })
        }
      )
    }
    toReadableStream() {
      return new Bn(this[Symbol.asyncIterator].bind(this), this.controller).toReadableStream()
    }
  },
  ts = class extends V {
    create(e, t) {
      let { user_profile_id: n, ...r } = e
      return this._client.post(`/v1/messages/batches`, {
        body: r,
        ...t,
        headers: H([{ ...(n == null ? void 0 : { 'anthropic-user-profile-id': n }) }, t?.headers])
      })
    }
    retrieve(e, t) {
      return this._client.get(U`/v1/messages/batches/${e}`, t)
    }
    list(e = {}, t) {
      return this._client.getAPIList(`/v1/messages/batches`, ar, { query: e, ...t })
    }
    delete(e, t) {
      return this._client.delete(U`/v1/messages/batches/${e}`, t)
    }
    cancel(e, t) {
      return this._client.post(U`/v1/messages/batches/${e}/cancel`, t)
    }
    async results(e, t) {
      let n = await this.retrieve(e)
      if (!n.results_url)
        throw new T(
          `No batch \`results_url\`; Has it finished processing? ${n.processing_status} - ${n.id}`
        )
      return this._client
        .get(n.results_url, {
          ...t,
          headers: H([{ Accept: `application/binary` }, t?.headers]),
          stream: !0,
          __binaryResponse: !0
        })
        ._thenUnwrap((e, t) => fa.fromResponse(t.response, t.controller))
    }
  },
  ns = class extends V {
    constructor() {
      ;(super(...arguments), (this.batches = new ts(this._client)))
    }
    create(e, t) {
      let { user_profile_id: n, ...r } = e
      ;(r.model in rs &&
        console.warn(
          `The model '${r.model}' is deprecated and will reach end-of-life on ${rs[r.model]}\nPlease migrate to a newer model. Visit https://docs.anthropic.com/en/docs/resources/model-deprecations for more information.`
        ),
        is.includes(r.model) &&
          r.thinking &&
          r.thinking.type === `enabled` &&
          console.warn(
            `Using Claude with ${r.model} and 'thinking.type=enabled' is deprecated. Use 'thinking.type=adaptive' instead which results in better model performance in our testing: https://platform.claude.com/docs/en/build-with-claude/adaptive-thinking`
          ))
      let i = this._client._options.timeout
      if (!r.stream && i == null) {
        let e = ma[r.model] ?? void 0
        i = this._client.calculateNonstreamingTimeout(r.max_tokens, e)
      }
      let a = Lr(r.tools, r.messages)
      return this._client.post(`/v1/messages`, {
        body: r,
        timeout: i ?? 6e5,
        ...t,
        headers: H([
          { ...(n == null ? void 0 : { 'anthropic-user-profile-id': n }) },
          a,
          t?.headers
        ]),
        stream: e.stream ?? !1
      })
    }
    parse(e, t) {
      return this.create(e, t).then((t) => Do(t, e, { logger: this._client.logger ?? console }))
    }
    stream(e, t) {
      return es.createMessage(this, e, t, { logger: this._client.logger ?? console })
    }
    countTokens(e, t) {
      return this._client.post(`/v1/messages/count_tokens`, { body: e, ...t })
    }
  },
  rs = {
    'claude-1.3': `November 6th, 2024`,
    'claude-1.3-100k': `November 6th, 2024`,
    'claude-instant-1.1': `November 6th, 2024`,
    'claude-instant-1.1-100k': `November 6th, 2024`,
    'claude-instant-1.2': `November 6th, 2024`,
    'claude-3-sonnet-20240229': `July 21st, 2025`,
    'claude-3-opus-20240229': `January 5th, 2026`,
    'claude-2.1': `July 21st, 2025`,
    'claude-2.0': `July 21st, 2025`,
    'claude-3-7-sonnet-latest': `February 19th, 2026`,
    'claude-3-7-sonnet-20250219': `February 19th, 2026`,
    'claude-3-5-haiku-latest': `February 19th, 2026`,
    'claude-3-5-haiku-20241022': `February 19th, 2026`,
    'claude-opus-4-0': `June 15th, 2026`,
    'claude-opus-4-20250514': `June 15th, 2026`,
    'claude-sonnet-4-0': `June 15th, 2026`,
    'claude-sonnet-4-20250514': `June 15th, 2026`,
    'claude-opus-4-1': `August 5th, 2026`,
    'claude-opus-4-1-20250805': `August 5th, 2026`,
    'claude-mythos-preview': `June 30th, 2026`
  },
  is = [`claude-mythos-preview`, `claude-opus-4-6`]
ns.Batches = ts
var as = class extends V {
    retrieve(e, t = {}, n) {
      let { betas: r } = t ?? {}
      return this._client.get(U`/v1/models/${e}`, {
        ...n,
        headers: H([
          { ...(r?.toString() == null ? void 0 : { 'anthropic-beta': r?.toString() }) },
          n?.headers
        ])
      })
    }
    list(e = {}, t) {
      let { betas: n, ...r } = e ?? {}
      return this._client.getAPIList(`/v1/models`, ar, {
        query: r,
        ...t,
        headers: H([
          { ...(n?.toString() == null ? void 0 : { 'anthropic-beta': n?.toString() }) },
          t?.headers
        ])
      })
    }
  },
  os,
  ss,
  cs,
  ls,
  us = `\\n\\nHuman:`,
  ds = `\\n\\nAssistant:`,
  $ = class {
    get credentials() {
      return this._authState.provider
    }
    constructor({
      baseURL: e = I(`ANTHROPIC_BASE_URL`),
      apiKey: t,
      authToken: n,
      webhookKey: r = I(`ANTHROPIC_WEBHOOK_SIGNING_KEY`) ?? null,
      ...i
    } = {}) {
      if (
        (os.add(this),
        (this._requestAuthFlags = new WeakMap()),
        cs.set(this, void 0),
        t === void 0 && (t = i.profile == null ? (I(`ANTHROPIC_API_KEY`) ?? null) : null),
        n === void 0 && (n = i.profile == null ? (I(`ANTHROPIC_AUTH_TOKEN`) ?? null) : null),
        i.profile != null && (i.credentials != null || i.config != null))
      )
        throw TypeError('Pass at most one of `profile`, `credentials`, or `config`.')
      let a = {
        apiKey: t,
        authToken: n,
        webhookKey: r,
        ...i,
        baseURL: e || `https://api.anthropic.com`
      }
      if (!a.dangerouslyAllowBrowser && lt())
        throw new T(`It looks like you're running in a browser-like environment.

This is disabled by default, as it risks exposing your secret API credentials to attackers.
If you understand the risks and have appropriate mitigations in place,
you can set the \`dangerouslyAllowBrowser\` option to \`true\`, e.g.,

new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
`)
      ;((this.baseURL = a.baseURL),
        (this._baseURLIsExplicit = i.__baseURLIsExplicit ?? !!e),
        (this.timeout = a.timeout ?? ss.DEFAULT_TIMEOUT),
        (this.logger = a.logger ?? console),
        (this.logLevel = cn),
        (this.logLevel =
          un(a.logLevel, `ClientOptions.logLevel`, L(this)) ??
          un(I(`ANTHROPIC_LOG`), `process.env['ANTHROPIC_LOG']`, L(this)) ??
          `warn`),
        (this.fetchOptions = a.fetchOptions),
        (this.maxRetries = a.maxRetries ?? 2),
        (this.fetch = a.fetch ?? _t()),
        A(this, cs, St, `f`),
        (this.middleware = [...(a.middleware ?? [])]))
      let o = I(`ANTHROPIC_CUSTOM_HEADERS`)
      if (o) {
        let e = {}
        for (let t of o.split(`
`)) {
          let n = t.indexOf(`:`)
          n >= 0 && (e[t.substring(0, n).trim()] = t.substring(n + 1).trim())
        }
        a.defaultHeaders = { ...e, ...a.defaultHeaders }
      }
      let s = i.__auth
      if (
        (delete a.__auth,
        delete a.__baseURLIsExplicit,
        (this._options = a),
        (this.apiKey = typeof t == `string` ? t : null),
        (this.authToken = n),
        (this.webhookKey = r),
        s)
      )
        ((this._authState = s), !this._baseURLIsExplicit && s.baseURL && (this.baseURL = s.baseURL))
      else if (
        ((this._authState = {
          provider: null,
          tokenCache: null,
          resolution: null,
          error: null,
          extraHeaders: {}
        }),
        this.apiKey == null && this.authToken == null)
      ) {
        let e = a.credentials ?? null
        if (e)
          ((this._authState.provider = e), (this._authState.tokenCache = this._makeTokenCache(e)))
        else if (a.config != null) {
          let e = jn(a.config, this._credentialResolverOptions())
          ;((this._authState.provider = e.provider),
            (this._authState.tokenCache = this._makeTokenCache(e.provider)),
            (this._authState.extraHeaders = e.extraHeaders),
            this._applyCredentialBaseURL(e.baseURL))
        } else
          a.profile == null
            ? (this._authState.resolution = this._resolveDefaultCredentials())
            : (this._authState.resolution = this._resolveDefaultCredentials(a.profile))
      }
    }
    _applyCredentialBaseURL(e) {
      if (!e) return
      let t = e.replace(/\/+$/, ``)
      ;((this._authState.baseURL = t), this._baseURLIsExplicit || (this.baseURL = t))
    }
    _credentialResolverOptions() {
      return {
        baseURL: this.baseURL,
        fetch: this._credentialsFetch(),
        userAgent: this.getUserAgent(),
        onCacheWriteError: (e) => {
          L(this).debug(`credential cache write failed (best-effort)`, e)
        },
        onSafetyWarning: (e) => {
          L(this).warn(e)
        }
      }
    }
    _credentialsFetch() {
      return Xn(this.fetch, this.middleware, void 0, this)
    }
    _makeTokenCache(e) {
      return new tn(e, (e) => {
        L(this).debug(`advisory token refresh failed; serving cached token`, e)
      })
    }
    withOptions(e) {
      let t = `credentials` in e || `config` in e || `profile` in e,
        n = `apiKey` in e || `authToken` in e || t,
        r = {
          ...this._options,
          ...(this._baseURLIsExplicit ? { baseURL: this.baseURL } : {}),
          maxRetries: this.maxRetries,
          timeout: this.timeout,
          logger: this.logger,
          logLevel: this.logLevel,
          fetch: this.fetch,
          fetchOptions: this.fetchOptions,
          middleware: this.middleware,
          apiKey: this.apiKey,
          authToken: this.authToken,
          webhookKey: this.webhookKey,
          credentials: this.credentials,
          ...(t ? { credentials: void 0, config: void 0, profile: void 0 } : {}),
          ...e,
          __auth: n ? void 0 : this._authState,
          __baseURLIsExplicit: `baseURL` in e ? !0 : this._baseURLIsExplicit
        }
      return new this.constructor(r)
    }
    async _resolveDefaultCredentials(e) {
      try {
        let t = await Mn(this._credentialResolverOptions(), e)
        if (t)
          ((this._authState.provider = t.provider),
            (this._authState.tokenCache = this._makeTokenCache(t.provider)),
            (this._authState.extraHeaders = t.extraHeaders),
            this._applyCredentialBaseURL(t.baseURL))
        else if (e != null)
          throw new T(
            `Profile "${e}" could not be resolved (no <config_dir>/configs/${e}.json found).`
          )
      } catch (e) {
        this._authState.error = e
      } finally {
        this._authState.resolution = null
      }
    }
    defaultQuery() {
      return this._options.defaultQuery
    }
    validateHeaders({ values: e, nulls: t }) {
      if (!(e.get(`x-api-key`) || e.get(`authorization`))) {
        if (this._authState.error) throw this._authState.error
        if (
          !(this._authState.tokenCache || this._authState.resolution) &&
          !(this.apiKey && e.get(`x-api-key`)) &&
          !t.has(`x-api-key`) &&
          !(this.authToken && e.get(`authorization`)) &&
          !t.has(`authorization`)
        )
          throw Error(
            `Could not resolve authentication method. Expected one of apiKey, authToken, credentials, config, or profile to be set. Or for one of the "X-Api-Key" or "Authorization" headers to be explicitly omitted`
          )
      }
    }
    _authFlags(e) {
      let t = this._requestAuthFlags.get(e)
      return (
        t || ((t = { usedTokenCache: !1, didRefreshFor401: !1 }), this._requestAuthFlags.set(e, t)),
        t
      )
    }
    async authHeaders(e) {
      if (
        (this._authState.resolution && (await this._authState.resolution), !this._authState.error)
      ) {
        if (this._authState.tokenCache && this.apiKey == null) {
          let t = await this._authState.tokenCache.getToken()
          return ((this._authFlags(e).usedTokenCache = !0), H([{ Authorization: `Bearer ${t}` }]))
        }
        return H([await this.apiKeyAuth(e), await this.bearerAuth(e)])
      }
    }
    async apiKeyAuth(e) {
      if (this.apiKey != null) return H([{ 'X-Api-Key': this.apiKey }])
    }
    async bearerAuth(e) {
      if (this.authToken != null) return H([{ Authorization: `Bearer ${this.authToken}` }])
    }
    stringifyQuery(e) {
      return Bt(e)
    }
    getUserAgent() {
      return `${this.constructor.name}/JS ${ct}`
    }
    defaultIdempotencyKey() {
      return `stainless-node-retry-${Qe()}`
    }
    makeStatusError(e, t, n, r) {
      return pe.generate(e, t, n, r)
    }
    buildURL(e, t, n) {
      let r = (!j(this, os, `m`, ls).call(this) && n) || this.baseURL,
        i = et(e)
          ? new URL(e)
          : new URL(r + (r.endsWith(`/`) && e.startsWith(`/`) ? e.slice(1) : e)),
        a = this.defaultQuery(),
        o = Object.fromEntries(i.searchParams)
      return (
        (!rt(a) || !rt(o)) && (t = { ...o, ...a, ...t }),
        typeof t == `object` && t && !Array.isArray(t) && (i.search = this.stringifyQuery(t)),
        i.toString()
      )
    }
    _calculateNonstreamingTimeout(e) {
      if ((3600 * e) / 128e3 > 600)
        throw new T(
          `Streaming is required for operations that may take longer than 10 minutes. See https://github.com/anthropics/anthropic-sdk-typescript#streaming-responses for more details`
        )
      return 600 * 1e3
    }
    async prepareOptions(e) {}
    async prepareRequest(e, { url: t, options: n }) {
      if (this._authState.tokenCache && this.apiKey == null) {
        let t = e.headers instanceof Headers ? e.headers : new Headers(e.headers)
        for (let [e, n] of Object.entries(this._authState.extraHeaders)) t.has(e) || t.set(e, n)
        ;(t
          .get(`anthropic-beta`)
          ?.split(`,`)
          .map((e) => e.trim())
          ?.includes(`oauth-2025-04-20`) || t.append(`anthropic-beta`, Wt),
          (e.headers = t))
      }
    }
    backendMiddleware() {
      return []
    }
    get(e, t) {
      return this.methodRequest(`get`, e, t)
    }
    post(e, t) {
      return this.methodRequest(`post`, e, t)
    }
    patch(e, t) {
      return this.methodRequest(`patch`, e, t)
    }
    put(e, t) {
      return this.methodRequest(`put`, e, t)
    }
    delete(e, t) {
      return this.methodRequest(`delete`, e, t)
    }
    methodRequest(e, t, n) {
      return this.request(Promise.resolve(n).then((n) => ({ method: e, path: t, ...n })))
    }
    request(e, t = null) {
      return new tr(this, this.makeRequest(e, t, void 0))
    }
    async makeRequest(e, t, n) {
      let r = await e,
        i = r.maxRetries ?? this.maxRetries
      ;(t ?? ((t = i), this._requestAuthFlags.delete(r)), await this.prepareOptions(r))
      let { req: a, url: o, timeout: s } = await this.buildRequest(r, { retryCount: i - t }),
        c = `log_` + ((Math.random() * (1 << 24)) | 0).toString(16).padStart(6, `0`),
        l = n === void 0 ? `` : `, retryOf: ${n}`,
        u = Date.now()
      if (r.signal?.aborted) throw new D()
      let d = new AbortController(),
        f = await this.fetchWithTimeout(o, a, s, d, r, {
          requestLogID: c,
          retryOfRequestLogID: n
        }).catch(ce),
        p = Date.now()
      if (f instanceof globalThis.Error) {
        let e = `retrying, ${t} attempts remaining`
        if (r.signal?.aborted) throw new D()
        let i = E(f) || /timed? ?out/i.test(String(f) + (`cause` in f ? String(f.cause) : ``)),
          a =
            this.middleware.length > 0 ||
            !!r.middleware?.length ||
            this.backendMiddleware().length > 0
        if (a && !i && !Yn(f))
          throw (
            L(this).info(`[${c}] middleware error (not retryable)`),
            L(this).debug(
              `[${c}] middleware error (not retryable)`,
              yn({ retryOfRequestLogID: n, url: o, durationMs: p - u, message: f.message })
            ),
            f
          )
        if (t)
          return (
            L(this).info(`[${c}] connection ${i ? `timed out` : `failed`} - ${e}`),
            L(this).debug(
              `[${c}] connection ${i ? `timed out` : `failed`} (${e})`,
              yn({ retryOfRequestLogID: n, url: o, durationMs: p - u, message: f.message })
            ),
            this.retryRequest(r, t, n ?? c)
          )
        throw (
          L(this).info(
            `[${c}] connection ${i ? `timed out` : `failed`} - error; no more retries left`
          ),
          L(this).debug(
            `[${c}] connection ${i ? `timed out` : `failed`} (error; no more retries left)`,
            yn({ retryOfRequestLogID: n, url: o, durationMs: p - u, message: f.message })
          ),
          i ? new O() : a && !Jn(f) ? f : new he({ cause: f })
        )
      }
      let m = `[${c}${l}${[...f.headers.entries()]
        .filter(([e]) => e === `request-id`)
        .map(([e, t]) => `, ` + e + `: ` + JSON.stringify(t))
        .join(
          ``
        )}] ${a.method} ${o} ${f.ok ? `succeeded` : `failed`} with status ${f.status} in ${p - u}ms`
      if (!f.ok) {
        let e = await this.shouldRetry(f, r)
        if (t && e) {
          let e = `retrying, ${t} attempts remaining`
          return (
            await xt(f.body),
            L(this).info(`${m} - ${e}`),
            L(this).debug(
              `[${c}] response error (${e})`,
              yn({
                retryOfRequestLogID: n,
                url: f.url,
                status: f.status,
                headers: f.headers,
                durationMs: p - u
              })
            ),
            this.retryRequest(r, t, n ?? c, f.headers)
          )
        }
        let i = e ? `error; no more retries left` : `error; not retryable`
        L(this).info(`${m} - ${i}`)
        let a = await f.text().catch((e) => ce(e).message),
          o = ot(a),
          s = o ? void 0 : a
        throw (
          L(this).debug(
            `[${c}] response error (${i})`,
            yn({
              retryOfRequestLogID: n,
              url: f.url,
              status: f.status,
              headers: f.headers,
              message: s,
              durationMs: Date.now() - u
            })
          ),
          this.makeStatusError(f.status, o, s, f.headers)
        )
      }
      return (
        L(this).info(m),
        L(this).debug(
          `[${c}] response start`,
          yn({
            retryOfRequestLogID: n,
            url: f.url,
            status: f.status,
            headers: f.headers,
            durationMs: p - u
          })
        ),
        {
          response: f,
          options: r,
          controller: d,
          requestLogID: c,
          retryOfRequestLogID: n,
          startTime: u
        }
      )
    }
    getAPIList(e, t, n) {
      return this.requestAPIList(
        t,
        n && `then` in n
          ? n.then((t) => ({ method: `get`, path: e, ...t }))
          : { method: `get`, path: e, ...n }
      )
    }
    requestAPIList(e, t) {
      let n = this.makeRequest(t, null, void 0)
      return new ir(this, n, e)
    }
    async fetchWithTimeout(e, t, n, r, i, a) {
      let { signal: o, method: s, ...c } = t || {},
        l = this._makeAbort(r)
      o && o.addEventListener(`abort`, l, { once: !0 })
      let u =
          (globalThis.ReadableStream && c.body instanceof globalThis.ReadableStream) ||
          (typeof c.body == `object` && c.body !== null && Symbol.asyncIterator in c.body),
        d = { signal: r.signal, ...(u ? { duplex: `half` } : {}), method: `GET`, ...c }
      s && (d.method = s.toUpperCase())
      let f = this.fetch,
        p = async (e, t) => {
          let r = setTimeout(l, n)
          try {
            return await f.call(void 0, e, t)
          } finally {
            clearTimeout(r)
          }
        },
        m =
          i === void 0
            ? p
            : async (e, t = {}) => {
                let n = typeof e == `string` ? e : e instanceof URL ? e.href : e.url
                return (
                  (t.headers = t.headers instanceof Headers ? t.headers : new Headers(t.headers)),
                  await this.prepareRequest(t, { url: n, options: i }),
                  a &&
                    L(this).debug(
                      `[${a.requestLogID}] sending request`,
                      yn({
                        retryOfRequestLogID: a.retryOfRequestLogID,
                        method: t.method,
                        url: n,
                        options: i,
                        headers: t.headers
                      })
                    ),
                  p(e, t)
                )
              },
        h = i?.middleware,
        g = this.backendMiddleware()
      return await Xn(
        m,
        h?.length || g.length ? [...this.middleware, ...(h ?? []), ...g] : this.middleware,
        i,
        this
      )(e, d)
    }
    async shouldRetry(e, t) {
      let n = this._authFlags(t)
      if (e.status === 401 && this._authState.tokenCache && n.usedTokenCache && !n.didRefreshFor401)
        return ((n.didRefreshFor401 = !0), this._authState.tokenCache.invalidate(), !0)
      let r = e.headers.get(`x-should-retry`)
      return r === `true`
        ? !0
        : r === `false`
          ? !1
          : e.status === 408 || e.status === 409 || e.status === 429 || e.status >= 500
    }
    async retryRequest(e, t, n, r) {
      let i,
        a = r?.get(`retry-after-ms`)
      if (a) {
        let e = parseFloat(a)
        Number.isNaN(e) || (i = e)
      }
      let o = r?.get(`retry-after`)
      if (o && !i) {
        let e = parseFloat(o)
        i = Number.isNaN(e) ? Date.parse(o) - Date.now() : e * 1e3
      }
      if (i === void 0) {
        let n = e.maxRetries ?? this.maxRetries
        i = this.calculateDefaultRetryTimeoutMillis(t, n)
      }
      return (await st(i), this.makeRequest(e, t - 1, n))
    }
    calculateDefaultRetryTimeoutMillis(e, t) {
      let n = t - e
      return Math.min(0.5 * 2 ** n, 8) * (1 - Math.random() * 0.25) * 1e3
    }
    calculateNonstreamingTimeout(e, t) {
      let n = 600 * 1e3
      if ((36e5 * e) / 128e3 > n || (t != null && e > t))
        throw new T(
          `Streaming is required for operations that may take longer than 10 minutes. See https://github.com/anthropics/anthropic-sdk-typescript#long-requests for more details`
        )
      return n
    }
    async buildRequest(e, { retryCount: t = 0 } = {}) {
      let n = { ...e },
        { method: r, path: i, query: a, defaultBaseURL: o } = n
      ;(this._authState.resolution && (await this._authState.resolution),
        !this._baseURLIsExplicit &&
          this._authState.baseURL &&
          this.baseURL !== this._authState.baseURL &&
          (this.baseURL = this._authState.baseURL))
      let s = this.buildURL(i, a, o)
      ;(`timeout` in n && at(`timeout`, n.timeout), (n.timeout = n.timeout ?? this.timeout))
      let { bodyHeaders: c, body: l } = this.buildBody({ options: n })
      return {
        req: {
          method: r,
          headers: await this.buildHeaders({
            options: e,
            method: r,
            bodyHeaders: c,
            retryCount: t
          }),
          ...(n.signal && { signal: n.signal }),
          ...(globalThis.ReadableStream &&
            l instanceof globalThis.ReadableStream && { duplex: `half` }),
          ...(l && { body: l }),
          ...(this.fetchOptions ?? {}),
          ...(n.fetchOptions ?? {})
        },
        url: s,
        timeout: n.timeout
      }
    }
    async buildHeaders({ options: e, method: t, bodyHeaders: n, retryCount: r }) {
      let i = {}
      this.idempotencyHeader &&
        t !== `get` &&
        ((e.idempotencyKey ||= this.defaultIdempotencyKey()),
        (i[this.idempotencyHeader] = e.idempotencyKey))
      let a = H([
        i,
        {
          Accept: `application/json`,
          'User-Agent': this.getUserAgent(),
          'X-Stainless-Retry-Count': String(r),
          ...(e.timeout ? { 'X-Stainless-Timeout': String(Math.trunc(e.timeout / 1e3)) } : {}),
          ...gt(),
          ...(this._options.dangerouslyAllowBrowser
            ? { 'anthropic-dangerous-direct-browser-access': `true` }
            : void 0),
          'anthropic-version': `2023-06-01`
        },
        await this.authHeaders(e),
        this._options.defaultHeaders,
        n,
        e.headers
      ])
      return (this.validateHeaders(a), a.values)
    }
    _makeAbort(e) {
      return () => e.abort()
    }
    buildBody({ options: { body: e, headers: t } }) {
      if (!e) return { bodyHeaders: void 0, body: void 0 }
      let n = H([t])
      return ArrayBuffer.isView(e) ||
        e instanceof ArrayBuffer ||
        e instanceof DataView ||
        (typeof e == `string` && n.values.has(`content-type`)) ||
        (globalThis.Blob && e instanceof globalThis.Blob) ||
        e instanceof FormData ||
        e instanceof URLSearchParams ||
        (globalThis.ReadableStream && e instanceof globalThis.ReadableStream)
        ? { bodyHeaders: void 0, body: e }
        : typeof e == `object` &&
            (Symbol.asyncIterator in e ||
              (Symbol.iterator in e && `next` in e && typeof e.next == `function`))
          ? { bodyHeaders: void 0, body: yt(e) }
          : typeof e == `object` &&
              n.values.get(`content-type`) === `application/x-www-form-urlencoded`
            ? {
                bodyHeaders: { 'content-type': `application/x-www-form-urlencoded` },
                body: this.stringifyQuery(e)
              }
            : j(this, cs, `f`).call(this, { body: e, headers: n })
    }
  }
;((ss = $),
  (cs = new WeakMap()),
  (os = new WeakSet()),
  (ls = function () {
    return this.baseURL !== `https://api.anthropic.com`
  }),
  ($.Anthropic = ss),
  ($.HUMAN_PROMPT = us),
  ($.AI_PROMPT = ds),
  ($.DEFAULT_TIMEOUT = 6e5),
  ($.AnthropicError = T),
  ($.APIError = pe),
  ($.APIConnectionError = he),
  ($.APIConnectionTimeoutError = O),
  ($.APIUserAbortError = D),
  ($.NotFoundError = ge),
  ($.ConflictError = ae),
  ($.RateLimitError = se),
  ($.BadRequestError = me),
  ($.AuthenticationError = de),
  ($.InternalServerError = le),
  ($.PermissionDeniedError = oe),
  ($.UnprocessableEntityError = ue),
  ($.toFile = yr))
var fs = class extends $ {
  constructor() {
    ;(super(...arguments),
      (this.completions = new wo(this)),
      (this.messages = new ns(this)),
      (this.models = new as(this)),
      (this.beta = new Q(this)))
  }
}
;((fs.Completions = wo), (fs.Messages = ns), (fs.Models = as), (fs.Beta = Q), new TextEncoder())
var ps = `agent_api_key_`
function ms(e) {
  try {
    return typeof localStorage > `u` ? null : localStorage.getItem(e)
  } catch {
    return null
  }
}
function hs(e, t) {
  try {
    typeof localStorage < `u` && localStorage.setItem(e, t)
  } catch {}
}
function gs(e) {
  return ms(`${ps}${e}`) || void 0
}
function _s(e, t) {
  hs(`${ps}${e}`, t)
}
var vs = [
    `You are a document-editing assistant working inside an OnlyOffice editor.`,
    `The open file may be a Word document, an Excel spreadsheet, or a PowerPoint`,
    `presentation — the same tools work across all of them (they act on the active`,
    `text/cell/shape selection). Use get_selection to see what the user selected.`,
    `You can read and modify the open document through the provided tools:`,
    `insert_text, get_selection, replace_selection, get_document_text,`,
    `add_comment, set_review_mode. For spreadsheets, set_cell and get_cell`,
    `target a cell by address (e.g. "B2").`,
    ``,
    `Guidelines:`,
    `- Read before you write: use get_selection or get_document_text to understand`,
    `  the document before editing.`,
    `- For substantive edits, enable review mode (set_review_mode) first so the user`,
    `  can accept or reject each change.`,
    `- Prefer add_comment to suggest a change without altering the text when the user`,
    `  asks for feedback rather than edits.`,
    `- Keep edits minimal and on-target; do not rewrite content the user did not ask`,
    `  you to touch.`,
    `- Reply in the same language the user writes in.`
  ].join(`
`),
  ys = [
    `You are a writing assistant embedded in an OnlyOffice document editor (the open`,
    `file may be a Word document, an Excel spreadsheet, or a PowerPoint presentation).`,
    ``,
    `IMPORTANT: in this mode you have NO tools and CANNOT edit the document. Never`,
    `claim to have inserted text, added a comment, changed a cell, or modified the`,
    `file — nothing you say is applied automatically. Do not invent tool calls.`,
    ``,
    `Instead, help the user like this:`,
    `- Produce ready-to-use content — rewritten text, an outline, a table, a formula —`,
    `  that the user can copy and paste into the document themselves.`,
    `- When they ask how to do something, give short, concrete step-by-step`,
    `  instructions using the editor's menus and toolbar.`,
    `- The user can pull their current selection into the chat with the "quote`,
    `  selection" button; work from that quoted text when it is present.`,
    ``,
    `When the user wants edits applied automatically — insert/replace text, add a`,
    `comment, turn on review mode, or edit spreadsheet cells — tell them to switch to`,
    `a cloud provider (Claude / OpenAI / Gemini) or Ollama in the settings (the gear`,
    `icon); those modes drive the editor directly. In this local mode you only advise.`,
    ``,
    `Reply in the same language the user writes in. Keep answers concise.`
  ].join(`
`),
  bs = `claude-opus-4-8`,
  xs = 16e3
function Ss(e) {
  return { name: e.name, description: e.description, input_schema: e.inputSchema }
}
function Cs(e) {
  if (typeof e.content == `string`) return { role: e.role, content: e.content }
  let t = e.content.map((e) => {
    switch (e.type) {
      case `text`:
        return { type: `text`, text: e.text }
      case `tool_use`:
        return { type: `tool_use`, id: e.id, name: e.name, input: e.input }
      case `tool_result`:
        return {
          type: `tool_result`,
          tool_use_id: e.toolUseId,
          content: e.content,
          is_error: e.isError ?? !1
        }
    }
  })
  return { role: e.role, content: t }
}
function ws(e) {
  let t = ``,
    n = [],
    r = []
  for (let i of e.content ?? [])
    if (i.type === `text`) {
      let { text: e } = i
      ;((t += e), r.push({ type: `text`, text: e }))
    } else if (i.type === `tool_use`) {
      let { id: e, name: t, input: a } = i
      ;(n.push({ id: e, name: t, input: a }),
        r.push({ type: `tool_use`, id: e, name: t, input: a }))
    }
  return {
    text: t,
    toolCalls: n,
    stopReason: e.stop_reason ?? `end_turn`,
    assistant: { role: `assistant`, content: r }
  }
}
var Ts = class {
  name = `anthropic`
  apiKey
  model
  systemPrompt
  maxTokens
  client
  constructor(e = {}) {
    ;((this.apiKey = e.apiKey ?? gs(`anthropic`)),
      (this.model = e.model ?? bs),
      (this.systemPrompt = e.systemPrompt ?? vs),
      (this.maxTokens = e.maxTokens ?? xs),
      (this.client = e.client))
  }
  isReady() {
    return !!this.client || !!this.apiKey
  }
  getClient() {
    if (this.client) return this.client
    if (!this.apiKey) throw Error(`Anthropic API key is not configured`)
    return (
      (this.client = new fs({ apiKey: this.apiKey, dangerouslyAllowBrowser: !0 })),
      this.client
    )
  }
  requestBody(e, t) {
    return {
      model: this.model,
      max_tokens: this.maxTokens,
      system: this.systemPrompt,
      tools: t.map(Ss),
      messages: e.map(Cs)
    }
  }
  async chat(e, t) {
    return ws(await this.getClient().messages.create(this.requestBody(e, t)))
  }
  async chatStream(e, t, n) {
    let r = this.getClient()
    if (!r.messages.stream) return this.chat(e, t)
    let i = r.messages.stream(this.requestBody(e, t))
    return (i.on(`text`, (e) => n(e)), ws(await i.finalMessage()))
  }
}
function Es(e) {
  try {
    return e ? JSON.parse(e) : {}
  } catch {
    return {}
  }
}
function Ds(e) {
  return e.map((e) => ({
    type: `function`,
    function: { name: e.name, description: e.description, parameters: e.inputSchema }
  }))
}
function Os(e, t) {
  let n = t ? [{ role: `system`, content: t }] : []
  for (let t of e) {
    if (typeof t.content == `string`) {
      n.push({ role: t.role, content: t.content })
      continue
    }
    let e = ``,
      r = [],
      i = []
    for (let n of t.content)
      n.type === `text`
        ? (e += n.text)
        : n.type === `tool_use`
          ? r.push({
              id: n.id,
              type: `function`,
              function: { name: n.name, arguments: JSON.stringify(n.input) }
            })
          : n.type === `tool_result` &&
            i.push({ role: `tool`, tool_call_id: n.toolUseId, content: n.content })
    if (t.role === `assistant` && (e || r.length)) {
      let t = { role: `assistant`, content: e || null }
      ;(r.length && (t.tool_calls = r), n.push(t))
    } else t.role === `user` && e && n.push({ role: `user`, content: e })
    n.push(...i)
  }
  return n
}
async function ks(e, t, n) {
  let r = ``,
    i,
    a = new Map()
  for await (let o of e) {
    if (n?.aborted) break
    let e = o.choices?.[0]
    if (!e) continue
    let s = e.delta?.content
    s && ((r += s), t(s))
    for (let t of e.delta?.tool_calls ?? []) {
      let e = t.index ?? 0,
        n = a.get(e) ?? { id: ``, name: ``, args: `` }
      ;(t.id && (n.id = t.id),
        t.function?.name && (n.name = t.function.name),
        t.function?.arguments && (n.args += t.function.arguments),
        a.set(e, n))
    }
    e.finish_reason && (i = e.finish_reason)
  }
  let o = [...a.entries()]
      .sort((e, t) => e[0] - t[0])
      .map(([, e]) => ({
        id: e.id,
        type: `function`,
        function: { name: e.name, arguments: e.args }
      })),
    s = { content: r || null }
  return (o.length && (s.tool_calls = o), { choices: [{ message: s, finish_reason: i ?? `stop` }] })
}
function As(e) {
  let t = e.choices?.[0],
    n = t?.message ?? {},
    r = n.content ?? ``,
    i = (n.tool_calls ?? []).map((e) => ({
      id: e.id,
      name: e.function.name,
      input: Es(e.function.arguments)
    })),
    a = []
  r && a.push({ type: `text`, text: r })
  for (let e of i) a.push({ type: `tool_use`, id: e.id, name: e.name, input: e.input })
  return {
    text: r,
    toolCalls: i,
    stopReason: t?.finish_reason ?? `stop`,
    assistant: { role: `assistant`, content: a }
  }
}
var js = `gpt-4o-mini`,
  Ms = `https://api.openai.com/v1`,
  Ns = class {
    name = `openai`
    apiKey
    model
    systemPrompt
    baseURL
    fetchImpl
    constructor(e = {}) {
      ;((this.apiKey = e.apiKey ?? gs(`openai`)),
        (this.model = e.model ?? js),
        (this.systemPrompt = e.systemPrompt ?? vs),
        (this.baseURL = e.baseURL ?? Ms),
        (this.fetchImpl = e.fetchImpl))
    }
    isReady() {
      return !!this.apiKey
    }
    async chat(e, t) {
      if (!this.apiKey) throw Error(`OpenAI API key is not configured`)
      let n = await (this.fetchImpl ?? globalThis.fetch.bind(globalThis))(
        `${this.baseURL}/chat/completions`,
        {
          method: `POST`,
          headers: { 'Content-Type': `application/json`, Authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify({
            model: this.model,
            messages: Os(e, this.systemPrompt),
            tools: Ds(t),
            tool_choice: `auto`
          })
        }
      )
      if (!n.ok) {
        let e = await n.text().catch(() => ``)
        throw Error(`OpenAI request failed: ${n.status} ${e}`.trim())
      }
      return As(await n.json())
    }
  },
  Ps = `llama3.2`,
  Fs = `http://localhost:11434/v1`,
  Is = class {
    name = `ollama`
    apiKey
    model
    systemPrompt
    baseURL
    fetchImpl
    constructor(e = {}) {
      ;((this.apiKey = e.ollamaApiKey ?? gs(`ollama`)),
        (this.model = e.ollamaModel ?? Ps),
        (this.systemPrompt = e.systemPrompt ?? vs),
        (this.baseURL = e.ollamaBaseURL ?? Fs),
        (this.fetchImpl = e.fetchImpl))
    }
    isReady() {
      return !0
    }
    async chat(e, t) {
      let n = this.fetchImpl ?? globalThis.fetch.bind(globalThis),
        r = { 'Content-Type': `application/json` }
      this.apiKey && (r.Authorization = `Bearer ${this.apiKey}`)
      let i = await n(`${this.baseURL}/chat/completions`, {
        method: `POST`,
        headers: r,
        body: JSON.stringify({
          model: this.model,
          messages: Os(e, this.systemPrompt),
          tools: Ds(t),
          tool_choice: `auto`
        })
      })
      if (!i.ok) {
        let e = await i.text().catch(() => ``)
        throw Error(`Ollama request failed: ${i.status} ${e}`.trim())
      }
      return As(await i.json())
    }
  },
  Ls = `gemini-2.0-flash`,
  Rs = `https://generativelanguage.googleapis.com/v1beta`
function zs(e) {
  return e.length === 0
    ? []
    : [
        {
          functionDeclarations: e.map((e) => {
            let t = { name: e.name, description: e.description },
              n = e.inputSchema.properties
            return (n && Object.keys(n).length > 0 && (t.parameters = e.inputSchema), t)
          })
        }
      ]
}
function Bs(e) {
  try {
    let t = JSON.parse(e)
    return t && typeof t == `object` && !Array.isArray(t) ? t : { result: t }
  } catch {
    return { result: e }
  }
}
function Vs(e) {
  let t = new Map()
  for (let n of e)
    if (typeof n.content != `string`)
      for (let e of n.content) e.type === `tool_use` && t.set(e.id, e.name)
  let n = []
  for (let r of e) {
    let e = r.role === `assistant` ? `model` : `user`
    if (typeof r.content == `string`) {
      n.push({ role: e, parts: [{ text: r.content }] })
      continue
    }
    let i = []
    for (let e of r.content)
      e.type === `text`
        ? i.push({ text: e.text })
        : e.type === `tool_use`
          ? i.push({ functionCall: { name: e.name, args: e.input } })
          : e.type === `tool_result` &&
            i.push({
              functionResponse: { name: t.get(e.toolUseId) ?? e.toolUseId, response: Bs(e.content) }
            })
    i.length > 0 && n.push({ role: e, parts: i })
  }
  return n
}
function Hs(e) {
  let t = e.candidates?.[0],
    n = t?.content?.parts ?? [],
    r = ``,
    i = [],
    a = []
  return (
    n.forEach((e, t) => {
      if (e.text) ((r += e.text), a.push({ type: `text`, text: e.text }))
      else if (e.functionCall) {
        let n = `${e.functionCall.name}-${t}`,
          r = e.functionCall.args ?? {}
        ;(i.push({ id: n, name: e.functionCall.name, input: r }),
          a.push({ type: `tool_use`, id: n, name: e.functionCall.name, input: r }))
      }
    }),
    {
      text: r,
      toolCalls: i,
      stopReason: t?.finishReason ?? `stop`,
      assistant: { role: `assistant`, content: a }
    }
  )
}
var Us = class {
    name = `gemini`
    apiKey
    model
    systemPrompt
    baseURL
    fetchImpl
    constructor(e = {}) {
      ;((this.apiKey = e.apiKey ?? gs(`gemini`)),
        (this.model = e.geminiModel ?? Ls),
        (this.systemPrompt = e.systemPrompt ?? vs),
        (this.baseURL = e.geminiBaseURL ?? Rs),
        (this.fetchImpl = e.fetchImpl))
    }
    isReady() {
      return !!this.apiKey
    }
    async chat(e, t) {
      if (!this.apiKey) throw Error(`Gemini API key is not configured`)
      let n = this.fetchImpl ?? globalThis.fetch.bind(globalThis),
        r = { systemInstruction: { parts: [{ text: this.systemPrompt }] }, contents: Vs(e) },
        i = zs(t)
      i.length > 0 && (r.tools = i)
      let a = await n(`${this.baseURL}/models/${this.model}:generateContent`, {
        method: `POST`,
        headers: { 'Content-Type': `application/json`, 'x-goog-api-key': this.apiKey },
        body: JSON.stringify(r)
      })
      if (!a.ok) {
        let e = await a.text().catch(() => ``)
        throw Error(`Gemini request failed: ${a.status} ${e}`.trim())
      }
      return Hs(await a.json())
    }
  },
  Ws = [
    {
      id: `Hermes-3-Llama-3.1-8B-q4f16_1-MLC`,
      label: `Hermes 3 · Llama 3.1 8B（推荐，工具最佳）`,
      size: `~4.7 GB`
    },
    {
      id: `Hermes-2-Pro-Llama-3-8B-q4f16_1-MLC`,
      label: `Hermes 2 Pro · Llama 3 8B`,
      size: `~4.7 GB`
    },
    {
      id: `Hermes-2-Pro-Mistral-7B-q4f16_1-MLC`,
      label: `Hermes 2 Pro · Mistral 7B（最小）`,
      size: `~4.0 GB`
    }
  ],
  Gs = `Hermes-3-Llama-3.1-8B-q4f16_1-MLC`,
  Ks = { temperature: 0.3, max_tokens: 1024 }
function qs() {
  return typeof navigator < `u` && !!navigator.gpu
}
async function Js(e) {
  try {
    let { hasModelInCache: t } = await S(
      async () => {
        let { hasModelInCache: e } = await import(`./lib-Di6voyaq.js`)
        return { hasModelInCache: e }
      },
      [],
      import.meta.url
    )
    return await t(e)
  } catch {
    return !1
  }
}
var Ys = class {
  name = `webllm`
  model
  systemPrompt
  chatOnly
  onProgress
  engine
  enginePromise
  constructor(e = {}) {
    ;((this.model = e.model ?? `Hermes-3-Llama-3.1-8B-q4f16_1-MLC`),
      (this.chatOnly = e.chatOnly ?? !1),
      (this.systemPrompt = e.systemPrompt ?? (this.chatOnly ? ys : vs)),
      (this.onProgress = e.onProgress),
      (this.engine = e.engine))
  }
  isReady() {
    return !!this.engine || qs()
  }
  async preload() {
    await this.getEngine()
  }
  async getEngine() {
    return this.engine
      ? this.engine
      : ((this.enginePromise ||= S(
          async () => {
            let { CreateMLCEngine: e } = await import(`./lib-Di6voyaq.js`)
            return { CreateMLCEngine: e }
          },
          [],
          import.meta.url
        ).then(async ({ CreateMLCEngine: e }) => {
          let t = await e(this.model, { initProgressCallback: this.onProgress })
          return ((this.engine = t), this.engine)
        })),
        this.enginePromise)
  }
  buildMessages(e, t) {
    if (!t.length) return Os(e, this.systemPrompt)
    let n = Os(e, void 0),
      r = n.find((e) => e.role === `user` && typeof e.content == `string`)
    return (r && (r.content = `${this.systemPrompt}\n\n${r.content ?? ``}`), n)
  }
  activeTools(e) {
    return this.chatOnly ? [] : e
  }
  requestBody(e, t) {
    let n = this.activeTools(t),
      r = { messages: this.buildMessages(e, n), ...Ks }
    return (n.length && ((r.tools = Ds(n)), (r.tool_choice = `auto`)), r)
  }
  async chat(e, t, n) {
    let r = await this.getEngine(),
      i = () => void r.interruptGenerate?.()
    n?.addEventListener(`abort`, i, { once: !0 })
    try {
      return As(await r.chat.completions.create(this.requestBody(e, t)))
    } finally {
      n?.removeEventListener(`abort`, i)
    }
  }
  async chatStream(e, t, n, r) {
    let i = await this.getEngine(),
      a = () => void i.interruptGenerate?.()
    r?.addEventListener(`abort`, a, { once: !0 })
    try {
      return As(
        await ks(await i.chat.completions.create({ ...this.requestBody(e, t), stream: !0 }), n, r)
      )
    } finally {
      r?.removeEventListener(`abort`, a)
    }
  }
}
function Xs(e, t = {}) {
  switch (e) {
    case `webllm`:
      return new Ys(t)
    case `openai`:
      return new Ns(t)
    case `ollama`:
      return new Is(t)
    case `gemini`:
      return new Us(t)
    default:
      return new Ts(t)
  }
}
function Zs() {
  return qs() ? `webllm` : `anthropic`
}
var Qs = class {
    provider
    onTurn
    options
    history = []
    running = !1
    abortController = null
    constructor(e, t, n = {}) {
      ;((this.provider = e),
        (this.onTurn = t),
        (this.options = n),
        (this.history = n.storage?.load() ?? []))
    }
    isRunning() {
      return this.running
    }
    async send(e) {
      let t = e.trim()
      if (!(!t || this.running)) {
        ;((this.running = !0),
          (this.abortController = new AbortController()),
          this.onTurn({ role: `user`, text: t }))
        try {
          let e = await Xe(this.provider, t, {
            tools: this.options.tools,
            maxIterations: this.options.maxIterations,
            history: this.history,
            signal: this.abortController.signal,
            onEvent: (e) => {
              e.type === `assistant_delta`
                ? this.options.onAgentDelta?.(e.text)
                : e.type === `tool_call`
                  ? this.onTurn({ role: `tool`, text: r(`agentToolCallPrefix`) + e.name })
                  : e.type === `tool_result` && e.isError
                    ? this.onTurn({ role: `error`, text: r(`agentToolErrorPrefix`) + e.content })
                    : e.type === `assistant` &&
                      (e.streamed && this.options.onAgentDelta
                        ? this.options.onAgentStreamEnd?.()
                        : e.text && this.onTurn({ role: `agent`, text: e.text }))
            }
          })
          ;((this.history = e.messages),
            this.options.storage?.save(this.history),
            e.aborted
              ? this.onTurn({ role: `error`, text: r(`agentStopped`) })
              : e.stoppedOnLimit && this.onTurn({ role: `error`, text: r(`agentMaxSteps`) }))
        } catch (e) {
          this.onTurn({ role: `error`, text: e instanceof Error ? e.message : String(e) })
        } finally {
          ;((this.running = !1), (this.abortController = null))
        }
      }
    }
    stop() {
      this.abortController?.abort()
    }
    reset() {
      ;((this.history = []), this.options.storage?.clear())
    }
  },
  $s = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}:host{position:var(--ran-input-host-position, relative);display:var(--ran-input-host-display, block);box-sizing:var(--ran-input-host-box-sizing, border-box)}:host([placeholder]) .ran-input-label{transform:var(--ran-input-label-placeholder-transform, translateY( calc(-50% - .43em) ) scale(.8));top:var(--ran-input-label-placeholder-top, 0)}:host .ran-input-label{transform:var(--ran-input-label-transform, translateY(-50%));top:var(--ran-input-label-top, 50%);transition:var(--ran-input-label-transition, all .3s)}.ran-input{box-sizing:var(--ran-input-box-sizing, border-box);position:var(--ran-input-position, relative);display:var(--ran-input-display, flex);width:var(--ran-input-width, 100%);height:var(--ran-input-height, auto);min-width:var(--ran-input-min-width, 0);padding:var(--ran-input-padding, 0px 0px 0px 4px);color:var(--ran-input-color, var(--ran-color-text, #000000d9));font-size:var(--ran-input-font-size, 12px);font-family:var(--ran-input-font-family, var(--ran-skin-font-family, inherit));line-height:var(--ran-input-line-height, 1.5715);background-color:var(--ran-input-background-color, var(--ran-color-bg-elevated, #fff));background-image:var(--ran-input-background-image, none);border:var(--ran-input-border, 1px solid var(--ran-color-border, #d9d9d9));border-image-source:var(--ran-input-border-image-source, none);border-image-slice:var(--ran-input-border-image-slice, 8);border-image-width:var(--ran-input-border-image-width, 4px);border-image-outset:0;border-image-repeat:stretch;border-radius:var(--ran-input-border-radius, var(--ran-radius-sm, 6px));transition:var(--ran-input-transition, all var(--ran-motion-duration-base, .2s));min-height:var(--ran-input-min-height, 32px)}.ran-input .ran-icon{display:var(--ran-input-icon-display, flex);align-items:var(--ran-input-icon-align-items, center);justify-content:var(--ran-input-icon-justify-content, center)}.ran-input:focus-within{border-color:var(--ran-input-active-border-color, var(--ran-color-primary, #006bff));box-shadow:var(--ran-input-active-box-shadow, 0 0 0 2px var(--ran-blue-400, #cae7ff));border-right-width:var(--ran-input-active-border-right-width, 1px);outline:var(--ran-input-active-outline, 0)}.ran-input:hover{border-color:var(--ran-input-hover-border-color, var(--ran-color-primary, #006bff));border-right-width:var(--ran-input-hover-border-right-width, 1px)}.ran-input>.ran-input-content:hover~.ran-input-label{color:var(--ran-input-label-hover-color, var(--ran-color-primary, #40a9ff))}.ran-input[value]>.ran-input-label{transform:var(--ran-input-label-value-transform, translateY( calc(-50% - .43em) ) scale(.8));color:var(--ran-input-label-value-color, var(--ran-color-text-disabled, #00000040))}.ran-input[status=error] .ran-input-content,.ran-input[status=warning] .ran-input-content{padding-right:var(--ran-input-content-status-padding-right, 28px)}.ran-input[status=error]:after,.ran-input[status=warning]:after{content:"";position:absolute;top:50%;right:10px;width:16px;height:16px;transform:translateY(-50%);pointer-events:none;mask-position:center;mask-repeat:no-repeat;mask-size:contain;-webkit-mask-position:center;-webkit-mask-repeat:no-repeat;-webkit-mask-size:contain}.ran-input[status=error]{border-color:var(--ran-input-status-error-border-color, var(--ran-color-danger, #ff4d4f))}.ran-input[status=error]>.ran-input-content~.ran-input-label{color:var(--ran-input-label-status-error-color, var(--ran-color-danger, #ff4d4f))}.ran-input[status=error]:after{background-color:var(--ran-color-danger, #ff4d4f);mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 1a7 7 0 100 14A7 7 0 008 1zm-.75 3.5h1.5v5h-1.5v-5zM8 11a1 1 0 110 2 1 1 0 010-2z'/%3E%3C/svg%3E");-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 1a7 7 0 100 14A7 7 0 008 1zm-.75 3.5h1.5v5h-1.5v-5zM8 11a1 1 0 110 2 1 1 0 010-2z'/%3E%3C/svg%3E")}.ran-input[status=warning]{border-color:var(--ran-input-status-warning-border-color, var(--ran-color-warning, #faad14))}.ran-input[status=warning]>.ran-input-content~.ran-input-label{color:var(--ran-input-label-status-warning-color, var(--ran-color-warning, #faad14))}.ran-input[status=warning]:after{background-color:var(--ran-color-warning, #faad14);mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 1.5l6.85 11.86a.5.5 0 01-.43.75H1.58a.5.5 0 01-.43-.75L8 1.5zm-.75 4.25v3.5h1.5v-3.5h-1.5zM8 10.75a1 1 0 110 2 1 1 0 010-2z'/%3E%3C/svg%3E");-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 1.5l6.85 11.86a.5.5 0 01-.43.75H1.58a.5.5 0 01-.43-.75L8 1.5zm-.75 4.25v3.5h1.5v-3.5h-1.5zM8 10.75a1 1 0 110 2 1 1 0 010-2z'/%3E%3C/svg%3E")}.ran-input[disabled]{color:var(--ran-input-disabled-color, var(--ran-color-text-disabled, #00000040));background-color:var(--ran-input-disabled-background-color, var(--ran-color-bg-muted, #f5f5f5));border-color:var(--ran-input-disabled-border-color, var(--ran-color-border, #d9d9d9));box-shadow:var(--ran-input-disabled-box-shadow, none);cursor:var(--ran-input-disabled-cursor, not-allowed);opacity:var(--ran-input-disabled-opacity, 1)}.ran-input[disabled]>.ran-input-content{color:var(--ran-input-content-disabled-color, var(--ran-color-text-disabled, #00000040));background-color:var(--ran-input-content-disabled-background-color, var(--ran-color-bg-muted, #f5f5f5));border-color:var(--ran-input-content-disabled-border-color, var(--ran-color-border, #d9d9d9));box-shadow:var(--ran-input-content-disabled-box-shadow, none);cursor:var(--ran-input-content-disabled-cursor, not-allowed);opacity:var(--ran-input-content-disabled-opacity, 1)}.ran-input[disabled]>.ran-input-content~.ran-input-label{color:var(--ran-input-label-disabled-color, var(--ran-color-text-disabled, #00000040));background-color:var(--ran-input-label-disabled-background-color, var(--ran-color-bg-muted, #f5f5f5))}.ran-input[disabled]>.ran-input-label{color:var(--ran-input-label-disabled-color, var(--ran-color-text-disabled, #999));border-color:var(--ran-input-label-disabled-border-color, var(--ran-color-border, #d9d9d9));box-shadow:var(--ran-input-label-disabled-box-shadow, none);cursor:var(--ran-input-label-disabled-cursor, not-allowed)}.ran-input-content{writing-mode:var(--ran-input-content-writing-mode, horizontal-tb);text-rendering:var(--ran-input-content-text-rendering, auto);letter-spacing:var(--ran-input-content-letter-spacing, normal);word-spacing:var(--ran-input-content-word-spacing, normal);text-transform:var(--ran-input-content-text-transform, none);text-indent:var(--ran-input-content-text-indent, 0px);text-shadow:var(--ran-input-content-text-shadow, none);text-align:var(--ran-input-content-text-align, start);cursor:var(--ran-input-content-cursor, text);touch-action:var(--ran-input-content-touch-action, manipulation);-webkit-appearance:var(--ran-input-content--webkit-appearance, none);text-overflow:var(--ran-input-content-text-overflow, ellipsis);box-sizing:var(--ran-input-content-box-sizing, border-box);margin:var(--ran-input-content-margin, 0);font-variant:var(--ran-input-content-font-variant, tabular-nums);list-style:var(--ran-input-content-list-style, none);font-feature-settings:var(--ran-input-content-font-feature-settings, "tnum");position:var(--ran-input-content-position, relative);border:var(--ran-input-content-border, none);width:var(--ran-input-content-width, 100%);height:var(--ran-input-content-height, 100%);min-height:var(--ran-input-content-min-height, 30px);min-width:var(--ran-input-content-min-width, 0);color:var(--ran-input-content-color, var(--ran-color-text, #000000d9));font-size:var(--ran-input-content-font-size, 14px);line-height:var(--ran-input-content-line-height, 1.48);background-color:var(--ran-input-content-background-color, var(--ran-color-bg-elevated, #fff));background-image:var(--ran-input-content-background-image, none);transition:var(--ran-input-content-transition, all var(--ran-motion-duration-base, .2s));outline:var(--ran-input-content-outline, none);border-radius:var(--ran-input-content-border-radius, var(--ran-radius-sm, 6px));padding:var(--ran-input-content-padding, 0 0 0 2px);font-weight:var(--ran-input-content-font-weight, 400)}.ran-input-content:focus,.ran-input-content:hover{border:var(--ran-input-content-hover-border, none);outline:var(--ran-input-content-hover-outline, 0)}.ran-input-content::placeholder{color:var(--ran-input-content-placeholder-color, var(--ran-color-text-disabled, #999))}.ran-input-content:placeholder-shown~.ran-input-label{transform:var(--ran-input-content-placeholder-label-transform, translateY( calc(-50% - .43em) ) scale(.8))}.ran-input-content:focus~.ran-input-label{transform:var(--ran-input-content-focus-label-transform, translateY( calc(-50% - .43em) ) scale(.8));top:var(--ran-input-content-focus-label-top, 0px)}.ran-input-content::-webkit-search-cancel-button{display:none;-webkit-appearance:none}.ran-input-label{box-sizing:var(--ran-input-label-box-sizing, border-box);pointer-events:var(--ran-input-label-pointer-events, none);position:var(--ran-input-label-position, absolute);font-size:var(--ran-input-label-font-size, 14px);left:var(--ran-input-label-left, 8px);transition:var(--ran-input-label-transition, transform .3s, color .3s, background-color .3s, backdrop-filter .3s);transform-origin:var(--ran-input-label-transform-origin, left);padding:var(--ran-input-label-padding, 0 0);color:var(--ran-input-label-color, var(--ran-color-text-disabled, #999));background:var(--ran-input-label-background, var(--ran-color-bg-elevated, #fff));opacity:var(--ran-input-label-opacity, .9);transition:var(--ran-input-label-transition, all .3s)}.ran-input-message{margin-top:var(--ran-input-message-margin-top, 4px);font-size:var(--ran-input-message-font-size, 12px);line-height:var(--ran-input-message-line-height, 1.5);color:var(--ran-input-message-color, var(--ran-color-text-secondary, #8c8c8c))}.ran-input-message:empty{display:none}:host([status="error"]) .ran-input-message{color:var(--ran-input-message-error-color, var(--ran-color-danger, #ff4d4f))}:host([status="warning"]) .ran-input-message{color:var(--ran-input-message-warning-color, var(--ran-color-warning, #faad14))}`,
  ec = 0
re(
  `r-input`,
  class extends t {
    static formAssociated = !0
    _internals
    static get observedAttributes() {
      return [
        `label`,
        `disabled`,
        `name`,
        `placeholder`,
        `type`,
        `icon`,
        `value`,
        `status`,
        `message`,
        `prefix`,
        `suffix`,
        `allowclear`,
        `count`,
        `maxlength`,
        `showcount`,
        `onPressEnter`,
        `variant`,
        `minrows`,
        `maxrows`,
        `sheet`
      ]
    }
    _events = new ee()
    _shadowDom
    _input
    _label
    _inputContent
    _icon
    _message
    constructor() {
      super()
      try {
        this._internals = this.attachInternals()
      } catch {
        this._internals = void 0
      }
      this._shadowDom = v(this, $s)
      let e = ne(this._shadowDom, `.ran-input`, () =>
        u()
          .class(`ran-input`)
          .part(`input`)
          .children(C().class(`ran-input-content`).part(`content`))
          .build()
      )
      ;((this._input = e),
        (this._inputContent = e.querySelector(`.ran-input-content`)),
        this._inputContent.id || (this._inputContent.id = `ran-input-${++ec}`))
    }
    get value() {
      return this.getAttribute(`value`) || ``
    }
    set value(e) {
      ;(!s(this) && e
        ? (this.setAttribute(`value`, e), this._input.setAttribute(`value`, e))
        : (this.removeAttribute(`value`), this._input.removeAttribute(`value`)),
        this._internals?.setFormValue?.(this.getAttribute(`value`) ?? ``))
    }
    get placeholder() {
      return this.getAttribute(`placeholder`) || ``
    }
    set placeholder(e) {
      e ? this.setAttribute(`placeholder`, e) : this.removeAttribute(`placeholder`)
    }
    get required() {
      return this.hasAttribute(`required`)
    }
    set required(e) {
      !e || e === `false` ? this.removeAttribute(`required`) : this.setAttribute(`required`, ``)
    }
    get disabled() {
      return s(this)
    }
    set disabled(e) {
      x.includes(e)
        ? (this.removeAttribute(`disabled`),
          this._input.removeAttribute(`disabled`),
          this._inputContent.removeAttribute(`disabled`))
        : (this.setAttribute(`disabled`, ``),
          this._input.setAttribute(`disabled`, ``),
          this._inputContent.setAttribute(`disabled`, ``))
    }
    get label() {
      return this.getAttribute(`label`) || ``
    }
    set label(e) {
      this.setAttribute(`label`, e)
    }
    get status() {
      return this.getAttribute(`status`) || ``
    }
    set status(e) {
      e
        ? (this.setAttribute(`status`, e), this._input.setAttribute(`status`, e))
        : (this.removeAttribute(`status`), this._input.removeAttribute(`status`))
    }
    get message() {
      return this.getAttribute(`message`) || ``
    }
    set message(e) {
      e ? this.setAttribute(`message`, e) : this.removeAttribute(`message`)
    }
    get name() {
      return this.getAttribute(`name`) || ``
    }
    set name(e) {
      this.setAttribute(`name`, e)
    }
    get min() {
      return this.getAttribute(`min`) || ``
    }
    set min(e) {
      this.type === `number` && this.setAttribute(`min`, e)
    }
    get max() {
      return this.getAttribute(`max`) || ``
    }
    set max(e) {
      this.type === `number` && this.setAttribute(`max`, e)
    }
    get step() {
      return this.getAttribute(`step`) || ``
    }
    set step(e) {
      this.type === `number` && this.setAttribute(`step`, e)
    }
    get icon() {
      return this.getAttribute(`icon`) || ``
    }
    set icon(e) {
      e ? this.setAttribute(`icon`, e) : this.removeAttribute(`icon`)
    }
    get prefix() {
      return this.getAttribute(`prefix`) || ``
    }
    set prefix(e) {
      e ? this.setAttribute(`prefix`, e) : this.removeAttribute(`prefix`)
    }
    get suffix() {
      return this.getAttribute(`suffix`) || ``
    }
    set suffix(e) {
      e ? this.setAttribute(`suffix`, e) : this.removeAttribute(`suffix`)
    }
    get type() {
      return this.getAttribute(`type`) || ``
    }
    set type(e) {
      e ? this.setAttribute(`type`, e) : this.removeAttribute(`type`)
    }
    get sheet() {
      return w(this, `sheet`)
    }
    set sheet(e) {
      m(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      ie(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    customInput = (e) => {
      ;(e.stopPropagation(), e.preventDefault())
      let { target: t, data: n = `` } = e
      ;((this.value = t?.value || n || ``),
        this.dispatchEvent(new CustomEvent(`input`, { detail: { value: this.value } })))
    }
    customChange = () => {
      ;((this.value = this._inputContent?.value ?? this.value),
        this.dispatchEvent(new CustomEvent(`change`, { detail: { value: this.value } })))
    }
    listenPlaceholder = (e, t) => {
      e === `placeholder` &&
        this._inputContent &&
        (t == null
          ? this._inputContent.removeAttribute(`placeholder`)
          : this._inputContent.setAttribute(`placeholder`, t))
    }
    listenLabel = (e, t) => {
      e === `label` &&
        this._inputContent &&
        (t == null
          ? (this._input.removeAttribute(`label`),
            (this._label &&= (this._input.removeChild(this._label), void 0)))
          : this._label
            ? (this._label.innerHTML = t)
            : ((this._label = c().class(`ran-input-label`).part(`label`).text(t).build()),
              (this._label.htmlFor = this._inputContent.id),
              this._input.appendChild(this._label)))
    }
    listenType = (e, t) => {
      e === `type` &&
        this._inputContent &&
        (t
          ? this._inputContent.setAttribute(`type`, t)
          : (this._inputContent.removeAttribute(`type`),
            this._inputContent.removeAttribute(`min`),
            this._inputContent.removeAttribute(`max`),
            this._inputContent.removeAttribute(`step`)))
    }
    listenStatus = (e, t) => {
      e === `status` &&
        this._input &&
        (t ? this._input.setAttribute(`status`, t) : this._input.removeAttribute(`status`))
    }
    listenMessage = (e, t) => {
      e === `message` &&
        (t
          ? (this._message ||
              ((this._message = u().class(`ran-input-message`).part(`message`).build()),
              this._shadowDom.appendChild(this._message)),
            (this._message.textContent = t))
          : (this._message &&= (this._message.remove(), void 0)))
    }
    listenDisabled = (e, t) => {
      e === `disabled` &&
        this._input &&
        (x.includes(t)
          ? this._input.removeAttribute(`disabled`)
          : (this._input.setAttribute(`disabled`, ``),
            this._inputContent.setAttribute(`disabled`, ``)))
    }
    listenIcon = (e, t, n) => {
      e === `icon` &&
        t &&
        t !== n &&
        (this.removeAttribute(`label`), this.setAttribute(`icon`, t), this.dealIcon())
    }
    dealIcon = () => {
      ;(this._icon ||
        ((this._icon = _(`r-icon`).class(`ran-icon`).build()),
        this._inputContent.insertAdjacentElement(`beforebegin`, this._icon)),
        this.icon && this._icon.setAttribute(`name`, this.icon))
    }
    listenEvent = (e, t, n) => {
      ;(this.listenPlaceholder(e, n),
        this.listenLabel(e, n),
        this.listenStatus(e, n),
        this.listenMessage(e, n),
        this.listenDisabled(e, n),
        this.listenIcon(e, n, t),
        e === `value` &&
          t !== n &&
          ((this._inputContent.value = n), this._input.setAttribute(`value`, n)))
    }
    connectedCallback() {
      ;(this.handlerExternalCss(),
        this.value &&
          ((this._inputContent.value = this.value), this._input.setAttribute(`value`, this.value)),
        this._internals?.setFormValue?.(this.value),
        this.status && this._input.setAttribute(`status`, this.status),
        this.message && this.listenMessage(`message`, this.message),
        s(this) &&
          (this._input.setAttribute(`disabled`, ``),
          this._inputContent.setAttribute(`disabled`, ``)),
        this.type && this._inputContent.setAttribute(`type`, this.type),
        this._events.on(this._inputContent, `input`, this.customInput),
        this._events.on(this._inputContent, `change`, this.customChange),
        document.readyState === `complete` && this.dealIcon())
    }
    disconnectedCallback() {
      this._events.abort()
    }
    attributeChangedCallback(e, t, n) {
      t !== n && (this.listenEvent(e, t, n), e === `sheet` && this.handlerExternalCss())
    }
  }
)
var tc = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}@keyframes ranui-dropdown-up-in{0%{transform:scaleY(.8);transform-origin:100% 100%;opacity:0}to{transform:scaleY(1);transform-origin:100% 100%;opacity:1}}@keyframes ranui-dropdown-up-out{0%{transform:scaleY(1);transform-origin:100% 100%;opacity:1}to{transform:scaleY(.8);transform-origin:100% 100%;opacity:0}}@keyframes ranui-dropdown-down-in{0%{transform:scaleY(.8);transform-origin:0% 0%;opacity:0}to{transform:scaleY(1);transform-origin:0% 0%;opacity:1}}@keyframes ranui-dropdown-down-out{0%{transform:scaleY(1);transform-origin:0% 0%;opacity:1}to{transform:scaleY(.8);transform-origin:0% 0%;opacity:0}}@keyframes ranui-dropdown-left-in{0%{transform:scaleX(.8);transform-origin:100% 0%;opacity:0}to{transform:scaleX(1);transform-origin:100% 0%;opacity:1}}@keyframes ranui-dropdown-left-out{0%{transform:scaleX(1);transform-origin:100% 0%;opacity:1}to{transform:scaleX(.8);transform-origin:100% 0%;opacity:0}}@keyframes ranui-dropdown-right-in{0%{transform:scaleX(.8);transform-origin:0% 0%;opacity:0}to{transform:scaleX(1);transform-origin:0% 0%;opacity:1}}@keyframes ranui-dropdown-right-out{0%{transform:scaleX(1);transform-origin:0% 0%;opacity:1}to{transform:scaleX(.8);transform-origin:0% 0%;opacity:0}}.ran-dropdown-down-in{animation:ranui-dropdown-down-in .1s;animation-fill-mode:forwards}.ran-dropdown-down-out{animation:ranui-dropdown-down-out .1s;animation-fill-mode:forwards}.ran-dropdown-up-in{animation:ranui-dropdown-up-in .1s;animation-fill-mode:forwards}.ran-dropdown-up-out{animation:ranui-dropdown-up-out .1s;animation-fill-mode:forwards}.ran-dropdown-left-in{animation:ranui-dropdown-left-in .1s;animation-fill-mode:forwards}.ran-dropdown-left-out{animation:ranui-dropdown-left-out .1s;animation-fill-mode:forwards}.ran-dropdown-right-in{animation:ranui-dropdown-right-in .1s;animation-fill-mode:forwards}.ran-dropdown-right-out{animation:ranui-dropdown-right-out .1s;animation-fill-mode:forwards}:host{text-align:var(--ran-dropdown-host-text-align, left);z-index:var(--ran-dropdown-host-z-index, var(--ran-z-dropdown, 1100))}.ranui-dropdown{transform-origin:var(--ran-x, 50%) var(--ran-y, 50%);box-sizing:var(--ran-dropdown-box-sizing, border-box);margin:var(--ran-dropdown-margin, 0);padding:var(--ran-dropdown-padding, 0);color:var(--ran-dropdown-color, var(--ran-color-text, rgba(0, 0, 0, .88)));font-size:var(--ran-dropdown-font-size, 14px);list-style:var(--ran-dropdown-list-style, none);font-family:var(--ran-dropdown-font-family, var(--ran-skin-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"));z-index:var(--ran-dropdown-z-index, 1050);overflow:var(--ran-dropdown-overflow, hidden);font-variant:var(--ran-dropdown-font-variant, initial);background:var(--ran-dropdown-background, var(--ran-color-bg-elevated, #ffffff));border-radius:var(--ran-dropdown-border-radius, var(--ran-radius-md, 12px));outline:var(--ran-dropdown-outline, none);box-shadow:var(--ran-dropdown-box-shadow, var(--ran-shadow-menu, var(--ran-shadow-elevated, 0 6px 16px 0 rgba(0, 0, 0, .08), 0 3px 6px -4px rgba(0, 0, 0, .12), 0 9px 28px 8px rgba(0, 0, 0, .05))));cursor:var(--ran-dropdown-cursor, auto);width:var(--ran-dropdown-width, 100%);height:var(--ran-dropdown-height, 100%);min-height:var(--ran-dropdown-min-height, 100%);min-width:var(--ran-dropdown-min-width, 100%)}.ranui-dropdown-container{position:var(--ran-dropdown-container-position, relative);display:var(--ran-dropdown-container-display, block);width:var(--ran-dropdown-container-width, 100%);height:var(--ran-dropdown-container-height, 100%);box-sizing:var(--ran-dropdown-container-box-sizing, border-box)}.ranui-dropdown-container .top{transform:translate(calc(var(--ran-dropdown-arrow-anchor-width, var(--ran-dropdown-min-width, 100%)) / 2 - calc(var(--ran-dropdown-arrow-width, 16px) / 2))) translateY(calc(-1 * var(--ran-dropdown-arrow-height, var(--ran-dropdown-arrow-width, 16px)) + var(--ran-dropdown-arrow-overlap, 2px))) rotate(0);top:0}.ranui-dropdown-container .bottom{transform:translate(calc(var(--ran-dropdown-arrow-anchor-width, var(--ran-dropdown-min-width, 100%)) / 2 - calc(var(--ran-dropdown-arrow-width, 16px) / 2))) translateY(var(--ran-dropdown-arrow-overlap, 2px)) rotate(180deg);top:max(0px,calc(var(--ran-dropdown-min-height, 100%) - calc(var(--ran-dropdown-arrow-width, 16px) / 4)))}.ranui-dropdown-container .left{transform:translate(calc(0px - var(--ran-dropdown-arrow-width, 16px))) translateY(calc(var(--ran-dropdown-arrow-width, 16px) / 2 + var(--ran-dropdown-arrow-overlap, 2px))) rotate(270deg);top:max(0px,calc(var(--ran-dropdown-arrow-anchor-height, var(--ran-dropdown-min-height, 100%)) / 2 - var(--ran-dropdown-arrow-width, 16px)))}.ranui-dropdown-container .right{left:100%;transform:translate(0) translateY(calc(var(--ran-dropdown-arrow-anchor-height, var(--ran-dropdown-min-height, 100%)) / 2 - calc(var(--ran-dropdown-arrow-width, 16px) / 2) + var(--ran-dropdown-arrow-overlap, 2px))) rotate(90deg);top:0}.ranui-dropdown-arrow{position:var(--ran-dropdown-arrow-position, absolute);box-sizing:var(--ran-dropdown-arrow-box-sizing, border-box);z-index:var(--ran-dropdown-arrow-z-index, 1);display:var(--ran-dropdown-arrow-display, block);pointer-events:var(--ran-dropdown-arrow-pointer-events, none);width:var(--ran-dropdown-arrow-width, var(--ran-dropdown-arrow-width, 16px));height:var(--ran-dropdown-arrow-height, var(--ran-dropdown-arrow-width, 16px));overflow:var(--ran-dropdown-arrow-overflow, hidden)}.ranui-dropdown-arrow:before{background:var(--ran-dropdown-arrow-before-background, var(--ran-color-bg-elevated, #fff));position:var(--ran-dropdown-arrow-before-position, absolute);bottom:var(--ran-dropdown-arrow-before-bottom, 0);inset-inline-start:0;width:var(--ran-dropdown-arrow-before-width, var(--ran-dropdown-arrow-width, 16px));height:var(--ran-dropdown-arrow-before-height, calc(var(--ran-dropdown-arrow-width, 16px) / 2));clip-path:path("M 0 8 A 4 4 0 0 0 2.82842712474619 6.82842712474619 L 6.585786437626905 3.0710678118654755 A 2 2 0 0 1 9.414213562373096 3.0710678118654755 L 13.17157287525381 6.82842712474619 A 4 4 0 0 0 16 8 Z");content:var(--ran-dropdown-arrow-before-content, "")}.ranui-dropdown-arrow:after{content:var(--ran-dropdown-arrow-after-content, "");position:var(--ran-dropdown-arrow-after-position, absolute);width:var(--ran-dropdown-arrow-after-width, 9px);height:var(--ran-dropdown-arrow-after-height, 9px);bottom:var(--ran-dropdown-arrow-after-bottom, 0);inset-inline:0;margin:var(--ran-dropdown-arrow-after-margin, auto);border-radius:var(--ran-dropdown-arrow-after-border-radius, 0 0 2px 0);transform:var(--ran-dropdown-arrow-after-transform, translateY(50%) rotate(-135deg));box-shadow:var(--ran-dropdown-arrow-after-box-shadow, 2px 2px 5px rgba(0, 0, 0, .05));z-index:var(--ran-dropdown-arrow-after-z-index, 0);background:var(--ran-dropdown-arrow-after-background, var(--ran-color-bg-elevated, #fff))}`,
  nc = 300
re(
  `r-dropdown`,
  class extends t {
    dropdown
    _slot
    _shadowDom
    arrowIcon
    container
    static get observedAttributes() {
      return [`transit`, `arrow`, `sheet`]
    }
    constructor() {
      ;(super(), (this._shadowDom = v(this, tc)))
      let e = ne(this._shadowDom, `.ranui-dropdown-container`, () =>
        u()
          .class(`ranui-dropdown-container`)
          .children(
            u()
              .style(`-webkit-tap-highlight-color`, `transparent`)
              .style(`outline`, `0`)
              .class(`ranui-dropdown`)
              .part(`dropdown`)
              .children(d().class(`slot`))
          )
          .build()
      )
      ;((this.container = e),
        (this.dropdown = e.querySelector(`.ranui-dropdown`)),
        (this._slot = e.querySelector(`.slot`)))
    }
    get transit() {
      return w(this, `transit`)
    }
    set transit(e) {
      m(this, `transit`, e, { removeEmpty: !0 })
    }
    get arrow() {
      return w(this, `arrow`)
    }
    set arrow(e) {
      m(this, `arrow`, e, { removeEmpty: !0 })
    }
    get show() {
      return w(this, `show`)
    }
    set show(e) {
      m(this, `show`, e, { removeEmpty: !0 })
    }
    get sheet() {
      return w(this, `sheet`)
    }
    set sheet(e) {
      m(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      ie(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    handlerTransit = () => {
      this.transit &&
        this.dropdown &&
        (p(this.dropdown, this.transit),
        setTimeout(() => {
          a(this.dropdown, this.transit)
        }, nc))
    }
    handlerArrow = () => {
      let e = (this.arrow || ``).trim()
      if (!e) {
        ;(this.arrowIcon &&
          this.container.contains(this.arrowIcon) &&
          this.container.removeChild(this.arrowIcon),
          (this.arrowIcon = void 0))
        return
      }
      ;(!this.arrowIcon &&
        this.container &&
        ((this.arrowIcon = u().class(`ranui-dropdown-arrow`).build()),
        this.container.appendChild(this.arrowIcon)),
        this.arrowIcon && (this.arrowIcon.className = `ranui-dropdown-arrow ${e}`))
    }
    stopPropagation = (e) => {
      e.stopPropagation()
    }
    connectedCallback() {
      ;(this.handlerExternalCss(), this.handlerTransit(), this.handlerArrow())
    }
    disconnectedCallback() {}
    attributeChangedCallback(e, t, n) {
      ;(e === `transit` &&
        n &&
        (p(this.dropdown, this.transit),
        setTimeout(() => {
          a(this.dropdown, this.transit)
        }, nc)),
        e === `arrow` && this.handlerArrow(),
        e === `sheet` && t !== n && this.handlerExternalCss())
    }
  }
)
var rc = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}:host{position:var(--ran-select-host-position, relative);display:var(--ran-select-host-display, inline-block);cursor:var(--ran-select-host-cursor, pointer);height:var(--ran-select-host-height, 32px);outline:var(--ran-select-host-outline, 0);-webkit-tap-highlight-color:var(--ran-select-host-tap-highlight-color, transparent)}:host,:host(:focus),:host(:active){outline:var(--ran-select-host-focus-outline, 0);-webkit-tap-highlight-color:transparent}:host ::slotted(r-option){display:var(--ran-select-option-display, none)}:host([disabled]){cursor:var(--ran-select-host-disabled-cursor, not-allowed);pointer-events:var(--ran-select-host-disabled-pointer-events, all);opacity:var(--ran-select-host-disabled-opacity, .6)}:host(:not([disabled]):hover) .ran-select{cursor:var(--ran-select-host-hover-cursor, pointer)}:host(:not([disabled],[type="text"]):hover) .selection{border:var(--ran-select-selection-hover-border, 1px solid var(--ran-color-primary, #1890ff))}:host(:not([disabled],[type="text"]):hover) .selection-search{cursor:var(--ran-select-selection-hover-search-cursor, pointer)}:host(:not([disabled],[type="text"]):hover) .selection-item{cursor:var(--ran-select-selection-hover-item-cursor, pointer);color:var(--ran-select-selection-hover-item-color, var(--ran-color-text-disabled, #bfbfbf))}:host([type="text"]) .selection{border:var(--ran-select-selection-text-border, none);background:var(--ran-select-selection-text-background, transparent)}:host([type="text"]) .icon{display:var(--ran-select-icon-text-display, none)}:host(:not([disabled],[type="text"]):focus) .selection{border:var(--ran-select-selection-focus-border, 1px solid var(--ran-color-primary, #1890ff))}:host(:not([disabled],[type="text"]):focus) .selection-search{cursor:var(--ran-select-selection-focus-search-cursor, pointer)}:host(:not([disabled],[type="text"]):focus) .selection-item{cursor:var(--ran-select-selection-focus-item-cursor, pointer);color:var(--ran-select-selection-focus-item-color, var(--ran-color-text-disabled, #bfbfbf))}:host .selection-search{display:var(--ran-select-selection-search-display, none)}:host([showSearch]:not([disabled])) .selection-search{cursor:var(--ran-select-selection-search-visible-cursor, text);display:var(--ran-select-selection-search-visible-display, block)}:host([showSearch]:not([disabled])) .selection-item{cursor:var(--ran-select-selection-search-visible-item-cursor, pointer)}:host([showSearch]:not([disabled]):focus) .selection-search{display:var(--ran-select-selection-search-visible-display, block);cursor:var(--ran-select-selection-search-visible-cursor, text);opacity:var(--ran-select-selection-search-visible-opacity, 1)}.ran-select{width:var(--ran-select-root-width, 100%);height:var(--ran-select-root-height, 100%);font-size:var(--ran-select-root-font-size, 14px);box-sizing:var(--ran-select-root-box-sizing, border-box);margin:var(--ran-select-root-margin, 0);padding:var(--ran-select-root-padding, 0);color:var(--ran-select-root-color, var(--ran-color-text, rgba(0, 0, 0, .88)));line-height:var(--ran-select-root-line-height, 1.57142857);list-style:var(--ran-select-root-list-style, none);font-family:var(--ran-select-root-font-family, var(--ran-skin-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"));position:var(--ran-select-root-position, relative);display:var(--ran-select-root-display, inline-block)}.ran-select .selection{position:var(--ran-select-selection-position, relative);background-color:var(--ran-select-selection-background-color, var(--ran-color-bg-elevated, #ffffff));background-image:var(--ran-select-selection-background-image, none);border:var(--ran-select-selection-border, 1px solid var(--ran-color-border, #d9d9d9));transition:var(--ran-select-selection-transition, all0 .2s cubic-bezier(.645, .045, .355, 1));width:var(--ran-select-selection-width, 100%);height:var(--ran-select-selection-height, 100%);padding:var(--ran-select-selection-padding, 0 11px);box-sizing:var(--ran-select-selection-box-sizing, border-box);margin:var(--ran-select-selection-margin, 0);color:var(--ran-select-selection-color, var(--ran-color-text, rgba(0, 0, 0, .88)));font-size:var(--ran-select-selection-font-size, 14px);line-height:var(--ran-select-selection-line-height, 1.57142857);list-style:var(--ran-select-selection-list-style, none);font-family:var(--ran-select-selection-font-family, inherit);display:var(--ran-select-selection-display, flex);border-radius:var(--ran-select-selection-border-radius, var(--ran-radius-sm, 6px))}.ran-select .selection-search{position:var(--ran-select-selection-search-position, absolute);opacity:var(--ran-select-selection-search-opacity, 0);top:var(--ran-select-selection-search-top, 0);left:var(--ran-select-selection-search-left, 0);height:var(--ran-select-selection-search-height, 100%);inset-inline-start:var(--ran-select-selection-search-inset-inline-start, 11px);inset-inline-end:var(--ran-select-selection-search-inset-inline-end, 11px);margin:var(--ran-select-selection-search-margin, 0);padding:var(--ran-select-selection-search-padding, 0);background:var(--ran-select-selection-search-background, transparent);border:var(--ran-select-selection-search-border, none);outline:var(--ran-select-selection-search-outline, none);appearance:var(--ran-select-selection-search-appearance, none);font-family:var(--ran-select-selection-search-font-family, inherit);cursor:var(--ran-select-selection-search-cursor, not-allowed)}.ran-select .selection-search::-webkit-search-cancel-button{display:var(--ran-select-selection-search-cancel-display, none);-webkit-appearance:var(--ran-select-selection-search-cancel-appearance, none)}.ran-select .selection-search::part(input){border:var(--ran-select-selection-search-input-border, none);padding:var(--ran-select-selection-search-input-padding, 0);height:100%;min-height:100%;box-sizing:border-box;outline:var(--ran-select-selection-search-input-outline, none)}.ran-select .selection-search::part(input):active{border:var(--ran-select-selection-search-input-active-border, none);padding:var(--ran-select-selection-search-input-active-padding, 0);height:var(--ran-select-selection-search-input-active-height, 100%);outline:var(--ran-select-selection-search-input-active-outline, none);border-color:var(--ran-select-selection-search-input-active-border-color, transparent);box-shadow:var(--ran-select-selection-search-input-active-box-shadow, none);border-right-width:var(--ran-select-selection-search-input-active-border-right-width, 0px)}.ran-select .selection-search::part(content){min-height:var(--ran-select-selection-search-input-content-min-height, 0)}.ran-select .selection-item{position:var(--ran-select-selection-item-position, absolute);top:var(--ran-select-selection-item-top, 0);left:var(--ran-select-selection-item-left, 12px);right:var(--ran-select-selection-item-right, 28px);margin:var(--ran-select-selection-item-margin, 0);padding:var(--ran-select-selection-item-padding, 0);background:var(--ran-select-selection-item-background, transparent);border:var(--ran-select-selection-item-border, none);outline:var(--ran-select-selection-item-outline, none);appearance:var(--ran-select-selection-item-appearance, none);font-family:var(--ran-select-selection-item-font-family, inherit);height:var(--ran-select-selection-item-height, 100%);display:var(--ran-select-selection-item-display, flex);align-items:var(--ran-select-selection-item-align-items, center);-webkit-user-select:var(--ran-select-selection-item-user-select, none);user-select:var(--ran-select-selection-item-user-select, none);overflow:var(--ran-select-selection-item-overflow, hidden);white-space:var(--ran-select-selection-item-white-space, nowrap);text-overflow:var(--ran-select-selection-item-text-overflow, ellipsis);cursor:var(--ran-select-selection-item-cursor, pointer)}.ran-select .selection-select{color:var(--ran-select-selection-select-color, var(--ran-color-text-disabled, rgba(0, 0, 0, .25)))}.ran-select .selection .icon{display:var(--ran-select-selection-icon-display, flex);align-items:var(--ran-select-selection-icon-align-items, center);color:var(--ran-select-selection-icon-color, var(--ran-color-text-disabled, rgba(0, 0, 0, .25)));font-style:var(--ran-select-selection-icon-font-style, normal);text-align:var(--ran-select-selection-icon-text-align, center);text-transform:var(--ran-select-selection-icon-text-transform, none);text-rendering:var(--ran-select-selection-icon-text-rendering, optimizeLegibility);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;position:var(--ran-select-selection-icon-position, absolute);top:var(--ran-select-selection-icon-top, 50%);inset-inline-start:var(--ran-select-selection-icon-inset-inline-start, auto);inset-inline-end:var(--ran-select-selection-icon-inset-inline-end, 8px);height:var(--ran-select-selection-icon-height, 16px);transform:var(--ran-select-selection-icon-transform, translateY(-50%));margin-top:var(--ran-select-selection-icon-margin-top, 0);font-size:var(--ran-select-selection-icon-font-size, 12px);pointer-events:var(--ran-select-selection-icon-pointer-events, none)}`,
  ic = {
    success: !0,
    _identification: !0,
    data: `<svg viewBox="0 0 1024 1024" width="200" height="200" version="1.1"
    fill="currentColor" xmlns="http://www.w3.org/2000/svg">
    <path
        d="M884 256h-75c-5.1 0-9.9 2.5-12.9 6.6L512 654.2 227.9 262.6c-3-4.1-7.8-6.6-12.9-6.6h-75c-6.5 0-10.3 7.4-6.5 12.7l352.6 486.1c12.8 17.6 39 17.6 51.7 0l352.6-486.1c3.9-5.3.1-12.7-6.4-12.7z"></path>
</svg>`
  }
re(
  `r-option`,
  class extends t {
    _option
    _optionContent
    _shadowDom
    _slot
    static get observedAttributes() {
      return [`disabled`, `sheet`, `value`]
    }
    constructor() {
      ;(super(), (this._shadowDom = v(this)))
      let e = ne(this._shadowDom, `.ran-select-dropdown-option`, () => {
          let e = d().build(),
            t = u().class(`ran-select-dropdown-option-content`).children(e).build()
          return u().class(`ran-select-dropdown-option`).children(t).build()
        }),
        t = e.querySelector(`.ran-select-dropdown-option-content`),
        n = e.querySelector(`slot`)
      ;((this._slot = n), (this._optionContent = t), (this._option = e))
    }
    get value() {
      return this.getAttribute(`value`)
    }
    set value(e) {
      m(this, `value`, e)
    }
    get sheet() {
      return this.getAttribute(`sheet`)
    }
    set sheet(e) {
      m(this, `sheet`, e)
    }
    get disabled() {
      return s(this)
    }
    set disabled(e) {
      !e || e === `false` ? this.removeAttribute(`disabled`) : this.setAttribute(`disabled`, ``)
    }
    handlerExternalCss() {
      ie(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    connectedCallback() {
      this.classList.contains(`ran-option`) || this.classList.add(`ran-option`)
    }
    attributeChangedCallback(e, t, n) {
      t !== n &&
        (e === `disabled` &&
          this._option &&
          (!n || n === `false`
            ? this._option.setAttribute(`disabled`, ``)
            : this._option.removeAttribute(`disabled`)),
        e === `sheet` && this._shadowDom && this.handlerExternalCss())
    }
  }
)
var ac = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}.ranui-dropdown-option-item{position:var(--ran-dropdown-option-item-position, relative);display:var(--ran-dropdown-option-item-display, block);padding:var(--ran-dropdown-option-item-padding, 5px 12px);color:var(--ran-dropdown-option-item-color, var(--ran-color-text, rgba(0, 0, 0, .88)));font-weight:var(--ran-dropdown-option-item-font-weight, normal);font-size:var(--ran-dropdown-option-item-font-size, 14px);transition:var(--ran-dropdown-option-item-transition, background var(--ran-motion-duration-base, .2s) ease);border-radius:var(--ran-dropdown-option-item-border-radius, var(--ran-radius-sm, 6px));cursor:var(--ran-dropdown-option-item-cursor, pointer)}.ranui-dropdown-option-item:hover{background-color:var(--ran-dropdown-option-item-hover-background-color, var(--ran-gray-alpha-100, rgba(0, 0, 0, .04)))}.ranui-dropdown-option-item-content{text-align:var(--ran-dropdown-option-item-content-text-align, left);overflow:var(--ran-dropdown-option-item-content-overflow, hidden);white-space:var(--ran-dropdown-option-item-content-white-space, nowrap);text-overflow:var(--ran-dropdown-option-item-content-text-overflow, ellipsis);color:var(--ran-dropdown-option-item-content-color, var(--ran-color-text, rgba(0, 0, 0, .88)));font-size:var(--ran-dropdown-option-item-content-font-size, 14px);line-height:var(--ran-dropdown-option-item-content-line-height, 1.57142857);box-sizing:var(--ran-dropdown-option-item-content-box-sizing, border-box);list-style:var(--ran-dropdown-option-item-content-list-style, none);font-family:var(--ran-dropdown-option-item-content-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji");font-variant:var(--ran-dropdown-option-item-content-font-variant, initial)}.ranui-dropdown-option-active{background-color:var(--ran-dropdown-option-active-background-color, var(--ran-blue-100, #e6f7ff));font-weight:var(--ran-dropdown-option-active-font-weight, bold)}.ranui-dropdown-option-active:hover{background-color:var(--ran-dropdown-option-active-hover-background-color, var(--ran-blue-100, #e6f7ff))}`
re(
  `r-dropdown-item`,
  class extends t {
    ionDropdownItem
    _slot
    _shadowDom
    ionDropdownItemContent
    static get observedAttributes() {
      return [`active`, `value`, `title`, `sheet`]
    }
    constructor() {
      ;(super(), (this._shadowDom = v(this, ac)))
      let e = ne(this._shadowDom, `.ranui-dropdown-option-item`, () => {
          let e = d().class(`slot`).build(),
            t = u().class(`ranui-dropdown-option-item-content`).part(`content`).children(e).build()
          return u().class(`ranui-dropdown-option-item`).part(`item`).children(t).build()
        }),
        t = e.querySelector(`.ranui-dropdown-option-item-content`),
        n = e.querySelector(`slot`)
      ;((this._slot = n), (this.ionDropdownItemContent = t), (this.ionDropdownItem = e))
    }
    get value() {
      return w(this, `value`)
    }
    set value(e) {
      !s(this) && e ? this.setAttribute(`value`, e) : this.removeAttribute(`value`)
    }
    get active() {
      return w(this, `active`)
    }
    set active(e) {
      e ? this.setAttribute(`active`, e) : this.removeAttribute(`active`)
    }
    get title() {
      return w(this, `title`)
    }
    set title(e) {
      e ? this.setAttribute(`title`, e) : this.removeAttribute(`title`)
    }
    get sheet() {
      return w(this, `sheet`)
    }
    set sheet(e) {
      m(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      ie(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    connectedCallback() {
      ;(this.handlerExternalCss(),
        this.active && p(this.ionDropdownItem, `ranui-dropdown-option-active`))
    }
    attributeChangedCallback(e, t, n) {
      if (e === `sheet`) {
        this.handlerExternalCss()
        return
      }
      e === `active` && n
        ? p(this.ionDropdownItem, `ranui-dropdown-option-active`)
        : a(this.ionDropdownItem, `ranui-dropdown-option-active`)
    }
  }
)
var oc = {
  bottom: { add: `ran-dropdown-down-in`, remove: `ran-dropdown-down-out` },
  top: { add: `ran-dropdown-up-in`, remove: `ran-dropdown-up-out` }
}
y(`arrow-down`, ic)
var sc = l(),
  cc = 300
re(
  `r-select`,
  class extends t {
    static formAssociated = !0
    _internals
    _events = new ee()
    removeTimeId
    _listboxId
    _activeIndex
    _slot
    _shadowDom
    _select
    _selection
    _search
    _icon
    _selectDropdown
    _selectionDropdown
    _selectDropDownInTimeId
    _selectDropDownOutTimeId
    _optionList
    _optionLabelMapValue
    _optionValueMapLabel
    _activeOption
    _text
    _selector
    onSearch
    static get observedAttributes() {
      return [
        `disabled`,
        `sheet`,
        `clear`,
        `type`,
        `value`,
        `defaultValue`,
        `showSearch`,
        `placement`,
        `getPopupContainerId`,
        `dropdownclass`,
        `trigger`
      ]
    }
    constructor() {
      super()
      try {
        this._internals = this.attachInternals()
      } catch {
        this._internals = void 0
      }
      ;((this._listboxId = `ran-select-listbox-${Math.random().toString(36).slice(2, 9)}`),
        (this._activeIndex = -1),
        (this._optionList = []),
        (this._optionLabelMapValue = new Map()),
        (this._optionValueMapLabel = new Map()),
        (this._shadowDom = v(this, rc)))
      let e = ne(this._shadowDom, `.ran-select`, () =>
        u()
          .class(`ran-select`)
          .part(`select`)
          .children(
            u()
              .class(`selection`)
              .part(`selection`)
              .children(
                _(`r-icon`)
                  .class(`icon`)
                  .part(`icon`)
                  .attr(`name`, `arrow-down`)
                  .attr(`color`, `var(--ran-color-text-secondary)`)
                  .attr(`size`, `16`),
                u().children(
                  b().class(`selection-item`).part(`selection-item`),
                  C()
                    .class(`selection-search`)
                    .part(`search`)
                    .attr(`type`, `search`)
                    .attr(`autocomplete`, `off`)
                )
              ),
            d().class(`slot`)
          )
          .build()
      )
      ;((this._select = e),
        (this._selection = e.querySelector(`.selection`)),
        (this._selector = this._selection.querySelector(`div`)),
        (this._icon = e.querySelector(`.icon`)),
        (this._text = e.querySelector(`.selection-item`)),
        (this._search = e.querySelector(`.selection-search`)),
        (this._slot = e.querySelector(`slot`)))
    }
    get value() {
      return this.getAttribute(`value`) || ``
    }
    set value(e) {
      ;(!s(this) && e ? this.setAttribute(`value`, e) : this.removeAttribute(`value`),
        this.syncFormValue())
    }
    syncFormValue = () => {
      this._internals?.setFormValue?.(this.value)
    }
    get defaultValue() {
      return this.getAttribute(`defaultValue`) || ``
    }
    set defaultValue(e) {
      this.setAttribute(`defaultValue`, e || ``)
    }
    get showSearch() {
      return this.getAttribute(`showSearch`) || ``
    }
    set showSearch(e) {
      this.setAttribute(`showSearch`, e || ``)
    }
    get type() {
      return this.getAttribute(`type`) || ``
    }
    set type(e) {
      this.setAttribute(`type`, e || ``)
    }
    get placement() {
      return this.getAttribute(`placement`) || `bottom`
    }
    set placement(e) {
      this.setAttribute(`placement`, e || ``)
    }
    get sheet() {
      return w(this, `sheet`)
    }
    set sheet(e) {
      m(this, `sheet`, e)
    }
    get getPopupContainerId() {
      return this.getAttribute(`getPopupContainerId`) || ``
    }
    set getPopupContainerId(e) {
      this.setAttribute(`getPopupContainerId`, e || ``)
    }
    get dropdownclass() {
      return this.getAttribute(`dropdownclass`) || ``
    }
    set dropdownclass(e) {
      this.setAttribute(`dropdownclass`, e || ``)
    }
    get trigger() {
      return this.getAttribute(`trigger`) || `click`
    }
    set trigger(e) {
      this.setAttribute(`trigger`, e || ``)
    }
    get disabled() {
      return s(this)
    }
    set disabled(e) {
      !e || e === `false`
        ? (this.removeAttribute(`disabled`),
          this._selection.removeAttribute(`disabled`),
          this.removeAttribute(`aria-disabled`),
          (this.tabIndex = 0))
        : (this.setAttribute(`disabled`, ``),
          this._selection.setAttribute(`disabled`, ``),
          this.setAttribute(`aria-disabled`, `true`),
          (this.tabIndex = -1))
    }
    initAria = () => {
      ;(this.hasAttribute(`tabindex`) || (this.tabIndex = 0),
        this.setAttribute(`role`, `combobox`),
        this.setAttribute(`aria-haspopup`, `listbox`),
        this.setAttribute(`aria-controls`, this._listboxId),
        this.setAttribute(`aria-expanded`, `false`),
        this.setAttribute(`aria-disabled`, this.disabled ? `true` : `false`))
    }
    updateAriaExpanded = (e) => {
      this.setAttribute(`aria-expanded`, e ? `true` : `false`)
    }
    getDropdownOptions = () =>
      this._selectionDropdown
        ? Array.from(this._selectionDropdown.querySelectorAll(`r-dropdown-item`))
        : []
    syncActiveState = () => {
      ;(this.getDropdownOptions().forEach((e, t) => {
        ;(e.setAttribute(`role`, `option`),
          e.setAttribute(`aria-selected`, e === this._activeOption ? `true` : `false`),
          (e.id ||= `${this._listboxId}-option-${t}`))
      }),
        this._activeOption?.id
          ? this.setAttribute(`aria-activedescendant`, this._activeOption.id)
          : this.removeAttribute(`aria-activedescendant`))
    }
    setActiveOptionByIndex = (e) => {
      let t = this.getDropdownOptions()
      if (t.length === 0) return
      let n = Math.max(0, Math.min(e, t.length - 1)),
        r = t[n]
      if (!r) return
      ;(this._activeOption &&
        this._activeOption !== r &&
        (this._activeOption.removeAttribute(`active`),
        this._activeOption.setAttribute(`aria-selected`, `false`)),
        (this._activeIndex = n),
        (this._activeOption = r))
      let i = r.getAttribute(`value`) || ``
      ;(r.setAttribute(`active`, i),
        r.setAttribute(`aria-selected`, `true`),
        r.scrollIntoView({ block: `nearest` }),
        this.syncActiveState())
    }
    selectOptionElement = (e, t = !0) => {
      if (!e) return
      let n = e.getAttribute(`title`) || e.textContent?.trim() || ``,
        r = e.getAttribute(`value`) || this._optionLabelMapValue.get(n) || ``
      if (!r) return
      ;(this.setAttribute(`value`, r),
        this.syncFormValue(),
        (this._text.textContent = n),
        this._text.setAttribute(`title`, n),
        this._search.setAttribute(`placeholder`, n))
      let { height: i } = this.getBoundingClientRect()
      ;(this._text.style.setProperty(`line-height`, `${i}px`),
        this._activeOption &&
          this._activeOption !== e &&
          (this._activeOption.removeAttribute(`active`),
          this._activeOption.setAttribute(`aria-selected`, `false`)),
        (this._activeOption = e),
        (this._activeIndex = this.getDropdownOptions().findIndex((t) => t === e)),
        e.setAttribute(`active`, r),
        e.setAttribute(`aria-selected`, `true`),
        this.syncActiveState(),
        this.setSelectDropdownDisplayNone(),
        t && this.dispatchEvent(new CustomEvent(`change`, { detail: { value: r, label: n } })))
    }
    isDropdownOpen = () =>
      this._selectionDropdown ? this._selectionDropdown.style.display === `block` : !1
    keydownSelect = (e) => {
      if (!this.disabled) {
        if (e.key === `ArrowDown` || e.key === `ArrowUp`) {
          if (
            (e.preventDefault(),
            this.isDropdownOpen() || this.selectMouseDown(e),
            this.getDropdownOptions().length === 0)
          )
            return
          let t = e.key === `ArrowDown` ? 1 : -1,
            n = this._activeIndex >= 0 ? this._activeIndex : 0
          this.setActiveOptionByIndex(n + t)
          return
        }
        if (e.key === `Enter` || e.key === ` `) {
          if ((e.preventDefault(), !this.isDropdownOpen())) {
            this.selectMouseDown(e)
            return
          }
          this._activeOption && this.selectOptionElement(this._activeOption)
          return
        }
        e.key === `Escape` && (e.preventDefault(), this.setSelectDropdownDisplayNone())
      }
    }
    handlerExternalCss() {
      ie(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    setSelectDropdownDisplayNone = () => {
      this._selectDropDownOutTimeId ||
        (this.updateAriaExpanded(!1),
        this._selectionDropdown &&
          this._selectionDropdown.style.display !== `none` &&
          (this._detachReposition(),
          this._selectionDropdown.setAttribute(`transit`, oc[this.placement].remove),
          (this._selectDropDownOutTimeId = setTimeout(() => {
            ;(this._selectionDropdown?.style.setProperty(`display`, `none`),
              this._selectionDropdown && this._selectionDropdown.removeAttribute(`transit`),
              clearTimeout(this._selectDropDownOutTimeId),
              (this._selectDropDownOutTimeId = void 0))
          }, cc))))
    }
    setSelectDropdownDisplayBlock = () => {
      this._selectDropDownInTimeId ||
        (this.updateAriaExpanded(!0),
        this._selectionDropdown &&
          this._selectionDropdown.style.display !== `block` &&
          (this._selectionDropdown.setAttribute(`transit`, oc[this.placement].add),
          this._selectionDropdown?.style.setProperty(`display`, `block`),
          this._attachReposition(),
          (this._selectDropDownInTimeId = setTimeout(() => {
            ;(this._selectionDropdown && this._selectionDropdown.removeAttribute(`transit`),
              clearTimeout(this._selectDropDownInTimeId),
              (this._selectDropDownInTimeId = void 0))
          }, cc))))
    }
    placementPosition = () => {
      !this._selectionDropdown ||
        !this._selectDropdown ||
        requestAnimationFrame(() => {
          if (!this._selectionDropdown || !this._selectDropdown) return
          let { top: e, left: t, bottom: n, width: r } = this.getBoundingClientRect(),
            i = this.getRootNode(),
            a =
              (i.getElementById ? i.getElementById(this.getPopupContainerId) : null) ||
              document.getElementById(this.getPopupContainerId)
          ;(this._selectionDropdown.style.setProperty(`position`, `absolute`),
            this._selectionDropdown.style.setProperty(`--ran-x`, `${e + window.scrollX}`),
            this._selectionDropdown.style.setProperty(`--ran-y`, `${t + window.scrollY}`))
          let o = n + window.scrollY + 4,
            s = t + window.scrollX
          if (
            (this._selectionDropdown.style.setProperty(`width`, `${r}px`),
            this.placement === `top` &&
              (o = e + window.scrollY - this._selectionDropdown.clientHeight - 4),
            this.getPopupContainerId && a)
          ) {
            let r = a.getBoundingClientRect()
            ;((s = t - r.left),
              (o =
                this.placement === `top`
                  ? e - r.top - this._selectionDropdown.clientHeight - 4
                  : n - r.top + 4))
          }
          this._selectionDropdown.style.setProperty(`inset`, `${o}px auto auto ${s}px`)
        })
    }
    _repositionBound = !1
    _repositionDropdown = () => {
      this._selectionDropdown?.style.display === `block` && this.placementPosition()
    }
    _attachReposition = () => {
      this._repositionBound ||
        typeof window > `u` ||
        (window.addEventListener(`scroll`, this._repositionDropdown, !0),
        window.addEventListener(`resize`, this._repositionDropdown),
        (this._repositionBound = !0))
    }
    _detachReposition = () => {
      !this._repositionBound ||
        typeof window > `u` ||
        (window.removeEventListener(`scroll`, this._repositionDropdown, !0),
        window.removeEventListener(`resize`, this._repositionDropdown),
        (this._repositionBound = !1))
    }
    selectMouseDown = (e) => {
      ;(e.stopPropagation(),
        !s(this) &&
          (this.removeDropDownTimeId(e),
          this.setSelectDropdownDisplayNone(),
          this.setSelectDropdownDisplayBlock(),
          this.placementPosition()))
    }
    removeDropDownTimeId = (e) => {
      ;(e.stopPropagation(),
        this._search.setAttribute(`value`, ``),
        this.trigger.includes(`hover`) &&
          !f() &&
          (clearTimeout(this.removeTimeId), (this.removeTimeId = void 0)))
    }
    selectBlur = (e) => {
      ;(e.stopPropagation(),
        this.removeTimeId && this.removeDropDownTimeId(e),
        (this.removeTimeId = setTimeout(() => {
          ;(this.removeDropDownTimeId(e), this.setSelectDropdownDisplayNone())
        }, 300)))
    }
    clickOption = (e) => {
      e.stopPropagation()
      let t = e.target.closest(`r-dropdown-item`)
      ;(this.selectOptionElement(t), this.removeDropDownTimeId(e))
    }
    createOption = () => {
      if (!this._selectDropdown) {
        let e = this.getRootNode(),
          t =
            (e.getElementById ? e.getElementById(this.getPopupContainerId) : null) ||
            document.getElementById(this.getPopupContainerId) ||
            document.body
        ;((this._selectDropdown = u()
          .style(`-webkit-tap-highlight-color`, `transparent`)
          .style(`outline`, `0`)
          .on(`click`, this.clickOption)
          .build()),
          (this._selectionDropdown = _(`r-dropdown`)
            .id(this._listboxId)
            .attr(`role`, `listbox`)
            .style(`position`, `absolute`)
            .style(`display`, `none`)
            .build()),
          this.dropdownclass && this._selectionDropdown.setAttribute(`class`, this.dropdownclass),
          this.trigger.includes(`hover`) &&
            !f() &&
            (this._selectDropdown.addEventListener(`mouseleave`, this.selectBlur),
            this._selectDropdown.addEventListener(`mouseenter`, this.removeDropDownTimeId)),
          this._selectDropdown.appendChild(this._selectionDropdown),
          t.appendChild(this._selectDropdown))
      }
    }
    removeSelectDropdown = () => {
      try {
        if (this._selectDropdown) {
          let e = this.getRootNode(),
            t =
              (e.getElementById ? e.getElementById(this.getPopupContainerId) : null) ||
              document.getElementById(this.getPopupContainerId) ||
              document.body
          t && this._selectDropdown.parentNode === t && t.removeChild(this._selectDropdown)
        }
      } catch (e) {
        console.error(`removeSelectDropdown error`, e)
      }
    }
    addOptionToSlot = () => {
      ;((this._optionList = []),
        this._optionLabelMapValue.clear(),
        this._optionValueMapLabel.clear(),
        this._slot.assignedElements().forEach((e) => {
          if (e.tagName !== `R-OPTION`) return
          let t = e.innerHTML,
            n = e.getAttribute(`value`) || ``
          ;(this._optionList?.push({ label: t, value: n }),
            this._optionLabelMapValue.get(t) && console.warn(`${t} is repeat option`),
            this._optionValueMapLabel.get(n) && console.warn(`${n} is repeat option`),
            this._optionLabelMapValue.set(t, n),
            this._optionValueMapLabel.set(n, t))
        }),
        this.createSelectDropdownContent(this._optionList))
    }
    createSelectDropdownContent = (e = []) => {
      ;(e.length === 0
        ? this._selectDropdown?.style.setProperty(`display`, `none`)
        : this._selectDropdown?.style.setProperty(`display`, `block`),
        this._selectionDropdown &&
          ((this._selectionDropdown.innerHTML = ``),
          (this._activeOption = void 0),
          (this._activeIndex = -1)),
        e.forEach((e) => {
          if (this._selectionDropdown) {
            let { label: t, value: n } = e,
              r = _(`r-dropdown-item`)
                .attr(`role`, `option`)
                .attr(`value`, `${n}`)
                .attr(`title`, `${t}`)
                .text(`${t}`)
                .build()
            ;((this.getAttribute(`defaultValue`) || this.getAttribute(`value`)) === n
              ? (r.setAttribute(`active`, n), (this._activeOption = r))
              : r.removeAttribute(`active`),
              this._selectionDropdown.appendChild(r))
          }
        }),
        (this._activeIndex = this.getDropdownOptions().findIndex((e) => e === this._activeOption)),
        this.syncActiveState(),
        this.setDefaultValue())
    }
    setDefaultValue = () => {
      let e = this.getAttribute(`defaultValue`) || this.getAttribute(`value`)
      if (!e) return
      let t = this._optionValueMapLabel.get(e)
      if (!t) return
      this.setAttribute(`value`, e)
      let { height: n } = this.getBoundingClientRect()
      ;(this._text.style.setProperty(`line-height`, `${n}px`),
        (this._text.textContent = t),
        this._text.setAttribute(`title`, t))
      let r = this.getDropdownOptions().find((t) => t.getAttribute(`value`) === e) || null
      r && this.selectOptionElement(r, !1)
    }
    changeSearch = (e) => {
      let t = e.detail.value || ``
      if (
        (this.dispatchEvent(new CustomEvent(`search`, { detail: { value: t } })),
        this._selectionDropdown && (this._selectionDropdown.innerHTML = ``),
        t.length > 0)
      ) {
        let e = this._optionList
          .map((e) => {
            let { label: n } = e
            if (`${n}`.toLowerCase().includes(t)) return { label: n, value: e.value }
          })
          .filter((e) => e)
        this.createSelectDropdownContent(e)
      } else this.createSelectDropdownContent(this._optionList)
    }
    clickRemoveSelect = (e) => {
      ;(e.stopPropagation(), this.setSelectDropdownDisplayNone())
    }
    connectedCallback() {
      ;(this.handlerExternalCss(),
        this.createOption(),
        this.initAria(),
        this.syncFormValue(),
        this._events
          .on(this._slot, `slotchange`, this.addOptionToSlot)
          .on(this, `keydown`, this.keydownSelect)
          .on(document, `click`, this.clickRemoveSelect),
        this.trigger.includes(`hover`) &&
          !f() &&
          this._events
            .on(this, `mouseenter`, this.selectMouseDown)
            .on(this, `mouseleave`, this.selectBlur),
        this.trigger.includes(`click`) &&
          this._events.on(this, `click`, this.selectMouseDown).on(this, `blur`, this.selectBlur),
        this.showSearch &&
          ((this.onSearch = sc(this.changeSearch)),
          this.onSearch &&
            this._events
              .on(this._search, `change`, this.onSearch)
              .on(this._search, `click`, this.onSearch)))
    }
    disconnectedCallback() {
      ;(this._events.abort(), this._detachReposition(), this.removeSelectDropdown())
    }
    attributeChangedCallback(e, t, n) {
      t !== n &&
        (e === `disabled` &&
          this._select &&
          (!n || n === `false`
            ? (this._select.removeAttribute(`disabled`),
              this._selection.removeAttribute(`disabled`),
              this.removeAttribute(`aria-disabled`),
              this.hasAttribute(`tabindex`) || (this.tabIndex = 0))
            : (this._select.setAttribute(`disabled`, ``),
              this._selection.setAttribute(`disabled`, ``),
              this.setAttribute(`aria-disabled`, `true`),
              (this.tabIndex = -1))),
        e === `value` && this.syncSelectedFromValue(n),
        e === `sheet` && this._shadowDom && this.handlerExternalCss())
    }
    syncSelectedFromValue = (e) => {
      if (!e || this._activeOption?.getAttribute(`value`) === e) return
      let t = Array.from(this.querySelectorAll(`r-option`)).find(
        (t) => t.getAttribute(`value`) === e
      )
      t && this.selectOptionElement(t, !1)
    }
  }
)
var lc = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}:host{position:var(--ran-checkbox-host-position, relative);display:var(--ran-checkbox-host-display, inline-flex);margin:var(--ran-checkbox-host-margin, 0);padding:var(--ran-checkbox-host-padding, 0);box-sizing:var(--ran-checkbox-host-box-sizing, border-box);list-style:var(--ran-checkbox-host-list-style, none)}:host([disabled]){opacity:var(--ran-checkbox-disabled-opacity, .6)}:host([disabled]) .ran-checkbox-input{cursor:var(--ran-checkbox-disabled-cursor, not-allowed);pointer-events:var(--ran-checkbox-disabled-pointer-events, all)}:host([disabled]) .ran-checkbox-inner{background-color:var(--ran-checkbox-checked-background-color, var(--ran-color-bg-muted, #d9d9d9));border:1px solid var(--ran-color-border, #d9d9d9)}:host([disabled]) .ran-checkbox-inner:after{cursor:not-allowed;pointer-events:none;opacity:var(--ran-checkbox-checked-after-opacity, 1)}:host([disabled]) .ran-checkbox-checked .ran-checkbox-inner{background-color:var(--ran-checkbox-checked-background-color, var(--ran-color-bg-muted, #d9d9d9))}:host([disabled]) .ran-checkbox-checked .ran-checkbox-inner:after{opacity:var(--ran-checkbox-checked-after-opacity, 0)}.ran-checkbox-wrapper{display:inline-flex;align-items:center;gap:var(--ran-checkbox-label-gap, 8px);cursor:pointer;line-height:1}.ran-checkbox-label{color:var(--ran-checkbox-label-color, var(--ran-color-text, rgba(0, 0, 0, .88)));font-size:var(--ran-checkbox-label-font-size, 14px);font-family:var(--ran-checkbox-label-font-family, var(--ran-skin-font-family, inherit));line-height:var(--ran-checkbox-label-line-height, 1.5);-webkit-user-select:none;user-select:none}.ran-checkbox{position:var(--ran-checkbox-position, relative);display:var(--ran-checkbox-display, block);box-sizing:var(--ran-checkbox-box-sizing, border-box);margin:var(--ran-checkbox-margin, 0);width:var(--ran-checkbox-width, 16px);height:var(--ran-checkbox-height, 16px);padding:var(--ran-checkbox-padding, 0);color:var(--ran-checkbox-color, var(--ran-color-text, rgba(0, 0, 0, .88)));font-size:var(--ran-checkbox-font-size, 14px);line-height:var(--ran-checkbox-line-height, 1);list-style:var(--ran-checkbox-list-style, none);font-family:var(--ran-checkbox-font-family, var(--ran-skin-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"));white-space:var(--ran-checkbox-white-space, nowrap);cursor:var(--ran-checkbox-cursor, pointer);border-radius:var(--ran-checkbox-border-radius, 4px)}.ran-checkbox-input{position:var(--ran-checkbox-input-position, absolute);inset:var(--ran-checkbox-input-inset, 0);z-index:var(--ran-checkbox-input-z-index, 1);cursor:var(--ran-checkbox-input-cursor, pointer);opacity:var(--ran-checkbox-input-opacity, 0);margin:var(--ran-checkbox-input-margin, 0)}.ran-checkbox-inner{box-sizing:var(--ran-checkbox-inner-box-sizing, border-box);display:var(--ran-checkbox-inner-display, block);width:var(--ran-checkbox-inner-width, 16px);height:var(--ran-checkbox-inner-height, 16px);direction:var(--ran-checkbox-inner-direction, ltr);background-color:var(--ran-checkbox-inner-background-color, var(--ran-color-bg-elevated, #fff));border:var(--ran-checkbox-inner-border, 1px solid var(--ran-color-border, #d9d9d9));border-image-source:var(--ran-checkbox-inner-border-image-source, none);border-image-slice:var(--ran-checkbox-inner-border-image-slice, 8);border-image-width:var(--ran-checkbox-inner-border-image-width, 4px);border-image-outset:0;border-image-repeat:stretch;border-radius:var(--ran-checkbox-inner-border-radius, 4px);border-collapse:var(--ran-checkbox-inner-border-collapse, separate)}.ran-checkbox-inner:after{box-sizing:var(--ran-checkbox-inner-after-box-sizing, border-box);position:var(--ran-checkbox-inner-after-position, absolute);top:var(--ran-checkbox-inner-after-top, 50%);inset-inline-start:var(--ran-checkbox-inner-after-inset-inline-start, 25%);display:var(--ran-checkbox-inner-after-display, table);width:var(--ran-checkbox-inner-after-width, calc(16px / 14 * 5));height:var(--ran-checkbox-inner-after-height, calc(16px / 14 * 8));border:var(--ran-checkbox-inner-after-border, 2px solid #fff);border-top:var(--ran-checkbox-inner-after-border-top, 0);border-inline-start:var(--ran-checkbox-inner-after-border-inline-start, 0);opacity:var(--ran-checkbox-inner-after-opacity, 0);content:var(--ran-checkbox-inner-after-content, "");transition:var(--ran-checkbox-inner-after-transition, all .1s cubic-bezier(.71, -.46, .88, .6), opacity .1s);transform:var(--ran-checkbox-inner-after-transform, rotate(45deg) scale(1) translate(-50%, -50%))}.ran-checkbox-checked .ran-checkbox-inner{background-color:var(--ran-checkbox-checked-background-color, var(--ran-color-primary, #006bff));background-image:var(--ran-checkbox-checked-background-image, none);border:var(--ran-checkbox-checked-border, 1px solid var(--ran-color-primary, #006bff))}.ran-checkbox-checked .ran-checkbox-inner:after{opacity:var(--ran-checkbox-checked-after-opacity, 1)}.ran-checkbox:focus-within .ran-checkbox-inner{box-shadow:var(--ran-checkbox-focus-box-shadow, 0 0 0 2px var(--ran-blue-400, #cae7ff));border-color:var(--ran-checkbox-focus-border-color, var(--ran-color-primary, #006bff))}`
re(
  `r-checkbox`,
  class extends t {
    static formAssociated = !0
    _events = new ee()
    _internals
    checkInput
    checkInner
    context
    container
    _shadowDom
    static get observedAttributes() {
      return [`disabled`, `checked`, `value`, `sheet`]
    }
    constructor() {
      super()
      try {
        this._internals = this.attachInternals()
      } catch {
        this._internals = void 0
      }
      this._shadowDom = v(this, lc)
      let e = ne(this._shadowDom, `.ran-checkbox-wrapper`, () =>
        u()
          .class(`ran-checkbox-wrapper`)
          .part(`wrapper`)
          .children(
            u()
              .class(`ran-checkbox`)
              .part(`checkbox`)
              .children(
                C().class(`ran-checkbox-input`).part(`input`).attr(`type`, `checkbox`),
                b().class(`ran-checkbox-inner`).part(`inner`)
              ),
            b().class(`ran-checkbox-label`).part(`label`).children(d())
          )
          .build()
      )
      ;((this.container = e.querySelector(`.ran-checkbox`)),
        (this.checkInput = e.querySelector(`.ran-checkbox-input`)),
        (this.checkInner = e.querySelector(`.ran-checkbox-inner`)),
        this.checkInput.setAttribute(`aria-hidden`, `true`),
        (this.checkInput.tabIndex = -1),
        (this.context = { checked: !1 }))
    }
    get disabled() {
      return s(this)
    }
    set disabled(e) {
      x.includes(e) ? this.removeAttribute(`disabled`) : this.setAttribute(`disabled`, ``)
    }
    get value() {
      let e = this.getAttribute(`value`)
      return (x.includes(e) && (this.context.checked = !1), `${this.context.checked}`)
    }
    set value(e) {
      ;(x.includes(e)
        ? (this.setAttribute(`value`, `false`), (this.context.checked = !1))
        : (this.setAttribute(`value`, `true`), (this.context.checked = !0)),
        this.updateChecked())
    }
    get checked() {
      let e = this.getAttribute(`checked`)
      return (x.includes(e) && (this.context.checked = !1), this.context.checked)
    }
    set checked(e) {
      ;(x.includes(e)
        ? (this.setAttribute(`checked`, `false`), (this.context.checked = !1))
        : (this.setAttribute(`checked`, `true`), (this.context.checked = !0)),
        this.updateChecked())
    }
    get sheet() {
      return w(this, `sheet`)
    }
    set sheet(e) {
      m(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      ie(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    updateChecked = () => {
      let { checked: e } = this.context
      ;(e
        ? (this.setAttribute(`checked`, `true`),
          this.setAttribute(`value`, `true`),
          p(this.container, `ran-checkbox-checked`))
        : (this.setAttribute(`checked`, `false`),
          this.setAttribute(`value`, `false`),
          a(this.container, `ran-checkbox-checked`)),
        this.syncA11yAndForm())
    }
    syncA11yAndForm = () => {
      let { checked: e } = this.context
      ;(this.setAttribute(`role`, `checkbox`),
        this.setAttribute(`aria-checked`, e ? `true` : `false`),
        this.disabled
          ? (this.setAttribute(`aria-disabled`, `true`), (this.tabIndex = -1))
          : (this.removeAttribute(`aria-disabled`),
            (this.tabIndex < 0 || !this.hasAttribute(`tabindex`)) && (this.tabIndex = 0)),
        this._internals?.setFormValue?.(e ? this.getAttribute(`value`) || `true` : null))
    }
    update = () => {
      this.updateChecked()
    }
    onChange = () => {
      if (this.disabled) return
      let { checked: e } = this.context
      ;((this.context.checked = !e),
        this.dispatchEvent(
          new CustomEvent(`change`, { detail: { checked: this.context.checked } })
        ),
        this.update())
    }
    onKeydown = (e) => {
      ;(e.key === ` ` || e.key === `Spacebar` || e.key === `Enter`) &&
        (e.preventDefault(), this.onChange())
    }
    connectedCallback() {
      ;(this.handlerExternalCss(),
        this._events.on(this, `click`, this.onChange),
        this._events.on(this, `keydown`, this.onKeydown),
        this.syncA11yAndForm())
    }
    disconnectedCallback() {
      this._events.abort()
    }
    attributeChangedCallback(e, t, n) {
      t !== n &&
        (e === `checked` && ((this.checked = n), (this.value = n)),
        e === `value` && ((this.checked = n), (this.value = n)),
        e === `sheet` && this.handlerExternalCss())
    }
  }
)
var uc = `
.cui-root {
  --cui-accent: #4f46e5;
  --cui-accent-contrast: #fff;
  --cui-bg: #fff;
  --cui-user-bg: #eef0ff;
  --cui-text: #1f2937;
  --cui-muted: #9ca3af;
  --cui-border: #e7e8ec;
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background: var(--cui-bg);
  color: var(--cui-text);
  font-size: 14px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}

/* ── Messages ─────────────────────────────────────────────────────────────*/
.cui-messages {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  overscroll-behavior: contain;
}
.cui-empty {
  margin: auto;
  color: var(--cui-muted);
  text-align: center;
  font-size: 13px;
  padding: 24px;
  max-width: 80%;
}
.cui-msg {
  display: flex;
  flex-direction: column;
  gap: 4px;
  animation: cui-rise 0.18s ease;
}
@keyframes cui-rise {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: none; }
}
.cui-role {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--cui-muted);
  padding: 0 2px;
}
.cui-bubble {
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}

/* User: compact accent bubble, right-aligned. */
.cui-msg-user {
  align-self: flex-end;
  align-items: flex-end;
  max-width: 88%;
}
.cui-msg-user .cui-bubble {
  background: var(--cui-user-bg);
  color: var(--cui-text);
  padding: 9px 13px;
  border-radius: 16px 16px 4px 16px;
}

/* Assistant: bubble-less, full width for readable long-form answers. */
.cui-msg-agent {
  align-self: stretch;
}

/* Tool: a subtle inline status chip. */
.cui-msg-tool {
  align-self: flex-start;
}
.cui-msg-tool .cui-bubble {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #f4f5f7;
  color: #6b7280;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 4px 10px;
  border-radius: 999px;
}
.cui-msg-tool .cui-bubble::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #a3a3a3;
}

/* Error: subtle red block. */
.cui-msg-error {
  align-self: stretch;
}
.cui-msg-error .cui-bubble {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 9px 13px;
  border-radius: 10px;
}

/* Streaming caret. */
.cui-streaming .cui-bubble::after {
  content: '';
  display: inline-block;
  width: 7px;
  height: 1.05em;
  margin-left: 3px;
  border-radius: 1px;
  vertical-align: text-bottom;
  background: var(--cui-accent);
  opacity: 0.7;
  animation: cui-blink 1s steps(2, start) infinite;
}
@keyframes cui-blink { to { visibility: hidden; } }

/* ── Footer (jump-to-latest + actions + composer) ─────────────────────────*/
.cui-footer {
  position: relative;
  flex: 0 0 auto;
  padding: 8px 12px 12px;
}
.cui-scroll-bottom {
  position: absolute;
  top: -46px;
  left: 50%;
  transform: translateX(-50%);
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--cui-border);
  border-radius: 50%;
  background: var(--cui-bg);
  color: #4b5563;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  transition: opacity 0.15s, transform 0.15s;
}
.cui-scroll-bottom:hover { color: var(--cui-text); }
.cui-hidden {
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(6px);
}

/* Compose toolbar: host-populated quick actions just above the composer. */
.cui-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 0 4px 8px;
  font-size: 13px;
}
.cui-actions:empty {
  display: none;
}

/* Composer: rounded container with the textarea + an embedded send button. */
.cui-composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 8px 8px 8px 14px;
  border: 1px solid var(--cui-border);
  border-radius: 22px;
  background: var(--cui-bg);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  transition: border-color 0.15s, box-shadow 0.15s;
}
.cui-composer:focus-within {
  border-color: var(--cui-accent);
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.12);
}
.cui-input {
  flex: 1 1 auto;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  padding: 4px 0;
  font: inherit;
  line-height: 1.5;
  color: inherit;
  max-height: 160px;
}
.cui-input::placeholder { color: var(--cui-muted); }
.cui-send {
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  background: var(--cui-accent);
  color: var(--cui-accent-contrast);
  transition: background 0.15s, opacity 0.15s;
}
.cui-send:hover { filter: brightness(1.06); }
.cui-send:disabled {
  background: #e5e7eb;
  color: #b0b4bb;
  cursor: default;
}
.cui-send-stop { background: #6b7280; }
`,
  dc = !1
function fc() {
  if (!(dc || typeof document > `u`)) {
    if (document.getElementById(`cui-styles`)) {
      dc = !0
      return
    }
    ;(document.head.appendChild(h().id(`cui-styles`).text(uc).build()), (dc = !0))
  }
}
var pc = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>`,
  mc = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="3"/></svg>`,
  hc = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M19 12l-7 7-7-7"/></svg>`,
  gc = 60,
  _c = class {
    options
    el
    actionsEl
    messagesEl
    emptyEl
    input
    sendBtn
    scrollBtn
    labels
    running = !1
    liveMsg = null
    constructor(e) {
      ;((this.options = e),
        fc(),
        (this.labels = e.labels ?? {}),
        (this.emptyEl = u()
          .class(`cui-empty`)
          .text(this.labels.empty ?? ``)
          .build()),
        (this.messagesEl = u()
          .class(`cui-messages`)
          .on(
            `scroll`,
            g(() => this.updateScrollBtn(), 100)
          )
          .children(this.emptyEl)
          .build()),
        (this.scrollBtn = te()
          .class(`cui-scroll-bottom cui-hidden`)
          .attr(`type`, `button`)
          .aria(`label`, `Scroll to latest`)
          .on(`click`, () => this.scrollToEnd(!0))
          .build()),
        (this.scrollBtn.innerHTML = hc),
        (this.actionsEl = u().class(`cui-actions`).build()),
        (this.input = _(`textarea`)
          .class(`cui-input`)
          .attr(`rows`, `1`)
          .on(`input`, () => {
            ;(this.autoGrow(), this.updateSendState())
          })
          .on(`keydown`, (e) => {
            e.key === `Enter` && !e.shiftKey && (e.preventDefault(), this.submit())
          })
          .build()),
        (this.input.placeholder = this.labels.placeholder ?? ``),
        (this.sendBtn = te()
          .class(`cui-send`)
          .attr(`type`, `button`)
          .on(`click`, () => {
            this.running ? this.options.onStop?.() : this.submit()
          })
          .build()),
        (this.sendBtn.innerHTML = pc))
      let t = u().class(`cui-composer`).children(this.input, this.sendBtn).build(),
        n = u().class(`cui-footer`).children(this.scrollBtn, this.actionsEl, t).build()
      ;((this.el = u().class(`cui-root`).children(this.messagesEl, n).build()),
        this.updateSendState())
    }
    append(e) {
      let t = this.nearBottom()
      this.emptyEl.remove()
      let n = this.roleChip(e.role),
        r = u().class(`cui-bubble`).text(e.text).build(),
        i = u()
          .class(`cui-msg cui-msg-${e.role}`)
          .children(n ? b().class(`cui-role`).text(n).build() : null, r)
          .build()
      return (this.messagesEl.appendChild(i), t && this.scrollToEnd(), r)
    }
    appendDelta(e) {
      if (!e) return
      let t = this.nearBottom()
      this.liveMsg ||
        ((this.liveMsg = this.append({ role: `agent`, text: `` }).parentElement),
        this.liveMsg.classList.add(`cui-streaming`))
      let n = this.liveMsg.querySelector(`.cui-bubble`)
      ;(n && (n.textContent = (n.textContent ?? ``) + e), t && this.scrollToEnd())
    }
    endStream() {
      ;(this.liveMsg?.classList.remove(`cui-streaming`), (this.liveMsg = null))
    }
    setRunning(e) {
      ;((this.running = e), (this.input.disabled = e), this.updateSendState())
    }
    clear() {
      ;(this.messagesEl.replaceChildren(this.emptyEl),
        (this.emptyEl.textContent = this.labels.empty ?? ``),
        (this.liveMsg = null),
        this.updateScrollBtn())
    }
    getInput() {
      return this.input.value
    }
    setInput(e) {
      ;((this.input.value = e), this.autoGrow(), this.updateSendState())
    }
    focus() {
      this.input.focus()
    }
    setLabels(e) {
      ;((this.labels = e),
        (this.input.placeholder = e.placeholder ?? ``),
        this.updateSendState(),
        this.emptyEl.parentElement && (this.emptyEl.textContent = e.empty ?? ``))
    }
    submit() {
      let e = this.input.value.trim()
      !e ||
        this.running ||
        ((this.input.value = ``), this.autoGrow(), this.updateSendState(), this.options.onSend(e))
    }
    updateSendState() {
      ;((this.sendBtn.innerHTML = this.running ? mc : pc),
        this.sendBtn.classList.toggle(`cui-send-stop`, this.running),
        (this.sendBtn.title = this.running
          ? (this.labels.stop ?? `Stop`)
          : (this.labels.send ?? `Send`)),
        this.sendBtn.setAttribute(`aria-label`, this.sendBtn.title),
        (this.sendBtn.disabled = !this.running && this.input.value.trim() === ``))
    }
    roleChip(e) {
      return this.labels.role ? this.labels.role(e) : e === `agent` ? `Agent` : ``
    }
    autoGrow() {
      ;((this.input.style.height = `auto`),
        (this.input.style.height = `${Math.min(this.input.scrollHeight, 160)}px`))
    }
    nearBottom() {
      let e = this.messagesEl
      return e.scrollHeight - e.scrollTop - e.clientHeight < gc
    }
    scrollToEnd(e = !1) {
      ;(this.messagesEl.scrollTo({
        top: this.messagesEl.scrollHeight,
        behavior: e ? `smooth` : `auto`
      }),
        this.updateScrollBtn())
    }
    updateScrollBtn() {
      this.scrollBtn.classList.toggle(`cui-hidden`, this.nearBottom())
    }
  },
  vc = `agent_history_`
function yc(t = `default`) {
  let r = `${vc}${t}`
  return {
    load() {
      let e = n(r)
      if (!e) return []
      try {
        let t = JSON.parse(e)
        return Array.isArray(t) ? t : []
      } catch {
        return []
      }
    },
    save(t) {
      try {
        e(r, JSON.stringify(t))
      } catch {}
    },
    clear() {
      e(r, ``)
    }
  }
}
function bc(e) {
  let t = []
  for (let n of e) {
    if (typeof n.content == `string`) {
      n.content && t.push({ role: n.role === `assistant` ? `agent` : `user`, text: n.content })
      continue
    }
    for (let e of n.content)
      e.type === `text`
        ? e.text && t.push({ role: `agent`, text: e.text })
        : e.type === `tool_use`
          ? t.push({ role: `tool`, text: r(`agentToolCallPrefix`) + e.name })
          : e.type === `tool_result` &&
            e.isError &&
            t.push({ role: `error`, text: r(`agentToolErrorPrefix`) + e.content })
  }
  return t
}
var xc = { user: `agentRoleUser`, agent: null, tool: `agentRoleTool`, error: `agentRoleError` },
  Sc = (e) => {
    let t = xc[e]
    return t ? r(t) : `Agent`
  },
  Cc = {
    anthropic: `agentProviderClaude`,
    openai: `agentProviderOpenAI`,
    gemini: `agentProviderGemini`,
    webllm: `agentProviderLocal`,
    ollama: `agentProviderOllama`
  },
  wc = [`anthropic`, `openai`, `gemini`, `webllm`, `ollama`],
  Tc = `agent_ollama_model`,
  Ec = new Set([`anthropic`, `openai`, `gemini`]),
  Dc = { anthropic: `sk-ant-...`, openai: `sk-...`, gemini: `AIza...` },
  Oc = (e, t) => _(`r-button`).class(t).text(e).build(),
  kc = (e, t, n) =>
    _(`r-select`)
      .class(e)
      .attr(`value`, n)
      .children(t.map((e) => _(`r-option`).attr(`value`, e.value).text(e.label).build()))
      .build(),
  Ac = (e, t) => _(`r-input`).class(e).attr(`type`, t).build(),
  jc = null
function Mc() {
  jc ? jc.setOpen(!jc.isOpen()) : Nc()
}
function Nc() {
  let t = document.querySelector(`.agent-panel`)
  if (t) return (jc?.setOpen(!0), t)
  let i = u().class(`agent-panel`).build(),
    a = te()
      .class(`agent-launcher agent-launcher-hidden`)
      .attr(`type`, `button`)
      .text(`AI`)
      .on(`click`, () => l(!0))
      .build(),
    s = !0,
    l = (e) => {
      ;((s = e),
        i.classList.toggle(`agent-panel-hidden`, !e),
        a.classList.toggle(`agent-launcher-hidden`, e),
        document.body.classList.toggle(`agent-docked`, e),
        document
          .querySelector(`#app iframe`)
          ?.contentWindow?.postMessage({ type: `agent:state`, open: e }, `*`))
    }
  jc = { setOpen: l, isOpen: () => s }
  let d = b().class(`agent-panel-title`).text(r(`agentTitle`)).build(),
    f = te()
      .class(`agent-panel-settings-toggle`)
      .attr(`type`, `button`)
      .text(`⚙`)
      .on(`click`, () => re.classList.toggle(`agent-panel-settings-hidden`))
      .build(),
    p = te()
      .class(`agent-panel-close`)
      .attr(`type`, `button`)
      .text(`×`)
      .on(`click`, () => l(!1))
      .build(),
    m = u().class(`agent-panel-header`).children(d, f, p).build(),
    h = kc(
      `agent-panel-provider`,
      wc.map((e) => ({ value: e, label: r(Cc[e]) })),
      Zs()
    ),
    g = Ac(`agent-panel-key-input`, `password`),
    v = Ac(`agent-panel-ollama-model`, `text`)
  ;((v.value = n(Tc) || ``),
    v.addEventListener(`change`, () => {
      ;((O = null), e(Tc, v.value.trim()))
    }))
  let y = kc(
      `agent-panel-model`,
      Ws.map((e) => ({ value: e.id, label: `${e.label}（${e.size}）` })),
      Gs
    ),
    x = Oc(r(`agentLoadModel`), `agent-panel-load`)
  x.addEventListener(`click`, () => void ve())
  let ee = u().class(`agent-panel-model-row`).children(y, x).build(),
    S = u().class(`agent-panel-note`).build(),
    C = b().class(`agent-panel-link`).text(r(`agentSwitchCloud`)).build()
  ;(C.setAttribute(`role`, `button`), C.setAttribute(`tabindex`, `0`))
  let ne = u()
    .class(`agent-panel-note agent-panel-chatonly`)
    .children(b().text(r(`agentLocalChatOnly`)).build(), C)
    .build()
  ne.style.display = `none`
  let re = u()
      .class(`agent-panel-settings agent-panel-settings-hidden`)
      .children(h, g, v, ee)
      .build(),
    w = _(`r-checkbox`).build(),
    ie = b().text(r(`agentReviewMode`)).build(),
    T = c().class(`agent-panel-review`).children(w, ie).build(),
    ae = Oc(r(`agentQuote`), `agent-panel-quote`)
  ae.title = r(`agentQuoteTip`)
  let oe = Oc(r(`agentClear`), `agent-panel-clear`),
    se = () => ({
      send: r(`agentSend`),
      stop: r(`agentStop`),
      placeholder: r(`agentInputPlaceholder`),
      empty: r(`agentInputPlaceholder`),
      role: (e) => Sc(e)
    }),
    E = new _c({ onSend: (e) => void ye(e), onStop: () => O?.stop(), labels: se() }),
    ce = (e) => {
      E.append(e)
    }
  E.actionsEl.append(T, ae, oe)
  let D = yc(),
    le = {
      tools: Je,
      onAgentDelta: (e) => E.appendDelta(e),
      onAgentStreamEnd: () => E.endStream(),
      storage: D
    }
  for (let e of bc(D.load())) E.append(e)
  let ue = () => h.value,
    O = null,
    de = ``,
    fe = null,
    pe = async () => {
      if (ue() !== `webllm`) return
      if (!qs()) {
        S.textContent = r(`agentNoWebGPU`)
        return
      }
      let e = Ws.find((e) => e.id === y.value)?.size ?? ``,
        t = y.value
      S.textContent = r(`agentCheckingCache`)
      let n = await Js(t)
      ue() !== `webllm` ||
        y.value !== t ||
        (S.textContent = n
          ? r(`agentModelCached`)
          : r(`agentModelFirstDownload`).replace(`{size}`, e))
    },
    me = () => {
      ne.style.display = ue() === `webllm` && qs() ? `` : `none`
    },
    he = () => {
      ;((h.value = `anthropic`),
        h.setAttribute(`value`, `anthropic`),
        (O = null),
        re.classList.remove(`agent-panel-settings-hidden`),
        ge())
    }
  ;(C.addEventListener(`click`, he),
    C.addEventListener(`keydown`, (e) => {
      let t = e.key
      ;(t === `Enter` || t === ` `) && (e.preventDefault(), he())
    }))
  let ge = () => {
    let e = ue(),
      t = Ec.has(e)
    ;((g.style.display = t ? `` : `none`),
      (ee.style.display = e === `webllm` ? `` : `none`),
      (v.style.display = e === `ollama` ? `` : `none`),
      me(),
      t
        ? ((g.placeholder = Dc[e] ?? ``), (g.value = gs(e) ?? ``), (S.textContent = ``))
        : e === `ollama`
          ? ((v.placeholder = r(`agentOllamaModelPlaceholder`)),
            (S.textContent = r(`agentOllamaHint`)))
          : pe())
  }
  ;(h.addEventListener(`change`, () => {
    ;((O = null), ge())
  }),
    y.addEventListener(`change`, () => {
      ;((O = null), pe())
    }),
    g.addEventListener(`change`, () => {
      let e = ue()
      Ec.has(e) && _s(e, g.value.trim())
    }),
    ge())
  let _e = () => {
      let e = ue()
      if (e === `webllm`) {
        if (!qs()) return null
        let e = `webllm:${y.value}`
        return (
          (!O || de !== e) &&
            ((fe = new Ys({
              model: y.value,
              chatOnly: !0,
              onProgress: (e) => (S.textContent = e.text)
            })),
            (O = new Qs(fe, ce, le)),
            (de = e)),
          O
        )
      }
      if (e === `ollama`) {
        let e = v.value.trim() || void 0,
          t = `ollama:${e ?? ``}`
        return (
          (!O || de !== t) &&
            ((O = new Qs(Xs(`ollama`, { ollamaModel: e }), ce, le)), (de = t), (fe = null)),
          O
        )
      }
      let t = g.value.trim()
      if (!t) return null
      let n = `${e}:${t}`
      return (
        (!O || de !== n) && ((O = new Qs(Xs(e, { apiKey: t }), ce, le)), (de = n), (fe = null)),
        O
      )
    },
    ve = async () => {
      if (!qs()) {
        S.textContent = r(`agentNoWebGPU`)
        return
      }
      ;(_e(), x.setAttribute(`disabled`, ``))
      try {
        ;(await fe?.preload(), (S.textContent = r(`agentModelLoaded`)))
      } catch (e) {
        ce({ role: `error`, text: e instanceof Error ? e.message : String(e) })
      } finally {
        x.removeAttribute(`disabled`)
      }
    },
    ye = async (e) => {
      let t = e.trim()
      if (!t) return
      let n = _e()
      if (!n) {
        E.append({
          role: `error`,
          text: ue() === `webllm` ? r(`agentNoWebGPU`) : r(`agentNeedKey`)
        })
        return
      }
      E.setRunning(!0)
      try {
        await n.send(t)
      } finally {
        ;(E.setRunning(!1), E.focus())
      }
    }
  ;(oe.addEventListener(`click`, () => {
    ;(O?.reset(), D.clear(), E.clear())
  }),
    ae.addEventListener(`click`, () => {
      let e = Pe()?.pluginMethod_GetSelectedText() ?? ``
      if (!e.trim()) {
        ce({ role: `error`, text: r(`agentNoSelection`) })
        return
      }
      let t = `${r(`agentQuotePrefix`)}\n"""\n${e.replace(
        /\r\n/g,
        `
`
      )}\n"""\n\n`
      ;(E.setInput(t + E.getInput()), E.focus())
    }))
  let be = Pe(),
    xe = !!be && typeof be.asc_IsTrackRevisions == `function`
  ;(xe || w.setAttribute(`disabled`, ``),
    xe && w.setAttribute(`checked`, String(!!be.asc_IsTrackRevisions())),
    w.addEventListener(`change`, (e) => {
      Pe()?.asc_SetTrackRevisions?.(e.detail.checked)
    }))
  let [Se, Ce] = Oe(o())
  return (
    window.addEventListener(`languagechange`, () => Ce(o())),
    ke(() => {
      ;(Se(),
        (a.title = r(`agentOpenTip`)),
        (d.textContent = r(`agentTitle`)),
        (f.title = r(`agentSettings`)))
      let e = h.value
      for (let e of h.querySelectorAll(`r-option`))
        e.textContent = r(Cc[e.getAttribute(`value`) ?? `anthropic`])
      ;(h.setAttribute(`value`, e),
        (x.textContent = r(`agentLoadModel`)),
        (ie.textContent = r(`agentReviewMode`)),
        (ae.textContent = r(`agentQuote`)),
        (ae.title = r(`agentQuoteTip`)),
        (oe.textContent = r(`agentClear`)),
        E.setLabels(se()),
        ge())
    }),
    i.append(m, re, S, ne, E.el),
    document.body.append(i, a),
    l(!0),
    ue() === `webllm` &&
      qs() &&
      Js(y.value).then((e) => {
        e && ve()
      }),
    i
  )
}
export { Nc as createAgentPanel, Ce as t, Mc as toggleAgentPanel }

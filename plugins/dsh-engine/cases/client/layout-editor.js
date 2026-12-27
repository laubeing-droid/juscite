import React, { useState, useEffect, useRef } from 'react'
import { blocks, renderLayout } from '../mail-layout.js'
import { downloadBlob } from './helpers/client-io.js'

const h = React.createElement, uid = () => crypto.randomUUID()
const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAABQCAIAAAABc2X6AAABLklEQVR4nO3bS04DQQwA0ZpSjkBORzbkYKy4HZdggcSC8FESN0QUb2/LnvZoRuru7e7+gRKJkRiJkRiJkRiJkRiJkRiJkRiJkRiJ2Q3men56ZNr+cJxNKDESs+O2vb0mU7MtMRIjMbvBXFOv2YrPW3eFJUZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiJEZiXJH0mu2/09j94Th4tEWmvVZ8Wc8fRs3unjqY611xU4XOnlxyMNdph2f1vHQf/M02dVHr63K/XaXPwscPpm2DN9PGl2i8W2ZHekV947YVdw9HlnrR43NF0utrXTcsLsp7s+PtutSvPZ/V+QUht/UvvT+/9NWjsf1fmP7jJEZiJEZiJEZiJEZiJEZiJEZi/O0CftoLRdw8WOumaJ8AAAAASUVORK5CYII='
const flex = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }

function fresh(type) {
  const props = type === 'Container' ? { childrenIds: [] } : type === 'ColumnsContainer' ? { columns: [{ childrenIds: [] }, { childrenIds: [] }] } :
    type === 'Button' ? { text: '查看详情', url: 'https://example.invalid/' } :
    ['Image', 'Avatar'].includes(type) ? { alt: '本地图片', url: logo } : { text: blocks[type] }
  return { type, data: { props } }
}

function initial(done = false) {
  const root = { type: 'EmailLayout', data: { childrenIds: ['logo', 'title', 'body', 'button'] } }
  return { root, logo: { type: 'Avatar', data: { props: { url: logo, alt: 'Juscite' } } },
    title: { type: 'Heading', data: { props: { text: done ? '办理完成 · Complete' : '邀请 · Invitation' } } },
    body: { type: 'Text', data: { props: { text: done ? '文书已备妥，请核对。' : '请核对随附材料。' } } }, button: fresh('Button') }
}

function children(block) {
  const p = block.data.props
  if (block.type === 'EmailLayout') return [block.data.childrenIds]
  if (block.type === 'Container') return [p.childrenIds]
  if (block.type === 'ColumnsContainer') return p.columns.map(c => c.childrenIds)
  return []
}

export function change(tree, op, args) {
  const doc = structuredClone(tree)
  const { id, owner = 'root', column = 0, index } = args
  const siblings = () => Object.values(doc).flatMap(children).find(list => list.includes(id))
  const add = type => { const key = uid(); doc[key] = fresh(type); return key }
  const clone = key => {
    const copy = uid(); doc[copy] = structuredClone(doc[key])
    for (const list of children(doc[copy])) list.splice(0, list.length, ...list.map(clone))
    return copy
  }
  const drop = key => { children(doc[key]).flat().forEach(drop); delete doc[key] }
  if (op === 'add') children(doc[owner])[column].push(add(args.type))
  else if (op === 'patch') Object.assign(args.style ? doc[id].data : doc[id].data.props, args.values)
  else {
    const list = siblings(), i = list.indexOf(id)
    if (op === 'clone') list.splice(i + 1, 0, clone(id))
    if (op === 'delete') { list.splice(i, 1); drop(id) }
    if (op === 'move') {
      const target = children(doc[owner])[column]
      list.splice(i, 1); target.splice(index ?? target.length, 0, id); renderLayout(doc)
    }
  }
  return doc
}

function BlockGroup({ doc, owner, column, ids, type, dragged, edit, drop, button, say }) {
  return h('div', { key: column, style: { padding: 8, background: '#f6f8fa', border: '1px solid #cad6dc', minWidth: 140, flex: 1 },
    onDragOver: e => e.preventDefault(), onDrop: e => drop(e, owner, column) },
    ids.map((id, i) => {
      const { type: t, data } = doc[id], p = data.props
      const patch = (values, style = false) => edit('patch', { id, values, style })
      const move = index => edit('move', { id, owner, column, index })
      return h('div', { key: id, draggable: true, tabIndex: 0, 'data-block': id, style: { background: 'white', padding: 8, marginBottom: 5 },
        onDragStart: e => { e.stopPropagation(); dragged.current = id; e.dataTransfer.setData('text/plain', id) }, onDragEnd: () => { dragged.current = null },
        onDrop: e => drop(e, owner, column, i), onKeyDown: e => {
          if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); move(Math.max(0, i + (e.key === 'ArrowUp' ? -1 : 1))) }
        } },
        h('div', { style: flex }, h('b', null, blocks[t]), button('上移', () => move(i - 1), !i), button('下移', () => move(i + 1), i === ids.length - 1),
          button('复制块', () => edit('clone', { id })), button('删除块', () => edit('delete', { id })),
          h('input', { type: 'color', 'aria-label': '文字颜色', value: data.color || '#243648', onChange: e => patch({ color: e.target.value }, true) }),
          h('select', { 'aria-label': '对齐', value: data.align || 'left', onChange: e => patch({ align: e.target.value }, true) },
            ['left', 'center', 'right'].map(v => h('option', { key: v }, v)))),
        !['Divider', 'Spacer', 'ColumnsContainer', 'Container'].includes(t) && h('textarea', { 'aria-label': blocks[t] + '内容', value: p.alt ?? p.text ?? '', onChange: e => patch({ [p.alt === undefined ? 'text' : 'alt']: e.target.value }) }),
        t === 'Button' && h('input', { 'aria-label': '按钮网址', value: p.url, onChange: e => patch({ url: e.target.value }) }),
        ['Image', 'Avatar'].includes(t) && h('input', { type: 'file', 'aria-label': '内嵌图片', accept: 'image/png,image/jpeg,image/webp', onChange: e => {
          const f = e.target.files[0]
          if (!f) return
          if (f.size > 1500000 || !['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) { say('请使用 1.5 MB 以内的 PNG、JPEG 或 WebP'); return }
          const reader = new FileReader()
          reader.onload = () => patch({ url: reader.result }); reader.onerror = () => say('图片读取失败'); reader.readAsDataURL(f)
        } }),
        h('div', { style: flex }, children(doc[id]).map((a, n) => h(BlockGroup, { key: n, doc, owner: id, column: n, ids: a, type, dragged, edit, drop, button, say }))))
    }), button('添加' + blocks[type], () => edit('add', { owner, column, type })))
}

function LayoutModeBody({ mode, doc, type, pick, busy, mobile, resize, html, json, update, file, run, say, replace, button, dragged, edit, drop }) {
  if (mode === '编辑') return h('fieldset', { disabled: busy },
    h('select', { 'aria-label': '块类型', value: type, onChange: e => pick(e.target.value) }, Object.entries(blocks).map(([k, v]) => h('option', { key: k, value: k }, v))),
    h(BlockGroup, { doc, owner: 'root', column: 0, ids: doc.root.data.childrenIds, type, dragged, edit, drop, button, say }))
  if (mode === '预览') return h('div', null, button(mobile ? '桌面预览' : '手机预览', () => resize(!mobile)),
    h('iframe', { title: '邮件预览', sandbox: '', style: { width: mobile ? 350 : '100%', maxWidth: '100%', height: 450 }, srcDoc: html }))
  if (mode === 'HTML') return h('textarea', { readOnly: true, rows: 12, value: html })
  return h('div', null, h('textarea', { 'aria-label': '模板 JSON', rows: 15, value: json, onChange: e => update(e.target.value) }),
    h('input', { ref: file, type: 'file', accept: '.json', onChange: e => run(async () => { const f = e.target.files[0]; if (f && f.size <= 3200000) update(await f.text()); else say('请选择 3 MB 以内的模板') }) }),
    button('导入 JSON', () => replace(JSON.parse(json), { revision: 0, title: '导入模板' })))
}

export function LayoutEditor({ caseId, api, apply }) {
  const [doc, set] = useState(initial), [items, list] = useState([]), [meta, bind] = useState({ revision: 0, title: '邀请' })
  const [mode, show] = useState('编辑'), [mobile, resize] = useState(false), [notice, say] = useState(''), [busy, lock] = useState(false)
  const [type, pick] = useState('Text'), [json, update] = useState(''), [dirty, mark] = useState(true)
  const dragged = useRef(null), file = useRef(null)
  const call = (action, p = {}) => api('/mail/builder/templates', { action, caseId, ...p })
  const load = async () => list((await call('list')).items)
  const run = async fn => { lock(true); say(''); try { await fn() } catch (e) { say(e.message) } finally { lock(false) } }
  useEffect(() => { void run(load) }, [])
  const button = (name, fn, disabled) => h('button', { type: 'button', disabled: disabled || busy, onClick: () => run(fn) }, name)
  const edit = (op, args) => { try { set(old => change(old, op, args)); mark(true); say('') } catch (e) { say(e.message) } }
  const replace = (tree, info) => { renderLayout(tree); set(tree); bind(info); mark(!info.id); show('编辑') }
  const open = async (id, revision) => { const r = await call('read', { id, revision }); replace(r.documentJson, r) }
  const drop = (e, owner, column, index) => {
    e.preventDefault(); e.stopPropagation()
    const id = dragged.current; dragged.current = null
    if (!id || id === owner) return
    try { set(change(doc, 'move', { id, owner, column, index })); mark(true) } catch { say('不能将容器移入自身的子块') }
  }
  let html = '', error = ''
  try { html = renderLayout(doc).html } catch (e) { error = e.message }
  return h('details', { style: { gridColumn: '1/-1' }, 'aria-label': '邮件模板构建器' }, h('summary', null, '邮件模板构建器'),
    h('p', null, '模板按案件保存。编辑区支持拖放和 Alt + 上下箭头。图片仅内嵌，未配置邮箱也可导出。'),
    h('div', { style: flex }, button('新建邀请', () => replace(initial(), { revision: 0, title: '邀请' })),
      button('新建完成', () => replace(initial(true), { revision: 0, title: '完成' })),
      items.map(item => h('button', { key: item.id, type: 'button', disabled: busy, onClick: () => run(() => open(item.id)) }, item.title + ' v' + item.revision)),
      meta.versions?.map(v => button('读取 v' + v.revision, () => open(meta.id, v.revision)))),
    h('div', { style: flex }, h('input', { 'aria-label': '模板名', value: meta.title, onChange: e => { bind({ ...meta, title: e.target.value }); mark(true) } }),
      button('保存模板', async () => { const r = await call('save', { id: meta.id, expectedRevision: meta.revision, title: meta.title, documentJson: doc }); await open(r.id, r.revision); await load(); say('模板已保存') }, !!error),
      button('用于草稿', async () => { apply(await call('read', { id: meta.id, revision: meta.revision })); say('已填入草稿，尚未发送') }, dirty || !meta.id),
      button('删除模板', async () => { await call('delete', { id: meta.id, expectedRevision: meta.revision }); replace(initial(), { revision: 0, title: '邀请' }); await load() }, !meta.id)),
    h('div', { style: flex }, ['编辑', '预览', 'HTML', 'JSON'].map(k => button(k, () => { show(k); if (k === 'JSON') update(JSON.stringify(doc, null, 2)) })),
      button('下载 HTML', () => downloadBlob(html, '邮件.html', 'text/html', 1000), !!error), button('下载 JSON', () => downloadBlob(JSON.stringify(doc), '邮件.json', 'application/json', 1000), !!error),
      button('复制 HTML', async () => { try { await navigator.clipboard.writeText(html); say('已复制') } catch { say('复制失败，请手动复制') } }, !!error)),
    error && h('p', { role: 'alert' }, error), notice && h('p', { role: 'status' }, notice),
    h(LayoutModeBody, { mode, doc, type, pick, busy, mobile, resize, html, json, update, file, run, say, replace, button, dragged, edit, drop }))
}

import { useEffect, useRef, useState } from 'react'
import { layoutConversationCanvas, type ConversationCanvasNode } from '../upstream/transport-core/apps/buddy/src/modules/tasks/model/canvas/conversationCanvasLayout'
import { conversationCanvasConnection } from '../upstream/transport-core/apps/buddy/src/modules/tasks/model/canvas/conversationCanvasConnections'

type Thread = {
  id: string
  title: string
  caseId?: string
  relation?: 'primary' | 'fork' | 'side'
  parentThreadId?: string
  forkedFromThreadId?: string
}

const direction = 'vertical'
const labels = { primary: '主线', fork: '分支', side: '旁支' }
const control = { font: 'inherit', color: 'var(--ds-text)', background: 'var(--ds-surface-card)', border: '1px solid var(--ds-border)', borderRadius: 6, padding: '4px 8px' }

async function request<T>(path: string, body?: object): Promise<T> {
  const bridge = window as Window & {
    jusciteRuntimeRequest: (path: string, method: string, body?: string) => Promise<{ ok: boolean; body: string }>
  }
  const response = await bridge.jusciteRuntimeRequest(path, body ? 'POST' : 'GET', body && JSON.stringify(body))
  if (!response.ok) throw new Error('无法读取或修改会话，请检查工作台连接与权限。')
  return JSON.parse(response.body)
}

function currentTree(threads: Thread[], activeThreadId: string) {
  const active = threads.find(thread => thread.id === activeThreadId)
  if (!active) return null
  const byId = new Map(threads.filter(thread => thread.caseId === active.caseId).map(thread => [thread.id, thread]))
  const parents = new Map<string, string>()
  const children = new Map<string, string[]>()
  const missing = new Set<string>()
  for (const thread of byId.values()) {
    const parent = thread.forkedFromThreadId ?? thread.parentThreadId
    if (!parent) continue
    if (!byId.has(parent) || (thread.parentThreadId && thread.parentThreadId !== parent)) {
      missing.add(thread.id)
      continue
    }
    parents.set(thread.id, parent)
    children.set(parent, [...(children.get(parent) ?? []), thread.id])
  }
  let root = active.id
  const seen = new Set<string>()
  while (parents.has(root)) {
    if (seen.has(root)) throw new Error('会话分支的来源记录存在循环。')
    seen.add(root)
    root = parents.get(root)!
  }
  const ids = [root]
  for (const id of ids) ids.push(...(children.get(id) ?? []))
  return { nodes: ids.map(id => ({ ...byId.get(id)!, parentId: parents.get(id), kind: 'thread' as const })), incomplete: missing.has(root) }
}

type CanvasNode = Thread & { parentId: string | undefined; kind: 'thread' }

function BranchCanvasView({ nodes, activeThreadId, onSelectThread }: {
  nodes: CanvasNode[]; activeThreadId: string | null; onSelectThread: (id: string) => void
}) {
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  const positions = layoutConversationCanvas(nodes, direction)
  const byId = new Map(nodes.map(node => [node.id, node]))
  const width = Math.max(0, ...[...positions.values()].map(position => position.x + position.width))
  const height = Math.max(0, ...[...positions.values()].map(position => position.y + position.height))
  return <div style={{ overflow: 'auto', minHeight: 0, touchAction: 'none', cursor: 'grab', userSelect: 'none' }}
    onPointerDown={event => {
      if (event.button !== 0) return
      const view = event.currentTarget
      drag.current = { x: event.clientX, y: event.clientY, left: view.scrollLeft, top: view.scrollTop, moved: false }
    }}
    onPointerMove={event => {
      const start = drag.current
      if (!start || !(event.buttons & 1)) return
      const dx = start.x - event.clientX, dy = start.y - event.clientY
      if (!start.moved && Math.abs(dx) + Math.abs(dy) < 4) return
      const view = event.currentTarget
      if (!start.moved) view.setPointerCapture(event.pointerId)
      start.moved = true; view.scrollTo(start.left + dx, start.top + dy)
    }}
    onPointerCancel={() => { drag.current = null }} onPointerUp={() => { drag.current = null }}>
    <svg width={width + 16} height={height + 16} aria-label="会话分支关系">
      <g transform="translate(8 8)">
        {nodes.map(node => {
          if (!node.parentId) return null
          const parent = byId.get(node.parentId) as ConversationCanvasNode
          const from = positions.get(parent.id)!, to = positions.get(node.id)!
          const { sourceAnchor, targetAnchor, vertices } = conversationCanvasConnection({ message: parent, position: from }, { message: node, position: to }, direction)
          const points = [{ x: from.x + sourceAnchor.x, y: from.y + sourceAnchor.y }, ...vertices, { x: to.x + targetAnchor.x, y: to.y + targetAnchor.y }]
          return <polyline key={node.id} data-parent-thread-id={parent.id} data-child-thread-id={node.id} points={points.map(({ x, y }) => x + ',' + y).join(' ')} fill="none" stroke="var(--ds-border)" strokeWidth={2} />
        })}
        {nodes.map(node => {
          const position = positions.get(node.id)!, selected = node.id === activeThreadId, side = node.relation === 'side'
          return <g key={node.id} data-thread-id={node.id} data-relation={node.relation ?? 'primary'}>
            <rect {...position} rx={6} fill={side ? 'none' : 'var(--ds-surface-card)'} stroke={selected ? 'var(--ds-accent)' : 'var(--ds-border)'} strokeWidth={selected ? 2 : 1} />
            <foreignObject {...position}>
              <button type="button" aria-current={selected ? 'true' : undefined} onClick={() => onSelectThread(node.id)}
                title={node.title} style={{ width: '100%', height: '100%', background: 'transparent', border: 0, color: 'var(--ds-text)', font: 'inherit', padding: '0 10px', textAlign: 'left', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', cursor: 'pointer' }}>
                {labels[node.relation ?? 'primary']} · {node.title}
              </button>
            </foreignObject>
          </g>
        })}
      </g>
    </svg>
  </div>
}

export function ConversationBranches({ activeThreadId, onSelectThread }: {
  activeThreadId: string | null; onSelectThread: (id: string) => void
}) {
  const [limit, setLimit] = useState(100), [result, setResult] = useState<{ threads: Thread[]; truncated: boolean }>()
  const [error, setError] = useState(''), [revision, setRevision] = useState(0), [pending, setPending] = useState(false)
  const [scope] = useState(() => ({ live: false }))
  useEffect(() => { scope.live = true; return () => { scope.live = false } }, [scope])
  useEffect(() => {
    if (!activeThreadId) return
    let cancelled = false
    request<{ threads: Thread[] }>('/v1/threads?limit=' + (limit + 1))
      .then(({ threads }) => { if (!cancelled) setResult({ threads: threads.slice(0, limit), truncated: threads.length > limit }) })
      .catch((failure: Error) => { if (!cancelled) { setResult(undefined); setError(failure.message) } })
    return () => { cancelled = true }
  }, [activeThreadId, revision, limit])

  let tree: ReturnType<typeof currentTree> = null, treeError = ''
  try { if (result && activeThreadId) tree = currentTree(result.threads, activeThreadId) }
  catch (failure) { treeError = (failure as Error).message }

  async function fork() {
    if (!activeThreadId || pending) return
    setError(''); setPending(true)
    try {
      const branch = await request<Thread>('/v1/threads/' + encodeURIComponent(activeThreadId) + '/fork', { relation: 'fork' })
      if (scope.live) { setRevision(value => value + 1); onSelectThread(branch.id) }
    } catch (failure) { if (scope.live) setError((failure as Error).message) }
    finally { if (scope.live) setPending(false) }
  }

  return <section aria-label="分支画布" style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 12, padding: 12, color: 'var(--ds-text)' }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
      <strong>分支画布</strong>
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" style={control} disabled={!activeThreadId || pending} onClick={() => { setError(''); setRevision(value => value + 1) }}>刷新</button>
        <button type="button" style={control} disabled={!tree || pending} onClick={() => void fork()}>{pending ? '正在新建…' : '新建分支'}</button>
      </div>
    </header>
    {(error || treeError) && <div role="alert">{error || treeError}</div>}
    {!activeThreadId && <p>先打开一个会话。</p>}
    {activeThreadId && !result && !error && <p role="status">正在读取会话分支…</p>}
    {result?.truncated && <p role="status">只显示最近 {limit} 条会话中的分支，可能还有未加载的节点。<button type="button" style={control} onClick={() => setLimit(n => n + 500)}>再加载 500 条</button></p>}
    {tree?.incomplete && <p role="status">上级会话不在当前可见范围，画布从已确认的节点开始。</p>}
    {result && activeThreadId && !tree && !treeError && <p role="status">当前会话不在已加载的范围内。</p>}
    {tree && <BranchCanvasView nodes={tree.nodes} activeThreadId={activeThreadId} onSelectThread={onSelectThread} />}
  </section>
}

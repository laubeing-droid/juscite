import { defineTool } from '@deepseek-ai/dsh-tools'

function execNoteRead(db, noteSpace, ledger, args) {
  const action = String(args?.action ?? '')
  if (action === 'list_notebooks') return Promise.resolve(noteSpace.listNotebooks())
  if (action === 'list_notes') {
    return Promise.resolve(noteSpace.listNotes({
      ...(args?.notebook_id ? { notebookId: String(args.notebook_id) } : {}),
      ...(args?.query ? { query: String(args.query) } : {}),
    }))
  }
  if (action === 'get') return Promise.resolve(noteSpace.getNote({ id: String(args?.note_id ?? '') }))
  if (action === 'links') {
    const id = String(args?.note_id ?? '')
    return Promise.resolve({ outgoing: noteSpace.getNote({ id }).outgoing, backlinks: noteSpace.listBacklinks({ noteId: id }).items })
  }
  if (action === 'kb_imports') {
    const id = String(args?.note_id ?? '')
    if (!db.prepare('SELECT * FROM notes WHERE id = ?').get(id)) throw new Error(`笔记不存在: ${id}`)
    return Promise.resolve({ items: ledger.listNoteKbImports(id) })
  }
  throw new Error(`note_read action 无效: ${action}`)
}

function execNoteWrite(db, noteSpace, args) {
  const action = String(args?.action ?? '')
  if (action === 'create') {
    const created = noteSpace.createNote({
      notebookId: String(args?.notebook_id ?? ''),
      title: String(args?.title ?? ''),
      contentJson: String(args?.content_json ?? '{"type":"doc","content":[{"type":"paragraph"}]}'),
    })
    if (args?.case_id) db.prepare('UPDATE notes SET case_id = ? WHERE id = ?').run(String(args.case_id), created.id)
    return Promise.resolve({ ok: true, id: created.id })
  }
  if (action === 'update') {
    return Promise.resolve(noteSpace.updateNote({
      id: String(args?.note_id ?? ''),
      ...(args?.title !== undefined ? { title: String(args.title) } : {}),
      ...(args?.content_json !== undefined ? { contentJson: String(args.content_json) } : {}),
      ...(args?.base_revision !== undefined ? { baseRevision: Number(args.base_revision) } : {}),
    })).then((note) => ({ ok: true, id: note.id, revision: note.revision }))
  }
  if (action === 'move') {
    return Promise.resolve(noteSpace.moveNote({ id: String(args?.note_id ?? ''), notebookId: String(args?.notebook_id ?? '') }))
      .then((result) => ({ ok: true, id: result.note.id, brokenIncomingLinks: result.brokenIncomingLinks }))
  }
  if (action === 'delete') {
    return Promise.resolve(noteSpace.deleteNote({ id: String(args?.note_id ?? '') })).then(() => ({ ok: true }))
  }
  throw new Error(`note_write action 无效: ${action}`)
}

export function registerNoteTools(ctx, db, noteSpace, ledger) {
  ctx.tools.register(defineTool({
    name: 'note_read',
    description: '读笔记空间：列出笔记本/笔记、读单篇正文（Markdown 投影）或查双链与知识库台账。用户问「我的笔记」「收件箱里有什么」时使用。',
    parameters: {
      action: { type: 'string', required: true, description: 'list_notebooks | list_notes | get | links | kb_imports.' },
      notebook_id: { type: 'string', description: '笔记本 id（list_notes 用）.' },
      query: { type: 'string', description: '检索词（list_notes 用）.' },
      note_id: { type: 'string', description: '笔记 id（get/links/kb_imports 用）.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: true,
        properties: {
          items: { type: 'array', required: false, items: { type: 'object', additionalProperties: true } },
          note: { type: 'object', required: false, additionalProperties: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value).slice(0, 4000) }],
    },
    execute: (args) => execNoteRead(db, noteSpace, ledger, args),
    presentCall: () => ({ card: 'generic', title: '读笔记', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'note_write',
    description: '写笔记空间：在指定笔记本新建/更新/移动/删除笔记；更新须携带读取时的 baseRevision，版本冲突会拒绝并保留原文。用户说「记一条笔记」「把这条笔记改成…」时使用。',
    parameters: {
      action: { type: 'string', required: true, description: 'create | update | move | delete.' },
      notebook_id: { type: 'string', description: '笔记本 id（create/move 用）.' },
      note_id: { type: 'string', description: '笔记 id（update/move/delete 用）.' },
      title: { type: 'string', description: '标题（create 必填；update 可选）.' },
      content_json: { type: 'string', description: 'Tiptap doc JSON 字符串（create 必填；update 可选）.' },
      base_revision: { type: 'integer', description: '读取时的版本号（update 乐观锁）.' },
      case_id: { type: 'string', description: '关联案件 id（create 用）.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: true,
        properties: { ok: { type: 'boolean', required: true }, id: { type: 'string', required: false } },
      },
      render: (_args, value) => [{ type: 'text', text: value.ok ? `已保存：${value.id ?? ''}` : JSON.stringify(value).slice(0, 2000) }],
    },
    execute: (args) => execNoteWrite(db, noteSpace, args),
    presentCall: () => ({ card: 'generic', title: '写笔记', kind: 'other' }),
  }))
}

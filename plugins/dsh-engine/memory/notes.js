/**
 * P15-W01 可编辑 MD 工作副本（A0803）。
 *
 * exportMarkdown(traceId) 生成 MD——头部内嵌 memoryId 与读取版本（kv revision）与来源位置，
 * 正文为完整条目（沿原 prompt-pack 预算语义：导出不截断正文与标签、墓碑、scope、证据引用）；
 * importMarkdown(file) 解析同 ID+同版本，版本等于当前 revision 才导回（走 updateTrace editor
 * 路径），版本落后抛 memory_revision_conflict；同 ID 外改当前版本在下次读取生效。
 * MD 文件存放 <home>/notes/ 下；Core 为唯一活动记录，旧 <dataDir>/memory 文件仓不双写。
 *
 * @module @juscite/dsh-memory/notes
 */

import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { MemoryRevisionConflictError } from './legacy-memory.js';
import { MemoryScopeError, resolveHomeForScope, scopeDirFor } from './scopes.js';

const FRONT_MATTER_BEGIN = '<!--juscite-memory';
const FRONT_MATTER_END = '-->';
const NOTES_DIRNAME = 'notes';

function notesDirFor(home) {
  return join(home.root, NOTES_DIRNAME);
}

/** 导出：头部内嵌 memoryId + 读取版本 + 来源位置，正文完整不截断。 */
function renderMarkdown({ memoryId, revision, homeDir, record }) {
  const lines = [
    FRONT_MATTER_BEGIN,
    `memoryId: ${memoryId}`,
    `revision: ${revision}`,
    `home: ${homeDir}`,
    `scope: ${record.scope}`,
    `category: ${record.category}`,
    `recallPolicy: ${record.recallPolicy}`,
    `state: ${record.state}`,
    `tags: ${record.tags.join(', ')}`,
    `confidence: ${record.confidence}`,
    `createdAt: ${record.createdAt}`,
    `updatedAt: ${record.updatedAt}`,
    record.disabledAt ? `disabledAt: ${record.disabledAt}` : null,
    record.deletedAt ? `deletedAt: ${record.deletedAt}` : null,
    record.evidence.length > 0
      ? `evidence: ${JSON.stringify(record.evidence)}`
      : null,
    FRONT_MATTER_END,
    '',
    record.content,
    '',
  ];
  return lines.filter((line) => line !== null).join('\n');
}

/** 解析导出的 MD：头属性 + 完整正文（FRONT_MATTER_END 之后原文）。 */
export function parseMarkdownNote(text) {
  const begin = text.indexOf(FRONT_MATTER_BEGIN);
  if (begin !== 0) throw new MemoryScopeError('invalid_argument', 'MD 工作副本缺少 juscite-memory 头部，无法识别', 400);
  const end = text.indexOf(FRONT_MATTER_END, begin);
  if (end < 0) throw new MemoryScopeError('invalid_argument', 'MD 工作副本头部未闭合', 400);
  const header = {};
  for (const line of text.slice(begin + FRONT_MATTER_BEGIN.length, end).split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    header[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  const content = text.slice(end + FRONT_MATTER_END.length).replace(/^\n/, '').replace(/\n$/, '');
  return { header, content };
}

export function createNotesFace({ acquire, kvAt }) {
  async function withPersonal(task) {
    const home = resolveHomeForScope({ dir: scopeDirFor('personal', undefined) });
    const { core, release } = await acquire({ home });
    try {
      return await task(core, home);
    } finally {
      release();
    }
  }

  return {
    /** 导出一条记忆为可编辑 MD（<home>/notes/<memoryId>-r<revision>.md）。 */
    async exportMarkdown(traceId) {
      return withPersonal(async (core, home) => {
        const trace = await core.getTrace(String(traceId), undefined, { includeInactive: true });
        if (!trace) throw new MemoryScopeError('not_found', `记忆不存在: ${traceId}`, 404);
        const meta = kvAt.getMeta(core, `juscite.memory.${traceId}`);
        const record = {
          scope: meta?.legacy?.scope ?? 'user',
          category: meta?.legacy?.category ?? 'other',
          recallPolicy: meta?.legacy?.recallPolicy ?? 'relevant',
          state: meta?.state === 'disabled' || meta?.state === 'deleted' ? meta.state : 'active',
          tags: Array.isArray(trace.tags) ? trace.tags : [],
          confidence: meta?.legacy?.confidence ?? 1,
          createdAt: meta?.legacy?.createdAt ?? new Date(trace.ts).toISOString(),
          updatedAt: meta?.legacy?.updatedAt ?? new Date(trace.ts).toISOString(),
          disabledAt: meta?.legacy?.disabledAt,
          deletedAt: meta?.legacy?.deletedAt,
          evidence: Array.isArray(meta?.legacy?.evidence) ? meta.legacy.evidence : [],
          content: String(trace.agentText ?? trace.userText ?? ''),
        };
        const revision = Number(meta?.revision ?? 0);
        const dir = notesDirFor(home);
        await mkdir(dir, { recursive: true });
        const file = join(dir, `${traceId}-r${revision}.md`);
        const text = renderMarkdown({ memoryId: String(traceId), revision, homeDir: home.root, record });
        await writeFile(file, text, 'utf8');
        return { file, memoryId: String(traceId), revision, text };
      });
    },

    /** 列出当前导出的 MD 工作副本。 */
    async listNotes() {
      return withPersonal(async (_core, home) => {
        const dir = notesDirFor(home);
        const entries = await readdir(dir).catch(() => []);
        return entries.filter((name) => name.endsWith('.md')).sort();
      });
    },

    /** 导入：同 ID+同版本才导回（updateTrace editor 路径）；版本落后抛 memory_revision_conflict。 */
    async importMarkdown(file) {
      return withPersonal(async (core, home) => {
        if (!file || typeof file !== 'string') {
          throw new MemoryScopeError('invalid_argument', 'importMarkdown 需要文件路径', 400);
        }
        const target = isAbsolute(file) ? file : join(home.root, file);
        const text = await readFile(target, 'utf8');
        const { header, content } = parseMarkdownNote(text);
        const memoryId = header.memoryId;
        if (!memoryId) throw new MemoryScopeError('invalid_argument', 'MD 头部缺 memoryId', 400);
        const revision = Number(header.revision);
        if (!Number.isSafeInteger(revision) || revision < 0) {
          throw new MemoryScopeError('invalid_argument', 'MD 头部 revision 缺失或非法', 400);
        }
        const meta = kvAt.getMeta(core, `juscite.memory.${memoryId}`);
        const currentRevision = Number(meta?.revision ?? 0);
        if (revision < currentRevision) {
          throw new MemoryRevisionConflictError('MD 工作副本版本落后于当前记忆版本，不覆盖新值', { fileRevision: revision, currentRevision });
        }
        if (revision > currentRevision) {
          throw new MemoryScopeError('invalid_argument', `MD 头部 revision(${revision}) 超前于当前记忆版本(${currentRevision})`, 400);
        }
        // 同 ID 当前版本：走 updateTrace editor 路径（CAS 内容更正，清自动 summary/向量/旧反思）。
        const updated = await core.updateTrace(memoryId, { agentText: content }, { expectedRevision: currentRevision, action: 'content' });
        return { memoryId, revision: currentRevision + 1, updated };
      });
    },
  };
}

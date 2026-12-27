/** Skill catalog/import/edit and authoring (templates, history, write export/completion, docs zip) IPC handlers. */
import { app, clipboard, ClipboardItem, dialog, shell, type BrowserWindow } from 'electron';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { saveDocumentZip } from '../document-zip.js';
import { assertSafeSegment, resolveInside } from '../files.js';
import { DOCS_API_PREFIX, errorMessage, expandHome, isPlainRecord, safeJsonParse, SKILLS_API_PREFIX } from '../main-utils.js';
import { deleteDocsTemplate, listDocsLibrary, saveDocsTemplate } from '../template-library.js';
import { requireRecord, requireString, type PutFn, type ShellContext } from './types.js';

const SKILL_ENTRY_FILE = 'SKILL.md';

type SkillListItem = {
  id: string; name: string; description?: string; root: string; entryPath: string;
  scope: 'project' | 'global' | 'builtin'; legacy: boolean; userInstalled?: boolean;
};

type SkillScanRoot = { root: string; scope: 'project' | 'global'; userInstalled: boolean };

function skillScanRoots(workspaceRoot: string): SkillScanRoot[] {
  const roots: SkillScanRoot[] = [];
  if (workspaceRoot) {
    roots.push({ root: join(workspaceRoot, 'skills'), scope: 'project', userInstalled: false });
    roots.push({ root: join(workspaceRoot, '.agents', 'skills'), scope: 'project', userInstalled: false });
  }
  roots.push({ root: join(homedir(), '.juscite', 'skills'), scope: 'global', userInstalled: true });
  roots.push({ root: join(homedir(), '.agents', 'skills'), scope: 'global', userInstalled: true });
  return roots;
}

function skillFrontmatterField(text: string, field: string): string {
  const match = text.match(new RegExp(`^${field}:[ \\t]*(.+)$`, 'm'));
  return match ? match[1]!.trim().replace(/^["']|["']$/g, '') : '';
}

async function skillRequest(ctx: ShellContext, route: string, body?: Record<string, unknown>) {
  const res = await ctx.runtime.request(`${SKILLS_API_PREFIX}/${route}`, body ? 'POST' : 'GET', body ? JSON.stringify(body) : undefined);
  const result = JSON.parse(res.body);
  if (!res.ok || !result.ok) throw new Error(result.error?.message || result.error || result.message || '技能服务不可用');
  return result;
}

async function installedSkillRoot(ctx: ShellContext): Promise<string> {
  const { skillsDir } = await skillRequest(ctx, 'state');
  if (!skillsDir || !isAbsolute(skillsDir)) throw new Error('技能安装目录不可用');
  return skillsDir;
}

function scanSkillRoot(scan: SkillScanRoot, skills: SkillListItem[], validationErrors: Array<{ root: string; message: string }>): void {
  let entries: Array<{ isDirectory(): boolean; name: string }>;
  try {
    entries = readdirSync(scan.root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
      validationErrors.push({ root: scan.root, message: errorMessage(error) });
    }
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let content: string;
    try { content = readFileSync(join(scan.root, entry.name, SKILL_ENTRY_FILE), 'utf8'); } catch { continue; }
    const name = skillFrontmatterField(content, 'name');
    const description = skillFrontmatterField(content, 'description');
    skills.push({
      id: entry.name, name: name || entry.name, ...(description ? { description } : {}),
      root: scan.root, entryPath: `${entry.name}/${SKILL_ENTRY_FILE}`, scope: scan.scope, legacy: false,
      ...(scan.userInstalled ? { userInstalled: true } : {})
    });
  }
}

const cancelImport = () => ({ ok: false, canceled: true, cancelled: true, message: '已取消导入' });

async function importSingleSkillPath(
  ctx: ShellContext,
  win: BrowserWindow,
  path: string,
  zip: boolean,
  singleSelection: boolean,
  userSkillRoot: string,
  installed: Array<{ name: string; path: string; replaced: boolean }>,
  issues: string[]
): Promise<'canceled' | 'done'> {
  const { inspect } = await skillRequest(ctx, 'inspect', { path });
  const { name, shadowsInstalled, contentHash, scripts, riskHints } = inspect;
  if (shadowsInstalled) {
    const confirm = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['覆盖安装', '取消'], defaultId: 1, cancelId: 1,
      message: '同名技能已安装，覆盖将先移入回收站，是否继续？', detail: name
    });
    if (confirm.response !== 0) {
      if (singleSelection) return 'canceled';
      issues.push(`${name} 已取消覆盖`);
      return 'done';
    }
  }
  const needsConsent = scripts.count > 0 || riskHints.hooks > 0 || riskHints.executables > 0;
  if (needsConsent) {
    const consent = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['授权并安装', '取消'], defaultId: 1, cancelId: 1,
      message: `${name} 包含可执行内容，请仅在核实来源后授权`,
      detail: [`脚本 ${scripts.count} 个，钩子 ${riskHints.hooks} 个，可执行文件 ${riskHints.executables} 个`, ...scripts.relative].join('\n')
    });
    if (consent.response !== 0) {
      if (singleSelection) return 'canceled';
      issues.push(`${name} 未授权，已跳过`);
      return 'done';
    }
  }
  const { skill } = await skillRequest(ctx, zip ? 'import' : 'install', {
    path, overwrite: shadowsInstalled, inspectedHash: contentHash, scriptsAuthorized: needsConsent
  });
  installed.push({ name: skill.name, path: join(userSkillRoot, skill.name), replaced: shadowsInstalled });
  return 'done';
}

async function handleSkillImport(ctx: ShellContext) {
  const win = ctx.getMainWindow();
  if (!win) throw new Error('技能导入需要主窗口');
  const choice = await dialog.showMessageBox(win, {
    type: 'question', message: '选择导入内容', buttons: ['技能目录', 'ZIP 技能包', '取消'], cancelId: 2
  });
  if (choice.response === 2) return cancelImport();
  const zip = choice.response === 1;
  const result = await dialog.showOpenDialog(win, {
    title: zip ? '选取 ZIP 技能包' : '选取技能目录',
    filters: zip ? [{ name: '技能包', extensions: ['zip'] }] : [],
    properties: [zip ? 'openFile' : 'openDirectory', 'multiSelections']
  });
  if (result.canceled || !result.filePaths.length) return cancelImport();
  let userSkillRoot: string;
  try { userSkillRoot = await installedSkillRoot(ctx); } catch (error) { return { ok: false, message: errorMessage(error) }; }
  const installed: Array<{ name: string; path: string; replaced: boolean }> = [];
  const issues: string[] = [];
  for (const path of result.filePaths) {
    try {
      const outcome = await importSingleSkillPath(ctx, win, path, zip, result.filePaths.length === 1, userSkillRoot, installed, issues);
      if (outcome === 'canceled') return cancelImport();
    } catch (error) {
      issues.push(`${basename(path)} · ${errorMessage(error)}`);
    }
  }
  return installed.length ? { ok: true, userSkillRoot, installed, issues } : { ok: false, message: issues.join('；') };
}

export async function handleInlineCompletion(ctx: ShellContext, payload: unknown) {
  const settings = ctx.settings.get() as unknown as { write?: { inlineCompletion?: { enabled?: boolean; model?: string } } };
  const inline = settings?.write?.inlineCompletion;
  if (inline?.enabled === false) return { ok: true, disabled: true, completion: '', action: null, requests_made: 0 };
  const input = isPlainRecord(payload) ? payload : {};
  const model = typeof input.model === 'string' && input.model.trim() !== '' ? input.model : (typeof inline?.model === 'string' ? inline.model : '');
  if (!model) return { ok: false, code: 'model_required', message: 'No explicit model selected for inline completion.', completion: '', action: null, requests_made: 0 };
  const response = await ctx.runtime.request(`${DOCS_API_PREFIX}/inline-completion`, 'POST', JSON.stringify({ ...input, model, enabled: true }));
  const parsed = safeJsonParse(response.body);
  if (!response.ok) {
    return {
      ok: false,
      code: typeof parsed.code === 'string' ? parsed.code : 'inline_completion_failed',
      message: typeof parsed.error === 'string' ? parsed.error : typeof parsed.message === 'string' ? parsed.message : `write:inline-completion failed (HTTP ${response.status})`,
      completion: '', action: null
    };
  }
  return parsed;
}

function registerSkillHandlers(ctx: ShellContext, put: PutFn): void {
  const skillRoot = (): string => join(app.getPath('userData'), 'skills');
  put('skill:list', async (payload) => {
    const raw = (payload as { workspaceRoot?: unknown } | null)?.workspaceRoot;
    const workspaceRoot = typeof raw === 'string' && raw ? expandHome(raw) : '';
    const skills: SkillListItem[] = [];
    const validationErrors: Array<{ root: string; message: string }> = [];
    const scans = skillScanRoots(workspaceRoot);
    try {
      const root = await installedSkillRoot(ctx);
      if (!scans.some((scan) => resolve(scan.root) === resolve(root))) scans.push({ root, scope: 'global', userInstalled: true });
    } catch (error) { validationErrors.push({ root: 'skills', message: errorMessage(error) }); }
    for (const scan of scans) scanSkillRoot(scan, skills, validationErrors);
    return { ok: true, skills, validationErrors };
  });
  put('skill:read-file', (payload) => {
    const p = (payload ?? {}) as { rootPath?: unknown; entryPath?: unknown };
    const root = typeof p.rootPath === 'string' && p.rootPath ? expandHome(p.rootPath) : skillRoot();
    const target = resolveInside(root, requireString(p.entryPath, 'entryPath'));
    return { ok: true, path: target, content: readFileSync(target, 'utf8') };
  });
  put('skill:save-file', (payload) => {
    const p = (payload ?? {}) as { rootPath?: unknown; skillName?: unknown; content?: unknown };
    const root = typeof p.rootPath === 'string' && p.rootPath ? expandHome(p.rootPath) : skillRoot();
    const name = assertSafeSegment(requireString(p.skillName, 'skillName'));
    if (typeof p.content !== 'string') throw new Error('skill:save-file requires string content');
    const dir = resolveInside(root, name);
    mkdirSync(dir, { recursive: true });
    const target = join(dir, SKILL_ENTRY_FILE);
    writeFileSync(target, p.content, 'utf8');
    return { ok: true, path: target, bytes: Buffer.byteLength(p.content, 'utf8') };
  });
  put('skill:open-root', async (payload) => {
    const root = typeof payload === 'string' && payload ? payload : skillRoot();
    const failure = await shell.openPath(root);
    return failure ? { ok: false, message: failure } : { ok: true, path: root };
  });
  put('skill:import', () => handleSkillImport(ctx));
}

export function registerSkillsAndAuthoringHandlers(ctx: ShellContext, put: PutFn): void {
  registerSkillHandlers(ctx, put);
  put('templates:list', () => listDocsLibrary(ctx.runtime));
  put('templates:save', async (payload) => ({ ok: true, ...(await saveDocsTemplate(ctx.runtime, requireRecord(payload))) }));
  put('templates:delete', async (payload) => { await deleteDocsTemplate(ctx.runtime, requireString(payload, 'id')); return { deleted: true }; });
  put('history:list', () => ctx.history.list());
  put('history:get', (payload) => ctx.history.get(requireString(payload, 'id')) ?? null);
  put('history:save', (payload) => ctx.history.save(requireRecord(payload)));
  put('history:delete', (payload) => ({ deleted: ctx.history.delete(requireString(payload, 'id')) }));
  put('history:clear', () => ({ removed: ctx.history.clear() }));
  put('write:inline-completion-debug:list', () => ctx.debugTraces.list());
  put('write:inline-completion-debug:clear', () => ({ removed: ctx.debugTraces.clear() }));
  put('write:copy-rich-text', async (payload) => {
    const p = (payload ?? {}) as { html?: unknown; text?: unknown };
    if (typeof p.html !== 'string' || !p.html.trim()) throw new Error('write:copy-rich-text requires html');
    if (typeof p.text !== 'string') throw new Error('write:copy-rich-text requires text');
    await clipboard.write([new ClipboardItem({ 'text/html': p.html, 'text/plain': p.text })]);
    return { ok: true, copiedAt: new Date().toISOString() };
  });
  put('docs:download-zip', async (payload) => {
    const input = (payload ?? {}) as { caseId?: unknown; downloadId?: unknown };
    const caseId = requireString(input.caseId, 'caseId');
    const downloadId = requireString(input.downloadId, 'downloadId');
    if (!/^[a-f0-9-]{36}$/i.test(downloadId) || caseId.length > 128) throw new Error('document_zip_download_invalid');
    return saveDocumentZip(async () => {
      const result = await dialog.showSaveDialog(ctx.getMainWindow()!, {
        title: '保存本案文书 ZIP', defaultPath: '本案文书.zip', filters: [{ name: 'ZIP', extensions: ['zip'] }]
      });
      return result.canceled ? undefined : result.filePath;
    }, (signal) => ctx.runtime.requestDocumentZip(caseId, downloadId, signal), AbortSignal.timeout(180_000));
  });
  put('write:export', async (payload) => {
    const p = (payload ?? {}) as { path?: unknown; format?: unknown; content?: unknown };
    const content = requireString(p.content, 'content');
    const format = requireString(p.format, 'format');
    if (format !== 'docx' && format !== 'pdf') throw new Error(`write:export format ${format} is not supported by the document export chain (docx|pdf)`);
    const response = await ctx.runtime.request(`${DOCS_API_PREFIX}/write/export`, 'POST', JSON.stringify({ content, format, sourcePath: typeof p.path === 'string' ? p.path : undefined }));
    const parsed = safeJsonParse(response.body);
    if (!response.ok) throw new Error(typeof parsed.error === 'string' && parsed.error.trim() !== '' ? parsed.error : `write:export failed (HTTP ${response.status})`);
    if (parsed.ok !== true || typeof parsed.contentBase64 !== 'string') {
      throw new Error(typeof parsed.error === 'string' && parsed.error.trim() !== '' ? parsed.error : '写作区导出未返回产物');
    }
    const result = await dialog.showSaveDialog(ctx.getMainWindow()!, {
      title: '导出文书',
      defaultPath: `${typeof p.path === 'string' && p.path.trim() !== '' ? basename(p.path).replace(/\.(md|markdown)$/i, '') : '写作区导出'}.${format}`,
      filters: [{ name: format === 'pdf' ? 'PDF' : 'Word 文档', extensions: [format] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    writeFileSync(result.filePath, Buffer.from(parsed.contentBase64, 'base64'));
    return { ok: true, path: result.filePath, format, exportedAt: new Date().toISOString() };
  });
}

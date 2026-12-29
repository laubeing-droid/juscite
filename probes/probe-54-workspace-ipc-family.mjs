#!/usr/bin/env node
/**
 * probe-54-workspace-ipc-family — PIT #54（RV-07）票面验收：工作区 IPC 族与
 * 现用 renderer 的请求/回执形状一致性（文件树/读取/保存/重命名/watch 链）。
 *
 * 票面判定（复现锚）：
 *   ①renderer 要 {ok:true,root,entries[]}（每项 path/type/ext），main 返回裸数组
 *     （name/kind/size/modifiedMs）→ 文件树不显示；
 *   ②读取要 {ok,path,content,size,truncated}，main 只返回 {content} → !result.ok
 *     恒真，读成功也不展示；写同样缺 ok → 落盘了 UI 判失败；
 *   ③rename main 要 {from,to}，UI 发 {path,newName} → missing or empty path；
 *   ④watch 启动回执缺 ok/watchId envelope → watchId 不被 renderer 记住、清理漏掉；
 *   ⑤main 忽略 payload.workspaceRoot，一律用 settings.workspaceRoot → 写作区
 *     独立根（write.activeWorkspaceRoot）的文件请求落错根或被拒。
 *
 * 修法：main 全族按 shared/workspace-file.ts 正典形状重写（ok-envelope+
 * workspaceRoot 逐调用生效[guard 只重立边界不放松]+rename 改 {path,newName} 语义+
 * watch 回执含初始读+变更事件 shaping[ok:true 支含 content/size/truncated/
 * changedAt/workspaceRoot]+读通道 2MiB 字节截断[truncated 诚实位]）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 buildHandlers(ctx)，ctx.files=
 * 真 WorkspaceFiles 实例（合成根，零 electron API 通道）；nativeImage/clipboard
 * 三通道（read-workspace-image / save-workspace-clipboard-image /
 * clipboard:read-image）需 electron 运行时，本探针以 W 静态形状钉+具名边界
 * （真机面归 dev 壳 CDP 探针姿态）。合成根/合成内容，零凭据零额度。
 *
 * 运行：node probes/probe-54-workspace-ipc-family.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHELL = join(REPO_ROOT, 'shell-source');
const SHELL_TSC = join(SHELL, 'node_modules', 'typescript', 'bin', 'tsc');
const SHELL_BUILD = join(SHELL, `.probe-build-54-shell-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（shell node 面）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD shell node-side source ==');
if (!existsSync(SHELL_TSC)) { console.error('FAIL: shell-source typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [SHELL_TSC, '-p', join(SHELL, 'tsconfig.node.json'), '--outDir', SHELL_BUILD], {
  cwd: SHELL, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD shell node 面临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 800))) {
  try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-54-workspace-ipc-family'));
}
process.on('exit', () => { try { rmSync(SHELL_BUILD, { recursive: true, force: true }); } catch {} });

// ---------------------------------------------------------------------------
// 2) W 静态面：electron 三通道回执形状钉（源码读）
// ---------------------------------------------------------------------------
console.log('== 2) W static shape pins (electron channels) ==');
{
  const ipcSubDir = join(SHELL, 'src', 'main', 'ipc');
  const srcIpc = [read(join(SHELL, 'src', 'main', 'ipc.ts')), ...(existsSync(ipcSubDir) ? readdirSync(ipcSubDir).filter((f) => f.endsWith('.ts')).sort().map((f) => read(join(ipcSubDir, f))) : [])].join('\n');
  const sharedSrc = read(join(SHELL, 'src', 'shared', 'workspace-file.ts'));
  // read-workspace-image：契约 {ok,path,dataUrl,mimeType,size}（size=字节长，非 {width,height}）
  check('W1-image-receipt', 'file:read-workspace-image 回执改 {ok,path,dataUrl,mimeType,size:字节长}（原 size={width,height} 对象破契约）',
    srcIpc.includes('mimeType: mimeTypeFromPath(path)') && srcIpc.includes('size: png.length'),
    'ipc.ts image handler pins');
  // clipboard:read-image：契约 {ok,name,mimeType,dataBase64,byteSize,...}（原 {available,...}）
  check('W2-clipboard-receipt', 'clipboard:read-image 回执改 ClipboardImageReadResult（ok/name/mimeType/dataBase64/byteSize；无图=ok:false+message）',
    srcIpc.includes("name: 'clipboard-image.png'") && srcIpc.includes('byteSize: png.length') && srcIpc.includes("message: 'no image on the clipboard'"),
    'ipc.ts clipboard handler pins');
  // save-workspace-clipboard-image：契约入参 {workspaceRoot,currentFilePath,imageDirectory?} → {ok,path,markdownPath,createdAt}
  check('W3-clipboard-save', 'file:save-workspace-clipboard-image 入参 {workspaceRoot,currentFilePath,imageDirectory?}/回执 {ok,path,markdownPath,createdAt}（markdownPath 相对当前文件目录）',
    srcIpc.includes('requirePath(p.currentFilePath)') && srcIpc.includes('markdownPath') && srcIpc.includes('createdAt'),
    'ipc.ts save-image handler pins');
  const extract = (typeName) => {
    const re = new RegExp(`export type ${typeName} =\\s*(?:\\|\\s*)?\\{([\\s\\S]*?)\\}(?:\\s*\\|)?`);
    const m = sharedSrc.match(re);
    if (!m) return [];
    return [...m[1].matchAll(/^\s{2,6}(\w+)(\?)?:/gm)].map((x) => `${x[1]}${x[2] ? '?' : ''}`);
  };
  const entryKeys = extract('WorkspaceEntry');
  const readKeys = extract('WorkspaceFileReadResult');
  const writeKeys = extract('WorkspaceFileWriteResult');
  const renameKeys = extract('WorkspaceEntryRenameResult');
  const watchKeys = extract('WorkspaceFileWatchResult');
  check('W4-shared-contract-shapes', 'shared 正本契约键集抽取（WorkspaceEntry/FileRead/FileWrite/Rename/FileWatch）非空',
    entryKeys.join() === 'name,path,type,ext' && readKeys.join(' ') === 'ok path content size truncated line? column?'
      && writeKeys.join() === 'ok,path,savedAt' && renameKeys.join() === 'ok,path,previousPath,renamedAt'
      && watchKeys.join() === 'ok,watchId,path,content,size,truncated,startedAt',
    `entry=[${entryKeys}] read=[${readKeys}] write=[${writeKeys}] rename=[${renameKeys}] watch=[${watchKeys}]`);
}

// ---------------------------------------------------------------------------
// 3) P 行为面：真编译产物 buildHandlers + 真 WorkspaceFiles（合成根）
// ---------------------------------------------------------------------------
console.log('== 3) buildHandlers(HEAD build) workspace family ==');
const SYNTH = mkdtempSync(join(tmpdir(), 'juscite-probe-54-'));
const ROOT_A = join(SYNTH, 'ws-a'); // settings.workspaceRoot（缺省根）
const ROOT_B = join(SYNTH, 'ws-b'); // 调用方选定根（write.activeWorkspaceRoot 面）
mkdirSync(join(ROOT_A, 'docs'), { recursive: true });
mkdirSync(join(ROOT_B, 'notes'), { recursive: true });
writeFileSync(join(ROOT_A, 'readme.md'), '# 根A 说明\n', 'utf8');
writeFileSync(join(ROOT_A, 'docs', 'plan.md'), '- 条目\n', 'utf8');
writeFileSync(join(ROOT_A, 'data.bin'), Buffer.from([0, 1, 2, 3, 250]));
writeFileSync(join(ROOT_A, 'sample.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]));
writeFileSync(join(ROOT_B, 'note-b.md'), '# 根B 笔记\n', 'utf8');

const { createRequire } = await import('node:module');
const _mod = createRequire(import.meta.url)('node:module');
const _origLoad = _mod._load;
_mod._load = function (req, parent, isMain) {
  if (req === 'electron') return { shell: { trashItem: async (p) => rmSync(p, { recursive: true, force: true }) } };
  return _origLoad.call(this, req, parent, isMain);
};
const { WorkspaceFiles } = await import(pathToFileURL(join(SHELL_BUILD, 'main', 'files.js')).href);
const { buildHandlers } = await import(pathToFileURL(join(SHELL_BUILD, 'main', 'ipc.js')).href);

const broadcasts = [];
const files = new WorkspaceFiles(() => ROOT_A, (payload) => broadcasts.push(payload));
const logs = { append: () => {} };
const runtime = { request: async () => ({ ok: false, status: 503, body: '{"probe":"stub"}' }) };
const handlers = buildHandlers({ files, logs, runtime });
const invoke = (channel, payload) => handlers.get(channel)(payload);

// --- P1 list envelope + entries 形状 ----------------------------------------
console.log('== P1 list ==');
const listedA = await invoke('file:list-workspace-directory', { workspaceRoot: ROOT_A });
check('P1a-envelope', 'list 回执 {ok:true,root,entries[]}（原=裸数组 name/kind/size）',
  listedA && listedA.ok === true && listedA.root === ROOT_A && Array.isArray(listedA.entries),
  `keys=${Object.keys(listedA ?? {})}`);
const entry = listedA.entries.find((e) => e.name === 'readme.md');
const dirEntry = listedA.entries.find((e) => e.name === 'docs');
check('P1b-entry-shape', 'entries 项 {name,path,type,ext}（type=directory/file；ext=.md 带点）且 path 为绝对可再入列键',
  entry && entry.type === 'file' && entry.ext === '.md' && entry.path === join(ROOT_A, 'readme.md')
    && dirEntry && dirEntry.type === 'directory' && dirEntry.ext === '',
  JSON.stringify(entry));
const listedDocs = await invoke('file:list-workspace-directory', { workspaceRoot: ROOT_A, path: dirEntry.path });
check('P1c-nested-by-entry-path', '嵌套目录按 entry.path 再入列成功（键回环闭合）',
  listedDocs.ok === true && listedDocs.entries.some((e) => e.name === 'plan.md'),
  JSON.stringify(listedDocs.entries?.map((e) => e.name)));

// --- P2 workspaceRoot 逐调用生效（票面⑤：写区独立根） ------------------------
console.log('== P2 caller-selected root ==');
const listedB = await invoke('file:list-workspace-directory', { workspaceRoot: ROOT_B });
check('P2a-root-override', 'workspaceRoot=根B 的 list 只见根B（root 回执=根B）',
  listedB.ok === true && listedB.root === ROOT_B && listedB.entries.some((e) => e.name === 'note-b.md') && !listedB.entries.some((e) => e.name === 'readme.md'),
  `root=${listedB.root} names=${listedB.entries.map((e) => e.name)}`);
const writeB = await invoke('file:write-workspace', { workspaceRoot: ROOT_B, path: 'notes/new-b.md', content: '# 新写\n' });
check('P2b-write-to-override', '写通道落调用方选定根（原缺陷=落 settings 根或被拒）',
  writeB.ok === true && writeB.path === join(ROOT_B, 'notes', 'new-b.md')
    && readFileSync(join(ROOT_B, 'notes', 'new-b.md'), 'utf8').includes('新写'),
  `${writeB.path} keys=${Object.keys(writeB)}`);
const defaultRootWrite = await invoke('file:write-workspace', { path: 'at-default-a.md', content: 'x' });
check('P2c-default-root-fallback', '无 workspaceRoot 时回退 settings 根（原行为保留）',
  defaultRootWrite.ok === true && defaultRootWrite.path === join(ROOT_A, 'at-default-a.md'),
  defaultRootWrite.path);
const guardShot = await invoke('file:read-workspace', { workspaceRoot: ROOT_B, path: '../ws-a/readme.md' });
check('P2d-guard-rebased-not-relaxed', 'guard 随调用方根重立不放松（跨根逃逸仍拒，ok:false+message）',
  guardShot.ok === false && String(guardShot.message).includes('escapes'),
  JSON.stringify(guardShot).slice(0, 120));

// --- P3 read envelope + 截断位 + line/column 透传 -----------------------------
console.log('== P3 read ==');
const readResult = await invoke('file:read-workspace', { workspaceRoot: ROOT_A, path: 'readme.md', line: 3, column: 2 });
check('P3a-read-envelope', 'read 回执 {ok,path,content,size,truncated,line,column}（原={content}，!ok 恒真）',
  readResult.ok === true && readResult.path === join(ROOT_A, 'readme.md')
    && readResult.content.includes('根A') && readResult.size === Buffer.byteLength('# 根A 说明\n', 'utf8')
    && readResult.truncated === false && readResult.line === 3 && readResult.column === 2,
  `keys=${Object.keys(readResult)}`);
const BIG = join(ROOT_A, 'big.md');
writeFileSync(BIG, 'x'.repeat(2 * 1024 * 1024) + '尾', 'utf8');
const bigResult = await invoke('file:read-workspace', { path: 'big.md' });
check('P3b-truncated-honest', '超 2MiB 读截断：truncated=true、size=原字节长、content=截断前缀',
  bigResult.ok === true && bigResult.truncated === true
    && bigResult.size === 2 * 1024 * 1024 + Buffer.byteLength('尾', 'utf8')
    && bigResult.content.length === 2 * 1024 * 1024,
  `size=${bigResult.size} contentLen=${bigResult.content.length}`);
rmSync(BIG, { force: true });
const readFail = await invoke('file:read-workspace', { path: 'nope.md' });
check('P3c-read-fail-branch', '读不存在文件走契约失败支 {ok:false,message}（非 throw 破形）',
  readFail.ok === false && typeof readFail.message === 'string',
  JSON.stringify(readFail).slice(0, 100));

// --- P4 write/create/rename/delete receipts ----------------------------------
console.log('== P4 write/create/rename/delete ==');
check('P4a-write-receipt', 'write 回执 {ok,path,savedAt}（原={path,bytes} 无 ok）',
  typeof writeB.savedAt === 'string' && writeB.savedAt.length >= 20 && !('bytes' in writeB),
  `keys=${Object.keys(writeB)}`);
const created = await invoke('file:create-workspace', { workspaceRoot: ROOT_A, path: 'docs/created.md', content: '# 建档\n' });
check('P4b-create-receipt', 'create 回执 {ok,path,createdAt} 且落盘',
  created.ok === true && created.path === join(ROOT_A, 'docs', 'created.md') && typeof created.createdAt === 'string'
    && readFileSync(created.path, 'utf8').includes('建档'),
  `keys=${Object.keys(created)}`);
const mkdirResult = await invoke('file:create-workspace-directory', { workspaceRoot: ROOT_A, path: 'docs/sub' });
check('P4c-mkdir-receipt', 'create-directory 回执 {ok,path,createdAt} 且目录在',
  mkdirResult.ok === true && mkdirResult.path === join(ROOT_A, 'docs', 'sub') && statSync(mkdirResult.path).isDirectory(),
  `keys=${Object.keys(mkdirResult)}`);
const renamed = await invoke('file:rename-workspace-entry', { workspaceRoot: ROOT_A, path: 'docs/created.md', newName: 'renamed.md' });
check('P4d-rename-path-newname', 'rename 按 UI 形状 {path,newName}（原=要求 {from,to} → missing path）回执 {ok,path,previousPath,renamedAt}',
  renamed.ok === true && renamed.previousPath === join(ROOT_A, 'docs', 'created.md')
    && renamed.path === join(ROOT_A, 'docs', 'renamed.md') && existsSync(renamed.path) && !existsSync(renamed.previousPath)
    && typeof renamed.renamedAt === 'string',
  `keys=${Object.keys(renamed)}`);
const renameBad = await invoke('file:rename-workspace-entry', { workspaceRoot: ROOT_A, path: 'docs/renamed.md', newName: '../escape' });
check('P4e-rename-guard', 'rename 非法段（../escape）拒（ok:false）',
  renameBad.ok === false && existsSync(join(ROOT_A, 'docs', 'renamed.md')),
  JSON.stringify(renameBad).slice(0, 100));
const deleted = await invoke('file:delete-workspace-entry', { workspaceRoot: ROOT_A, path: 'docs/renamed.md' });
check('P4f-delete-receipt', 'delete 回执 {ok,path,deletedAt} 且已删',
  deleted.ok === true && deleted.path === join(ROOT_A, 'docs', 'renamed.md') && !existsSync(deleted.path),
  `keys=${Object.keys(deleted)}`);

// --- P5 binary read -----------------------------------------------------------
console.log('== P5 binary ==');
const binResult = await invoke('file:read-workspace-binary', { workspaceRoot: ROOT_A, path: 'sample.png' });
const binDenied = await invoke('file:read-workspace-binary', { workspaceRoot: ROOT_A, path: 'data.bin' });
check('P5-binary-receipt', 'binary 回执 {ok,path,dataBase64,mimeType,size}（白名单 png 可还原；未列白名单 .bin 按 P13-W54 拒）',
  binResult.ok === true && binResult.path === join(ROOT_A, 'sample.png')
    && binResult.mimeType === 'image/png'
    && Buffer.from(binResult.dataBase64, 'base64').length === binResult.size
    && binDenied.ok === false && String(binDenied.message).includes('binary_preview_type_not_allowed'),
  `keys=${Object.keys(binResult)} mime=${binResult.mimeType} denied=${String(binDenied.message ?? '').slice(0, 60)}`);

// --- P6 watch 链（回执 envelope+事件 shaping+清理） ----------------------------
console.log('== P6 watch ==');
broadcasts.length = 0;
const watched = await invoke('file:watch-workspace', { workspaceRoot: ROOT_A, path: 'docs/plan.md' });
const watchId = watched.watchId;
check('P6a-watch-receipt', 'watch 回执 {ok,watchId,path,content,size,truncated,startedAt}（原={watchId,path} 缺 ok → renderer 记不住 watchId）',
  watched.ok === true && typeof watchId === 'string' && watchId.length > 0
    && watched.path === join(ROOT_A, 'docs', 'plan.md') && watched.content.includes('条目')
    && watched.truncated === false && typeof watched.startedAt === 'string',
  `keys=${Object.keys(watched)}`);
appendFileSync(join(ROOT_A, 'docs', 'plan.md'), '- 追加行\n', 'utf8');
let changeEvent = null;
for (let i = 0; i < 50 && !changeEvent; i += 1) {
  await new Promise((r) => setTimeout(r, 100));
  changeEvent = broadcasts.find((b) => b.watchId === watchId) ?? null;
}
check('P6b-change-payload', '变更事件 shaping：{ok:true,watchId,workspaceRoot,path,content[含追加],size,truncated,changedAt}',
  Boolean(changeEvent) && changeEvent.ok === true && changeEvent.workspaceRoot === ROOT_A
    && changeEvent.content.includes('追加行') && typeof changeEvent.changedAt === 'string'
    && changeEvent.size > watched.size,
  changeEvent ? `keys=${Object.keys(changeEvent)}` : 'no event in 5s');
const unwatched = await invoke('file:unwatch-workspace', watchId);
check('P6c-unwatch-boolean', 'unwatch 回执 boolean（原={stopped}；renderer 类型=Promise<boolean>）',
  unwatched === true, `got=${JSON.stringify(unwatched)}`);
broadcasts.length = 0;
appendFileSync(join(ROOT_A, 'docs', 'plan.md'), '- 注销后行\n', 'utf8');
await new Promise((r) => setTimeout(r, 1200));
check('P6d-unwatch-stops-events', '注销后变更不再推送（清理不漏）',
  broadcasts.length === 0, `events=${broadcasts.length}`);
const unwatchAgain = await invoke('file:unwatch-workspace', watchId);
check('P6e-unwatch-idempotent', '重复注销=false（幂等）', unwatchAgain === false, `got=${unwatchAgain}`);

// --- P7 renderer 消费链等价断言（loadDirectory/openFile/flushSave 形状） -------
console.log('== P7 renderer consumption parity ==');
const reload = await invoke('file:list-workspace-directory', { workspaceRoot: ROOT_A });
const filterWriteLike = reload.entries.filter((e) => e.type === 'directory' || ['.md', '.png'].includes(e.ext) || e.ext === '');
check('P7-consumption', 'renderer 等价消费（result.ok→result.root 键、entries[].path 再入列、entry.ext 过滤、!ok→message）全链无形状残缺',
  reload.ok && typeof reload.root === 'string' && reload.entries.every((e) => typeof e.path === 'string' && typeof e.ext === 'string')
    && filterWriteLike.length > 0
    && readResult.ok && typeof readResult.content === 'string' && readResult.truncated === false,
  'list+read receipts consumed shape-complete');

process.exit(finish('probe-54-workspace-ipc-family'));

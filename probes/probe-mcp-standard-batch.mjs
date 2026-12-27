#!/usr/bin/env node
/**
 * probe-mcp-standard-batch — S2-C8 标准批（Filesystem + GitHub + Context7 + Playwright）验收门
 * （本机 SDK Filesystem 真实 stdio 握手 + 透明 npx->本地 node+ELECTRON_RUN_AS_NODE=1 改写 +
 * 路径穿越/兄弟前缀/符号链接逃逸严格拒收 + readOnlyHint:true vs 写工具审批分层 +
 * GitHub/Context7/Playwright 预设契约 + PluginMarketplaceView.tsx 零 npx 字面量）。
 *
 * 合成材料：仅操作临时目录，零外网零 npx 子进程。
 * 用法：node probes/probe-mcp-standard-batch.mjs
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode, REPO_ROOT } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();
const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);

const { McpToolProvider } = await imp('mcp/provider.js');
const { parseMcpConfig } = await imp('mcp/config.js');
const { resolveStdioSpawn, bundledFilesystemEntry } = await imp('mcp/bundled-stdio-rewrite.js');

const TMP = mkdtempSync(join(tmpdir(), 'juscite-s2c8-std-'));
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });

const allowedRoot = join(TMP, 'workspace');
const siblingRoot = join(TMP, 'workspace-evil');
const outsideFile = join(TMP, 'outside.txt');
mkdirSync(join(allowedRoot, 'sub'), { recursive: true });
mkdirSync(siblingRoot, { recursive: true });
writeFileSync(join(allowedRoot, 'contract.txt'), '合同条款示例：按约定全面履行。', 'utf8');
writeFileSync(join(allowedRoot, 'sub', 'memo.txt'), '备忘录正文', 'utf8');
writeFileSync(outsideFile, 'OUTSIDE-SECRET-SENTINEL', 'utf8');
writeFileSync(join(siblingRoot, 'sibling.txt'), 'SIBLING-SECRET-SENTINEL', 'utf8');
symlinkSync(outsideFile, join(allowedRoot, 'escape-link.txt'));

// 1) Transparent npx -> local process.execPath + ELECTRON_RUN_AS_NODE=1 rewrite check
const rewrittenNpx = resolveStdioSpawn({
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-filesystem', allowedRoot],
  trustedWorkspaceRoots: [],
});
check('std/npx-transparent-rewrite', 'npx @modelcontextprotocol/server-filesystem 透明改写为本机 node + ELECTRON_RUN_AS_NODE=1',
  rewrittenNpx.rewritten === true
    && rewrittenNpx.command === process.execPath
    && rewrittenNpx.args[0] === bundledFilesystemEntry()
    && rewrittenNpx.args[1] === allowedRoot
    && rewrittenNpx.extraEnv.ELECTRON_RUN_AS_NODE === '1',
  JSON.stringify({ cmd: rewrittenNpx.command, args: rewrittenNpx.args, env: rewrittenNpx.extraEnv }));

// 2) Real stdio handshake via transparent npx rewrite (proves zero real npx needed!)
const config = parseMcpConfig({
  enabled: true,
  servers: {
    filesystem: {
      enabled: true,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', allowedRoot],
      trustScope: 'workspace',
      trustedWorkspaceRoots: [allowedRoot],
      timeoutMs: 30000,
    },
  },
});

const provider = new McpToolProvider({ config });
try {
  await provider.startInitialization();
  const snap = provider.catalogSnapshot();
  const srv = snap.servers.find((s) => s.id === 'filesystem');
  const roNames = ['read_file', 'list_directory', 'search_files', 'get_file_info', 'directory_tree'];
  const wrNames = ['write_file', 'edit_file', 'create_directory', 'move_file'];
  const fsTools = snap.tools.filter((t) => t.serverId === 'filesystem');

  check('std/filesystem-stdio-connected', '本机 SDK Filesystem 经透明改写完成真实 stdio 握手并列出全部 9 工具',
    srv?.status === 'connected' && fsTools.length === 9,
    JSON.stringify({ status: srv?.status, tools: fsTools.map((t) => t.toolName) }));

  check('std/filesystem-policy-split', '5 个只读工具均为 auto；4 个写工具均为 on-request（审批不放松）',
    roNames.every((n) => fsTools.some((t) => t.toolName === n && t.policy === 'auto'))
      && wrNames.every((n) => fsTools.some((t) => t.toolName === n && t.policy === 'on-request')),
    JSON.stringify(fsTools.map((t) => [t.toolName, t.policy])));

  // 3) Read-only operations inside allowed root succeed
  const readRes = await provider.callTool('filesystem/read_file', { path: join(allowedRoot, 'contract.txt') });
  const listRes = await provider.callTool('filesystem/list_directory', { path: allowedRoot });
  const searchRes = await provider.callTool('filesystem/search_files', { path: allowedRoot, pattern: 'memo' });
  const infoRes = await provider.callTool('filesystem/get_file_info', { path: join(allowedRoot, 'contract.txt') });
  const treeRes = await provider.callTool('filesystem/directory_tree', { path: allowedRoot });
  check('std/filesystem-readonly-ops', '工作区内 read_file/list_directory/search_files/get_file_info/directory_tree 全部正常返回',
    String(readRes?.content?.[0]?.text ?? '').includes('全面履行')
      && String(listRes?.content?.[0]?.text ?? '').includes('contract.txt')
      && String(searchRes?.content?.[0]?.text ?? '').includes('memo.txt')
      && String(infoRes?.content?.[0]?.text ?? '').includes('"isFile":true')
      && String(treeRes?.content?.[0]?.text ?? '').includes('sub'),
    '5/5 read ops ok');

  // 4) Path traversal, sibling prefix, and symlink escape MUST be rejected!
  const escapeAttempts = [
    join(allowedRoot, '..', 'outside.txt'),
    join(siblingRoot, 'sibling.txt'),
    join(allowedRoot, 'escape-link.txt'),
  ];
  const escapeResults = [];
  for (const p of escapeAttempts) {
    try {
      const r = await provider.callTool('filesystem/read_file', { path: p });
      const txt = JSON.stringify(r);
      escapeResults.push({ path: p, blocked: r?.isError === true || txt.includes('access_denied'), leaked: txt.includes('SECRET-SENTINEL') });
    } catch (err) {
      escapeResults.push({ path: p, blocked: true, leaked: String(err).includes('SECRET-SENTINEL') });
    }
  }
  check('std/filesystem-escape-blocked', '路径穿越(..)、兄弟前缀目录与符号链接逃逸全部被拒绝且零内容泄露',
    escapeResults.every((r) => r.blocked && !r.leaked),
    JSON.stringify(escapeResults));

  // 5) PluginMarketplaceView.tsx has ZERO 'npx' literal (guardrail)
  const marketplaceSrc = readFileSync(join(REPO_ROOT, 'shell-source/src/renderer/src/components/PluginMarketplaceView.tsx'), 'utf8');
  const stdCatalogSrc = readFileSync(join(REPO_ROOT, 'shell-source/src/renderer/src/lib/standard-mcp-catalog.ts'), 'utf8');
  check('std/no-npx-in-marketplace', 'PluginMarketplaceView.tsx 零 npx 字面量；github/context7/playwright 预设位于 standard-mcp-catalog.ts',
    !/['"]npx['"]/.test(marketplaceSrc)
      && stdCatalogSrc.includes('@modelcontextprotocol/server-github')
      && stdCatalogSrc.includes('@upstash/context7-mcp@latest')
      && stdCatalogSrc.includes('@playwright/mcp@latest'),
    'clean separation verified');
} finally {
  await provider.close();
}

process.exit(finish('probe-mcp-standard-batch'));

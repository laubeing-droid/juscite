#!/usr/bin/env node
/** Native settings IPC with synthetic Electron HTTP cache and audit transport.
 * No production session/cache is touched; real M19 integration is checked by probe-175-native-owner.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, REPO_ROOT as repo } from './rig.mjs';
const root = mkdtempSync(join(tmpdir(), 'juscite-145-native-'));
const require = createRequire(join(repo, 'shell-source/package.json')), { buildSync } = require('esbuild');
const { check, finish } = makeChecks(), handlers = new Map(), audit = [];
const originalLoad = Module._load;
let SettingsStore, McpConfigurationOwner, registerIpc;
try {
  for (const name of ['settings', 'mcp-configuration', 'ipc']) buildSync({ entryPoints: [join(repo, 'shell-source/src/main', name + '.ts')],
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(root, name + '.cjs'), logLevel: 'error' });
  Module._load = function (name, parent, main) { return name === 'electron' ? {
    app: { getPath: () => root }, ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    safeStorage: { isEncryptionAvailable: () => false },
  } : originalLoad.call(this, name, parent, main); };
  ({ SettingsStore } = require(join(root, 'settings.cjs')));
  ({ McpConfigurationOwner } = require(join(root, 'mcp-configuration.cjs')));
  ({ registerIpc } = require(join(root, 'ipc.cjs')));
} finally { Module._load = originalLoad; }
try {
  const settings = new SettingsStore(root, () => {}); settings.prepareSecrets();
  const mcp = new McpConfigurationOwner(join(root, 'mcp.json'));
  let login = false, elevated = false, auditAvailable = true, bytes = 2048, clears = 0;
  const runtime = { protectionConfigured: () => true,
    checkAccess: async step => ({ ok: login && (!step || elevated), error: login ? 'access_step_up_required' : 'access_login_required' }),
    request: async (path, method, body) => {
      if (!auditAvailable) throw new Error('synthetic unavailable');
      audit.push({ path, method, value: JSON.parse(body) }); return { ok: true, status: 200, body: '{}' };
    } };
  registerIpc({ settings, mcpConfiguration: mcp, runtime, logs: { append() {} },
    httpCache: { getCacheSize: async () => bytes, clearCache: async () => { clears++; bytes = 0; } },
    noticesPath: join(repo, 'packaging/THIRD-PARTY-NOTICES.md'), getMainWindow: () => null, broadcast() {} });
  const invoke = (name, value) => handlers.get(name)({}, value);
  const notices = await invoke('app:bundled-notices', { path: join(root, 'forged') });
  check('fixed-bundled-notices', 'public notices use the native fixed source and full bundled text', notices.text === readFileSync(join(repo, 'packaging/THIRD-PARTY-NOTICES.md'), 'utf8') && notices.source === 'bundled-third-party-notices');
  await assert.rejects(invoke('app:cache:clear'), /access_login_required/);
  check('cache-login', 'logged-out cache clearing never invokes Electron', clears === 0);
  login = true;
  const before = await invoke('app:cache:state');
  check('cache-state', 'the native session reports real byte counts and a closed scope', before.bytes === 2048 && before.scope === 'electron-http-cache' && !before.lastClearedAt);
  const cleared = await invoke('app:cache:clear');
  check('cache-clear', 'only clearCache runs and returns before/after counts plus the clear time', clears === 1 && cleared.bytesBefore === 2048 && cleared.bytesAfter === 0 && Boolean(cleared.clearedAt) && cleared.audit.recorded);
  check('cache-reopen-state', 'subsequent native reads expose the last clear time', (await invoke('app:cache:state')).lastClearedAt === cleared.clearedAt);
  check('same-ledger-cache', 'cache operations append fixed metadata through the existing M19 API', audit[0].path === '/v1/juscite.audit.ledger/entries' && audit[0].method === 'POST' && audit[0].value.kind === 'shell.http-cache.cleared');
  await assert.rejects(invoke('app:audit-action', 'credential-reveal'), /access_step_up_required/);
  check('reveal-step-up', 'ordinary login cannot request credential disclosure', audit.length === 1);
  elevated = true;
  await assert.rejects(invoke('app:audit-action', { action: 'credential-reveal', key: 'synthetic-private-key' }), /sensitive_action_invalid/);
  check('closed-reveal-input', 'audit input accepts only the closed action literal', audit.length === 1);
  check('reveal-recorded', 'verified disclosure records an intent event', (await invoke('app:audit-action', 'credential-reveal')).recorded && audit.at(-1).value.kind === 'shell.credential-reveal.requested');
  const saved = await invoke('settings:set', { theme: 'dark', nativeAudit: { recorded: true, code: 'forged' } });
  check('settings-audit', 'actual owner saves settings and returns the real audit receipt', saved.theme === 'dark' && saved.nativeAudit.recorded && audit.at(-1).value.kind === 'shell.settings.changed');
  check('projection-not-persisted', 'a renderer cannot persist a forged audit receipt', !('nativeAudit' in settings.get()));
  await invoke('deepseek:config:write', JSON.stringify({ enabled: false, servers: { synthetic: { transport: 'streamable-http', url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer synthetic-private-key' } } } }));
  check('mcp-audit-no-secret', 'MCP saves record only fixed metadata and preserve the actual private credential in its owner', audit.at(-1).value.kind === 'shell.mcp-configuration.changed' && !JSON.stringify(audit).includes('synthetic-private-key') && mcp.get(true).content.includes('synthetic-private-key'));
  auditAvailable = false; bytes = 42;
  const partial = await invoke('app:cache:clear');
  check('cache-explicit-partial', 'completed clearing reports audit unavailability separately', partial.bytesBefore === 42 && partial.bytesAfter === 0 && !partial.audit.recorded && partial.audit.code === 'native_audit_unavailable');
  const offline = await invoke('settings:set', { theme: 'light' });
  check('offline-settings-repair', 'offline configuration repair persists with an explicit failed audit receipt', settings.get().theme === 'light' && !offline.nativeAudit.recorded && offline.nativeAudit.code === 'native_audit_unavailable');
  check('offline-reveal-receipt', 'failed disclosure auditing remains visible to the calling UI', (await invoke('app:audit-action', 'credential-reveal')).recorded === false);
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
process.exitCode = finish('PROBE-145-NATIVE-CONTROLS');

#!/usr/bin/env node
/**
 * Prefill the DEV shell profile from an installed (packaged) profile.
 *
 * WHY: the dev shell keeps its own userData (`%APPDATA%/juscite-shell`), so the
 * first-run gate ("先选择 ChatGPT 账号或 API Key") is unsolved even when the
 * packaged app on the same machine is already configured. This copies that
 * configuration across so the dev shell's composer can be exercised.
 *
 * SAFETY (owner ruling 2026-11-18):
 *   - reads the installed settings file, writes ONLY the dev profile's file
 *   - NEVER prints, logs, or writes a secret into this repo
 *   - diagnostics report lengths/flags only
 *
 * USAGE:
 *   node scripts/prefill-dev-settings.mjs [--from <settings.json>] [--dry-run]
 * Default --from: %APPDATA%/Juscite/juscite-settings.json
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';

function userDataDir(appName) {
  if (platform() === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), appName);
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Application Support', appName);
  return join(homedir(), '.config', appName);
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fromIndex = args.indexOf('--from');
const sourcePath =
  fromIndex >= 0 ? resolve(args[fromIndex + 1]) : join(userDataDir('Juscite'), 'juscite-settings.json');
const targetPath = join(userDataDir('juscite-shell'), 'juscite-settings.json');

if (!existsSync(sourcePath)) {
  console.error(`[prefill] source settings not found: ${sourcePath}`);
  console.error('[prefill] The packaged app writes this on first run with a configured provider.');
  console.error('[prefill] Nothing was written. Do NOT fabricate a provider key.');
  process.exit(2);
}

const source = JSON.parse(readFileSync(sourcePath, 'utf8'));
const runtime = source?.agents?.juscite ?? {};
const missing = ['apiKey', 'providerId', 'model'].filter((key) => !String(runtime[key] ?? '').trim());
if (missing.length > 0) {
  console.error(`[prefill] source settings is missing required fields: ${missing.join(', ')}`);
  process.exit(3);
}

// Align the row with how THIS shell runs the runtime: `--insecure` (no bearer).
const next = { ...source, agents: { ...source.agents, juscite: { ...runtime, insecure: true, runtimeToken: '' } } };

const report =
  `providerIdLen=${String(runtime.providerId).length} model=${runtime.model} ` +
  `apiKeyLen=${String(runtime.apiKey).length} baseUrlLen=${String(runtime.baseUrl).length} ` +
  `authMode=${runtime.authMode} clawChannels=${Array.isArray(source?.claw?.channels) ? source.claw.channels.length : 'absent'}`;

if (dryRun) {
  console.log(`[prefill] dry-run OK (${report}) -> would write ${targetPath}`);
  process.exit(0);
}

mkdirSync(dirname(targetPath), { recursive: true });
writeFileSync(targetPath, JSON.stringify(next, null, 2), 'utf8');
console.log(`[prefill] wrote ${targetPath}`);
console.log(`[prefill] ${report}`);
console.log('[prefill] secrets were copied verbatim and never printed.');
void copyFileSync;

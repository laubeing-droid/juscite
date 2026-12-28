/**
 * CLI argument parsing, environment/manifest resolution, crash recovery, and server config assembly for serve-entry.
 */
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerConfig } from '../server/http-server.js';
import type { EventBus } from '../server/events.js';
import type { Store } from '../store/db.js';
import type { PiModelSettings } from '../delegate/pi-delegate.js';
import { defaultPluginsManifestPath, loadPluginsManifest } from '../host/dsh/host.js';
import { readBundleManifest } from '../host/dsh/wire/manifest.js';
import { LCCC_MARKER } from '../modules/law-library.js';

export const DEFAULT_PORT = 8899;

export function isLoopbackBindHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower === '[::1]') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  return Boolean(m && [m[1], m[2], m[3]].every((p) => Number(p) <= 255 && !/^0\d/.test(p!)));
}

export function loadLocalEnv(): void {
  if (process.env.JUSCITE_SKIP_LOCAL_ENV === '1') return;
  const envPath = join(import.meta.dirname ?? '.', '..', '..', '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2];
  }
}

function packagedResourceSkillRoot(): string | undefined {
  const executableDir = dirname(process.execPath);
  const resources = basename(executableDir) === 'node-runtime' ? dirname(executableDir) : join(executableDir, 'resources');
  const candidate = join(resources, 'skills');
  return existsSync(candidate) ? candidate : undefined;
}

function devResourceSkillRoot(): string | undefined {
  let dir = import.meta.dirname ?? process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

export function resourceSkillRoots(): string[] {
  return [packagedResourceSkillRoot(), devResourceSkillRoot()].filter((root): root is string => Boolean(root));
}

export function parseCli() {
  const { values } = parseArgs({
    options: {
      host: { type: 'string', default: process.env.JUSCITE_HOST ?? '127.0.0.1' },
      port: { type: 'string', default: String(process.env.JUSCITE_PORT ?? DEFAULT_PORT) },
      'data-dir': { type: 'string', default: process.env.JUSCITE_DATA_DIR ?? join(homedir(), '.juscite', 'juscite') },
      'approval-policy': { type: 'string', default: process.env.JUSCITE_APPROVAL_POLICY ?? 'auto' },
      'sandbox-mode': { type: 'string', default: process.env.JUSCITE_SANDBOX_MODE ?? 'workspace-write' },
      'token-economy-mode': { type: 'string', default: process.env.JUSCITE_TOKEN_ECONOMY_MODE ?? 'false' },
      model: { type: 'string' },
      'base-url': { type: 'string' },
      'endpoint-format': { type: 'string' },
      insecure: { type: 'boolean', default: false },
    },
    strict: false,
  });
  return values;
}

function resolveLawMirrorRoot(dataDir: string): string | undefined {
  const envRoot = process.env.JUSCITE_LAW_MIRROR_ROOT?.trim();
  if (envRoot) return envRoot;
  const lawMirrorDir = join(dataDir, 'modules', 'law-mirror');
  const sumsPath = join(lawMirrorDir, 'SHA256SUMS');
  if (existsSync(join(lawMirrorDir, LCCC_MARKER)) && existsSync(sumsPath)) {
    try {
      const marker = JSON.parse(readFileSync(join(lawMirrorDir, LCCC_MARKER), 'utf8')) as { source_sha256sums_sha256?: string };
      const sumsSha = createHash('sha256').update(readFileSync(sumsPath)).digest('hex');
      if (typeof marker.source_sha256sums_sha256 === 'string' && sumsSha === marker.source_sha256sums_sha256) return lawMirrorDir;
    } catch { /* fall through to bundled subset */ }
  }
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    join(dirname(process.execPath), '..', 'law-data-subset'),
    join(here, '..', '..', '..', 'vendor', 'law-data-subset'),
    join(here, '..', '..', '..', 'packaging', 'laws-subset', 'law-data-subset'),
    join(here, '..', '..', 'law-data-subset'),
  ]) {
    if (existsSync(join(candidate, 'SHA256SUMS'))) return candidate;
  }
  return undefined;
}

export function resolveBootConfig(): { config: ServerConfig; host: string; port: number; dataDir: string; token: string } {
  loadLocalEnv();
  const cli = parseCli();
  for (const [flag, key] of [['model', 'JUSCITE_MODEL'], ['base-url', 'JUSCITE_BASE_URL'], ['endpoint-format', 'JUSCITE_ENDPOINT_FORMAT']] as const) {
    if (typeof cli[flag] === 'string') process.env[key] = cli[flag];
  }
  const port = Number(cli.port ?? DEFAULT_PORT);
  const host = String(cli.host ?? '127.0.0.1');
  const dataDir = String(cli['data-dir'] ?? join(homedir(), '.juscite', 'juscite'));
  const configuredToken = process.env.JUSCITE_RUNTIME_TOKEN ?? '';
  const insecure = cli.insecure === true;
  const token = insecure ? '' : (configuredToken || randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, ''));
  if (!insecure && !configuredToken) {
    process.stderr.write('[juscite runtime] JUSCITE_RUNTIME_TOKEN not set - an ephemeral per-boot Bearer token is enforced (pass --insecure explicitly to disable auth)\n');
  }
  const loopbackBind = isLoopbackBindHost(host);
  if (insecure && !loopbackBind) { process.stderr.write('[juscite runtime] insecure_requires_loopback: --insecure is only allowed on a loopback bind (127.0.0.0/8/[::1]/localhost)\n'); process.exit(1); }
  if (!loopbackBind && token.length < 32) { process.stderr.write('[juscite runtime] token_too_short: a non-loopback bind requires a non-empty token of at least 32 characters\n'); process.exit(1); }
  mkdirSync(dataDir, { recursive: true });
  const config: ServerConfig = {
    host, port, dataDir, approvalPolicy: String(cli['approval-policy']), sandboxMode: String(cli['sandbox-mode']),
    tokenEconomyMode: String(cli['token-economy-mode']) === 'true', insecure, token, startedAt: new Date(),
  };
  const lawMirrorRoot = resolveLawMirrorRoot(dataDir);
  if (lawMirrorRoot) config.lawMirrorRoot = lawMirrorRoot;
  for (const [envKey, cfgKey] of [
    ['JUSCITE_LAW_OPS_BASE', 'lawOpsBase'], ['JUSCITE_LCCC_RELEASE_BASE', 'lawLcccReleaseBase'],
    ['JUSCITE_ANONYMIZER_ROOT', 'anonymizerRoot'], ['JUSCITE_JC_ROOT', 'jcRoot'], ['JUSCITE_PYTHON_LAUNCHER', 'pythonLauncher'],
  ] as const) {
    const val = process.env[envKey]?.trim();
    if (val) config[cfgKey] = val;
  }
  return { config, host, port, dataDir, token };
}

export function resolvePluginsEnvironment(dataDir: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const bundled = [
    join(here, '..', '..', 'plugins', 'dsh-engine', 'plugins.json'),
    join(here, '..', '..', '..', 'plugins', 'dsh-engine', 'plugins.json'),
  ].find((c) => existsSync(c));
  const manifestPath = process.env.JUSCITE_PLUGINS_MANIFEST?.trim()
    || (existsSync(defaultPluginsManifestPath(dataDir)) ? defaultPluginsManifestPath(dataDir) : bundled || defaultPluginsManifestPath(dataDir));
  process.env.JUSCITE_PLUGINS_MANIFEST = manifestPath;
  delete process.env.JUSCITE_ANONYMIZER_OWNER;
  try {
    const owners: Array<Record<string, string>> = [];
    for (const entry of loadPluginsManifest(manifestPath).plugins) {
      if (entry.disabled) continue;
      let packageName: string;
      try { packageName = readBundleManifest(resolve(dirname(manifestPath), entry.source)).manifest.name; }
      catch { process.stderr.write('[juscite runtime] local document review: one source has no valid bundle metadata\n'); continue; }
      if (packageName !== '@legal-cn-anonymizer/dsh-bundle') continue;
      const row = entry.config ?? {};
      const root = row.anonymizerRoot ?? process.env.JUSCITE_ANONYMIZER_ROOT;
      const vault = row.vaultDir ?? process.env.JUSCITE_ANONYMIZER_VAULT ?? join(homedir(), '.legal-cn-anonymizer', 'dsh-vault');
      if (typeof root !== 'string' || !isAbsolute(root) || typeof vault !== 'string' || !isAbsolute(vault)) continue;
      owners.push({ anonymizerRoot: root, vaultDir: vault, ...(typeof row.nodeExecutable === 'string' ? { nodeExecutable: row.nodeExecutable } : {}) });
    }
    if (owners.length === 1) process.env.JUSCITE_ANONYMIZER_OWNER = JSON.stringify(owners[0]);
    else if (owners.length > 1) process.stderr.write('[juscite runtime] local document review: ambiguous installed owner; not configured\n');
  } catch {
    process.stderr.write('[juscite runtime] local document review: manifest metadata unavailable; not configured\n');
  }
  process.env.JUSCITE_DATA_DIR = dataDir;
  if (!process.env.JUSCITE_SKILL_ROOTS?.trim()) {
    const skillRoots = resourceSkillRoots();
    if (skillRoots.length > 0) process.env.JUSCITE_SKILL_ROOTS = skillRoots.join(delimiter);
  }
  return manifestPath;
}

export function recoverInterruptedTurns(store: Store, bus: EventBus): void {
  let recovered = 0;
  for (const t of store.listRunningTurns()) {
    store.updateTurn(t.id, { status: 'aborted', error: 'interrupt:disposed' });
    for (const item of store.listItemsOfTurn(t.id)) {
      if (item.kind === 'approval' && item.status === 'pending') {
        store.updateItem(item.id, { status: 'cancelled', finishedAt: new Date().toISOString() });
      }
    }
    bus.emit(t.thread_id, 'turn_aborted', { status: 'aborted', reason: 'disposed' }, { turnId: t.id });
    recovered += 1;
  }
  if (recovered > 0) process.stderr.write(`[juscite runtime] recovered ${recovered} interrupted turn(s)\n`);
}

export function readRuntimeVersion(): string | undefined {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : undefined;
  } catch { return undefined; }
}

export function buildKnowledgeLlmRowConfig(piSettings: PiModelSettings | undefined) {
  return (source: string): Record<string, unknown> | undefined => {
    const base = source.replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? '';
    if (base !== 'knowledge') return undefined;
    if (!piSettings) {
      process.stderr.write('[juscite runtime] knowledge llm: not configured - knowledge base stays read-only with its existing capability (named)\n');
      return undefined;
    }
    if (piSettings.endpointFormat === 'responses') {
      process.stderr.write("[juscite runtime] knowledge llm: endpoint protocol 'responses' is not supported by the knowledge summarizer (named unsupported; knowledge base stays read-only)\n");
      return undefined;
    }
    return {
      llm: {
        baseUrl: piSettings.baseUrl, apiKey: piSettings.apiKey, model: piSettings.model,
        protocol: piSettings.endpointFormat === 'messages' ? 'anthropic' : 'openai',
      },
    };
  };
}

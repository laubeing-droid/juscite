/**
 * Post-build step: make the compiled preload SELF-CONTAINED.
 *
 * WHY THIS EXISTS (defect CD-1, 2026-11-17):
 *   Electron >= 20 runs the renderer sandboxed by default (contextIsolation on,
 *   nodeIntegration off). A sandboxed preload may only `require` a tiny
 *   allowlist of modules (`electron`, `events`, `timers`, `url`) — a RELATIVE
 *   `require("../shared/channels.js")` throws, the preload dies silently, and
 *   `window.dsGui` is never exposed. The renderer then shows "应用桥不可用"
 *   and the composer stays disabled, while the rest of the UI renders fine.
 *
 * FIX: keep ONE source of truth (`src/shared/channels.ts`) and inline the two
 * channel arrays into the compiled preload here, replacing the relative require
 * with an equivalent local shim. The sandbox stays ON; no contract channel is
 * added; no source duplication is introduced.
 *
 * FAIL-LOUD: if the expected require line is missing, or any relative require
 * survives, this script exits non-zero. A silent no-op here would ship a dead
 * bridge again.
 *
 * USAGE: node scripts/build-preload.mjs   (run after tsc; wired into `npm run build`)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const compiledChannels = join(projectRoot, 'out', 'shared', 'channels.js');
const compiledPreload = join(projectRoot, 'out', 'preload', 'index.js');

const require = createRequire(import.meta.url);
const { INVOKE_CHANNELS, EVENT_CHANNELS } = require(compiledChannels);

if (!Array.isArray(INVOKE_CHANNELS) || !Array.isArray(EVENT_CHANNELS)) {
  console.error('[build-preload] FATAL: compiled channels.js did not export both arrays');
  process.exit(1);
}

const RELATIVE_REQUIRE = 'const channels_js_1 = require("../shared/channels.js");';

/** Local shim exposing exactly the members the preload calls. */
function buildShim() {
  return [
    '// --- inlined by scripts/build-preload.mjs (sandbox-safe; no relative require) ---',
    'const channels_js_1 = (() => {',
    `  const INVOKE_CHANNELS = ${JSON.stringify(INVOKE_CHANNELS, null, 2)};`,
    `  const EVENT_CHANNELS = ${JSON.stringify(EVENT_CHANNELS, null, 2)};`,
    '  const invokeSet = new Set(INVOKE_CHANNELS);',
    '  return {',
    '    INVOKE_CHANNELS,',
    '    EVENT_CHANNELS,',
    '    isInvokeChannel: (channel) => invokeSet.has(channel),',
    '    isEventChannel: (channel) => EVENT_CHANNELS.includes(channel),',
    '    CHANNEL_COUNTS: { invoke: INVOKE_CHANNELS.length, event: EVENT_CHANNELS.length }',
    '  };',
    '})();'
  ].join('\n');
}

let source = readFileSync(compiledPreload, 'utf8');

if (!source.includes(RELATIVE_REQUIRE)) {
  console.error('[build-preload] FATAL: expected relative require line not found in out/preload/index.js.');
  console.error('[build-preload]   expected: ' + RELATIVE_REQUIRE);
  console.error('[build-preload]   The preload source or the compiler output changed; update this script.');
  process.exit(1);
}

source = source.replace(RELATIVE_REQUIRE, buildShim());

// Guard: nothing but `electron` may be required by a sandboxed preload.
const requires = [...source.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
const illegal = requires.filter((spec) => spec !== 'electron');
if (illegal.length > 0) {
  console.error(`[build-preload] FATAL: preload still requires non-allowlisted module(s): ${illegal.join(', ')}`);
  process.exit(1);
}

writeFileSync(compiledPreload, source, 'utf8');

console.log(
  `[build-preload] inlined ${INVOKE_CHANNELS.length} invoke + ${EVENT_CHANNELS.length} event channels; ` +
    `remaining requires: [${requires.join(', ')}]`
);

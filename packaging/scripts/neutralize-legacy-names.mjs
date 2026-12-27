// Legacy-name neutralization over the extracted asar tree (playbook §4.2).
// Ordered, literal, case-sensitive replacements; every rule logs its count.
// Runtime package-name references (@tencent-weixin/openclaw-weixin inside
// resolvePackagePath calls and the matching dependency entry) are intentionally
// NOT rewritten: they name a real vendored npm package on disk.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'asar-src');

// [file, [[before, after, note], ...] ] — longest-first within each file.
const PLAN = [
  [
    'out/main/index.cjs',
    [
      ['rebuild with @tencent-weixin/openclaw-weixin bundled.', 'rebuild with the WeChat channel package bundled.', 'user-facing error copy drops vendored pkg name'],
      ['legacyOpenClawGatewayUrl', 'legacyWeixinGatewayUrl', 'internal var, def+uses renamed together'],
      ['openClawGatewayUrl', 'weixinGatewayUrl', 'settings field: zod schema + reads renamed together'],
      ['"已连接过此 OpenClaw"', '"已连接过此微信通道"', 'user-visible message neutralized'],
      ['"JUSCITE_OPENCLAW_GATEWAY_URL"', '"JUSCITE_WEIXIN_GATEWAY_URL"', 'legacy env fallback key renamed'],
      ['"OPENCLAW_GATEWAY_URL"', '"WEIXIN_GATEWAY_URL"', 'legacy env fallback key renamed'],
      ['"openclaw-weixin"', '"juscite-weixin"', 'channel/plugin id (0.1.0 state not migrated by decision)'],
      ['legacyOpenClawConfigPath', 'legacyWeixinConfigPath', 'internal fn, def+call renamed together'],
      ['"openclaw.json"', '"weixin-legacy.json"', 'legacy state filename (data not migrated by decision)'],
    ],
  ],
  [
    'out/renderer/assets/Workbench-D3nPo2ps.js',
    [
      ['/OpenClaw Gateway/i', '/Weixin Gateway/i', 'renderer error-classification regex synced to neutral copy'],
      ['JUSCITE_OPENCLAW_GATEWAY_URL', 'JUSCITE_WEIXIN_GATEWAY_URL', 'renderer regex synced with main env rename'],
      ['openClaw', 'openIm', 'store action renamed with def (AppShell) and all consumers'],
    ],
  ],
  [
    'out/renderer/assets/AppShell-CPumORKe.js',
    [
      ['openClaw', 'openIm', 'store action definition renamed; consumers in sync'],
    ],
  ],
  [
    'out/renderer/assets/SettingsView-DnppAe1o.js',
    [
      ['openClaw', 'openIm', 'store action consumer renamed'],
    ],
  ],
  [
    'out/renderer/assets/settings-model-list-picker-BLbxlgjy.js',
    [
      ['legacyOpenClawGatewayUrl', 'legacyWeixinGatewayUrl', 'renderer config parse copy kept in sync with main'],
      ['openClawGatewayUrl', 'weixinGatewayUrl', 'settings field read kept in sync with main'],
    ],
  ],
];

const lines = [];
let total = 0;
for (const [rel, rules] of PLAN) {
  const file = join(root, rel);
  let data = readFileSync(file, 'utf8');
  for (const [before, after, note] of rules) {
    const n = data.split(before).length - 1;
    if (n === 0) throw new Error(`ZERO MATCH: ${rel} :: ${before}`);
    data = data.split(before).join(after);
    total += n;
    lines.push(`${rel}\t${n}\t${before}\t->\t${after}\t(${note})`);
  }
  writeFileSync(file, data, 'utf8');
  lines.push(`${rel}\tWRITTEN`);
}

// dev-hot-entry.cjs: drop the hardcoded external hot-update default (legacy
// personal path); env override mechanism kept, default now falls back to asar.
{
  const rel = 'dev-hot-entry.cjs';
  const file = join(root, rel);
  let data = readFileSync(file, 'utf8');
  // Any hardcoded single-quoted fallback matches; the legacy personal path is
  // never spelled here — packaging scripts are themselves under the tier2
  // brand audit, so this file must not carry the old machine path either.
  const hotRe = /process\.env\.JUSCITE_HOT_OUT \|\| '[^'\r\n]+'/g;
  const matches = data.match(hotRe) || [];
  const n = matches.length;
  if (n !== 1) throw new Error(`HOT-ENTRY MATCH != 1: ${n}`);
  data = data.replace(hotRe, "process.env.JUSCITE_HOT_OUT || ''");
  const b2 = "const externalMain = path.join(EXTERNAL_OUT, 'main', 'index.cjs')";
  const a2 = "const externalMain = EXTERNAL_OUT ? path.join(EXTERNAL_OUT, 'main', 'index.cjs') : ''";
  const n2 = data.split(b2).length - 1;
  if (n2 !== 1) throw new Error(`HOT-ENTRY L2 MATCH != 1: ${n2}`);
  data = data.split(b2).join(a2);
  const b3 = 'if (fs.existsSync(externalMain)) {';
  const a3 = "if (externalMain && fs.existsSync(externalMain)) {";
  const n3 = data.split(b3).length - 1;
  if (n3 !== 1) throw new Error(`HOT-ENTRY L3 MATCH != 1: ${n3}`);
  data = data.split(b3).join(a3);
  writeFileSync(file, data, 'utf8');
  total += n;
  lines.push(`${rel}\t${n}\tdev-hot-entry external default neutralized (env override kept)`);
}

// package.json: drop dangling shim dependency (vendor/openclaw-shim absent).
{
  const rel = 'package.json';
  const file = join(root, rel);
  let data = readFileSync(file, 'utf8');
  const before = '    "openclaw": "file:vendor/openclaw-shim",\n';
  const n = data.split(before).length - 1;
  if (n !== 1) throw new Error(`PKG MATCH != 1: ${n}`);
  data = data.split(before).join('');
  writeFileSync(file, data, 'utf8');
  total += n;
  lines.push(`${rel}\t${n}\tdangling dependency entry removed (openclaw-shim does not exist)`);
}

console.log(lines.join('\n'));
console.log(`TOTAL_REPLACEMENTS=${total}`);

#!/usr/bin/env node
/**
 * Import boundary gate (SPEC §10): `@opencode-ai/*` may only be imported
 * inside src/delegate/ - the rest of the runtime stays kernel-agnostic.
 * Exit 0 = clean, exit 1 = violation (with the offending file:line).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'src');
const violations = [];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

for (const file of walk(root)) {
  const rel = relative(root, file).replace(/\\/g, '/');
  // delegate/ is the only sanctioned seam for kernel imports
  if (rel.startsWith('delegate/')) continue;
  const src = readFileSync(file, 'utf8');
  src.split(/\r?\n/).forEach((line, i) => {
    if (/@opencode-ai/.test(line)) violations.push(`${rel}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}

if (violations.length > 0) {
  console.error('IMPORT BOUNDARY VIOLATIONS (@opencode-ai outside src/delegate/):');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('PASS: import boundary clean (no @opencode-ai outside src/delegate/)');

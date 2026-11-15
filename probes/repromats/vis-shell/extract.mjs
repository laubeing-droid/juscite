// one-off: extract AppShell bundle from packaged asar for UI marker study
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKSPACE_ROOT = fileURLToPath(new URL('../../../..', import.meta.url)); // vis-shell -> repromats -> probes -> repo -> workspace
const require = createRequire(join(WORKSPACE_ROOT, '.tools', 'package.json'));
const asar = require('@electron/asar');

const arc = process.argv[2];
const name = process.argv[3]; // file name inside asar, forward slashes
const out = process.argv[4];
// find the entry by walking the filesystem index (avoids path-style pitfalls)
const listing = asar.listPackage(arc, { isPack: false });
const hit = listing.find((p) => p.replaceAll('\\', '/').endsWith(name));
if (!hit) throw new Error(`not found: ${name}`);
const entry = hit.startsWith('\\') || hit.startsWith('/') ? hit.slice(1) : hit; // keep native separators
const buf = asar.extractFile(arc, entry);
writeFileSync(out, buf);
console.log(`extracted ${buf.length} bytes -> ${out} (entry ${hit})`);

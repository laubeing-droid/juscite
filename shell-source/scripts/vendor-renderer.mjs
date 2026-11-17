/**
 * Vendor the built renderer assets into this project.
 *
 * WHY THIS EXISTS: B0-R rebuilds the shell as a compilable project, but the
 * renderer (594 assets, one ~736 KiB minified bundle) cannot be decompiled into
 * faithful source mechanically. Re-authoring it is the *separate* B0-R1b effort.
 * For B0-R1a the shell must still render EXACTLY what 0.2.0 renders, so the
 * built artifacts are vendored as a hash-pinned, read-only input.
 *
 * GUARANTEES:
 *   - reads ONLY from the assembly/artifact tree; never writes there
 *   - writes ONLY into <shell-source>/renderer-vendored/ (gitignored)
 *   - records a SHA-256 manifest so a mixed-version renderer cannot slip in
 *   - refuses to run if the destination contains a different manifest
 *
 * USAGE:
 *   node scripts/vendor-renderer.mjs [--from <dir>] [--force]
 * Default --from: ../packaging/out/asar-src/out/renderer
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '..');
const destRoot = join(projectRoot, 'renderer-vendored');

function parseArgs(argv) {
  const args = { from: resolve(projectRoot, '..', 'packaging', 'out', 'asar-src', 'out', 'renderer'), force: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--from') args.from = resolve(argv[++i]);
    else if (argv[i] === '--force') args.force = true;
  }
  return args;
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push({ full, rel: relative(base, full).replace(/\\/g, '/') });
  }
  return out;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const args = parseArgs(process.argv.slice(2));
if (!existsSync(args.from)) {
  console.error(`[vendor-renderer] source renderer not found: ${args.from}`);
  process.exit(1);
}

const sourceFiles = walk(args.from);
const manifestPath = join(destRoot, 'VENDOR-MANIFEST.json');

if (existsSync(manifestPath) && !args.force) {
  const existing = JSON.parse(readFileSync(manifestPath, 'utf8'));
  console.error(
    `[vendor-renderer] ${destRoot} already holds a vendored renderer ` +
      `(${existing.files.length} files, vendoredAt ${existing.vendoredAt}). Pass --force to replace.`
  );
  process.exit(2);
}

const entries = [];
for (const file of sourceFiles) {
  const target = join(destRoot, file.rel);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(file.full, target);
  entries.push({ path: file.rel, bytes: statSync(target).size, sha256: sha256(target) });
}

const rolling = createHash('sha256')
  .update(entries.map((e) => `${e.sha256}  ${e.path}`).join('\n'))
  .digest('hex');

writeFileSync(
  manifestPath,
  JSON.stringify(
    {
      vendoredAt: new Date().toISOString(),
      sourceDir: args.from,
      fileCount: entries.length,
      totalBytes: entries.reduce((sum, e) => sum + e.bytes, 0),
      rollingSha256: rolling,
      files: entries
    },
    null,
    2
  ),
  'utf8'
);

console.log(
  `[vendor-renderer] vendored ${entries.length} files (${(entries.reduce((s, e) => s + e.bytes, 0) / 1048576).toFixed(1)} MiB)`
);
console.log(`[vendor-renderer] rolling sha256 = ${rolling}`);
console.log(`[vendor-renderer] manifest = ${manifestPath}`);

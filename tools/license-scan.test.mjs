import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWED, evalLicense, scanAsar, scanNodeModules, scanSitePackages } from './license-scan.mjs';

test('Apache 2.0 is an exact name alias, not a new allowed license', () => {
  const acc = {};
  assert.equal(evalLicense('Apache License 2.0', acc), true);
  assert.deepEqual(acc.ids, ['Apache-2.0']);
  for (const name of ['Apache License 2.0', 'MIT-0', 'MPL-2.0', 'LGPL-2.1-only']) {
    assert.equal(ALLOWED.has(name), false);
  }
  for (const name of ['Apache License', 'Apache License 1.1', 'Apache License 2.0+',
    'Apache License 2.0 custom', 'MIT-0', 'MPL-2.0', 'LGPL-2.1-only', 'LicenseRef-MITNC-1.0', 'UNLICENSED']) {
    assert.equal(evalLicense(name), false, name);
  }
});

test('aliases preserve AND, OR, precedence and complete operands', () => {
  const acc = {};
  assert.equal(evalLicense('Apache License 2.0 AND LGPL-3.0-or-later', acc), false);
  assert.deepEqual(acc.ids, ['Apache-2.0', 'LGPL-3.0-or-later']);
  for (const expr of ['MIT AND Apache License 2.0', '(MPL-2.0 OR Apache License 2.0) AND Zlib',
    'Apache License 2.0 OR MIT AND GPL-3.0-only', '(MIT OR GPL-3.0-or-later)']) {
    assert.equal(evalLicense(expr), true, expr);
  }
  for (const expr of ['MIT AND (MPL-2.0 OR MIT-0)', '(MIT OR Apache License 2.0) AND GPL-3.0-only',
    'Apache License 2.0 AND (LGPL-2.1-only OR Unknown)', 'MIT OR', '(MIT OR BSD', 'MIT AND',
    'MIT GPL-3.0-only', 'MIT OR (', 'MIT)', 'MIT WITH Custom-exception', 'WITH Unknown']) {
    assert.equal(evalLicense(expr), false, expr);
  }
});

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'license-scan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Python classifier fallback does not accept an unknown, conflicting or body-only declaration', t => {
  const dir = scratch(t);
  const mit = 'Classifier: License :: OSI Approved :: MIT License';
  const cases = {
    approved: mit,
    copyleft: 'Classifier: License :: OSI Approved :: GNU General Public License (GPL)',
    mixed: mit + '\nClassifier: License :: Unclassified',
    body: '\n' + mit,
    explicit: 'License-Expression: MIT-0\nLicense: Apache License 2.0\n' + mit,
    folded: 'License: Apache License 2.0\r\n  AND MPL-2.0',
  };
  for (const [name, header] of Object.entries(cases)) {
    const folder = join(dir, name + '.dist-info');
    mkdirSync(folder);
    writeFileSync(join(folder, 'METADATA'), 'Name: ' + name + '\n' + header + '\n');
  }
  const scan = scanSitePackages(dir);
  assert.equal(scan.packages.length, Object.keys(cases).length);
  assert.deepEqual(scan.problems.map(p => p.name).sort(), ['body', 'copyleft', 'explicit', 'folded', 'mixed']);
});

test('private npm packages without a license stay flagged', t => {
  const dir = scratch(t);
  mkdirSync(join(dir, 'private-package'));
  writeFileSync(join(dir, 'private-package/package.json'), JSON.stringify({ name: 'private-package', private: true }));
  const scan = scanNodeModules(dir);
  assert.equal(scan.problems.length, 1);
  assert.match(scan.problems[0].issue, /license missing/);
});

test('real Office Python metadata keeps raw Apache name and flags MIT-0 and LGPL', () => {
  const site = fileURLToPath(new URL('../packaging/assets-src/office-runtime/python/Lib/site-packages/', import.meta.url));
  const scan = scanSitePackages(site);
  const packages = new Map(scan.packages.map(p => [p.name, p]));
  const ocr = packages.get('pytesseract');
  assert.equal(ocr.license, 'Apache License 2.0');
  assert.deepEqual(ocr.ids, ['Apache-2.0']);
  assert.match(readFileSync(join(site, 'pytesseract-' + ocr.version + '.dist-info', 'LICENSE'), 'utf8'),
    /Apache License\s+Version 2\.0, January 2004/);
  for (const name of ['pytesseract', 'reportlab', 'pypdfium2', 'Jinja2', 'pdfplumber']) {
    assert.equal(packages.get(name)?.ok, true, name);
  }
  for (const [name, license] of [['cffi', 'MIT-0'], ['docxtpl', 'LGPL-2.1-only']]) {
    assert.equal(packages.get(name)?.license, license);
    assert.equal(packages.get(name)?.ok, false);
    assert.ok(scan.problems.some(p => p.name === name && p.issue.includes(license)));
  }
});

test('ASAR scanner checks both shell and unpacked dependencies even at the archive root', t => {
  const asar = join(scratch(t), 'test.asar');
  const shell = Buffer.from(JSON.stringify({ name: 'shell', license: 'MPL-2.0' }));
  const disk = Buffer.from(JSON.stringify({ name: 'item', license: 'MIT' }));
  const modules = (name, entry) => ({ files: { node_modules: { files: { [name]: { files: { 'package.json': entry } } } } } });
  const header = Buffer.from(JSON.stringify({ files: {
    ...modules('shell', { offset: '0', size: shell.length }).files,
    juscite: modules('item', { unpacked: true, size: disk.length }),
  } }));
  const padding = Buffer.alloc((4 - header.length % 4) % 4);
  const prefix = Buffer.alloc(16);
  const size = header.length + padding.length;
  [4, size + 8, size + 4, header.length].forEach((n, i) => prefix.writeUInt32LE(n, i * 4));
  writeFileSync(asar, Buffer.concat([prefix, header, padding, shell]));
  const unpacked = join(asar + '.unpacked', 'juscite/node_modules/item');
  mkdirSync(unpacked, { recursive: true });
  writeFileSync(join(unpacked, 'package.json'), disk);
  const scan = scanAsar(asar);
  assert.deepEqual(scan.packages.map(p => p.name).sort(), ['item', 'shell']);
  assert.deepEqual(scan.problems.map(p => p.name), ['shell']);
});

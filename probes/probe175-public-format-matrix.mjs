#!/usr/bin/env node
/** Actual public stage, nine real synthetic formats, unsigned lifecycle only.
 * Never calls a decision/sign API, supplies a model, or disables NER.
 */
// @cat: 守卫
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url), repo = fileURLToPath(new URL('..', import.meta.url));
const formats = ['txt', 'docx', 'doc', 'xlsx', 'xls', 'pdf', 'png', 'jpg', 'jpeg'];
if (process.argv[2] !== '--worker') {
  const [stage, node, corpusManifest] = process.argv.slice(2);
  assert.ok([stage, node, corpusManifest].every(path => path && isAbsolute(path)),
    'usage: node probes/probe175-public-format-matrix.mjs <absolute-public-stage> <absolute-node26> <absolute-synthetic-corpus-manifest>');
  assert.ok(existsSync(join(stage, 'juscite-public-anonymizer-runtime.json')), 'supplied legal public stage receipt required');
  const out = join(repo, 'probes/out'); mkdirSync(out, { recursive: true });
  const root = mkdtempSync(join(out, 'p175-public-formats-'));
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  for (const [key, part] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'home/AppData/Roaming', LOCALAPPDATA: 'home/AppData/Local', PROGRAMDATA: 'program-data', TEMP: 'tmp', TMP: 'tmp', DSH_HOME: 'dsh', JUSCITE_DATA_DIR: 'data' })) {
    env[key] = join(root, part); mkdirSync(env[key], { recursive: true });
  }
  Object.assign(env, { JUSCITE_SKIP_LOCAL_ENV: '1', PYTHONDONTWRITEBYTECODE: '1' });
  console.log('ARTIFACTS=' + root);
  const child = spawn(node, [self, '--worker', root, stage, corpusManifest], { env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; process.stdout.write(chunk); });
  child.stderr.on('data', chunk => { stderr += chunk; process.stderr.write(chunk); });
  child.once('error', error => { throw error; });
  const exit = await new Promise(done => child.once('close', (code, signal) => done({ code, signal })));
  writeFileSync(join(root, 'worker.stdout.log'), stdout); writeFileSync(join(root, 'worker.stderr.log'), stderr);
  writeFileSync(join(root, 'worker-exit.json'), JSON.stringify({ pid: child.pid, ...exit }, null, 2));
  process.exitCode = exit.code ?? 1;
} else {
  const [root, stage, corpusPath] = process.argv.slice(3);
  assert.ok(Number(process.versions.node.split('.')[0]) >= 26 && !process.versions.electron, 'actual Node26 worker required');
  const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
  assert.ok(corpus.schema === 'production-multiformat-corpus-v1' && corpus.syntheticOnly === true, 'explicit synthetic source provenance required');
  const sourceDir = dirname(corpusPath), fixtureDir = join(root, 'inputs'); mkdirSync(fixtureDir);
  const jpeg = corpus.documents.filter(row => row.format === 'jpeg');
  assert.ok(jpeg.length >= 2, 'two different real JPEG inputs exercise .jpg and .jpeg');
  const fixtures = formats.map(format => {
    const source = format === 'jpg' ? jpeg[0] : format === 'jpeg' ? jpeg[1] : corpus.documents.find(row => row.format === format);
    assert.ok(source, 'missing synthetic source: ' + format);
    const file = resolve(sourceDir, source.path), local = relative(sourceDir, file);
    assert.ok(local && !isAbsolute(local) && !local.startsWith('..'), 'fixture stays in declared corpus');
    const bytes = readFileSync(file);
    assert.equal(bytes.length, source.byteLength); assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256);
    const input = join(fixtureDir, 'synthetic.' + format); copyFileSync(file, input);
    return { format, input, sourceId: source.id, sourcePath: file, sourceFormat: source.format, sourceHash: source.sha256, bytes: bytes.length };
  });
  assert.equal(new Set(fixtures.map(row => row.sourceId)).size, 9, 'nine distinct synthetic source files');
  writeFileSync(join(root, 'fixture-provenance.json'), JSON.stringify({ corpusPath, syntheticOnly: corpus.syntheticOnly, generatorSha256: corpus.generatorSha256, fixtures }, null, 2));
  const { createPrivacyService, PRIVACY_PREFIX } = await import('../plugins/dsh-engine/workspace/privacy.js');
  const { privacyEngineReadiness, createPrivacyRulesOwner } = await import('../plugins/dsh-engine/workspace/privacy-rules.js');
  const configuration = { anonymizerRoot: stage, vaultDir: join(root, 'vault'), rulesFile: join(root, 'explicit-rules.json'), nodeExecutable: process.execPath };
  const rules = createPrivacyRulesOwner(configuration);
  const service = createPrivacyService({ documentReview: configuration, requestOwner: () => async path => path.includes('airplane.gate') ? { enabled: true } : { configured: true, engine: 'local' } });
  const planned = ['public-stage-no-private-NER', ...formats.flatMap(format => ['start', 'actual-outcome', 'unsigned-denied', 'cancel', 'process-cleanup'].map(step => format + '/' + step)), 'owned-work-disposed'];
  const results = new Map(), matrix = []; let readiness, failure;
  const check = (id, ok, detail) => { results.set(id, { id, status: ok ? 'PASS' : 'FAIL', detail }); console.log((ok ? 'PASS ' : 'FAIL ') + id); assert.ok(ok, id); };
  const call = async (action, input) => {
    const response = await service.handle(new Request('http://127.0.0.1' + PRIVACY_PREFIX + action, { method: input === undefined ? 'GET' : 'POST', ...(input === undefined ? {} : { body: JSON.stringify(input) }) }));
    return { http: response.status, ...await response.json() };
  };
  const directChildren = () => {
    // Read only our live worker's direct children. Never seed a walk/kill with an old PID.
    if (process.platform !== 'win32') throw Error('this Windows public-stage receipt requires Win32 process metadata');
    const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding; @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${process.pid}' | Where-Object ProcessId -ne $PID | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate) | ConvertTo-Json -Compress`;
    const result = spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: process.env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 10000 });
    if (result.error) throw result.error; assert.equal(result.status, 0, result.stderr);
    const value = JSON.parse(result.stdout.trim() || '[]'); return Array.isArray(value) ? value : [value];
  };
  try {
    readiness = await privacyEngineReadiness(configuration);
    check('public-stage-no-private-NER', readiness.configured && readiness.modelOrigin === 'none' && readiness.reason === 'model_unavailable' && readiness.deliveryPrerequisitesAvailable === false, readiness);
    await rules.apply({ revision: 0, blacklist: { add: ['SYNTHETIC-PUBLIC-FORMAT-MATRIX-175'] } });
    for (const fixture of fixtures) {
      const format = fixture.format, input = { fileName: 'synthetic.' + format, contentBase64: readFileSync(fixture.input).toString('base64') };
      const row = { format, fixture, startedAt: new Date().toISOString(), observations: [], modelAvailability: readiness, formatParsing: 'UNVERIFIED', sanitization: 'NOT_RUN', humanSignature: 'NOT_RUN', restoration: 'NOT_RUN', processScope: 'observed direct children of this synthetic worker; no whole-machine scan or historical PID termination' };
      matrix.push(row);
      try {
        row.started = await call(format === 'txt' ? 'review-submit' : 'document-submit', input);
        check(format + '/start', row.started.http === 200 && typeof row.started.documentId === 'string' && row.started.deliveryAvailable === false, row.started);
        const id = row.started.documentId; row.childrenAfterStart = directChildren();
        const deadline = Date.now() + 45000;
        do {
          row.outcome = await call('document-status', { documentId: id });
          if (!row.observations.length || JSON.stringify(row.observations.at(-1).state) !== JSON.stringify(row.outcome)) row.observations.push({ at: new Date().toISOString(), state: row.outcome });
          if (['review_required', 'failed'].includes(row.outcome.status)) break;
          await new Promise(done => setTimeout(done, 100));
        } while (Date.now() < deadline);
        if (row.outcome.status === 'review_required') {
          const panel = await fetch(row.outcome.reviewUrl, { redirect: 'error', signal: AbortSignal.timeout(3000) });
          row.panelHttp = panel.status; await panel.arrayBuffer();
        }
        check(format + '/actual-outcome', row.outcome.http === 200 && (row.outcome.status === 'review_required' && row.panelHttp === 200 || row.outcome.status === 'failed' && typeof row.outcome.error === 'string'), row.outcome);
        row.interpretation = row.outcome.status === 'review_required' ? 'actual unsigned review is served; NER/delivery unavailable; this is not a successful de-identification claim' : 'actual named failure at reported P phase; no format-parsing success inferred from missing NER';
        row.collected = await call('document-collect', { documentId: id });
        check(format + '/unsigned-denied', row.collected.deliveryAvailable === false && !row.collected.downloadUrl && !row.collected.sanitizedText, row.collected);
        row.cancelled = await call('document-cancel', { documentId: id });
        check(format + '/cancel', row.cancelled.http === 200 && row.cancelled.status === 'cancelled' && row.cancelled.deliveryAvailable === false, row.cancelled);
        row.childrenAfterCancel = directChildren();
        let panelClosed = true;
        if (row.outcome.reviewUrl) {
          try { const response = await fetch(row.outcome.reviewUrl, { redirect: 'error', signal: AbortSignal.timeout(1500) }); await response.arrayBuffer(); panelClosed = false; }
          catch (error) { row.panelAfterCancelError = error.message; }
        }
        check(format + '/process-cleanup', row.childrenAfterCancel.length === 0 && panelClosed, { directChildren: row.childrenAfterCancel, panelClosed });
      } catch (error) { row.error = error.message; failure ||= error; console.error(format + ': ' + error.message); }
      finally {
        // A failed assertion must not leave a live job running beside the next format.
        // Cleanup is recorded separately and never overwrites the original check/failure.
        if (row.started?.documentId && row.cancelled?.status !== 'cancelled') {
          row.cleanupAfterError = await call('document-cancel', { documentId: row.started.documentId });
          assert.equal(row.cleanupAfterError.status, 'cancelled', 'cannot start the next format before owned cancellation settles');
        }
      }
      writeFileSync(join(root, 'matrix-progress.json'), JSON.stringify(matrix, null, 2));
    }
  } catch (error) { failure ||= error; console.error(error.stack); }
  finally {
    try {
      await service.close(); await rules.close();
      const residue = matrix.filter(row => row.started?.documentId && existsSync(join(configuration.vaultDir, 'gateway/juscite-document-review', row.started.documentId)));
      check('owned-work-disposed', residue.length === 0 && directChildren().length === 0, { remainingWork: residue.map(row => row.format) });
    } catch (error) { failure ||= error; console.error(error.stack); }
    const checks = planned.map(id => results.get(id) || { id, status: 'NOT_RUN' });
    writeFileSync(join(root, 'result.json'), JSON.stringify({ stage, node: process.execPath, nodeVersion: process.versions.node, fixtureManifest: corpusPath, actualStage: true,
      scope: 'P lifecycle safety of real binary submissions; M21 is an explicit fixture. No fake NER, signing, decision, model copy, parse/recognition accuracy or delivered binary certification.',
      readiness, formats: matrix, checks, planned: planned.length, error: failure?.message }, null, 2));
    const counts = status => checks.filter(row => row.status === status).length;
    console.log(`RESULT PASS=${counts('PASS')} FAIL=${counts('FAIL')} NOT_RUN=${counts('NOT_RUN')}/${planned.length}; actual format parsing/de-identification/human signature remain separately qualified`);
    process.exitCode = failure || counts('FAIL') || counts('NOT_RUN') ? 1 : 0;
  }
}

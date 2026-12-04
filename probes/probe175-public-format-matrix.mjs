#!/usr/bin/env node
/** Actual public stage, nine real synthetic formats, unsigned lifecycle only.
 * Optional local package uses its own models in place; never copies models,
 * calls a decision/sign API, reuses a signature, or disables NER.
 */
// @cat: 守卫
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url), repo = fileURLToPath(new URL('..', import.meta.url));
const formats = ['txt', 'docx', 'doc', 'xlsx', 'xls', 'pdf', 'png', 'jpg', 'jpeg'];
if (process.argv[2] !== '--worker') {
  const [stage, node, corpusManifest, ...extra] = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < extra.length; i += 2) {
    assert.ok(['--local-engine-root', '--observe-ms', '--only-format'].includes(extra[i]) && extra[i + 1] && options[extra[i]] === undefined, 'expected unique option/value pairs');
    options[extra[i]] = extra[i + 1];
  }
  const localEngineRoot = options['--local-engine-root'] || '', observeMs = Number(options['--observe-ms'] || 45000), onlyFormat = options['--only-format'] || '';
  assert.ok(!localEngineRoot || isAbsolute(localEngineRoot), '--local-engine-root requires an absolute existing local package');
  assert.ok(Number.isSafeInteger(observeMs) && observeMs > 0, '--observe-ms requires positive integer milliseconds');
  assert.ok(!onlyFormat || formats.includes(onlyFormat), '--only-format must name one declared extension');
  assert.ok([stage, node, corpusManifest].every(path => path && isAbsolute(path)),
    'usage: node probes/probe175-public-format-matrix.mjs <absolute-public-stage> <absolute-node26> <absolute-synthetic-corpus-manifest> [--local-engine-root <absolute-local-package>] [--observe-ms <milliseconds>] [--only-format <extension>]');
  assert.ok(existsSync(join(stage, 'juscite-public-anonymizer-runtime.json')), 'supplied legal public stage receipt required');
  const out = join(repo, 'probes/out'); mkdirSync(out, { recursive: true });
  const root = mkdtempSync(join(out, 'p175-public-formats-'));
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  for (const [key, part] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'home/AppData/Roaming', LOCALAPPDATA: 'home/AppData/Local', PROGRAMDATA: 'program-data', TEMP: 'tmp', TMP: 'tmp', DSH_HOME: 'dsh', JUSCITE_DATA_DIR: 'data' })) {
    env[key] = join(root, part); mkdirSync(env[key], { recursive: true });
  }
  Object.assign(env, { JUSCITE_SKIP_LOCAL_ENV: '1', PYTHONDONTWRITEBYTECODE: '1' });
  console.log('ARTIFACTS=' + root);
  const child = spawn(node, [self, '--worker', root, stage, corpusManifest, localEngineRoot, String(observeMs), onlyFormat], { env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; process.stdout.write(chunk); });
  child.stderr.on('data', chunk => { stderr += chunk; process.stderr.write(chunk); });
  child.once('error', error => { throw error; });
  const exit = await new Promise(done => child.once('close', (code, signal) => done({ code, signal })));
  writeFileSync(join(root, 'worker.stdout.log'), stdout); writeFileSync(join(root, 'worker.stderr.log'), stderr);
  writeFileSync(join(root, 'worker-exit.json'), JSON.stringify({ pid: child.pid, ...exit }, null, 2));
  process.exitCode = exit.code ?? 1;
} else {
  const [root, stage, corpusPath, localEngineRoot, observation, onlyFormat] = process.argv.slice(3), localMode = Boolean(localEngineRoot), observeMs = Number(observation);
  const selectedFormats = onlyFormat ? [onlyFormat] : formats;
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
  const configuration = { anonymizerRoot: stage, vaultDir: join(root, 'vault'), rulesFile: join(root, 'explicit-rules.json'), nodeExecutable: process.execPath };
  const nativeEvidence = {};
  if (localMode) {
    // Bundle only the two actual pure-fs native owners, never Electron/SDK substitutes.
    const require = createRequire(import.meta.url), esbuild = createRequire(join(repo, 'shell-source/package.json'))('esbuild'), output = join(root, 'native-owners.cjs');
    try { await esbuild.build({ stdin: { contents: `export {AnonymizerConfigurationOwner} from ${JSON.stringify(join(repo, 'shell-source/src/main/anonymizer-configuration.ts'))};export {PluginManifestOwner} from ${JSON.stringify(join(repo, 'shell-source/src/main/plugin-manifest.ts'))};`, resolveDir: repo, loader: 'ts' }, outfile: output, bundle: true, packages: 'external', platform: 'node', format: 'cjs', logLevel: 'silent' }); }
    finally { esbuild.stop(); }
    const { AnonymizerConfigurationOwner, PluginManifestOwner } = require(output);
    const bundledPath = join(root, 'native-bundled-plugins.json'), dataDir = join(root, 'native-data');
    writeFileSync(bundledPath, JSON.stringify({ version: 1, plugins: [{ source: join(repo, 'plugins/dsh-engine/workspace') }] }));
    const manifest = new PluginManifestOwner({ dataDir, bundledPath });
    const owner = new AnonymizerConfigurationOwner({ manifest, root: stage, nodeExecutable: process.execPath, dataDir, connectionsDir: join(root, 'connections'), compliance: { webRoot: join(repo, 'packaging/assets-src/vendor/data-compliance-review-codex/data-compliance-web'), pythonExecutable: join(repo, 'packaging/assets-src/office-runtime/python/python.exe') } });
    owner.ensure();
    const selected = owner.set({ engineRoot: localEngineRoot, vaultDir: configuration.vaultDir, rulesFile: configuration.rulesFile, policy: 'balanced' });
    Object.assign(configuration, selected.documentReview);
    Object.assign(nativeEvidence, { selected, reloaded: owner.get(), manifest: new PluginManifestOwner({ dataDir, bundledPath }).get(), manifestPath: manifest.path,
      nativeSources: ['anonymizer-configuration.ts', 'plugin-manifest.ts'], canonicalEngine: realpathSync(join(configuration.anonymizerRoot, 'packages/engine/dist')) });
    writeFileSync(join(root, 'native-connection.json'), JSON.stringify(nativeEvidence, null, 2));
  }
  const processRecords = new Map(), cp = createRequire(import.meta.url)('node:child_process'), originalSpawn = cp.spawn;
  if (localMode) {
    // Observe actual owned handles; return the unchanged real ChildProcess and arguments.
    cp.spawn = (executable, args, options) => {
      const child = originalSpawn(executable, args, options);
      if (args?.[1] === '--privacy-document-worker') {
        const input = JSON.parse(args[2]);
        if (input.vault === configuration.vaultDir) { const record = { pid: child.pid, executable, closed: false }; processRecords.set(input.id, record); child.once('close', (code, signal) => Object.assign(record, { closed: true, code, signal })); }
      }
      return child;
    };
    syncBuiltinESMExports();
  }
  const { createPrivacyService, PRIVACY_PREFIX } = await import('../plugins/dsh-engine/workspace/privacy.js');
  const { privacyEngineReadiness, createPrivacyRulesOwner } = await import('../plugins/dsh-engine/workspace/privacy-rules.js');
  const rules = createPrivacyRulesOwner(configuration);
  const service = createPrivacyService({ documentReview: configuration, requestOwner: () => async path => path.includes('airplane.gate') ? { enabled: true } : { configured: true, engine: 'local' } });
  const planned = [ ...(localMode ? ['local-native-connection', 'local-native-manifest-readback', 'local-native-private-data-roots', 'local-engine-NER-ORT-ready'] : ['public-stage-no-private-NER']),
    ...selectedFormats.flatMap(format => ['start', 'actual-outcome', 'unsigned-denied', ...(localMode ? ['unsigned-close-no-output', 'original-preserved'] : []), 'cancel', 'process-cleanup'].map(step => format + '/' + step)), 'owned-work-disposed'];
  const results = new Map(), matrix = []; let readiness, failure;
  const check = (id, ok, detail) => { results.set(id, { id, status: ok ? 'PASS' : 'FAIL', detail }); console.log((ok ? 'PASS ' : 'FAIL ') + id); assert.ok(ok, id); };
  const call = async (action, input) => {
    const response = await service.handle(new Request('http://127.0.0.1' + PRIVACY_PREFIX + action, { method: input === undefined ? 'GET' : 'POST', ...(input === undefined ? {} : { body: JSON.stringify(input) }) }));
    return { http: response.status, ...await response.json() };
  };
  const workerConsoleHosts = [], processIdentity = row => JSON.stringify([row.ProcessId, row.ExecutablePath, row.CreationDate]);
  const directChildren = () => {
    // Read only our live worker's direct children. Never seed a walk/kill with an old PID.
    if (process.platform !== 'win32') throw Error('this Windows public-stage receipt requires Win32 process metadata');
    const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding; @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${process.pid}' | Where-Object ProcessId -ne $PID | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate) | ConvertTo-Json -Compress`;
    const result = spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: process.env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 10000 });
    if (result.error) throw result.error; assert.equal(result.status, 0, result.stderr);
    const value = JSON.parse(result.stdout.trim() || '[]'); return (Array.isArray(value) ? value : [value]).filter(row => !workerConsoleHosts.some(host => processIdentity(host) === processIdentity(row)));
  };
  try {
    // Windows gives this hidden test worker its own console host before any job.
    // Ignore only that pre-existing exact identity, never job-created children.
    workerConsoleHosts.push(...directChildren().filter(row => row.Name.toLowerCase() === 'conhost.exe'
      && resolve(row.ExecutablePath).toLowerCase() === resolve(join(process.env.SystemRoot, 'System32/conhost.exe')).toLowerCase()));
    if (localMode) {
      const normalized = path => resolve(path).toLowerCase(), inside = path => !isAbsolute(relative(root, path)) && !relative(root, path).startsWith('..');
      check('local-native-connection', nativeEvidence.selected.configured && normalized(configuration.engineRoot) === normalized(localEngineRoot)
        && inside(configuration.anonymizerRoot) && normalized(nativeEvidence.canonicalEngine) === normalized(join(localEngineRoot, 'app/dist')), nativeEvidence.selected);
      const workspace = nativeEvidence.manifest.plugins.find(row => row.source === join(repo, 'plugins/dsh-engine/workspace'));
      const bundle = nativeEvidence.manifest.plugins.find(row => normalized(row.source) === normalized(join(stage, 'dsh-bundle')));
      check('local-native-manifest-readback', nativeEvidence.reloaded.configured && workspace.config.documentReview.anonymizerRoot === configuration.anonymizerRoot
        && bundle.config.anonymizerRoot === configuration.anonymizerRoot && bundle.config.vaultDir === configuration.vaultDir, nativeEvidence.manifest);
      check('local-native-private-data-roots', inside(configuration.vaultDir) && inside(configuration.rulesFile) && configuration.nodeExecutable === process.execPath
        && normalized(configuration.releaseChannel) === normalized(join(localEngineRoot, 'models')), configuration);
    }
    readiness = await privacyEngineReadiness(configuration);
    if (localMode) check('local-engine-NER-ORT-ready', readiness.configured && readiness.nerAvailable && readiness.runtimeAvailable && readiness.deliveryPrerequisitesAvailable && readiness.modelOrigin === 'master', readiness);
    else check('public-stage-no-private-NER', readiness.configured && readiness.modelOrigin === 'none' && readiness.reason === 'model_unavailable' && readiness.deliveryPrerequisitesAvailable === false, readiness);
    await rules.apply({ revision: 0, blacklist: { add: ['SYNTHETIC-PUBLIC-FORMAT-MATRIX-175'] } });
    for (const fixture of fixtures.filter(row => selectedFormats.includes(row.format))) {
      const format = fixture.format, input = { fileName: 'synthetic.' + format, contentBase64: readFileSync(fixture.input).toString('base64') };
      const row = { format, fixture, startedAt: new Date().toISOString(), observations: [], modelAvailability: readiness, formatParsing: 'UNVERIFIED', sanitization: 'NOT_RUN', humanSignature: 'NOT_RUN', restoration: 'NOT_RUN', processScope: 'observed direct children of this synthetic worker; no whole-machine scan or historical PID termination' };
      matrix.push(row);
      try {
        const submittedAt = performance.now();
        row.started = await call(format === 'txt' ? 'review-submit' : 'document-submit', input);
        check(format + '/start', row.started.http === 200 && typeof row.started.documentId === 'string' && row.started.deliveryAvailable === false, row.started);
        const id = row.started.documentId; row.childrenAfterStart = directChildren();
        const deadline = Date.now() + observeMs;
        do {
          row.outcome = await call('document-status', { documentId: id });
          if (!row.observations.length || JSON.stringify(row.observations.at(-1).state) !== JSON.stringify(row.outcome)) row.observations.push({ at: new Date().toISOString(), state: row.outcome });
          if (['review_required', 'failed'].includes(row.outcome.status)) break;
          await new Promise(done => setTimeout(done, 100));
        } while (Date.now() < deadline);
        row.outcomeAfterSubmitMs = Math.round(performance.now() - submittedAt);
        if (row.outcome.status === 'review_required') {
          row.reviewUrlObservedAfterSubmitMs = row.outcomeAfterSubmitMs;
          const panel = await fetch(row.outcome.reviewUrl, { redirect: 'error', signal: AbortSignal.timeout(3000) });
          row.panelHttp = panel.status; await panel.arrayBuffer();
          if (localMode) {
            const stateResponse = await fetch(new URL('api/state', row.outcome.reviewUrl), { redirect: 'error', signal: AbortSignal.timeout(3000) }), state = await stateResponse.json();
            row.reviewState = { http: stateResponse.status, schemaVersion: state.schemaVersion, matterId: state.matterId, chars: state.text?.length, spans: state.spans?.length, perceptionReady: state.perceptionReady, pages: state.pages?.length };
            row.actualReviewReady = stateResponse.status === 200 && (['pdf', 'png', 'jpg', 'jpeg'].includes(format)
              ? state.schemaVersion === 'visual-review-state-v1' && state.perceptionReady === true && state.pages?.length > 0
              : state.schemaVersion === 'review-state-v0' && state.matterId === id && typeof state.text === 'string' && state.text.length > 0 && Array.isArray(state.spans));
          }
        }
        check(format + '/actual-outcome', row.outcome.http === 200 && (localMode ? row.outcome.status === 'review_required' && row.panelHttp === 200 && row.actualReviewReady
          : row.outcome.status === 'review_required' && row.panelHttp === 200 || row.outcome.status === 'failed' && typeof row.outcome.error === 'string'), row.outcome);
        if (localMode) row.formatParsing = 'PASS: actual nonempty text review or perceived visual pages; no recognition-quality certification';
        row.interpretation = localMode ? 'actual format-aware unsigned local review; not human signature, output delivery or recognition-quality certification'
          : row.outcome.status === 'review_required' ? 'actual unsigned review is served; NER/delivery unavailable; this is not a successful de-identification claim' : 'actual named failure at reported P phase; no format-parsing success inferred from missing NER';
        row.collected = await call('document-collect', { documentId: id });
        check(format + '/unsigned-denied', row.collected.deliveryAvailable === false && !row.collected.downloadUrl && !row.collected.sanitizedText, row.collected);
        if (localMode) {
          // Visual shutdown is signed-only; its public cancel closes unsigned review.
          const shutdown = await fetch(new URL(['pdf', 'png', 'jpg', 'jpeg'].includes(format) ? 'api/cancel' : 'api/shutdown', row.outcome.reviewUrl), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000), headers: { origin: new URL(row.outcome.reviewUrl).origin, 'x-lca-review': '1' } });
          row.unsignedShutdownHttp = shutdown.status; await shutdown.arrayBuffer();
          const closedDeadline = Date.now() + 15000;
          do { row.afterUnsignedClose = await call('document-status', { documentId: id }); if (processRecords.get(id)?.closed) break; await new Promise(done => setTimeout(done, 100)); } while (Date.now() < closedDeadline);
          row.processClose = processRecords.get(id);
          const work = join(configuration.vaultDir, 'gateway/juscite-document-review', id), output = join(work, 'sanitized' + row.outcome.outputExtension);
          row.unsignedOutputExists = existsSync(output);
          row.afterUnsignedCollect = await call('document-collect', { documentId: id });
          check(format + '/unsigned-close-no-output', shutdown.status === 200 && row.processClose?.closed && row.processClose.code === 0
            && !row.unsignedOutputExists && row.afterUnsignedCollect.deliveryAvailable === false && !row.afterUnsignedCollect.downloadUrl, { process: row.processClose, status: row.afterUnsignedClose, outputExists: row.unsignedOutputExists });
          const kept = join(work, 'original.' + format);
          check(format + '/original-preserved', createHash('sha256').update(readFileSync(fixture.input)).digest('hex') === fixture.sourceHash
            && createHash('sha256').update(readFileSync(kept)).digest('hex') === fixture.sourceHash, { originalFixture: fixture.input, ownedOriginal: kept });
        }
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
      const children = directChildren();
      check('owned-work-disposed', residue.length === 0 && children.length === 0, { remainingWork: residue.map(row => row.format), directChildren: children });
    } catch (error) { failure ||= error; console.error(error.stack); }
    finally { if (localMode) { cp.spawn = originalSpawn; syncBuiltinESMExports(); } }
    const checks = planned.map(id => results.get(id) || { id, status: 'NOT_RUN' });
    writeFileSync(join(root, 'result.json'), JSON.stringify({ stage, localEngineRoot: localEngineRoot || undefined, mode: localMode ? 'local-package-connection' : 'default-public-stage', nativeEvidence: localMode ? nativeEvidence : undefined, node: process.execPath, nodeVersion: process.versions.node, fixtureManifest: corpusPath, actualStage: true,
      scope: 'P lifecycle safety of real binary submissions; M21 is an explicit fixture. No fake NER, signing, decision, model copy, parse/recognition accuracy or delivered binary certification.',
      readiness, workerConsoleHosts, observeMs, selectedFormats, ownedProcesses: [...processRecords].map(([documentId, process]) => ({ documentId, ...process })),
      formats: matrix, checks, planned: planned.length, error: failure?.message }, null, 2));
    const counts = status => checks.filter(row => row.status === status).length;
    console.log(`RESULT PASS=${counts('PASS')} FAIL=${counts('FAIL')} NOT_RUN=${counts('NOT_RUN')}/${planned.length}; actual format parsing/de-identification/human signature remain separately qualified`);
    process.exitCode = failure || counts('FAIL') || counts('NOT_RUN') ? 1 : 0;
  }
}

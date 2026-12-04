#!/usr/bin/env node
/** Synthetic layout and real source resolver; no product, provider, KS or database startup.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundleRuntimeCli } from '../packaging/scripts/bundle-runtime-cli.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(join(repo, 'shell-source/package.json'));
const { transformSync } = require('esbuild'), root = mkdtempSync(join(repo, 'probes/out/runtime-boot-'));
const planned = ['staged-build', 'four-meta-anchors', 'external-not-bundled', 'original-dist-retained', 'original-meta-urls', 'original-cli-dirname', 'original-createRequire', 'write-false-identical', 'check-from-other-cwd', 'stale-refused', 'stale-not-regenerated', 'freshness-reads-dependency', 'missing-refused', 'check-does-not-create', 'mini-shape-build', 'mini-shape-anchors', 'source-resolver-boot-first', 'source-resolver-dist-fallback', 'source-resolver-legacy-fallback', 'source-resolver-missing', 'native10s-unchanged', 'actual-runtime-graph'];
const results = [], check = (id, ok) => { results.push({ id, status: ok ? 'PASS' : 'FAIL' }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}`); assert.ok(ok, id); };
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
for (const path of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp']) mkdirSync(join(root, path), { recursive: true });
Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'), JUSCITE_SKIP_LOCAL_ENV: '1' });
const stage = join(root, 'stage/juscite'), dist = join(stage, 'dist'), entryPoint = join(dist, 'cli/serve-entry.js'), outfile = join(stage, 'boot/serve-entry.js');
put(join(stage, 'package.json'), '{"type":"module"}');
put(join(stage, 'node_modules/synthetic-runtime-dep/package.json'), '{"exports":"./index.cjs"}');
put(join(stage, 'node_modules/synthetic-runtime-dep/index.cjs'), 'module.exports={syntheticExternal:true}');
const inputs = {
  'cli/serve-entry.js': `import {dirname} from 'node:path'; import {fileURLToPath} from 'node:url'; import external from 'synthetic-runtime-dep'; import {host} from '../host/dsh/host.js'; import {text} from '../knowledge/text-extractor.js'; import {auth} from '../mcp/pkulaw-fallback-auth.js'; export const observation={url:import.meta.url,dir:import.meta.dirname,host,text,auth,external};`,
  'host/dsh/host.js': `import {createRequire} from 'node:module'; export const host={url:import.meta.url,resolved:createRequire(import.meta.url).resolve('synthetic-runtime-dep')};`,
  'knowledge/text-extractor.js': 'export const text={url:import.meta.url};',
  'mcp/pkulaw-fallback-auth.js': 'export const auth={url:import.meta.url};',
};
for (const [path, text] of Object.entries(inputs)) put(join(dist, path), text);
const cli = join(repo, 'packaging/scripts/bundle-runtime-cli.mjs');
const invokeCheck = () => spawnSync(process.execPath, [cli, stage, '--check'], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 30000 });
let failure;
console.log('ARTIFACTS=' + root);
try {
  const built = await bundleRuntimeCli({ entryPoint, outfile });
  check('staged-build', existsSync(outfile));
  check('four-meta-anchors', built.logicalMetaAnchors.length === 4);
  check('external-not-bundled', Object.keys(built.metafile.inputs).length === 4 && Object.values(built.metafile.outputs).some(row => row.imports.some(item => item.external && item.path === 'synthetic-runtime-dep')));
  check('original-dist-retained', Object.entries(inputs).every(([path, text]) => readFileSync(join(dist, path), 'utf8') === text));
  const { observation } = await import(pathToFileURL(outfile).href);
  check('original-meta-urls', observation.url === pathToFileURL(entryPoint).href && ['host', 'text', 'auth'].every((name, index) => observation[name].url === pathToFileURL(join(dist, Object.keys(inputs)[index + 1])).href));
  check('original-cli-dirname', observation.dir === dirname(entryPoint));
  check('original-createRequire', observation.host.resolved === require.resolve('synthetic-runtime-dep', { paths: [dirname(entryPoint)] }) && observation.external.syntheticExternal);
  const bytes = readFileSync(outfile), computed = await bundleRuntimeCli({ entryPoint, outfile, write: false });
  check('write-false-identical', bytes.equals(Buffer.from(computed.outputFiles[0].contents)));
  const fresh = invokeCheck(); check('check-from-other-cwd', fresh.status === 0);
  put(join(dist, 'host/dsh/host.js'), inputs['host/dsh/host.js'] + "\nexport const syntheticChanged='changed';");
  const stale = invokeCheck(); check('stale-refused', stale.status !== 0 && stale.stderr.includes('runtime_boot_stale'));
  check('stale-not-regenerated', bytes.equals(readFileSync(outfile)));
  check('freshness-reads-dependency', !bytes.equals(Buffer.from((await bundleRuntimeCli({ entryPoint, outfile, write: false })).outputFiles[0].contents)));
  unlinkSync(outfile); const missing = invokeCheck(); check('missing-refused', missing.status === 1 && missing.stderr.includes('ENOENT'));
  check('check-does-not-create', !existsSync(outfile));
  const miniOutput = join(dist, 'cli/serve-entry.bundle.js');
  const mini = await bundleRuntimeCli({ entryPoint, outfile: miniOutput }); check('mini-shape-build', existsSync(miniOutput) && mini.logicalMetaAnchors.length === 4);
  const miniModule = await import(pathToFileURL(miniOutput).href); check('mini-shape-anchors', miniModule.observation.url === pathToFileURL(entryPoint).href && miniModule.observation.dir === dirname(entryPoint));
  const compiled = transformSync(readFileSync(join(repo, 'shell-source/src/main/runtime-client.ts'), 'utf8'), { loader: 'ts', format: 'cjs', target: 'node26' }).code;
  const sourceModule = new Module(join(root, 'runtime-client.cjs'));
  sourceModule.require = name => name === 'electron' ? { app: {} } : require(name);
  sourceModule._compile(compiled, join(root, 'runtime-client.cjs'));
  const { RuntimeSupervisor, STARTUP_BUDGET_MS } = sourceModule.exports, supervisor = new RuntimeSupervisor({ appRoot: join(root, 'stage') });
  put(outfile, '// synthetic boot'); put(join(dist, 'cli/serve.js'), '// synthetic old fallback');
  check('source-resolver-boot-first', supervisor.resolveEntry() === outfile);
  unlinkSync(outfile); check('source-resolver-dist-fallback', supervisor.resolveEntry() === entryPoint);
  unlinkSync(entryPoint); check('source-resolver-legacy-fallback', supervisor.resolveEntry() === join(dist, 'cli/serve.js'));
  unlinkSync(join(dist, 'cli/serve.js')); check('source-resolver-missing', supervisor.resolveEntry() === null);
  check('native10s-unchanged', STARTUP_BUDGET_MS === 10000);
  const actual = await bundleRuntimeCli({ entryPoint: join(repo, 'runtime/dist/cli/serve-entry.js'), outfile: join(root, 'actual-boot/serve-entry.js'), write: false });
  console.log('ACTUAL_GRAPH=' + JSON.stringify({ inputs: Object.keys(actual.metafile.inputs).length, bytes: actual.outputFiles[0].contents.length, anchors: actual.logicalMetaAnchors }));
  check('actual-runtime-graph', actual.logicalMetaAnchors.length === 4 && Object.keys(actual.metafile.inputs).some(path => path.replaceAll('\\', '/').endsWith('host/dsh/host.js')) && !existsSync(join(root, 'actual-boot/serve-entry.js')));
} catch (error) { failure = error; console.error(error.stack); process.exitCode = 1; }
finally { writeFileSync(join(root, 'receipt.json'), JSON.stringify({ syntheticOnly: true, cases: planned.map(id => results.find(row => row.id === id) || { id, status: 'NOT_RUN' }), failure: failure?.message }, null, 2)); }
console.log(`RUNTIME-BOOT ${results.filter(row => row.status === 'PASS').length}/${planned.length} PASS; ${planned.length - results.length} NOT_RUN`);

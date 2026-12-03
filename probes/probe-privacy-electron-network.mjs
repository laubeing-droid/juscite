#!/usr/bin/env node
/** Source Electron primitive only: isolated miniature app, never the product entry/install. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url)), root = mkdtempSync(join(tmpdir(), 'juscite-electron-network-'));
const executable = join(repo, 'shell-source/node_modules/electron/dist/electron.exe');
const require = createRequire(join(repo, 'shell-source/package.json'));
// Reading the fuse wire never executes Electron. Refuse an unexpected layout.
const bytes = readFileSync(executable), sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
const offset = bytes.indexOf(sentinel);
assert.ok(offset >= 0 && bytes[offset + sentinel.length] === 1 && bytes[offset + sentinel.length + 2] === 49, 'source Electron RunAsNode fuse must be verified');
try {
  require('esbuild').buildSync({ entryPoints: [join(repo, 'shell-source/src/main/outbound-policy.ts')], outfile: join(root, 'policy.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error' });
  mkdirSync(join(root, 'profile')); mkdirSync(join(root, 'crashes'));
  const script = join(root, 'network.cjs');
  writeFileSync(script, `
    const {app,session,BrowserWindow}=require('electron'),{createServer}=require('node:http'),{createHash}=require('node:crypto');
    const {installSessionOutboundGate}=require('./policy.cjs');
    app.setPath('userData',${JSON.stringify(join(root, 'profile'))});app.setPath('crashDumps',${JSON.stringify(join(root, 'crashes'))});app.disableHardwareAcceleration();
    let enabled=true,unknown=false,checks=0,requests=0,upgrades=0,passed=0,server,window;
    const runtime={async request(){checks++;return unknown?{ok:false,status:503,body:'{}'}:enabled?{ok:false,status:403,body:'{}'}:{ok:true,status:200,body:'{"allowed":true}'}}};
    const gate=target=>installSessionOutboundGate(target,runtime,()=>{});app.on('session-created',gate);
    const check=(label,ok)=>{if(!ok)throw Error(label);passed++;console.log('PASS '+label)};
    app.whenReady().then(async()=>{
      server=createServer((req,res)=>{requests++;res.end('synthetic');});
      server.on('upgrade',(req,socket)=>{upgrades++;const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');socket.end('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: '+accept+'\\r\\n\\r\\n');});
      await new Promise(done=>server.listen(0,'0.0.0.0',done));const port=server.address().port;
      const owned=session.fromPartition('synthetic-privacy');gate(owned);gate(owned);
      const external='http://127.0.0.2:'+port;
      await owned.fetch(external).then(()=>{throw Error('protected_request_was_allowed')},()=>{});
      check('actual-Chromium-request-blocked',requests===0&&checks===1);
      enabled=false;check('actual-Chromium-request-allowed',await(await owned.fetch(external)).text()==='synthetic'&&requests===1&&checks===2);
      unknown=true;await owned.fetch(external).then(()=>{throw Error('unknown_request_was_allowed')},()=>{});
      check('unknown-native-owner-refuses',requests===1&&checks===3);unknown=false;
      const before=checks;check('local-review-remains-available',await(await owned.fetch('http://127.0.0.1:'+port)).text()==='synthetic'&&checks===before);
      window=new BrowserWindow({show:false,webPreferences:{session:owned,sandbox:true,contextIsolation:true}});await window.loadURL('about:blank');
      const websocket=()=>window.webContents.executeJavaScript('new Promise(resolve=>{const s=new WebSocket("ws://127.0.0.2:'+port+'");s.onopen=()=>{s.close();resolve(true)};s.onerror=()=>resolve(false)})');
      enabled=true;check('actual-renderer-WebSocket-blocked',!(await websocket())&&upgrades===0);
      enabled=false;check('actual-renderer-WebSocket-allowed',await websocket()&&upgrades===1);
      check('isolated-profile',app.getPath('userData')===${JSON.stringify(join(root, 'profile'))});
      console.log('PRIVACY-ELECTRON-NETWORK: ALL PASS ('+passed+' checks)');
    }).catch(error=>{console.error(error.stack);process.exitCode=1}).finally(async()=>{window?.destroy();server?.closeAllConnections();if(server?.listening)await new Promise(done=>server.close(done));app.exit(process.exitCode||0)});
  `);
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), JUSCITE_SKIP_LOCAL_ENV: '1' });
  const result = spawnSync(executable, [script, '--user-data-dir=' + join(root, 'profile')], { env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 45000 });
  console.log(result.stdout);
  if (result.status !== 0 || result.error) { console.error(result.stderr); throw result.error || new Error('isolated_source_electron_failed:' + result.status); }
  console.log('NOT_RUN installed candidate; no product main, production profile or credentials were loaded');
} finally {
  assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(root.includes('juscite-electron-network-'));
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

/** #175 exact native key alias, synthetic old AES-GCM ciphertext only. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo=fileURLToPath(new URL('..',import.meta.url)),root=mkdtempSync(join(tmpdir(),'juscite-175-key-'))
const require=createRequire(join(repo,'shell-source/package.json')), {transformSync}=require('esbuild')
let checks=0;const check=(label,value)=>{assert.ok(value,label);checks++;console.log('PASS '+label)}
// Frozen synthetic oracle: b092a42ac96add0eecd35e87615f570bf60c08fb,
// runtime/src/modules/privacy-vault.ts: LVRD1|iv12|tag16|ciphertext, AES-256-GCM,
// AAD=privacy-rule:synthetic-old-rule. No retired runtime build is imported.
const frozenOld='4c56524431030303030303030303030303704d650a4ea637e04b459ef5349929b1d7e9dc9aa818eb512065652d94c3f34f42e3'
async function nativeFixture(config){
 const {app,safeStorage}=require('electron'),fs=require('node:fs'),{join}=require('node:path'),{createDecipheriv}=require('node:crypto')
 app.setPath('userData',config.profile);app.setPath('sessionData',config.session);app.setPath('crashDumps',config.crashes);app.disableHardwareAcceleration()
 const readyTimeout=setTimeout(()=>{console.error('source_electron_ready_timeout');app.exit(1)},10000)
 try{
  await app.whenReady();clearTimeout(readyTimeout)
  const {SecretStore}=require(config.secureStore),{handleRuntimeKeychainRequest:handle}=require(config.bridge),secrets=new SecretStore()
  const legacy='runtime.redaction.dataKey.v1',current='runtime.plugins.juscite.bridge.juscite-workspace.redaction.dataKey.v1',key=Buffer.alloc(32,17).toString('base64')
  const before=secrets.listKeys(),oldBytes=config.phase==='reopen'?fs.readFileSync(secrets.path):null
  if(config.phase==='seed')secrets.set(legacy,key)
  const onlyLegacy=config.phase==='seed'?secrets.has(legacy)&&!secrets.has(current):false
  const reply=await handle({jusciteKeychain:1,id:1,op:'get',name:current},secrets);if(!reply.ok)throw Error(reply.error)
  const equal=reply.ok&&reply.value===key&&secrets.get(legacy)===key&&secrets.get(current)===key
  const old=Buffer.from(config.frozenOld,'hex'),decipher=createDecipheriv('aes-256-gcm',Buffer.from(reply.value||'','base64'),old.subarray(5,17));decipher.setAAD(Buffer.from('privacy-rule:synthetic-old-rule'));decipher.setAuthTag(old.subarray(17,33))
  const decrypted=Buffer.concat([decipher.update(old.subarray(33)),decipher.final()]).toString('utf8')==='合成旧规则值',bytes=fs.readFileSync(secrets.path),file=JSON.parse(bytes)
  const result={pid:process.pid,electron:process.versions.electron,platform:process.platform,available:safeStorage.isEncryptionAvailable(),isolated:app.getPath('userData')===config.profile&&app.getPath('sessionData')===config.session&&['HOME','USERPROFILE','APPDATA','LOCALAPPDATA'].every(name=>process.env[name]?.startsWith(config.root))&&!process.env.ELECTRON_RUN_AS_NODE&&!process.env.NODE_OPTIONS,onlyLegacy,beforeKeys:before.length,keys:secrets.listKeys().length,equal,decrypted,unchanged:oldBytes?oldBytes.equals(bytes):false,encrypted:Object.values(file.entries).every(value=>typeof value==='string'&&value.length>0&&value!==key)&&!bytes.includes(Buffer.from(key))&&!bytes.includes(Buffer.from('合成旧规则值'))}
  fs.writeFileSync(config.result,JSON.stringify(result));console.log('SOURCE_ELECTRON_'+config.phase+' '+JSON.stringify(result))
 }catch(error){console.error(error.stack);process.exitCode=1}
 finally{clearTimeout(readyTimeout);if(process.exitCode)app.exit(process.exitCode);else app.quit()}
}
try{
 const path=join(root,'bridge.cjs');writeFileSync(path,transformSync(readFileSync(join(repo,'shell-source/src/main/keychain-bridge.ts'),'utf8'),{loader:'ts',format:'cjs'}).code)
 const {handleRuntimeKeychainRequest:handle,isRuntimeKeychainRequest:isValid}=require(path)
 const legacy='runtime.redaction.dataKey.v1',current='runtime.plugins.juscite.bridge.juscite-workspace.redaction.dataKey.v1',key=Buffer.alloc(32,17),iv=Buffer.alloc(12,3),aad=Buffer.from('privacy-rule:synthetic-old-rule')
 const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad);const content=Buffer.concat([cipher.update('合成旧规则值','utf8'),cipher.final()]),old=Buffer.concat([Buffer.from('LVRD1'),iv,cipher.getAuthTag(),content])
 const values=new Map([[legacy,key.toString('base64')]]),reads=[];let writes=0
 const secrets={get:name=>{reads.push(name);return values.get(name)},set:(name,value)=>{writes++;values.set(name,value)},delete:name=>values.delete(name)}
 const get=name=>handle({jusciteKeychain:1,id:1,op:'get',name},secrets)
 let result=await get(current);check('exact-old-wire-key-migrates-and-is-retained',result.ok&&result.value===key.toString('base64')&&values.get(legacy)===result.value&&values.get(current)===result.value&&writes===1)
 const decipher=createDecipheriv('aes-256-gcm',Buffer.from(result.value,'base64'),old.subarray(5,17));decipher.setAAD(aad);decipher.setAuthTag(old.subarray(17,33));check('actual-old-cipher-remains-decryptable',Buffer.concat([decipher.update(old.subarray(33)),decipher.final()]).toString('utf8')==='合成旧规则值')
 await get(current);check('same-key-retry-does-not-rewrite',writes===1)
 reads.length=0;result=await get('runtime.plugins.other.redaction.dataKey.v1');check('another-plugin-cannot-use-this-compatibility-key',result.ok&&result.value===null&&!reads.includes(legacy))
 values.set(current,Buffer.alloc(32,4).toString('base64'));result=await get(current);check('conflicting-keys-refused-without-overwrite',!result.ok&&result.error.includes('privacy_data_key_conflict')&&!('value'in result)&&writes===1&&values.get(legacy)===key.toString('base64'))
 values.delete(current);values.delete(legacy);result=await get(current);check('missing-key-is-not-generated-by-the-native-bridge',result.ok&&result.value===null&&values.size===0)
 check('non-runtime-keys-still-refused',!isValid({jusciteKeychain:1,id:1,op:'get',name:'redaction.dataKey.v1'}))
 values.set(legacy,key.toString('base64'));const failed=await handle({jusciteKeychain:1,id:2,op:'get',name:current},{...secrets,set:()=>{throw new Error('synthetic_store_unavailable')}});check('store-failure-is-named-and-preserves-old-key',!failed.ok&&failed.error.includes('synthetic_store_unavailable')&&values.get(legacy)===key.toString('base64')&&!values.has(current))
 const shell=join(repo,'shell-source'),executable=join(shell,'node_modules/electron/dist/electron.exe'),version=JSON.parse(readFileSync(join(shell,'node_modules/electron/package.json'),'utf8')).version
 const wire=readFileSync(executable),sentinel=Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'),at=wire.indexOf(sentinel)
 check('source-electron-45.5-fuse-preflight',version==='45.5.0'&&at>=0&&wire[at+sentinel.length]===1&&wire[at+sentinel.length+2]===49)
 const secureStore=join(root,'secure-store.cjs');writeFileSync(secureStore,transformSync(readFileSync(join(shell,'src/main/secure-store.ts'),'utf8'),{loader:'ts',format:'cjs'}).code)
 const profile=join(root,'profile'),session=join(root,'session'),crashes=join(root,'crashes');for(const path of[profile,session,crashes,join(root,'roaming'),join(root,'local'),join(root,'tmp')])mkdirSync(path,{recursive:true})
 const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT','PROGRAMFILES','ProgramFiles(x86)'].filter(name=>process.env[name]).map(name=>[name,process.env[name]]))
 Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),JUSCITE_SKIP_LOCAL_ENV:'1'})
 const phases=[]
 for(const phase of['seed','reopen']){
  const result=join(root,phase+'.json'),script=join(root,'mini.cjs'),config={root,profile,session,crashes,secureStore,bridge:path,frozenOld,phase,result}
  writeFileSync(script,'('+nativeFixture.toString()+')('+JSON.stringify(config)+');')
  const child=spawnSync(executable,[script,'--user-data-dir='+profile],{env,cwd:root,windowsHide:true,encoding:'utf8',timeout:10000})
  process.stdout.write(child.stdout||'');if(child.error||child.status!==0){process.stderr.write(child.stderr||'');throw child.error||Error('source_electron_'+phase+'_failed:'+child.status)}
  const value=JSON.parse(readFileSync(result,'utf8'));phases.push(value)
  check(phase+'-actual-source-electron-DPAPI-and-isolation',value.electron===version&&value.platform==='win32'&&value.available&&value.isolated)
  if(phase==='seed'){
   check('seed-only-old-key-then-exact-alias-migrates',value.beforeKeys===0&&value.onlyLegacy&&value.keys===2&&value.equal)
   check('seed-real-safeStorage-file-has-no-plaintext',value.encrypted)
  }else{
   check('reopen-independent-process-reads-existing-vault',value.pid!==phases[0].pid&&value.beforeKeys===2&&value.keys===2)
   check('reopen-both-keys-and-frozen-LVRD1-still-decrypt',value.equal&&value.decrypted)
   check('reopen-vault-remains-encrypted-and-unmodified',value.encrypted&&value.unchanged)
  }
 }
 console.log('RESULT '+checks+'/'+checks+' PASS; two source Electron45.5 processes, real same-account Windows DPAPI; installed/cross-account migration NOT_RUN')
}finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true})}

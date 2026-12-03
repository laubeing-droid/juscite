/** #175 exact native key alias, synthetic old AES-GCM ciphertext only. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo=fileURLToPath(new URL('..',import.meta.url)),root=mkdtempSync(join(tmpdir(),'juscite-175-key-'))
const require=createRequire(join(repo,'shell-source/package.json')), {transformSync}=require('esbuild')
let checks=0;const check=(label,value)=>{assert.ok(value,label);checks++;console.log('PASS '+label)}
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
 console.log('RESULT '+checks+'/'+checks+' PASS; actual OS safeStorage/installed migration NOT_RUN')
}finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true})}

#!/usr/bin/env node
/** Actual private Node + staged public package/native addons; isolated synthetic home only.
 * No private model, source-project vault, installed application or recognition-quality claim.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';import{spawnSync}from'node:child_process';import{mkdtempSync,readFileSync,rmSync,existsSync}from'node:fs';import{tmpdir}from'node:os';import{join,dirname,resolve}from'node:path';import{fileURLToPath,pathToFileURL}from'node:url';import{createRequire}from'node:module';
const repo=fileURLToPath(new URL('..',import.meta.url)),self=fileURLToPath(import.meta.url);
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-175-stage-')),env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'data'),LCA_VAULT_ROOT:join(root,'vault'),JUSCITE_SKIP_LOCAL_ENV:'1'});
 try{const result=spawnSync(join(repo,'vendor/node-runtime/node.exe'),[self,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:60000});if(result.error)throw result.error;process.exitCode=result.status??1}finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:5})}
}else{
 const root=join(repo,'vendor/anonymizer-runtime'),receipt=JSON.parse(readFileSync(join(root,'juscite-public-anonymizer-runtime.json'),'utf8'));let count=0;const check=(name,value)=>{assert.ok(value,name);console.log('PASS '+name);count++};
 check('actual-private-node26',process.versions.node==='26.13.1'&&!process.versions.electron);
 check('locked-runtime-closure',receipt.packages.length===296&&receipt.publicBundle.name==='@legal-cn-anonymizer/dsh-bundle');
 const require=createRequire(join(root,'packages/engine/package.json'));
 check('actual-ORT-native-binding-loads',Object.keys(require(join(root,'packages/engine/node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node'))).length>0);
 const canvas=require('@napi-rs/canvas').createCanvas(2,2);check('actual-canvas-native-output',canvas.toBuffer('image/png').subarray(1,4).toString()==='PNG');
 const png=await require('sharp')({create:{width:2,height:2,channels:3,background:'#fff'}}).png().toBuffer();check('actual-sharp-native-output',png.subarray(1,4).toString()==='PNG');
 const engine=await import(pathToFileURL(join(root,'packages/engine/dist/index.js')).href);check('actual-public-engine-import',typeof engine.createLocalAnonymizerService==='function');
 const bundle=await import(pathToFileURL(join(root,'dsh-bundle/index.js')).href);check('actual-public-bundle-import',typeof bundle.createAnonymizerService==='function');
 check('restricted-master-model-absent',!existsSync(join(root,'models/ner-cn-v3'))&&!existsSync(join(root,'models/ner')));
 check('complete-software-and-font-notices',readFileSync(join(root,'LICENSE'),'utf8').includes('Apache License')&&readFileSync(join(root,'packages/engine/THIRD_PARTY_NOTICES.md'),'utf8').includes('97801e296ba5f3c32242f647e1daac5917e300367fed7935ab1e62f40adb1b8a')&&existsSync(join(root,'packages/engine/licenses/fonts/NotoSansCJKsc-2.004-OFL.txt')));
 check('only-explicit-font-asset',existsSync(join(root,'models/pdf-font-noto-sans-sc/NotoSansSC-Regular.otf'))&&!existsSync(join(root,'models/PP-OCRv6_rec_small.onnx')));
 console.log('RESULT '+count+'/'+count+' PASS; model availability/delivery readiness and installed candidate are not certified');
}

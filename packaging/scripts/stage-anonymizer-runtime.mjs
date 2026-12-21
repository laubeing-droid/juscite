#!/usr/bin/env node
/** Offline staging of the independent public anonymizer package and its locked Windows runtime dependencies.
 * Reads only declared public package files; never builds/installs in the source project or copies its vault/models. --builtin stages the repository-owned engine from packaging/assets-src/anonymizer-runtime.
 */
import{cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync}from'node:fs';
import{dirname,join,relative,resolve,sep}from'node:path';import{fileURLToPath}from'node:url';
const repo=fileURLToPath(new URL('../..',import.meta.url)),cache=join(repo,'vendor/anonymizer-runtime'),destination=join(repo,'packaging/out/app-dir/resources/anonymizer-runtime'),lockPath=join(repo,'packaging/anonymizer-runtime-lock.json'),marker='juscite-public-anonymizer-runtime.json';
const option=name=>{const i=process.argv.indexOf('--'+name);return i<0?undefined:process.argv[i+1]};
const source=option('source-root'),record=process.argv.includes('--record-source');
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const supports=(entries,target)=>!Array.isArray(entries)||!entries.includes('!'+target)&&(!entries.some(item=>!item.startsWith('!'))||entries.includes(target));
function closure(engine){
 const root=json(join(engine,'package.json')),lock=json(join(engine,'package-lock.json')),found=new Map();
 const locate=(from,name)=>{let cursor=from;for(;;){const key=(cursor?cursor+'/':'')+'node_modules/'+name;if(lock.packages[key])return key;const i=cursor.lastIndexOf('/node_modules/');if(!cursor)throw Error('anonymizer_dependency_not_locked: '+name);cursor=i<0?'':cursor.slice(0,i)}};
 const visit=(from,name,optional=false)=>{const key=locate(from,name),row=lock.packages[key];if(!supports(row.os,'win32')||!supports(row.cpu,'x64')){if(optional)return;throw Error('anonymizer_dependency_platform: '+name)}if(found.has(key))return;
  const packagePath=join(engine,key,'package.json');if(!existsSync(packagePath)){if(optional)return;throw Error('anonymizer_dependency_missing: '+name)}const installed=json(packagePath);if(installed.version!==row.version||installed.name!==name)throw Error('anonymizer_dependency_version: '+name);
  found.set(key,{key,name,version:row.version,license:name==='buffers'&&row.version==='0.1.1'?'MIT/X11 (upstream author commit 1b745ee35d33eb166e15ef1866073a07c6d7de87)':row.license||installed.license||'UNKNOWN'});
  for(const[name]of Object.entries(row.dependencies||{}))visit(key,name,Object.hasOwn(row.optionalDependencies||{},name));for(const[name]of Object.entries(row.optionalDependencies||{}))visit(key,name,true);
 };
 for(const[name]of Object.entries(root.dependencies||{}))visit('',name);for(const[name]of Object.entries(root.optionalDependencies||{}))visit('',name,true);
 return{engine:{name:root.name,version:root.version},packages:[...found.values()].sort((a,b)=>a.key.localeCompare(b.key))};
}
function removeOwned(path,parent){const absolute=resolve(path),base=resolve(parent);if(!absolute.startsWith(base+sep)||absolute===base)throw Error('anonymizer_stage_path_escape');if(existsSync(absolute)){if(!existsSync(join(absolute,marker)))throw Error('anonymizer_unowned_stage_exists');rmSync(absolute,{recursive:true,force:true})}}
const copy=(from,to,filter)=>cpSync(from,to,{recursive:true,dereference:true,...(filter?{filter}:{})});
if(source){
 const input=resolve(source),engine=join(input,'packages/engine'),bundle=json(join(input,'dsh-bundle/package.json'));
 if(bundle.name!=='@legal-cn-anonymizer/dsh-bundle'||bundle.license!=='Apache-2.0'||!readFileSync(join(input,'LICENSE'),'utf8').includes('Apache License'))throw Error('anonymizer_public_package_license_mismatch');
 const inventory={version:1,source:'https://github.com/laubeing-droid/legal-cn-anonymizer',publicBundle:{name:bundle.name,version:bundle.version,license:bundle.license},...closure(engine),excluded:['all private vaults/business data','all NER/OCR/detector model weights; ner-cn-v3 redistribution pending','dist/release installers','dev dependencies and other-platform native packages']};
 if(record)writeFileSync(lockPath,JSON.stringify(inventory,null,2)+'\n');else if(JSON.stringify(json(lockPath))!==JSON.stringify(inventory))throw Error('anonymizer_runtime_lock_drift');
 mkdirSync(dirname(cache),{recursive:true});const staging=mkdtempSync(join(dirname(cache),'anonymizer-stage-'));
 writeFileSync(join(staging,marker),JSON.stringify(inventory,null,2)+'\n');
 for(const file of['LICENSE','NOTICE','THIRD_PARTY_NOTICES.md'])copy(join(input,file),join(staging,file));
 for(const file of['package.json','index.js','client/client.js','cordis.patch.yml','README.md'])copy(join(input,'dsh-bundle',file),join(staging,'dsh-bundle',file));
 for(const file of['package.json','dist','dsh','rules','licenses','THIRD_PARTY_NOTICES.md'])copy(join(engine,file),join(staging,'packages/engine',file),(path)=>{const rel=relative(engine,path).replaceAll('\\','/');return !rel.startsWith('dist/release')&&!rel.split('/').includes('__pycache__')&&!rel.endsWith('.pyc')});
 for(const item of inventory.packages){const packageRoot=join(engine,item.key);copy(packageRoot,join(staging,'packages/engine',item.key),path=>{const rel=relative(packageRoot,path).replaceAll('\\','/');return !rel.split('/').includes('node_modules')&&!rel.split('/').includes('__pycache__')&&!rel.endsWith('.pyc')&&!(item.name==='onnxruntime-node'&&rel.startsWith('bin/napi-v6/')&&!('bin/napi-v6/win32/x64/'.startsWith(rel+'/')||rel.startsWith('bin/napi-v6/win32/x64/')))});}
 // A separately declared OFL font asset is permitted; no other models directory is copied.
 const font=join(input,'models/pdf-font-noto-sans-sc'),fontManifest=json(join(font,'manifest.json'));
 for(const name of ['manifest.json',...Object.keys(fontManifest.files)])copy(join(font,name),join(staging,'models/pdf-font-noto-sans-sc',name));
 removeOwned(cache,join(repo,'vendor'));renameSync(staging,cache);
 console.log('PASS source read-only staging: '+inventory.packages.length+' locked runtime packages; private NER/OCR weights excluded');
}
// The locked built-in source can change without a version bump. Never ship an earlier cached copy.
const useBuiltin = !source && existsSync(lockPath) && json(lockPath).source === 'builtin:packaging/assets-src/anonymizer-runtime';
if(useBuiltin && !process.argv.includes('--builtin') && existsSync(join(cache,marker))){
 if(JSON.stringify(json(lockPath))!==JSON.stringify(json(join(cache,marker))))throw Error('anonymizer_staged_lock_mismatch');
 if(existsSync(join(cache,'models/ner-cn-v3')))throw Error('anonymizer_private_model_forbidden');
}
if(process.argv.includes('--builtin') || useBuiltin){
 const input=join(repo,'packaging/assets-src/anonymizer-runtime'),bundle=json(join(input,'dsh-bundle/package.json')),engine=json(join(input,'packages/engine/package.json'));
 const inventory={version:1,source:'builtin:packaging/assets-src/anonymizer-runtime',publicBundle:{name:bundle.name,version:bundle.version,license:'MIT'},engine:{name:engine.name,version:engine.version},packages:[],excluded:['none: builtin engine ships only repository sources and MIT-licensed LegalTech CC originals']};
 if(record)writeFileSync(lockPath,JSON.stringify(inventory,null,2)+'\n');else if(JSON.stringify(json(lockPath))!==JSON.stringify(inventory))throw Error('anonymizer_runtime_lock_drift');
 mkdirSync(dirname(cache),{recursive:true});const staging=mkdtempSync(join(dirname(cache),'anonymizer-stage-'));
 writeFileSync(join(staging,marker),JSON.stringify(inventory,null,2)+'\n');
 copy(join(input,'dsh-bundle'),join(staging,'dsh-bundle'));
 const clean=(path)=>{const rel=relative(input,path).replaceAll('\\','/');return !rel.split('/').includes('__pycache__')&&!rel.endsWith('.pyc')};
 copy(join(input,'packages/engine'),join(staging,'packages/engine'),clean);copy(join(input,'python'),join(staging,'python'),clean);
 copy(join(input,'python/lcc/LICENSE.txt'),join(staging,'LICENSE'));
 removeOwned(cache,join(repo,'vendor'));renameSync(staging,cache);
 console.log('PASS builtin staging: juscite builtin anonymizer (no external project, no model weights)');
}
if(!existsSync(join(cache,marker)))throw Error('anonymizer_runtime_not_staged: run with --source-root <approved public project> --record-source');
const expected=json(lockPath),receipt=json(join(cache,marker));if(JSON.stringify(expected)!==JSON.stringify(receipt))throw Error('anonymizer_staged_lock_mismatch');
for(const item of expected.packages){const value=json(join(cache,'packages/engine',item.key,'package.json'));if(value.name!==item.name||value.version!==item.version)throw Error('anonymizer_staged_dependency_mismatch: '+item.name)}
if(existsSync(join(cache,'models/ner-cn-v3')))throw Error('anonymizer_private_model_forbidden');
removeOwned(destination,join(repo,'packaging/out/app-dir/resources'));mkdirSync(dirname(destination),{recursive:true});cpSync(cache,destination,{recursive:true});
console.log('PASS staged public anonymizer '+expected.publicBundle.version+' and '+expected.packages.length+' packages into candidate resources; installed/engine acceptance NOT_RUN');

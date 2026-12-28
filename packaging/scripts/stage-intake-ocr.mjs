#!/usr/bin/env node
/** #142: reproduce the local Office OCR closure without a system installation. */
import {createHash} from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,openSync,closeSync,readSync,readFileSync,readdirSync,statSync,writeFileSync,cpSync} from 'node:fs'
import {basename,dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const repo=fileURLToPath(new URL('../..',import.meta.url))
const lock=JSON.parse(readFileSync(join(repo,'packaging/intake-ocr-lock.json'),'utf8'))
const cache=resolve(process.argv[2]||join(repo,'probes/out/ocr142-assets'))
const target=resolve(process.argv[3]||join(repo,'packaging/assets-src/office-runtime/tesseract'))
const python=join(dirname(target),'python','python.exe'),site=join(dirname(python),'Lib','site-packages')
if(!existsSync(python)||!existsSync(site))throw Error('OCR target has no adjacent Office Python: '+python)
const sevenZip=process.env.JUSCITE_7Z||(existsSync('C:/Program Files/7-Zip/7z.exe')?'C:/Program Files/7-Zip/7z.exe':'7z')
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
function run(command,args){const result=spawnSync(command,args,{windowsHide:true,encoding:'utf8'});if(result.error)throw result.error;if(result.status!==0)throw Error(command+' exited '+result.status+': '+result.stderr)}
const wheels=lock.wheels.map(wheel=>{
 const file=join(repo,'packaging/pip-wheels',wheel.filename)
 if(sha(file)!==wheel.sha256)throw Error('wheel digest mismatch: '+wheel.filename)
 return file
})
function download(source,file,digest){
 mkdirSync(dirname(file),{recursive:true})
 if(!existsSync(file))run('curl.exe',['--location','--retry','3','--retry-all-errors','--fail','--silent','--show-error','--max-time','180','--output',file,source])
 if(digest&&sha(file)!==digest)throw Error('upstream digest mismatch: '+basename(file))
}
async function untar(archive,target,patterns){
 mkdirSync(target,{recursive:true})
 await new Promise((resolveResult,reject)=>{
  const source=spawn(sevenZip,['x',archive,'-so'],{windowsHide:true,stdio:['ignore','pipe','pipe']})
  const sink=spawn(sevenZip,['x','-si','-ttar','-o'+target,'-y','-bso0','-bsp0',...patterns],{windowsHide:true,stdio:['pipe','ignore','pipe']})
  let left,right,error='';source.stderr.on('data',chunk=>error+=chunk);sink.stderr.on('data',chunk=>error+=chunk)
  source.stdout.pipe(sink.stdin);source.on('error',reject);sink.on('error',reject)
  const finish=()=>{if(left===undefined||right===undefined)return;left||right?reject(Error('7z '+left+'/'+right+': '+error)):resolveResult()}
  source.on('close',code=>{left=code;finish()});sink.on('close',code=>{right=code;finish()})
 })
}
/** Read PE import names; inspect headers only, never load the downloaded DLLs. */
function imports(file){
 const fd=openSync(file,'r')
 try{
  const get=(at,size)=>{const bytes=Buffer.alloc(size);readSync(fd,bytes,0,size,at);return bytes}
  const pe=get(0,64).readUInt32LE(60),head=get(pe,24),count=head.readUInt16LE(6),size=head.readUInt16LE(20),optional=get(pe+24,size)
  const dataAt=optional.readUInt16LE(0)===0x20b?112:96,table=get(pe+24+size,count*40),sections=[]
  for(let i=0;i<count;i++)sections.push({rva:table.readUInt32LE(i*40+12),size:Math.max(table.readUInt32LE(i*40+8),table.readUInt32LE(i*40+16)),at:table.readUInt32LE(i*40+20)})
  const offset=rva=>{const section=sections.find(row=>rva>=row.rva&&rva<row.rva+row.size);if(!section)throw Error('PE import RVA unmapped: '+basename(file));return section.at+rva-section.rva}
  const rows=[]
  for(const [index,stride,nameAt]of [[1,20,12],[13,32,4]]){
   const rva=optional.readUInt32LE(dataAt+index*8);if(!rva)continue
   for(let i=0;i<256;i++){const descriptor=get(offset(rva)+stride*i,stride),name=descriptor.readUInt32LE(nameAt);if(!name)break;rows.push(get(offset(name),160).toString('ascii').split('\0')[0])}
  }
  return rows
 }finally{closeSync(fd)}
}

mkdirSync(cache,{recursive:true});mkdirSync(target,{recursive:true})
const binaries=new Map(),owners=new Map(),metadata=[]
for(const pkg of lock.packages){
 if(/(^|[^L])GPL-/i.test(pkg.license))throw Error('GPL package is not selected for this closure: '+pkg.name)
 const filename=basename(new URL(pkg.source).pathname),folder=join(cache,'conda-extracted',pkg.name)
 const archive=existsSync(join(cache,filename))?join(cache,filename):join(cache,'conda-packages',filename)
 download(pkg.source,archive,pkg.sha256)
 if(!existsSync(join(folder,'info/index.json'))){
  const container=join(cache,'conda-containers',pkg.name);mkdirSync(container,{recursive:true})
  run(sevenZip,['x',archive,'-o'+container,'-y','-bso0','-bsp0'])
  for(const member of readdirSync(container).filter(name=>name.endsWith('.tar.zst')))await untar(join(container,member),folder,member.startsWith('info-')?['info/*']:['Library/bin/*'])
 }
 const about=JSON.parse(readFileSync(join(folder,'info/about.json'),'utf8')),index=JSON.parse(readFileSync(join(folder,'info/index.json'),'utf8'))
 if(index.name!==pkg.name||index.version!==pkg.version||index.build!==pkg.build)throw Error('package metadata mismatch: '+pkg.name)
 metadata.push({...pkg,about,index})
 const bin=join(folder,'Library/bin')
 if(existsSync(bin))for(const name of readdirSync(bin).filter(name=>/\.dll$/i.test(name)||pkg.name==='tesseract'&&name==='tesseract.exe')){
  if(binaries.has(name.toLowerCase()))throw Error('ambiguous DLL provider: '+name)
  binaries.set(name.toLowerCase(),join(bin,name));owners.set(name.toLowerCase(),pkg.name)
 }
 console.log('EXTRACTED '+pkg.name+' '+pkg.version+' '+pkg.build)
}
const pending=['tesseract.exe'],selected=new Set(),dependencies=[]
while(pending.length){
 const name=pending.shift().toLowerCase();if(selected.has(name))continue
 const file=binaries.get(name);if(!file)throw Error('OCR binary missing: '+name)
 selected.add(name);const required=imports(file);dependencies.push({file:basename(file),package:owners.get(name),imports:required})
 for(const dependency of required){
  const key=dependency.toLowerCase()
  if(/^(api-|ext-)/.test(key))continue
  if(binaries.has(key))pending.push(key)
  else if(!existsSync(join(process.env.SystemRoot||'C:/Windows','System32',dependency)))throw Error('missing DLL: '+dependency)
 }
}
const used=new Set([...selected].map(name=>owners.get(name)))
for(const name of selected){const file=binaries.get(name);if(statSync(file).size>=50*1024*1024)throw Error('asset exceeds 50MiB: '+name);copyFileSync(file,join(target,basename(file)))}
for(const pkg of metadata.filter(row=>used.has(row.name))){
 const folder=join(cache,'conda-extracted',pkg.name,'info'),output=join(target,'licenses',pkg.name)
 mkdirSync(output,{recursive:true});cpSync(join(folder,'licenses'),join(output,'upstream'),{recursive:true})
 if(existsSync(join(folder,'recipe')))cpSync(join(folder,'recipe'),join(output,'recipe'),{recursive:true})
 for(const name of ['about.json','index.json'])copyFileSync(join(folder,name),join(output,name))
}
mkdirSync(join(target,'tessdata'),{recursive:true})
for(const model of lock.models){const file=join(cache,model.name);download(model.source,file,model.sha256);copyFileSync(file,join(target,'tessdata',model.name))}
const modelLicense=join(cache,'tessdata-LICENSE');download('https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/LICENSE',modelLicense);copyFileSync(modelLicense,join(target,'tessdata','LICENSE'))
// LGPL library source + distributor recipe/patches accompany the independent replaceable DLL.
for(const source of lock.sourceArchives)if(used.has('libiconv')){
 const file=join(cache,source.name);download(source.source,file,source.sha256);copyFileSync(file,join(target,source.target))
}
// These exact pure-Python wheels need only their modules and upstream metadata, never console scripts.
const wheelTarget=mkdtempSync(join(cache,'python-wheels-'))
for(const file of wheels)run(python,['-I','-B','-m','zipfile','-e',file,wheelTarget])
for(const wheel of lock.wheels)for(const name of [wheel.module,wheel.metadataDir])cpSync(join(wheelTarget,name),join(site,name),{recursive:true})
writeFileSync(join(target,'SOURCE.json'),JSON.stringify({version:lock.version,source:lock.source,archiveVariant:lock.archiveVariant,packages:metadata.filter(row=>used.has(row.name)),models:lock.models,sourceArchives:lock.sourceArchives,wheels:lock.wheels,dependencies},null,2)+'\n')
console.log('STAGED '+selected.size+' actual PE binaries, '+used.size+' package license/source sets, two public language models and '+wheels.length+' exact offline Python wheels; no installer or global installation')

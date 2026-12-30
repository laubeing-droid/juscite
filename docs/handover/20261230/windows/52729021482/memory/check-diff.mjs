import { readFileSync, readdirSync,statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
const script=execFileSync('git',['show','d89e2d09:packaging/scripts/stage-plugins.mjs'],{encoding:'utf8'})
const filters=script.slice(script.indexOf('const skillReference ='),script.indexOf('function regular('))
const {excluded} = await import('data:text/javascript,'+encodeURIComponent(filters+'\nexport {excluded}'))
const prefix='resources/app.asar.unpacked/juscite/plugins/dsh-engine/knowledge/mem/node_modules/'
const previous=new Map(gunzipSync(readFileSync('docs/handover/20261230/windows/52697442911/payload.txt.gz')).toString('utf8').trim().split(/\r?\n/).map(r=>[r.slice(66),r.slice(0,64)]).filter(([p])=>p.startsWith(prefix)).map(([p,h])=>[p.slice(prefix.length),h]))
const load=mode=>{
const basedir=join(process.argv[2],mode,'node_modules')
const tree=new Map()
for(const rel of readdirSync(basedir,{recursive:true}).sort()){
 if(excluded(rel)||rel==='.package-lock.json'||/\.d\.[cm]?ts$|\.map$/.test(rel))continue
 const file=join(basedir,rel)
 const st=statSync(file)
 if(st.isFile())tree.set(rel,{hash:createHash('sha256').update(readFileSync(file)).digest('hex'),bytes:st.size})
}
return tree
}
const a=load('all'), b=load('reduced')
const changes=new Map(), total={retained:0,lost:0,lostBytes:0,extra:0,changed:0}
let recovered=0
for (const [k,p] of a) if(p.hash===previous.get(k)) recovered++
console.log('historical',previous.size,'actual',a.size,'same bytes',recovered)
for(const [k,v] of a){
 if(b.has(k)){total.retained++; if(b.get(k).hash!==v.hash)total.changed++; continue}
 total.lost++;total.lostBytes+=v.bytes
 const name=k.split('/').slice(0,k.startsWith('@')?2:1).join('/')
 let d=changes.get(name)??{files:0,bytes:0}
 d.files++;d.bytes+=v.bytes;changes.set(name,d)
}
for (const k of b.keys()) if(!a.has(k))total.extra++
console.log(total)
if (previous.size!==a.size || recovered!==previous.size || total.extra || total.changed) throw Error('unexplained drift')
if (!changes.has('@img/sharp-win32-x64')) throw Error('wrong target')
for (const [name,d] of [...changes].sort((a,b)=>b[1].bytes-a[1].bytes)) console.log(name,d.files,d.bytes)

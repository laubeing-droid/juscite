import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'

const npm = [
  join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),
  join(process.env.ProgramFiles || '/usr','nodejs/node_modules/npm/bin/npm-cli.js'),
  resolve(dirname(process.execPath),'../lib/node_modules/npm/bin/npm-cli.js')
].find(existsSync)
const read = path => JSON.parse(readFileSync(path,'utf8'))
const write = (file, value) => writeFileSync(file, JSON.stringify(value,null,2)+'\n')
const fail = (kind, path) => { throw Error('staging_'+kind+'_error: '+path) }
const safe = path => {
  if (!path || path.includes('\\') || /[:\x00-\x1f]/.test(path) || path.split('/').some(x=>!x || /[. ]$/.test(x))) fail('escape',path)
  // 哨兵=施工单点名名单（.env、*.log、案件样例目录、node_modules/.cache）+ 无碰撞的
  // 凭据/密钥/数据库格式。不按文档扩展名（docx/xlsx/pdf/zip…）判私件：文书产品的
  // 模板与成品本就是这些格式（docs 插件声明发布 templates/*.docx）。
  if (/(^|\/)(?:\.env(?:\..*)?|[^/]+\.log(?:\.\d+)?|\.npmrc|\.netrc|credentials?(?:\.json)?|secrets?(?:\.json)?|\.ssh|\.aws|\.cache|userData|case[-_ ]?(?:samples?|files?|data)|案件样例|案卷(?:样例)?|私有案卷|[^/]+\.(?:db|sqlite3?|pem|pfx|key))(\/|$)/i.test(path)) fail('private_file',path)
}
// These eight Markdown references are linked from the installed SKILL.md
// files. Keep unrelated examples and every private-file rule excluded.
const skillReference = /^(?:skills\/)?casework-assets\/lawd-(?:complaint-analyzer\/references\/examples(?:\/(?:dispute-focus-simplified-sample|sample-mode-(?:a-(?:pass|fail)|b-(?:fail|full-pass|simplified-pass)))\.md)?|defense-statement-draft\/references\/examples(?:\/sales-contract(?:\/(?:input|expected-output)\.md)?)?)$/
const excluded = path => !skillReference.test(path) && /(^|\/)(?:tests?|__tests__|fixtures?|__fixtures__|coverage|__pycache__|\.git|\.github|\.vscode|_archive|examples?|[^/]*\.(?:test|spec)\.[^/]+|[^/]+\.(?:pyc|tsbuildinfo)|\.gitignore|\.npmignore|\.gitkeep|\.DS_Store|SOURCE\.md)(\/|$)/i.test(path)
function regular(path) {
  const stat=lstatSync(path)
  if(stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()))fail('escape',path)
  return stat
}
function copy(from,to){
  mkdirSync(dirname(to),{recursive:true})
  copyFileSync(from,to)
}
function walk(root,visit,prefix='',skip=()=>false){
  regular(join(root,prefix))
  for(const name of readdirSync(join(root,prefix))){
    const rel=prefix?prefix+'/'+name:name
    const stat=regular(join(root,rel))
    if(skip(rel,stat))continue
    safe(rel)
    if(stat.isDirectory())walk(root,visit,rel,skip)
    else visit(rel,stat.size)
  }
}
export function asarCli(defaultPath){
  const file=process.env.JUSCITE_ASAR_CLI
  if(!file)return defaultPath
  const entry=resolve(file)
  const root=dirname(dirname(entry))
  const pkg=read(join(root,'package.json'))
  if(pkg.name!=='@electron/asar'||pkg.version!=='4.3.2'||pkg.bin!=='./bin/asar.mjs'||entry!==join(root,'bin','asar.mjs')||realpathSync.native(entry).toLowerCase()!==entry.toLowerCase())fail('asar_cli',entry)
  return entry
}

export function verifyPluginDependencies(pluginRoot){
  const runtime=resolve(pluginRoot,'../..')
  const {satisfies}=createRequire(join(runtime,'package.json'))('semver')
  for(const {source} of read(join(pluginRoot,'plugins.json')).plugins){
    const meta=read(join(pluginRoot,source,'package.json'))
    for(const [name,range] of Object.entries(meta.dependencies||{})){
      if(!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name))fail('dependency',name)
      const path=join(runtime,'node_modules',name,'package.json')
      if(!existsSync(path)||!satisfies(read(path).version,range))fail('dependency',source+'/'+name+'@'+range+' (run gate deps before repacking)')
    }
  }
}

// The files allowlist can omit a transitive import even when every selected
// byte survived npm and ASAR. Resolve entries in the final unpacked tree,
// after the shims are in place, in a child so native DLLs are released.
export function verifyPluginEntrypoints(root) {
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { readFileSync } from 'node:fs'
    import { pathToFileURL } from 'node:url'
    import { resolve } from 'node:path'
    const read = file => JSON.parse(readFileSync(file, 'utf8'))
    for (const { source } of read('plugins.json').plugins) {
      const pkg = read(resolve(source, 'package.json'))
      await import(pathToFileURL(resolve(source, pkg.exports['.'])))
      console.log('[packaged import]', source)
    }
  `], {cwd: root, windowsHide: true, stdio: 'inherit', env: {...process.env, JUSCITE_SKIP_LOCAL_ENV: '1'}})
}

function run(cwd,args,env={}){
  return execFileSync(process.execPath,args,{cwd,env:{...process.env,...env},windowsHide:true,
    encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024})
}
function offline(cwd,scratch,...args){
  if(!npm)fail('npm','local npm-cli.js missing')
  const empty=join(scratch,'empty.rc')
  return run(cwd,[npm,...args,'--ignore-scripts','--offline','--no-audit','--no-fund','--no-update-notifier',
    '--userconfig',empty,'--globalconfig',empty+'.global','--logs-dir',scratch,'--workspaces=false'])
}

// MemOS is a nested distribution. Build from the locked source in a clean tree,
// then replace the build dependencies with a production-only install.
function memory(src,dst,scratch){
  const root=join(scratch,'mem')
  const sources=/^(?:(?:core|agent-contract|server|bridge|scripts|adapters\/(?:host-bridge|deepseek-harness))\/.*\.(?:ts|json|sql)|bridge\.[cm]ts|package(?:-lock)?\.json|tsconfig(?:\.build)?\.json|scripts\/copy-runtime-assets\.cjs)$/
  walk(src,rel=>{if(sources.test(rel))copy(join(src,rel),join(root,rel))},'',
    rel=>excluded(rel)||/^(?:node_modules|dist|\.npmrc|npm-build\d*\.log|viewer|website|docs)$/.test(rel))
  offline(root,scratch,'ci','--include=dev')
  run(root,['node_modules/typescript/bin/tsc','-p','tsconfig.build.json','--sourceMap','false','--declarationMap','false','--declaration','false'])
  run(root,['scripts/copy-runtime-assets.cjs'])
  // The Juscite host always supplies its own dense provider (knowledge/memory/index.js).
  // Upstream's standalone MiniLM provider is needed for compilation only. Change
  // the scratch install plan after tsc, keeping the vendored source and lock intact.
  const plan=join(root,'package.json'), pkg=read(plan), standalone='@huggingface/transformers'
  if(pkg.dependencies[standalone]!=='4.2.0'||standalone in pkg.devDependencies)fail('memory_dependency',standalone)
  pkg.devDependencies[standalone]=pkg.dependencies[standalone]
  delete pkg.dependencies[standalone]
  write(plan,pkg)
  offline(root,scratch,'ci','--omit=dev','--no-bin-links')
  for(const name of [standalone,'sharp','@img/sharp-win32-x64']){
    if(existsSync(join(root,'node_modules',name)))fail('memory_unexpected_dependency',name)
  }
  for(const rel of ['package.json','package-lock.json'])copy(join(root,rel),join(dst,rel))
  for(const name of ['dist','node_modules']){
    walk(join(root,name),rel=>copy(join(root,name,rel),join(dst,name,rel)),'',
      rel=>excluded(rel)||rel==='.package-lock.json'||/\.d\.[cm]?ts$|\.map$/.test(rel))
  }
  if(!existsSync(join(dst,'dist/core/pipeline/memory-core.js')))fail('missing','MemOS core')
  run(dst,['--input-type=module','-e',"await import('./dist/core/pipeline/memory-core.js');const {default:Database}=await import('better-sqlite3');const db=new Database(':memory:');db.prepare('select 1').get();db.close()"])
}

// KS vendors its runtime directly. npm pack never includes nested node_modules.
function knowledge(src,dst){
  const modules=read(new URL('./ks-vendor.json',import.meta.url))
  const vendor='ks/node_modules'
  regular(join(src,'ks'));regular(join(src,vendor))
  for(const [key,version] of Object.entries(modules)){
    safe(key)
    const dir=join(src,vendor,key)
    if(key.includes('/'))regular(dirname(dir))
    regular(dir);regular(join(dir,'package.json'))
    const pkg=read(join(dir,'package.json'))
    if(pkg.version!==version || pkg.name!==key)fail('vendor',key)
    walk(dir,rel=>{
      if(/(?:^|\/)(?:LICENSE|NOTICE|AUTHOR|COPYING|COPYRIGHT)|\.(?:[cm]?js|json|node|wasm|proto|ttf|icc|bcmap|pfb|css|png|svg|bmp|gif|ejs|csv|txt|html)$/i.test(rel))
        copy(join(dir,rel),join(dst,vendor,key,rel))
    },'',rel=>excluded(rel)||rel==='node_modules')
  }
}
function targets(value){
  if(typeof value==='string')return [value.replace(/^\.\//,'')]
  return Object.values(value||{}).flatMap(targets)
}
// These subtrees have one owner, the renderer. Refuse a stale, incomplete or
// modified renderer copy before omitting the plugin copy, and after unpack.
const editorRoots = ['onlyoffice', 'docxodus', 'office-pdf']
const rendererOnly = rel => editorRoots.some(name => rel === 'client/vendor/' + name)
export function verifyEditorAssets(source, served) {
  const pending = new Set()
  for (const dir of editorRoots) regular(join(source, dir))
  walk(source, rel => {
    const file = join(served, rel)
    if (!existsSync(file) || !regular(file).isFile() || !readFileSync(join(source, rel)).equals(readFileSync(file)))
      fail('editor_mismatch', rel)
    pending.add(rel)
  })
  walk(served, rel => { if (!pending.delete(rel)) fail('editor_extra', rel) })
  if (pending.size) fail('editor_missing', pending.values().next().value)
}

// Voice models are downloaded separately (de97f38e). Local inference caches
// and interrupted downloads must never enter the release through voice/**.
const localVoice = rel => /^voice\/models\/[^/]+\.onnx(?:\.part(?:\..*)?)?$/i.test(rel)
async function pack(name,src,dst,scratch){
  regular(src);regular(join(src,'package.json'))
  const pkg=read(join(src,'package.json'))
  if(!Array.isArray(pkg.files)||!pkg.files.length)fail('manifest',name)
  const exports=targets(pkg.exports)
  const list=[...pkg.files,...exports,'package.json'].map(x=>x.replace(/^\.\//,'').replace(/\/(?:\*\*)?$/,''))
  for(const path of list)safe(path)
  const allowed=rel=>list.some(path=>rel===path||rel.startsWith(path+'/'))
  const input=join(scratch,'input',name)
  const selected=new Set()
  const mem=name==='knowledge' && (list.includes('upstream/MemOS') || list.includes('upstream')) && existsSync(join(src,'upstream/MemOS'))
  const ks=name==='knowledge' && list.includes('ks')
  walk(src,rel=>{
    if(!allowed(rel))return
    copy(join(src,rel),join(input,rel))
    selected.add(rel)
  },'',rel=>{
    if(name==='docs' && rendererOnly(rel))return true
    if(name==='cases' && rel==='viz/build-client.mjs')return true
    if(name==='workspace' && localVoice(rel))return true
    if(rel==='node_modules' || (ks && rel==='ks/node_modules') || (mem && rel==='upstream/MemOS/node_modules') || (name==='schedule-links' && rel==='vendor/@deepseek-ai/dsh-util-time/node_modules')){
      if(existsSync(join(src,rel,'.cache')))fail('private_file',name+'/'+rel+'/.cache')
      return true
    }
    if(/(^|\/)demos?(\/|$)/i.test(rel))return true
    if(mem && rel.startsWith('upstream/MemOS/') && !/^upstream\/MemOS\/(?:LICENSE.txt|README.md|templates)$/.test(rel) && !rel.startsWith('upstream/MemOS/templates/'))return true
    return excluded(rel)
  })
  for(const path of list){
    if(excluded(path)||(name==='docs' && rendererOnly(path))||(path==='vendor/native' && name==='workspace'))continue
    if(!selected.has(path) && !Array.from(selected).some(f=>f.startsWith(path+'/')))fail('missing',name+'/'+path)
  }
  for(const path of exports)if(!selected.has(path))fail('missing',name+'/'+path)
  // npm does not union exports into files. Expand only the temporary manifest
  // and restore the original package.json bytes after verifying the archive.
  if(exports.some(p=>!pkg.files.includes(p)))write(join(input,'package.json'),{...pkg,files:[...new Set([...pkg.files,...exports])]})
  const [record]=JSON.parse(offline(input,scratch,'pack','--json','--pack-destination',scratch))
  safe(record.filename)
  const file=join(scratch,record.filename)
  mkdirSync(dst,{recursive:true})
  const tar=createRequire(npm)('tar')
  let bad
  await tar.x({file,cwd:dst,strip:1,strict:true,filter(path,entry){
    const rel=path.replace(/^package\//,'')
    if(!path.startsWith('package/')||entry.type!=='File'||!selected.has(rel)){
      bad=path
      return false
    }
    return true
  }})
  if(bad)fail('escape',bad)
  for(const rel of selected){
    const result=join(dst,rel)
    if(!existsSync(result)||!readFileSync(result).equals(readFileSync(join(input,rel))))fail('pack',name+'/'+rel)
  }
  copy(join(src,'package.json'),join(dst,'package.json'))
  if(mem){
    // NSIS 7z extraction goes through $PLUGINSDIR/7z-out. At 205..211
    // relative characters three nested files were silently lost. Move the
    // complete vendor root, including its original license, without pruning.
    const compact=join(dst,'mem')
    if(existsSync(compact))fail('extra',compact)
    renameSync(join(dst,'upstream/MemOS'),compact)
    memory(join(src,'upstream/MemOS'),compact,scratch)
  }
  if(ks)knowledge(src,dst)
  if(name==='schedule-links'){
    const vendor=join(dst,'vendor/@deepseek-ai/dsh-util-time')
    const lock=read(new URL('./schedule-time-lock.json',import.meta.url))
    const manifest=lock.packages['']
    for(const [key,version] of Object.entries(read(join(vendor,'package.json')).dependencies)){
      if(manifest.dependencies[key]!==version)fail('vendor',key)
    }
    const work=join(scratch,'time')
    mkdirSync(work)
    write(join(work,'package.json'),manifest)
    write(join(work,'package-lock.json'),lock)
    offline(work,scratch,'ci','--omit=dev','--no-bin-links')
    for(const [key,version] of Object.entries(manifest.dependencies)){
      const dep=join(work,'node_modules',key)
      const meta=read(join(dep,'package.json'))
      if(meta.name!==key||meta.version!==version||!readdirSync(dep).some(file=>/^licen[cs]e(\.txt)?$/i.test(file)))fail('vendor',key)
      walk(dep,rel=>copy(join(dep,rel),join(vendor,'node_modules',key,rel)),'',rel=>excluded(rel)||/\.d\.ts$|\.map$/.test(rel))
    }
  }
}


function inventory(root){
  const entries=new Map()
  walk(root,(path,bytes)=>{
    if(excluded(path))fail('private_file',path)
    entries.set(path,bytes)
  })
  return entries
}
export function verifyPluginStage(staged,other){
  const expected=inventory(staged),actual=inventory(other)
  for(const [rel,size] of expected){
    if(actual.get(rel)!==size || !readFileSync(join(staged,rel)).equals(readFileSync(join(other,rel))))fail('mismatch',rel)
  }
  if(actual.size!==expected.size)fail('extra',Array.from(actual.keys()).find(k=>!expected.has(k)))
}
export async function stagePlugins({pluginsRoot,outDir,stageSandbox,rendererDocs}){
  pluginsRoot=resolve(pluginsRoot);outDir=resolve(outDir)
  const sibling=dirname(outDir)
  const nested=(a,b)=>{const r=relative(a,b);return r===''||(!r.startsWith('..'+sep)&&r!=='..'&&!/^[a-z]:/i.test(r))}
  if(nested(pluginsRoot,outDir)||nested(outDir,pluginsRoot))fail('escape',outDir)
  for(const path of [pluginsRoot,outDir]){
    let p=path
    while(!existsSync(p)&&dirname(p)!==p)p=dirname(p)
    if(realpathSync.native(p).toLowerCase()!==p.toLowerCase())fail('escape',p)
  }
  const manifest=join(pluginsRoot,'plugins.json')
  regular(manifest)
  const {plugins}=read(manifest)
  if(!Array.isArray(plugins)||!plugins.length)fail('manifest','plugins.json')
  const names=new Set()
  for(const {source} of plugins){
    if(!/^[a-z0-9][a-z0-9_-]*$/.test(source)||typeof source!=='string'||names.has(source)||source==='node_modules')fail('escape',source)
    names.add(source)
  }
  mkdirSync(sibling,{recursive:true})
  const scratch=mkdtempSync(join(tmpdir(),'juscite-pack-'))
  const fresh=mkdtempSync(join(sibling,'.plugin-stage-'))
  const result=[]
  try{
    copy(manifest,join(fresh,'plugins.json'))
    for(const plugin of names){
      const dst=join(fresh,plugin)
      if(plugin==='docs')verifyEditorAssets(join(pluginsRoot,'docs/client/vendor'),rendererDocs)
      await pack(plugin,join(pluginsRoot,plugin),dst,scratch)
      if(plugin==='workspace')stageSandbox?.(join(dst,'vendor/native'))
      const entries=inventory(dst)
      result.push({plugin,files:entries.size,bytes:Array.from(entries.values()).reduce((a,b)=>a+b,0)})
    }
    // Replace only the dedicated plugin output, after all plugins have passed.
    const prior=fresh+'.previous'
    if(existsSync(outDir)){
      regular(outDir)
      if(readdirSync(outDir).length && !existsSync(join(outDir,'plugins.json')))fail('escape',outDir)
      renameSync(outDir,prior)
    }
    try{renameSync(fresh,outDir)}catch(error){
      if(existsSync(prior))renameSync(prior,outDir)
      throw error
    }
    if(existsSync(prior))rmSync(prior,{recursive:true,force:true,maxRetries:3})
    return result
  }finally{
    rmSync(scratch,{recursive:true,force:true,maxRetries:3})
    rmSync(fresh,{recursive:true,force:true,maxRetries:3})
  }
}
async function selftest(){
  const root=mkdtempSync(join(tmpdir(),'stage-fixture-'))
  try{
    const pluginsRoot=join(root,'src'),outDir=join(root,'app','plugins')
    const source=join(pluginsRoot,'demo')
    mkdirSync(source,{recursive:true})
    write(join(pluginsRoot,'plugins.json'),{plugins:[{source:'demo'}]})
    const input={pluginsRoot,outDir}
    const pkg={name:'demo',version:'1.0.0',files:['client','worker.js','vendor/**'],exports:{'.':'./index.js'},scripts:{prepack:'exit 1'}}
    write(join(source,'package.json'),pkg)
    for(const f of ['index.js','worker.js','client/view.js','vendor/tool.js','vendor/tests/test.js','ignored.txt']){
      mkdirSync(dirname(join(source,f)),{recursive:true})
      writeFileSync(join(source,f),'synthetic')
    }
    for(const rel of ['.env','案件样例/one.txt','vendor/run.log','vendor/node_modules/.cache/one']){
      const file=join(source,rel)
      mkdirSync(dirname(file),{recursive:true});writeFileSync(file,'synthetic-private')
      await assert.rejects(stagePlugins(input),/staging_private_file_error/)
      assert.equal(existsSync(outDir),false)
      rmSync(join(source,rel.startsWith('vendor/node_modules')?'vendor/node_modules':rel.startsWith('案件')?'案件样例':rel),{recursive:true,force:true})
    }
    console.log('A staging_private_file_error PASS')
    const link=join(source,'vendor','escape')
    symlinkSync(root,link,process.platform==='win32'?'junction':'dir')
    await assert.rejects(stagePlugins(input),/staging_escape_error/)
    rmSync(link)
    write(join(source,'package.json'),{...pkg,files:[...pkg.files,'../outside']})
    await assert.rejects(stagePlugins(input),/staging_escape_error/)
    console.log('B staging_escape_error PASS')
    write(join(source,'package.json'),pkg)
    const [{files,bytes}]=await stagePlugins(input)
    const dist=join(outDir,'demo')
    assert.deepEqual(Array.from(inventory(dist).keys()).sort(),['client/view.js','index.js','package.json','vendor/tool.js','worker.js'])
    assert.equal(files,5);assert.ok(bytes>0)
    const other=join(root,'unpacked')
    walk(outDir,rel=>copy(join(outDir,rel),join(other,rel)))
    verifyPluginStage(outDir,other)
    writeFileSync(join(other,'demo/vendor/tool.js'),'SYNTHETIC')
    assert.throws(()=>verifyPluginStage(outDir,other),/staging_mismatch_error: demo\/vendor\/tool.js/)
    console.log('C npm pack, staged bytes and damaged vendor detection PASS')
    const editorSource=join(root,'editor'),served=join(root,'renderer')
    for(const name of editorRoots){
      const file=join(editorSource,name,'asset.js')
      mkdirSync(dirname(file),{recursive:true});writeFileSync(file,'synthetic')
      copy(file,join(served,name,'asset.js'))
    }
    verifyEditorAssets(editorSource,served)
    const asset=join(served,'onlyoffice','asset.js')
    writeFileSync(asset,'SYNTHETIC')
    assert.throws(()=>verifyEditorAssets(editorSource,served),/staging_editor_mismatch/)
    rmSync(asset)
    assert.throws(()=>verifyEditorAssets(editorSource,served),/staging_editor_mismatch/)
    copy(join(editorSource,'onlyoffice','asset.js'),asset)
    writeFileSync(join(served,'extra.js'),'stale')
    assert.throws(()=>verifyEditorAssets(editorSource,served),/staging_editor_extra/)
    console.log('D missing, damaged and stale renderer assets detected PASS')
    const workspace=join(pluginsRoot,'workspace')
    mkdirSync(join(workspace,'voice/models'),{recursive:true})
    write(join(pluginsRoot,'plugins.json'),{plugins:[{source:'workspace'}]})
    write(join(workspace,'package.json'),{name:'workspace',version:'1.0.0',files:['voice']})
    for(const name of ['demo.onnx','demo.onnx.part','demo.onnx.part.123','demo.onnx.json'])
      writeFileSync(join(workspace,'voice/models',name),'synthetic')
    await stagePlugins(input)
    assert.deepEqual(readdirSync(join(outDir,'workspace/voice/models')),['demo.onnx.json'])
    console.log('E user voice downloads excluded PASS')
  } finally {rmSync(root,{recursive:true,force:true,maxRetries:3})}
}
if(import.meta.main && process.argv[2]==='--selftest')await selftest()


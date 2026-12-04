/** Compatibility entrypoints reuse canonical assertions without claiming the old contract passed. */
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const probes=fileURLToPath(new URL('.',import.meta.url)),repo=dirname(probes.replace(/[\\/]$/,''))
export function runContractAlias(legacy,suites){
 const entry=JSON.parse(readFileSync(join(probes,'retired-contracts.json'),'utf8')).probes[legacy]
 if(!entry||!entry.assertions.length)throw Error('legacy_mapping_missing:'+legacy)
 const counts=Object.fromEntries(['historical','partial','active'].map(status=>[status,entry.assertions.filter(item=>item.status===status).length]))
 console.log('LEGACY_CONTRACT '+legacy+' '+JSON.stringify(counts)+'; see retired-contracts.json. Canonical assertions are reused, not additional independent coverage.')
 const engine=process.argv[2]||join(repo,'vendor/anonymizer-runtime'),node=Number(process.versions.node.split('.')[0])>=26?process.execPath:join(dirname(engine),'node-runtime/node.exe')
 const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
 env.JUSCITE_SKIP_LOCAL_ENV='1'
 for(const suite of suites){
  if(suite.engine&&!existsSync(join(engine,'packages/engine/dist/cli/lca.js')))throw Error('explicit_public_engine_stage_required:'+engine)
  console.log('CURRENT_CANONICAL '+suite.file)
  const result=spawnSync(node,[join(probes,suite.file),...(suite.engine?[engine]:[])],{env,windowsHide:true,stdio:'inherit',timeout:240000})
  if(result.error)throw result.error
  if(result.status!==0){process.exitCode=result.status??1;return}
 }
}

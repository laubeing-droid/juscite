/** P09-W51（A1312/A1158）：庭审对抗图一条命令管线（固定技能/脚本，需律师确认）。
 * 外层只接显式 trialSpec（由事实底稿判断投影成的矩阵 JSON），写进本次运行目录后跑
 * viz-trial-confrontation-master/scripts/pipeline.py；阶段状态经 record.stdoutTail 的
 * VIZ_STAGE 行与 VIZ_RESULT 行可见，产物经 viz-run/artifact 按相对名读取，取消走 viz-run/cancel。 */
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fail} from './env.js'

const SKILL='viz-trial-confrontation-master', SCRIPT='scripts/pipeline.py'
const FORMATS=/^(?:[123](?:,[123])*|全部|all|所有)$/i

function normalize(input){
  if(input.args!==undefined||input.skill!==undefined&&input.skill!==SKILL||
     input.script!==undefined&&input.script!==SCRIPT)fail('trial_fixed_script',403)
  const spec=input.trialSpec
  if(!spec||typeof spec!=='object'||Array.isArray(spec)||!spec.matrix||
     typeof spec.matrix!=='object'||Array.isArray(spec.matrix))fail('trial_spec_invalid')
  const matrix=spec.matrix
  if(!Array.isArray(matrix.parts)||matrix.parts.length>60)fail('trial_spec_invalid')
  let size
  try{size=Buffer.byteLength(JSON.stringify(matrix),'utf8')}catch{fail('trial_spec_invalid')}
  if(size>2*1024*1024)fail('trial_spec_too_large',413)
  const formats=spec.formats===undefined?'2':String(spec.formats)
  if(!FORMATS.test(formats))fail('trial_formats_invalid')
  return {matrix,formats,timeoutSeconds:input.timeoutSeconds??300}
}

export function createTrial(start){
  return async(input,binding)=>{
    const spec=normalize(input)
    const item=await start({skill:SKILL,script:SCRIPT,args:['trial.json','out',spec.formats],
      timeoutSeconds:spec.timeoutSeconds,runId:input.runId},binding,null,{
      setup(cwd){writeFileSync(join(cwd,'trial.json'),JSON.stringify(spec.matrix),{flag:'wx'})}
    })
    return {ok:true,runId:item.record.runId}
  }
}

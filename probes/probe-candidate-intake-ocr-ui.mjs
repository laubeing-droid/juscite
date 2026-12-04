#!/usr/bin/env node
/** Actual candidate AppDrawer/intake/preload/local OCR; no configured model or business mock. */
// @cat: 守卫
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
import {withCandidatePage} from './candidate-product-rig.mjs'

const appDir=resolve(process.argv[2]||'')
assert.ok(process.argv[2],'usage: node probes/probe-candidate-intake-ocr-ui.mjs <app-dir>')
const planned=['unconfigured-offline-entry','document-rejection','real-image-ocr','real-scan-ocr','local-job-cancel','smart-fallback-human-draft','human-confirmation-required','sole-case-and-tasks']
const rows=new Map();let current,artifact,failure
const check=(id,ok)=>{rows.set(id,{id,status:ok?'PASS':'FAIL'});console.log((ok?'PASS ':'FAIL ')+id);assert.ok(ok,id);current=null}
try{
 await withCandidatePage(appDir,async({page,root})=>{
  artifact=root;page.setDefaultTimeout(15000)
  const button=name=>page.getByRole('button',{name,exact:true}),label=name=>page.getByLabel(name,{exact:true})
  const api=path=>page.evaluate(async path=>{const value=await window.dsGui.runtimeRequest(path,'GET');assertNative(value);function assertNative(value){if(!value.ok)throw Error('native owner '+value.status)}return JSON.parse(value.body)},path)
  const open=async key=>{await page.locator('[data-u6-activity-rail]').getByRole('button',{name:'应用',exact:true}).click();await page.locator('[data-app-drawer-row="plugin:'+key+'"]').click()}
  current='unconfigured-offline-entry'
  const setup=page.getByRole('dialog').filter({has:page.locator('#initial-setup-title')});if(await setup.isVisible())await setup.getByRole('button',{name:'关闭',exact:true}).first().click()
  assert.equal((await api('/v1/runtime/models')).configured,false)
  await open('workspace-privacy');await button('一键开启隐私保护').click();await button('关闭隐私保护').waitFor()
  assert.equal((await api('/v1/juscite.airplane.gate/state')).enabled,true)
  await open('case-intake');await page.getByRole('heading',{name:'智能录入建档',exact:true}).waitFor()
  check('unconfigured-offline-entry',await button('解析文档为文字（OCR）').isVisible()&&!(await api('/v1/runtime/models')).configured)
  const text='【北京市朝阳区人民法院】原告合成林安宁，被告合成赵明远，买卖合同纠纷，定于2026年12月18日09:30开庭。标的额：12万元。'
  const textFile=join(root,'合成法院短信.txt');writeFileSync(textFile,text)
  const python=join(appDir,'resources/office-runtime/python/python.exe')
  const create=spawnSync(python,['-I','-B','-X','utf8','-c',`from PIL import Image,ImageDraw,ImageFont\nfrom pathlib import Path\np=Path(${JSON.stringify(root)})\nim=Image.new('RGB',(1300,400),'white');d=ImageDraw.Draw(im);f=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',55)\nd.multiline_text((50,40),'SYNTHETIC 12368\\n合成材料 北京市朝阳区人民法院\\n2026年12月18日 开庭',font=f,fill='black',spacing=20)\nim.save(p/'synthetic.png');im.save(p/'scanned.pdf','PDF',resolution=200)\nim.save(p/'cancel.pdf','PDF',resolution=200,save_all=True,append_images=[im]*15)`],{windowsHide:true,encoding:'utf8'})
  assert.equal(create.status,0,create.stderr)
  const parse=async(path,note)=>{
   await label('选择本机解析文档').setInputFiles(path)
   await page.getByRole('status').filter({hasText:'正在本机解析文档'}).waitFor()
   await page.getByRole('status').filter({hasText:note}).waitFor({timeout:60000})
  }
  current='document-rejection'
  await label('来件原文').fill('合成保留原文，不应由失败作业覆盖')
  const unsupported=join(root,'unsupported.bin');writeFileSync(unsupported,'synthetic unsupported file')
  await label('选择本机解析文档').setInputFiles(unsupported);await page.getByRole('alert').filter({hasText:'文档类型不支持'}).waitFor()
  check('document-rejection',(await label('来件原文').inputValue())==='合成保留原文，不应由失败作业覆盖')
  for(const[id,file]of [['real-image-ocr','synthetic.png'],['real-scan-ocr','scanned.pdf']]){
   current=id;await parse(join(root,file),'已完成本机OCR')
   const value=(await label('来件原文').inputValue()).replace(/\s/g,'')
   check(id,value.includes('12368')&&value.includes('人民法院')&&(await api('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases')).count===0)
  }
  current='local-job-cancel'
  const retained=await label('来件原文').inputValue()
  await label('选择本机解析文档').setInputFiles(join(root,'cancel.pdf'))
  await page.getByRole('status').filter({hasText:'正在本机解析文档'}).waitFor();await button('取消文档解析').click()
  await page.getByRole('status').filter({hasText:'识别已取消'}).waitFor()
  check('local-job-cancel',await label('来件原文').inputValue()===retained&&(await api('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases')).count===0)
  current='smart-fallback-human-draft'
  await parse(textFile,'已读取文档文字层');assert.equal(await label('来件原文').inputValue(),text)
  await page.getByRole('radio',{name:'智能优先',exact:true}).check();await button('识别并生成待核草稿').click()
  const draft=label('人审草稿');await draft.waitFor()
  check('smart-fallback-human-draft',(await draft.innerText()).includes('离线规则')&&await draft.getByLabel('委托人',{exact:true}).inputValue()==='合成林安宁'&&!(await api('/v1/runtime/models')).configured)
  current='human-confirmation-required'
  check('human-confirmation-required',await draft.getByRole('button',{name:'保存人审并建档',exact:true}).isDisabled()&&(await api('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases')).count===0)
  current='sole-case-and-tasks'
  await draft.getByLabel('来件标题',{exact:true}).fill('合成本机OCR建档')
  await draft.getByLabel('拟建案件名称',{exact:true}).fill('合成本机OCR案件')
  await draft.getByLabel('案件程序类型',{exact:true}).selectOption('civil_first')
  await draft.getByLabel('我方地位',{exact:true}).fill('原告代理人')
  await draft.getByRole('checkbox',{name:'我已逐项核对原文、身份、日期、标的额与待办，确认按此草稿建档',exact:true}).check()
  await draft.getByRole('button',{name:'保存人审并建档',exact:true}).click();await button('打开关联案件').waitFor()
  const records=(await api('/v1/dsh/plugin-api/api/juscite-cases/intake')).records,record=records.find(row=>row.title==='合成本机OCR建档')
  assert.ok(record?.case_id)
  const detail=await api('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id='+record.case_id),tasks=await api('/v1/dsh/plugin-api/api/juscite-butler/tasks?caseId='+record.case_id)
  check('sole-case-and-tasks',record.text===text&&detail.nodes.length>=23&&tasks.tasks.some(task=>task.origin?.kind==='case-node')&&(await api('/v1/juscite.airplane.gate/state')).enabled)
  await page.screenshot({path:join(root,'intake-local-ocr-final.png')})
 })
}catch(error){failure=error;if(current&&!rows.has(current))rows.set(current,{id:current,status:'FAIL',detail:error.message});console.error(error.stack);process.exitCode=1}
finally{
 const checks=planned.map(id=>rows.get(id)||{id,status:'NOT_RUN'})
 if(artifact)writeFileSync(join(artifact,'intake-ocr-ui-results.json'),JSON.stringify({syntheticOnly:true,installed:false,checks,failure:failure?.message},null,2))
 console.log('CANDIDATE-INTAKE-OCR '+checks.filter(row=>row.status==='PASS').length+'/'+planned.length+' PASS; '+checks.filter(row=>row.status==='FAIL').length+' FAIL; '+checks.filter(row=>row.status==='NOT_RUN').length+' NOT_RUN')
}

"""Actual P page, cases conversion and Butler tasks. All contents are synthetic."""
import json,os,sys
from pathlib import Path
from urllib.request import Request,urlopen
from playwright.sync_api import sync_playwright
origin,artifacts,cookie=sys.argv[1:4]
passed=failed=0
def check(name,value):
 global passed,failed
 print(('PASS ' if value else 'FAIL ')+name,flush=True)
 if value:passed+=1
 else:failed+=1
def rpc(path,body=None):
 with urlopen(Request(origin+path,data=None if body is None else json.dumps(body).encode(),headers={'content-type':'application/json','cookie':cookie})) as response:return json.load(response)
def owner(path,body=None):return rpc('/v1/dsh/plugin-api/api/juscite-cases'+path,body)
with sync_playwright() as p:
 executable=next(Path(os.environ['PLAYWRIGHT_BROWSERS_PATH']).glob('chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe'))
 browser=p.chromium.launch(executable_path=str(executable),headless=True);context=browser.new_context(viewport={'width':1360,'height':1000},locale='zh-CN');context.add_cookies([{'name':cookie.split('=')[0],'value':cookie.split('=')[1],'url':origin}]);page=context.new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
 try:
  page.goto(origin);main=page.get_by_role('main',name='智能录入建档');main.get_by_role('heading',name='智能录入建档',exact=True).wait_for();page.wait_for_function("document.body.textContent.includes('模型已配置')")
  page.get_by_role('button',name='打开工作台首页',exact=True).click();page.get_by_role('main',name='工作台首页').get_by_role('button',name='智能录入建档',exact=True).click();main=page.get_by_role('main',name='智能录入建档');main.get_by_role('heading',name='智能录入建档',exact=True).wait_for()
  check('third-home-shortcut-opens-real-intake',page.evaluate("window.__navigation.key==='case-intake'"))
  check('normal-application-only-intake-slot',page.evaluate("window.__slots.some(x=>x.key==='case-intake'&&x.scope==='application'&&x.category==='cases')"))
  check('three-real-modes-no-retired-tabs',main.get_by_role('radio').count()==3 and main.get_by_role('tab').count()==0 and '智能添加任务' not in main.inner_text() and '材料识别与归档' not in main.inner_text())
  check('five-complete-sample-chips',main.get_by_label('合成示例').get_by_role('button').count()==5)
  check('default-limited-name-protection-explicit',main.get_by_role('checkbox',name='模型调用前辅助替换已登记的至少3字姓名（默认开启）',exact=True).is_checked() and '不处理电话、证号、地址、金额、证据和图片' in main.inner_text())
  main.get_by_role('radio',name='纯离线规则',exact=True).check();main.get_by_role('button',name='收到判决书',exact=True).click();main.get_by_role('button',name='识别并生成待核草稿',exact=True).click();review=main.get_by_label('人审草稿');review.wait_for()
  check('offline-judgment-has-no-guessed-due',review.get_by_label('待办日期 1',exact=True).input_value()=='' and '离线规则' in review.inner_text())
  check('human-confirmation-required-before-convert',review.get_by_role('button',name='保存人审并建档',exact=True).is_disabled())
  before=owner('/workbench/cases')['count'];review.get_by_label('来件标题',exact=True).fill('合成人审判决来件');review.get_by_role('button',name='登记为待复核来件',exact=True).click();main.get_by_text('已登记到原案件库，保留待复核状态；尚未建案。',exact=True).wait_for()
  saved=next(row for row in owner('/intake')['records'] if row['title']=='合成人审判决来件');check('registration-persists-source-not-case',owner('/workbench/cases')['count']==before and saved['status']=='pending' and saved['text'].startswith('原告林安宁'))
  check('pending-badge-is-owner-count',main.get_by_label('待复核来件数').inner_text().startswith(str(owner('/intake')['pending'])))
  page.reload();main=page.get_by_role('main',name='智能录入建档');main.get_by_role('button',name='合成人审判决来件',exact=True).click();review=main.get_by_label('人审草稿');review.wait_for()
  check('reopen-has-durable-original-and-draft',main.get_by_label('来件原文',exact=True).input_value()==saved['text'] and review.get_by_label('标的额（元；未知留空）',exact=True).input_value()=='')
  review.get_by_label('案件程序类型',exact=True).select_option('civil_first');review.get_by_label('拟建案件名称',exact=True).fill('合成人审实际建档案件');review.get_by_label('委托人',exact=True).fill('合成林安宁');review.get_by_label('对方主体',exact=True).fill('合成赵明远');review.get_by_label('标的额（元；未知留空）',exact=True).fill('0');review.get_by_label('我方地位',exact=True).fill('原告代理人')
  review.get_by_label('来件处理日（明确日期，可留空）',exact=True).fill('2026-12-09');review.get_by_role('checkbox',name='我已逐项核对原文、身份、日期、标的额与待办，确认按此草稿建档',exact=True).check()
  rpc('/__control',{'taskFailure':True});review.get_by_role('button',name='保存人审并建档',exact=True).click();main.get_by_text('案件与来源节点已保存；1项待办尚待同步，可重试既有来源。',exact=True).wait_for()
  converted=owner('/intake/item?id='+saved['id']);case_id=converted['intake']['case_id'];check('real-conversion-case-node-partial-is-honest',converted['intake']['status']=='converted' and owner('/workbench/cases')['count']==before+1 and converted['pendingTasks']==1 and len(owner('/workbench/case?id='+case_id)['nodes'])==24)
  check('converted-source-locked',review.get_by_label('委托人',exact=True).is_disabled() and main.get_by_label('来件原文',exact=True).is_disabled())
  rpc('/__control',{'taskFailure':False});review.get_by_role('button',name='重试既有待办同步',exact=True).click();main.get_by_text('既有待办已关联；未重复建案或工作节点。',exact=True).wait_for();recovered=owner('/intake/item?id='+saved['id'])
  check('retry-binds-real-task-without-duplicate-case-or-node',recovered['pendingTasks']==0 and owner('/workbench/cases')['count']==before+1 and len(owner('/workbench/case?id='+case_id)['nodes'])==24 and recovered['intake']['task_links'][0]['task_id'])
  task_id=recovered['intake']['task_links'][0]['task_id'];review.get_by_role('button',name='查看待办',exact=True).click();page.wait_for_function("window.__navigation?.key==='butler-tasks'")
  check('exact-real-task-navigation',page.evaluate('window.__navigation.value.sourceId')==task_id and page.evaluate('window.__navigation.value.caseId')==case_id)
  page.get_by_role('button',name='返回智能录入',exact=True).click();main=page.get_by_role('main',name='智能录入建档');main.get_by_role('button',name='合成人审判决来件',exact=True).click();main.get_by_role('button',name='打开关联案件',exact=True).click();page.wait_for_function("window.__navigation?.key==='juscite-cases-workbench'")
  check('real-case-navigation',page.evaluate('window.__navigation.value.caseId')==case_id)
  page.get_by_role('button',name='返回智能录入',exact=True).click();main=page.get_by_role('main',name='智能录入建档');main.get_by_role('button',name='合成人审判决来件',exact=True).click();main.get_by_role('button',name='归档来件',exact=True).click();main.get_by_label('归档范围',exact=True).select_option('archived');main.get_by_role('button',name='合成人审判决来件',exact=True).wait_for();check('archive-is-real-intake-only',owner('/intake/item?id='+saved['id'])['intake']['archived'] is True and recovered['pendingTasks']==0)
  main.get_by_role('button',name='新建来件',exact=True).click();main.get_by_role('radio',name='纯离线规则',exact=True).check();main.get_by_role('button',name='一句话说收案',exact=True).click();main.get_by_role('button',name='识别并生成待核草稿',exact=True).click();review=main.get_by_label('人审草稿');review.wait_for()
  review.get_by_label('拟建案件名称',exact=True).fill('合成在办冲突复核');review.get_by_label('委托人',exact=True).fill('合成周文博');review.get_by_label('对方主体',exact=True).fill('合成林安宁');review.get_by_label('我方地位',exact=True).fill('原告代理人');review.get_by_label('拟建档状态',exact=True).select_option('active');review.get_by_role('checkbox',name='我已逐项核对原文、身份、日期、标的额与待办，确认按此草稿建档',exact=True).check();count_before=owner('/workbench/cases')['count'];review.get_by_role('button',name='保存人审并建档',exact=True).click()
  review.get_by_text('命中现有登记线索，尚未建案。请核对当事人身份、代理关系并记录专业判断。',exact=True).wait_for();check('active-intake-preserves-real-conflict-gate',owner('/workbench/cases')['count']==count_before and '合成林安宁 · 已登记当事人' in review.inner_text())
  review.get_by_role('checkbox',name='我已完成收案专业复核',exact=True).check();review.get_by_label('专业复核理由',exact=True).fill('仅合成测试：人工复核该登记线索，非法律结论。');review.get_by_role('checkbox',name='我已逐项核对原文、身份、日期、标的额与待办，确认按此草稿建档',exact=True).check();review.get_by_role('button',name='保存人审并建档',exact=True).click();main.get_by_text('已在原案件库建档，待办已关联；关联不表示律师工作已完成。',exact=True).wait_for();check('explicit-professional-review-retries-same-intake',owner('/workbench/cases')['count']==count_before+1)
  main.get_by_role('button',name='新建来件',exact=True).click();main.get_by_role('button',name='非诉合同审查',exact=True).click();main.get_by_role('radio',name='强制模型',exact=True).check();main.get_by_role('button',name='识别并生成待核草稿',exact=True).click();review=main.get_by_label('人审草稿');review.wait_for();page.wait_for_function("document.querySelector('[aria-label=人审草稿]').textContent.includes('模型建议')")
  check('normal-model-job-becomes-human-draft',review.get_by_label('拟建案件名称',exact=True).input_value()=='合成模型案件' and review.get_by_role('button',name='保存人审并建档',exact=True).is_disabled())
  main.get_by_label('来件原文',exact=True).fill('修改后的另一份来源');check('changing-source-invalidates-recognition-receipt',review.get_by_role('button',name='登记为待复核来件',exact=True).is_disabled())
  main.get_by_role('button',name='新建来件',exact=True).click();main.get_by_role('radio',name='强制模型',exact=True).check();main.get_by_label('添加识别图片',exact=True).set_input_files({'name':'synthetic-image.png','mimeType':'image/png','buffer':__import__('base64').b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1XkAAAAASUVORK5CYII=')})
  main.get_by_text('synthetic-image.png · 查看原图',exact=True).wait_for()
  main.get_by_label('来件原文',exact=True).evaluate("(node)=>{const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1XkAAAAASUVORK5CYII='),c=>c.charCodeAt(0));const data=new DataTransfer();data.items.add(new File([bytes],'synthetic-paste.png',{type:'image/png'}));node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))}")
  main.get_by_text('synthetic-paste.png · 查看原图',exact=True).wait_for();check('synthetic-paste-event-takes-real-image-path',main.get_by_text('synthetic-paste.png · 查看原图',exact=True).count()==1)
  main.get_by_role('button',name='识别并生成待核草稿',exact=True).click();main.get_by_role('alert').filter(has_text='请先确认图片将发送给已配置视觉模型').wait_for()
  check('image-consent-is-real-before-start',not any(row.get('body',{}).get('images') and row['body'].get('confirmImageUpload') is False for row in rpc('/__state')['requests'] if row['path'].endswith('/recognize')))
  main.get_by_role('checkbox',name='我确认图片未经姓名辅助替换，将发送给已配置视觉模型进行识别',exact=True).check();main.get_by_role('button',name='识别并生成待核草稿',exact=True).click();review=main.get_by_label('人审草稿');review.wait_for();page.wait_for_function("document.querySelector('textarea').value.includes('[图片转写，待逐字人工核对]')")
  check('image-only-source-has-human-checkable-transcription',main.get_by_label('来件原文',exact=True).input_value().startswith('[图片转写，待逐字人工核对]') and review.get_by_role('button',name='保存人审并建档',exact=True).is_disabled())
  main.get_by_text('synthetic-image.png · 查看原图',exact=True).click();check('original-image-is-available-for-local-review',main.get_by_role('img',name='待核来源图片 synthetic-image.png',exact=True).is_visible())
  page.screenshot(path=str(Path(artifacts)/'intake-wide.png'),full_page=True);page.set_viewport_size({'width':390,'height':844});page.screenshot(path=str(Path(artifacts)/'intake-narrow.png'),full_page=True);check('narrow-no-horizontal-overflow',page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
  check('no-client-runtime-errors',not errors)
 except Exception as error:
  check('browser-completed-without-unexpected-error',False);print(type(error).__name__+': '+str(error)[:1500],flush=True);print('PAGE_ERRORS='+json.dumps(errors,ensure_ascii=False),flush=True);page.screenshot(path=str(Path(artifacts)/'intake-failed.png'),full_page=True)
 finally:context.close();browser.close()
print(f'BROWSER RESULT {passed}/{passed+failed} PASS; {failed} FAIL',flush=True);sys.exit(1 if failed else 0)

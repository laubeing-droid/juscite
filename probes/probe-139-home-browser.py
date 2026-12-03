"""Actual workspace/cases/calc client factories; synthetic local host and SMTP only."""
import json, os, sys, time
from pathlib import Path
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

origin, artifacts, cookie = sys.argv[1:4]
passed = failed = 0
def check(name, value):
    global passed, failed
    print(('PASS ' if value else 'FAIL ') + name, flush=True)
    if value: passed += 1
    else: failed += 1
def rpc(path, body=None):
    with urlopen(Request(origin+path, data=None if body is None else json.dumps(body).encode(), headers={'content-type':'application/json','cookie':cookie})) as response:
        return json.load(response)

with sync_playwright() as p:
    cache = Path(os.environ['PLAYWRIGHT_BROWSERS_PATH'])
    executable = next(cache.glob('chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe'))
    browser = p.chromium.launch(executable_path=str(executable), headless=True)
    context = browser.new_context(viewport={'width':1440,'height':1050}, locale='zh-CN')
    context.add_cookies([{'name':cookie.split('=')[0],'value':cookie.split('=')[1],'url':origin}])
    page = context.new_page(); errors=[]; page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        page.goto(origin)
        home=page.get_by_role('main',name='工作台首页')
        home.get_by_role('heading',name='上午好，合成首页律师').or_(home.get_by_role('heading',name='下午好，合成首页律师')).or_(home.get_by_role('heading',name='晚上好，合成首页律师')).or_(home.get_by_role('heading',name='夜深了，合成首页律师')).wait_for()
        check('normal-application-slot',page.evaluate("window.__slots.some(x=>x.key==='workspace-home'&&x.scope==='application'&&x.category==='desktop')"))
        check('all-eight-indicators-rendered',home.get_by_label('八项业务指标').locator('button').count()==8)
        check('exact-money-and-real-counts',home.get_by_label('八项业务指标').inner_text().find('1,234.56')>=0 and '754.32' in home.get_by_label('八项业务指标').inner_text() and '654.32' in home.get_by_label('八项业务指标').inner_text())
        clock=home.get_by_label('当前本机时间').inner_text();page.wait_for_function('(old)=>document.querySelector("time[aria-label=当前本机时间]").textContent!==old',arg=clock)
        check('seconds-clock-actually-ticks',clock!=home.get_by_label('当前本机时间').inner_text())
        check('case-type-uses-owning-label', '民事一审 · 3' in home.inner_text() and 'civil_first' not in home.inner_text())
        check('two-real-trend-charts',home.locator('figure svg').count()==2)
        check('four-stage-real-funnel',home.locator('.juscite-home-funnel>div').count()==4 and '潜在线索' in home.locator('.juscite-home-funnel').inner_text())
        check('distinct-urgent-and-week-reminders','逾期 1' in home.get_by_role('heading',name='今日必办',exact=True).locator('../..').inner_text() and '合成首页待办0' not in home.get_by_role('heading',name='本周提醒 · 今日起7日',exact=True).locator('../..').inner_text())
        check('three-near-fourteen-day-hearings',home.get_by_role('heading',name='未来14天开庭',exact=True).locator('../..').locator('li').count()==3)
        check('intake-shortcut-has-real-registered-owner',home.get_by_role('button',name='智能录入建档',exact=True).is_enabled() and page.evaluate("window.__slots.some(x=>x.key==='case-intake'&&x.scope==='application')"))
        home.get_by_role('heading',name='法院 Top5',exact=True).locator('../..').get_by_role('button',name='合成法院甲',exact=True).click()
        page.wait_for_function("window.__navigation?.value?.filters?.court==='合成法院甲'")
        page.wait_for_timeout(350)
        check('top-five-navigates-real-case-filter',page.evaluate("window.__navigation.key==='juscite-cases-workbench'") and '合成首页案件甲' in page.locator('body').inner_text() and '合成已结案件乙' not in page.locator('body').inner_text())
        page.get_by_role('button',name='返回工作台首页',exact=True).click();home.get_by_role('heading',name='法院 Top5',exact=True).wait_for()
        home.get_by_role('button',name='历年分析',exact=True).click();page.wait_for_function("window.__navigation?.value?.section==='history'")
        page.get_by_role('tab',name='历年趋势',exact=True).wait_for()
        check('history-shortcut-selects-real-annual-tab',page.get_by_role('tab',name='历年趋势',exact=True).get_attribute('aria-selected')=='true')
        page.get_by_role('button',name='返回工作台首页',exact=True).click();home.get_by_role('heading',name='今日必办',exact=True).wait_for()
        task=home.locator('.juscite-home-tasks li').filter(has_text='合成首页待办0')
        task.get_by_role('button',name='编辑',exact=True).click();dialog=page.get_by_role('dialog',name='编辑待办')
        check('dialog-focus-is-contained',dialog.locator('input').first.evaluate('(node)=>document.activeElement===node'))
        dialog.get_by_label('待办标题').fill('合成首页人工改名');dialog.get_by_role('button',name='保存待办',exact=True).click();home.get_by_role('button',name='合成首页人工改名',exact=True).wait_for()
        check('edit-persists-through-real-owner',any(x['title']=='合成首页人工改名' for x in rpc('/v1/dsh/plugin-api/api/juscite-butler/tasks/dashboard')['urgent']['items']))
        home.get_by_role('checkbox',name='完成 合成首页待办1',exact=True).click();page.wait_for_function("!Array.from(document.querySelectorAll('.juscite-home-tasks button')).some(x=>x.textContent==='合成首页待办1')")
        check('completion-updates-real-count',rpc('/v1/dsh/plugin-api/api/juscite-butler/tasks/dashboard')['totals']['done']==2)
        task=home.locator('.juscite-home-tasks li').filter(has_text='合成首页待办2');task.get_by_role('button',name='删除',exact=True).click();page.get_by_role('dialog',name='确认删除待办').get_by_role('button',name='确认删除',exact=True).click();page.wait_for_function("!Array.from(document.querySelectorAll('.juscite-home-tasks button')).some(x=>x.textContent==='合成首页待办2')")
        check('delete-is-explicit-and-persistent',rpc('/v1/dsh/plugin-api/api/juscite-butler/tasks/dashboard')['totals']['total']==6)
        home.locator('.juscite-home-tasks li').filter(has_text='合成首页人工改名').get_by_role('button',name='邮件',exact=True).click();dialog=page.get_by_role('dialog',name='待办邮件');dialog.get_by_label('收件人',exact=True).fill('receiver@synthetic.invalid')
        check('opening-mail-does-not-send',rpc('/__state')['smtp']==0)
        dialog.get_by_role('button',name='保存本机草稿',exact=True).click();dialog.get_by_role('button',name='确认发送邮件',exact=True).wait_for()
        check('local-draft-needs-separate-send-confirmation',dialog.get_by_role('button',name='确认发送邮件',exact=True).is_disabled() and rpc('/__state')['smtp']==0)
        dialog.get_by_label('主题',exact=True).fill('合成修改后邮件')
        check('changing-draft-invalidates-send',dialog.get_by_role('button',name='确认发送邮件',exact=True).count()==0)
        dialog.get_by_role('button',name='保存本机草稿',exact=True).click();dialog.get_by_role('checkbox').check();dialog.get_by_role('button',name='确认发送邮件',exact=True).click()
        dialog.get_by_text('邮件状态：sent。SMTP接纳仅表示服务器接受，实际送达与阅读情况未知。',exact=True).wait_for(timeout=20000)
        check('actual-smtp-accepted-not-delivered-claim',rpc('/__state')['smtp']==1)
        dialog.get_by_role('button',name='关闭',exact=True).click()
        home.locator('.juscite-home-sources summary').click();check('missing-dates-and-current-scope-visible','案件缺收案日 1' in home.locator('.juscite-home-sources').inner_text() and '不是历史快照' in home.inner_text())
        rpc('/__control',{'mode':'finance-off'});home.get_by_role('button',name='刷新全部来源',exact=True).click();page.wait_for_function("document.querySelector('.juscite-home-sources').textContent.includes('费用与收款：此业务来源暂不可读取')")
        check('unavailable-finance-shows-dash-never-zero','—' in home.get_by_label('八项业务指标').inner_text() and '未用零值替代' in home.locator('.juscite-home-sources').inner_text())
        rpc('/__control',{'mode':'normal'});home.get_by_role('button',name='刷新全部来源',exact=True).click();page.wait_for_function("document.querySelector('.juscite-home-sources').textContent.includes('费用与收款：已接通')")
        check('source-recovers-without-stale-snapshot','1,234.56' in home.get_by_label('八项业务指标').inner_text())
        page.screenshot(path=str(Path(artifacts)/'home-wide.png'),full_page=True)
        page.set_viewport_size({'width':390,'height':844});page.screenshot(path=str(Path(artifacts)/'home-narrow.png'),full_page=True)
        check('narrow-layout-has-no-horizontal-overflow',page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'))
        check('no-client-runtime-errors',not errors)
    except Exception as error:
        check('browser-finished-without-unexpected-error',False);print(type(error).__name__+': '+str(error)[:1400],flush=True)
        print('PAGE_ERRORS='+json.dumps(errors,ensure_ascii=False),flush=True)
        page.screenshot(path=str(Path(artifacts)/'home-failed.png'),full_page=True)
    finally:
        context.close();browser.close()
print(f'BROWSER RESULT {passed}/{passed+failed} PASS; {failed} FAIL',flush=True)
sys.exit(1 if failed else 0)

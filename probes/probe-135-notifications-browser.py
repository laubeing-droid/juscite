"""Synthetic 127.0.0.1 only; fresh headless browser with no production profile."""
import json
import re
import sys
import os
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

origin, artifacts = sys.argv[1], Path(sys.argv[2])
checks = 0

def check(name, assertion):
    global checks
    assertion()
    checks += 1
    print('PASS ' + name, flush=True)

def verify(value):
    assert value

def control(value):
    request = urllib.request.Request(origin + '/__fixture/control', json.dumps(value).encode(), {'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(request))

def state(task='task001'):
    return json.load(urllib.request.urlopen(origin + '/__fixture/state?id=' + task))

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path=os.environ.get('JUSCITE_PROBE_BROWSER_PATH', r'C:\Program Files\Google\Chrome\Application\chrome.exe'), args=['--disable-background-networking'])
    try:
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        errors, external = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: external.append(request.url) if request.url.startswith(('http:', 'https:')) and not request.url.startswith(origin) else None)
        page.clock.install()
        page.goto(origin)
        page.wait_for_load_state('networkidle')
        bell = page.get_by_role('button', name=re.compile('^消息与提醒'))
        expect(bell).to_have_attribute('aria-label', re.compile('108 条未读'))
        check('toolbar bell shows 99+ with exact accessible unread count', lambda: verify(page.locator('.juscite-notice-badge').inner_text() == '99+'))
        check('application toolbar and proactive page declarations present', lambda: verify(page.evaluate("fixtureDeclarations.every(x=>x.scope==='application')&&fixtureDeclarations.some(x=>x.name==='application.toolbar')&&fixtureDeclarations.some(x=>x.name==='sidebar.pages'&&x.category==='proactive')")))
        bell.click()
        dialog = page.get_by_role('dialog', name='消息与提醒')
        expect(dialog).to_be_visible()
        expect(dialog.locator('article')).to_have_count(20)
        check('popover has eight category tabs and default 20-row page', lambda: verify(dialog.get_by_role('tab').count() == 8))
        check('partial fees and unavailable source shown independently', lambda: verify('2 笔未约定回收日' in dialog.inner_text() and '材料暂不可用' in dialog.inner_text()))
        expect(dialog.get_by_role('button', name='上一页', exact=True)).to_be_disabled()
        expect(dialog.get_by_role('button', name='下一页', exact=True)).to_be_enabled()
        check('first page boundary prevents previous and permits next', lambda: verify('共 108 条 · 第 1 / 6 页' in dialog.inner_text()))
        dialog.get_by_role('tab', name=re.compile('^待办')).click()
        expect(dialog.locator('article')).to_have_count(20)
        dialog.get_by_role('button', name='下一页', exact=True).click()
        expect(dialog.get_by_text('共 102 条 · 第 2 / 6 页')).to_be_visible()
        check('category filter and pagination preserve correct totals', lambda: expect(dialog.get_by_text('共 102 条 · 第 2 / 6 页')).to_be_visible())
        dialog.get_by_role('tab', name=re.compile('^期限')).click()
        dialog.get_by_label('只看未读').check()
        expect(dialog.locator('article')).to_have_count(1)
        dialog.get_by_role('button', name='标为已读：合成期限', exact=True).click()
        expect(dialog.locator('article')).to_have_count(0)
        check('unread filter stacks with category and row read updates list', lambda: expect(dialog).to_contain_text('当前没有符合筛选条件'))
        dialog.get_by_role('tab', name=re.compile('^待办')).click()
        expect(dialog.locator('article')).to_have_count(20)
        row = dialog.locator('article').first
        source_id = row.get_attribute('data-notification-id').split(':', 1)[1]
        before = state(source_id)['task']
        row.get_by_role('button', name=re.compile('^标为已读：')).click()
        expect(bell).to_have_attribute('aria-label', re.compile('106 条未读'))
        check('marking notification read leaves actual task row unchanged', lambda: verify(state(source_id)['task'] == before))
        dialog.get_by_role('button', name='全部已读', exact=True).click()
        expect(bell).to_have_attribute('aria-label', re.compile('0 条未读'))
        expect(page.locator('.juscite-notice-badge')).to_have_count(0)
        check('all active read clears bell and every category count', lambda: verify(all('0' in tab.inner_text() for tab in dialog.get_by_role('tab').all())))
        dialog.get_by_label('只看未读').uncheck()
        expect(dialog.locator('article')).to_have_count(20)
        check('read cards remain available when unread filter is off', lambda: verify(all(row.get_by_role('button', name=re.compile('^标为已读：')).is_disabled() for row in dialog.locator('article').all())))
        control({'addMail': True})
        requests_before = state()['refreshes']
        page.clock.fast_forward(30020)
        expect(bell).to_have_attribute('aria-label', re.compile('1 条未读'))
        check('polling refreshes new notification without manual click', lambda: verify(state()['refreshes'] > requests_before))
        page.keyboard.press('Escape')
        expect(dialog).not_to_be_visible()
        check('Escape closes popover and returns focus to bell', lambda: verify(bell.evaluate('(e)=>e===document.activeElement')))
        bell.click()
        dialog.get_by_role('tab', name=re.compile('^邮件')).click()
        dialog.get_by_role('button', name='查看合成邮件（不可用来源定位）', exact=True).click()
        expect(dialog.get_by_role('alert')).to_contain_text('来源页面暂不可用')
        check('missing destination is visible error and keeps reminder open', lambda: verify(dialog.is_visible()))
        dialog.get_by_role('tab', name=re.compile('^待办')).click()
        expect(dialog.locator('article')).to_have_count(20)
        row = dialog.locator('article').first
        wanted = row.get_attribute('data-notification-id').split(':', 1)[1]
        row.get_by_role('button', name=re.compile('^查看')).click()
        expect(dialog).not_to_be_visible()
        expect(page.locator('#selected-source')).to_have_text('butler-tasks:' + wanted)
        check('view closes popover and forwards only registered page/entity target', lambda: verify(page.evaluate("Object.keys(fixtureNavigation.target).sort().join(',')==='caseId,sourceId'")))
        page.get_by_role('button', name='主动服务 / 提醒中心', exact=True).click()
        dialog = page.get_by_role('dialog', name='消息与提醒')
        expect(dialog).to_be_visible()
        check('normal application page entry opens the same reminder interaction', lambda: verify(dialog.is_visible()))
        previous = state()['refreshes']
        page.clock.fast_forward(30020)
        page.wait_for_function('async before=>(await(await fetch("/__fixture/state")).json()).refreshes>before', arg=previous)
        page.wait_for_timeout(150)
        check('toolbar and application entry share one polling cycle', lambda: verify(state()['refreshes'] == previous + 1))
        control({'failRefresh': True})
        dialog.get_by_role('button', name='刷新', exact=True).click()
        expect(dialog.get_by_role('alert')).to_contain_text('合成刷新暂不可用')
        check('refresh failure is visible and does not replace last known data with zero', lambda: verify('1 条未读' in bell.get_attribute('aria-label')))
        control({'failRefresh': False})
        dialog.get_by_role('button', name='刷新', exact=True).click()
        expect(dialog.get_by_role('alert')).to_have_count(0)
        dialog.get_by_role('tab', name=re.compile('^全部')).focus()
        page.keyboard.press('ArrowRight')
        expect(dialog.get_by_role('tab', name=re.compile('^待办'))).to_have_attribute('aria-selected', 'true')
        check('category keyboard navigation selects and focuses next tab', lambda: verify(dialog.get_by_role('tab', name=re.compile('^待办')).evaluate('(e)=>e===document.activeElement')))
        page.screenshot(path=str(artifacts / 'probe135-wide.png'), full_page=True)
        page.set_viewport_size({'width': 390, 'height': 844})
        page.screenshot(path=str(artifacts / 'probe135-narrow.png'), full_page=True)
        box = dialog.bounding_box()
        check('narrow popover stays within viewport with close/refresh controls', lambda: verify(box['x'] >= 0 and box['x'] + box['width'] <= 390 and dialog.get_by_role('button', name='关闭消息与提醒').is_visible()))
        check('no browser errors or external requests', lambda: verify(not errors and not external))
        print(f'probe-135-notifications-browser: {checks}/{checks} PASS', flush=True)
    finally:
        browser.close()

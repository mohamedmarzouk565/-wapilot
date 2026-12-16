import json, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

T = Path(__file__).resolve().parent
errors = []
def step(m): print('•', m, flush=True)
def mock(path): urllib.request.urlopen('http://127.0.0.1:9001' + path).read()

(T / 'auto.csv').write_text('Name,Phone\n' + ''.join(f'عميل{i},0107770000{i}\n' for i in range(1, 8)), 'utf-8')
mock('/mock/set-on')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    page = b.new_context(viewport={'width': 1400, 'height': 1000}).new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto('http://127.0.0.1:8765/')
    page.wait_for_function("document.getElementById('statTotal').textContent!=='0'", timeout=20000)
    page.click('[data-tab=settings]')
    page.fill('#easyToken', 'test-token-123456'); page.click('#connectEasy')
    page.wait_for_function("document.getElementById('easyInstance').textContent.includes('inst1')", timeout=15000)
    page.evaluate("bridgeReq('/bridge/guard',{enabled:false})"); page.reload(); page.wait_for_timeout(2500)
    page.click('[data-tab=contacts]')
    page.set_input_files('#uploadFile', str(T / 'auto.csv'))
    page.wait_for_function("!document.getElementById('directUpload').disabled", timeout=10000)
    page.click('#directUpload')
    page.wait_for_function("document.getElementById('importStatus').textContent.includes('اتحفظ')", timeout=15000)
    if not page.locator('#modal.hidden').count(): page.click('#modalClose')
    page.fill('#search', '2010777'); page.wait_for_timeout(400)
    page.click('[data-tab=compose]')
    page.fill('#messageText', 'أهلًا {name}، عرض عمرة شعبان.')
    for sel, v in (('#autoBatch', '2'), ('#autoGap', '1'), ('#autoDaily', '5'), ('#pMin', '20'), ('#pMax', '20')):
        (page.fill(sel, v) if page.locator(sel).is_enabled() else None)
    page.select_option('#autoScope', 'filtered'); page.wait_for_timeout(500)
    step('info before: ' + page.inner_text('#autoInfo').replace('\n', ' / '))
    page.click('#autoStartBtn')
    page.wait_for_function("document.getElementById('liveName').textContent.includes('🤖')", timeout=30000)
    step('status: ' + page.inner_text('#composeStatus'))
    seen = set()
    t0 = time.time()
    while time.time() - t0 < 240:
        st = page.inner_text('#liveState'); cd = page.inner_text('#liveCountdown')
        key = (st, cd.split(' بعد')[0])
        if key not in seen:
            seen.add(key); step(f'  [{int(time.time()-t0)}s] {st} | {cd}')
        if 'بكرة' in st: break
        page.wait_for_timeout(700)
    step(f"sent={page.inner_text('#liveAccepted')} total={page.inner_text('#liveTotal')} stopBtn visible={page.is_visible('#autoStopBtn')} startBtn visible={page.is_visible('#autoStartBtn')}")
    page.click('#autoStopBtn'); page.locator('#modalActions button', has_text='أوقفه').click()
    page.wait_for_function("document.getElementById('liveState').textContent.includes('متوقفة')", timeout=15000)
    page.wait_for_timeout(800)
    step(f"after stop: resume visible={page.is_visible('#autoResumeBtn')} | {page.inner_text('#autoInfo').splitlines()[0]}")
    page.click('#autoResumeBtn')
    page.wait_for_function("document.getElementById('liveState').textContent.includes('بكرة')", timeout=15000)
    step('after resume: ' + page.inner_text('#liveState'))
    page.click('[data-tab=contacts]'); page.select_option('#sentFilter', 'never'); page.wait_for_timeout(400)
    step('never-sent among 2010777 now: ' + page.inner_text('#shownCount'))
    page.click('[data-tab=compose]'); page.wait_for_timeout(300)
    page.screenshot(path=str(T / 'shot_auto.png'), full_page=True)
    b.close()
print('ERRORS', errors)

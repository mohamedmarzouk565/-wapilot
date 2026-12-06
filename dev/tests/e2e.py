import json, struct, sys, time, urllib.request, zlib
from pathlib import Path
from playwright.sync_api import sync_playwright

T = Path(__file__).resolve().parent
APP = 'http://127.0.0.1:8765/'
errors = []


def png(path):
    raw = b''.join(b'\x00' + b'\xff\x80\x00' * 8 for _ in range(8))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))


def mock(path):
    urllib.request.urlopen('http://127.0.0.1:9001' + path).read()


def answer_modal(page, label_part):
    page.wait_for_selector('#modal:not(.hidden)', timeout=60000)
    page.wait_for_timeout(300)
    print('   [modal]', page.inner_text('#modalTitle'), '|', page.inner_text('#modalText')[:200].replace(chr(10),' '), flush=True)
    page.locator('#modalActions button', has_text=label_part).first.click()


def step(msg): print('•', msg, flush=True)


(T / 'contacts.csv').write_text('Name,Phone\nأحمد,01055500001\nمنى,01055500002\nسارة,+201055500999\nخالد,966555000004\n', 'utf-8')
png(T / 'offer.png')

mock('/mock/set-on')
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--allow-file-access-from-files'])
    ctx = b.new_context(viewport={'width': 1400, 'height': 1000})
    page = ctx.new_page()
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(APP)
    page.wait_for_function("document.getElementById('statTotal').textContent!=='0'", timeout=20000)
    step('loaded, total=' + page.inner_text('#statTotal') + ' pill=' + page.inner_text('#savePill'))

    # settings: connect
    page.click('[data-tab=settings]')
    page.fill('#easyToken', 'test-token-123456')
    page.click('#connectEasy')
    page.wait_for_function("document.getElementById('easyInstance').textContent.includes('inst1')", timeout=15000)
    step('connected: ' + page.inner_text('#easyInstance') + ' | ' + page.inner_text('#qrHelp'))
    page.wait_for_timeout(500)
    step('linked box visible=' + str(page.is_visible('#linkedBox')) + ' token form hidden=' + str(not page.is_visible('#tokenForm')) + ' -> ' + page.inner_text('#linkedBox').replace(chr(10),' | ')[:160])
    page.click('#showQR'); page.wait_for_function("document.getElementById('qrImage').src.startsWith('data:image')", timeout=10000)
    step('QR rendered')

    # detect text
    page.fill('#testPhone', '201011112222'); page.check('#ownPhoneConfirm')
    page.click('#detectText'); answer_modal(page, 'أيوه')
    page.wait_for_selector('#modal:not(.hidden)'); page.click('#modalClose')
    page.wait_for_function("document.getElementById('textFormatLabel').textContent.includes('✅')")
    step('text format: ' + page.inner_text('#textFormatLabel'))

    # import contacts
    page.click('[data-tab=contacts]')
    page.set_input_files('#uploadFile', str(T / 'contacts.csv'))
    page.wait_for_function("!document.getElementById('directUpload').disabled", timeout=10000)
    page.click('#directUpload')
    page.wait_for_function("document.getElementById('importStatus').textContent.includes('اتحفظ')", timeout=15000)
    if not page.locator('#modal.hidden').count(): page.click('#modalClose')
    step('import: ' + page.inner_text('#importStatus')[:120])

    # attachment + media detection
    page.click('[data-tab=compose]')
    page.set_input_files('#attachmentFile', str(T / 'offer.png'))
    page.click('[data-tab=settings]')
    page.click('#detectMedia')
    answer_modal(page, 'من غير الكلام')
    page.wait_for_selector('#modal:not(.hidden)'); page.click('#modalClose')
    page.wait_for_function("document.getElementById('mediaFormatLabel').textContent.includes('✅')")
    step('media format: ' + page.inner_text('#mediaFormatLabel'))

    # select the 4 imported numbers and send with image
    page.click('[data-tab=contacts]')
    page.fill('#search', '55500'); page.wait_for_timeout(300)
    page.click('#selAll')
    step('selected: ' + page.inner_text('#statSelected'))
    page.click('[data-tab=compose]')
    step('compose recipients: ' + page.inner_text('#composeRecipients'))
    page.select_option('#templateSelect', index=7)  # thank-you template has no [ ] except one
    page.fill('#messageText', 'أهلًا {name}، عرض عمرة 15 يوم بسعر 45 ألف.')
    for sel, v in (('#pMin', '1'), ('#pMax', '1'), ('#pBreakEvery', '0')):
        page.fill(sel, v)
    page.wait_for_timeout(1000)
    page.click('#sendAutomatic')
    page.wait_for_function("document.getElementById('liveState').textContent.includes('خلصت') || document.getElementById('liveState').textContent.includes('متوقفة')", timeout=180000)
    step(f"campaign1: state={page.inner_text('#liveState')} sent={page.inner_text('#liveAccepted')} failed={page.inner_text('#liveFailed')} err={page.inner_text('#liveError')[:90]}")
    page.wait_for_timeout(2500)
    step('statSent=' + page.inner_text('#statSent'))
    page.screenshot(path=str(T / 'shot_compose.png'), full_page=False)

    # filter "never sent" and check they disappear
    page.click('[data-tab=contacts]')
    page.select_option('#sentFilter', 'never'); page.wait_for_timeout(300)
    step('never-sent with search 55500 -> ' + page.inner_text('#shownCount'))
    page.select_option('#sentFilter', 'failed'); page.wait_for_timeout(300)
    step('failed -> ' + page.inner_text('#shownCount'))
    page.select_option('#sentFilter', 'all')

    # campaign 2: disconnect mid-way -> auto pause -> resume
    page.click('#selNone'); page.fill('#search', '2010555000'); page.wait_for_timeout(300); page.click('#selAll')
    page.click('[data-tab=compose]')
    page.select_option('#attachmentType', '')
    page.fill('#pMin', '3'); page.fill('#pMax', '3'); page.wait_for_timeout(900)
    page.click('#sendAutomatic')
    page.wait_for_function("document.getElementById('liveTotal').textContent==='2' && +document.getElementById('liveAccepted').textContent>=1", timeout=60000)
    mock('/mock/set-off')
    page.wait_for_function("document.getElementById('liveState').textContent.includes('مقيد')", timeout=90000)
    step('stopped as restricted: ' + page.inner_text('#liveGuard').split(chr(10))[0])
    mock('/mock/set-on')
    page.click('[data-tab=settings]'); page.click('#gClear'); page.locator('#modalActions button', has_text='الرقم سليم').click()
    page.click('[data-tab=compose]')
    page.wait_for_function("document.getElementById('liveState').textContent.includes('خلصت')", timeout=120000)
    step(f"campaign2 resumed+finished: sent={page.inner_text('#liveAccepted')} failed={page.inner_text('#liveFailed')}")

    # reload: selection + data persist
    page.reload(); page.wait_for_function("document.getElementById('statTotal').textContent!=='0'", timeout=20000)
    page.wait_for_timeout(1500)
    step('after reload selected=' + page.inner_text('#statSelected') + ' sent=' + page.inner_text('#statSent') + ' pill=' + page.inner_text('#savePill'))
    page.click('[data-tab=campaigns]'); page.wait_for_timeout(1200)
    step('jobs rows: ' + str(page.locator('#jobsRows tr').count()))
    page.screenshot(path=str(T / 'shot_jobs.png'))

    # direct file open in a fresh profile (different browser storage) -> data comes from server
    ctx2 = b.new_context(viewport={'width': 1400, 'height': 1000})
    p2 = ctx2.new_page()
    p2.on('pageerror', lambda e: errors.append('file:' + str(e)))
    p2.goto('file://' + str(T / 'app' / 'Campaign_Manager.html'))
    p2.wait_for_function("document.getElementById('savePill').textContent.includes('محفوظ')", timeout=20000)
    p2.wait_for_timeout(1500)
    step('file:// total=' + p2.inner_text('#statTotal') + ' sent=' + p2.inner_text('#statSent') + ' pill=' + p2.inner_text('#savePill') + ' hint hidden=' + str(p2.locator('#launchHint.hidden').count()))
    p2.click('[data-tab=settings]'); p2.wait_for_timeout(800)
    step('file:// settings badge=' + p2.inner_text('#serverBadge'))
    p2.screenshot(path=str(T / 'shot_settings.png'), full_page=True)
    b.close()

print('ERRORS:', errors)
print('provider requests:')
print('media job files:', [ (json.loads(f.read_text()).get('url'), 'base64' in json.loads(f.read_text())) for f in (T/'app'/'data'/'media').glob('*.json')])
print('saved spec:', json.loads((T/'app'/'data'/'config.json').read_text()).get('smart_media'))
for line in (T / 'log.jsonl').read_text().splitlines():
    r = json.loads(line)
    if r['method'] == 'POST':
        print('  ', r['host'], r['path'], r['body'])

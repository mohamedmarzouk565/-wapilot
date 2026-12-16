import json, re, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
T=Path(__file__).resolve().parent; errs=[]
def step(m): print('•',m,flush=True)
def mock(p): urllib.request.urlopen('http://127.0.0.1:9001'+p).read()
mock('/mock/set-on'); mock('/mock/restrict-off')
(T/'edit.csv').write_text('Name,Phone\nع1,01099900001\nع2,01099900002\nع3,01099900003\nع4,01099900004\nع5,01099900005\n','utf-8')
def modal_click(pg,txt):
    pg.wait_for_selector('#modal:not(.hidden)',timeout=60000); pg.locator('#modalActions button',has_text=txt).first.click()
def sends():
    out=[]
    for l in (T/'log.jsonl').read_text().splitlines():
        r=json.loads(l)
        if r['method']=='POST' and '/send-' in r['path'] and '9990000' in str(r['body'].get('chat_id','')):
            out.append((r['body'].get('chat_id')[-1], r['path'].split('/')[-1], (r['body'].get('text') or r['body'].get('caption') or '')[:12]))
    return out
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1440,'height':950}).new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function("document.getElementById('statTotal').textContent!=='0'",timeout=20000)
    pg.click('[data-tab=settings]'); pg.fill('#easyToken','test-token-123456'); pg.click('#connectEasy')
    pg.wait_for_function("document.getElementById('easyInstance').textContent.includes('inst1')",timeout=15000)
    pg.fill('#testPhone','201011112222'); pg.check('#ownPhoneConfirm'); pg.click('#detectText'); modal_click(pg,'أيوه'); pg.wait_for_selector('#modal:not(.hidden)'); pg.click('#modalClose')
    pg.click('[data-tab=compose]'); pg.set_input_files('#attachmentFile',str(T/'offer.png'))
    pg.click('[data-tab=settings]'); pg.click('#detectMedia'); modal_click(pg,'الصورة والكلام'); pg.wait_for_selector('#modal:not(.hidden)'); pg.click('#modalClose')
    pg.click('[data-tab=compose]'); pg.click('#removeAttachmentFile'); pg.select_option('#attachmentType','')
    pg.click('[data-tab=contacts]'); pg.set_input_files('#uploadFile',str(T/'edit.csv')); pg.wait_for_function("!document.getElementById('directUpload').disabled"); pg.click('#directUpload')
    pg.wait_for_function("document.getElementById('importStatus').textContent.includes('اتحفظ')")
    if not pg.locator('#modal.hidden').count(): pg.click('#modalClose')
    pg.fill('#search','9990000'); pg.wait_for_timeout(300)
    pg.click('[data-tab=compose]'); pg.fill('#messageText','AAAA رسالة قديمة {name}'); pg.uncheck('#addOptout')
    pg.select_option('#autoScope','filtered'); pg.fill('#pMin','20'); pg.fill('#pMax','20'); pg.wait_for_timeout(400)
    pg.click('#autoStartBtn')
    pg.wait_for_function("+document.getElementById('liveAccepted').textContent>=1",timeout=90000)
    step('info: '+pg.inner_text('#liveMsgInfo'))
    # edit while running: new text + picture
    pg.click('#liveBtnEdit'); pg.fill('#jeText','BBBB رسالة جديدة {name}'); pg.set_input_files('#jeFile',str(T/'offer.png')); pg.wait_for_timeout(300)
    step('editor media label: '+pg.inner_text('#jeMediaLabel'))
    pg.mouse.move(5,5); pg.locator('#liveCampaignPanel').screenshot(path=str(T/'d_editor.png'))
    pg.click('#jeSave'); pg.wait_for_function("document.getElementById('liveMsgInfo').textContent.includes('BBBB')",timeout=60000)
    step('after save: '+pg.inner_text('#liveMsgInfo'))
    pg.wait_for_function("+document.getElementById('liveAccepted').textContent>=2",timeout=90000)
    # pause, change compose text, resume -> choose new
    pg.click('#autoStopBtn'); modal_click(pg,'أوقفه')
    pg.wait_for_function("document.getElementById('liveState').textContent.includes('متوقفة')",timeout=30000)
    pg.fill('#messageText','CCCC رسالة تالتة {name}'); pg.wait_for_timeout(300)
    pg.click('#autoResumeBtn'); pg.wait_for_selector('#modal:not(.hidden)',timeout=20000)
    step('resume question: '+pg.inner_text('#modalTitle')+' | '+pg.inner_text('#modalText').replace(chr(10),' / ')[:160])
    modal_click(pg,'الجديدة')
    pg.wait_for_function("document.getElementById('liveState').textContent.includes('خلصت')",timeout=150000)
    step('finished: sent='+pg.inner_text('#liveAccepted')+' | '+pg.inner_text('#liveMsgInfo'))
    b.close()
print('sends (number, route, text):', sends())
print('ERR',errs)

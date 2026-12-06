from pathlib import Path
from playwright.sync_api import sync_playwright
import urllib.request
T=Path(__file__).resolve().parent; errs=[]
def step(m): print('•',m,flush=True)
urllib.request.urlopen('http://127.0.0.1:9001/mock/set-on').read()
(T/'lib.csv').write_text('Name,Phone\nهدى,01033300001\nياسر,01033300002\n','utf-8')
def modal_click(pg,txt):
    pg.wait_for_selector('#modal:not(.hidden)',timeout=60000); pg.locator('#modalActions button',has_text=txt).first.click()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':1440,'height':950}); ctx.grant_permissions(['clipboard-read','clipboard-write'],origin='http://127.0.0.1:8765')
    pg=ctx.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function("document.getElementById('statTotal').textContent!=='0'",timeout=20000)
    pg.click('[data-tab=settings]'); pg.fill('#easyToken','test-token-123456'); pg.click('#connectEasy')
    pg.wait_for_function("document.getElementById('easyInstance').textContent.includes('inst1')",timeout=15000)
    pg.fill('#testPhone','201011112222'); pg.check('#ownPhoneConfirm'); pg.click('#detectText'); modal_click(pg,'أيوه'); pg.wait_for_selector('#modal:not(.hidden)'); pg.click('#modalClose')
    pg.click('[data-tab=contacts]'); pg.set_input_files('#uploadFile',str(T/'lib.csv')); pg.wait_for_function("!document.getElementById('directUpload').disabled"); pg.click('#directUpload')
    pg.wait_for_function("document.getElementById('importStatus').textContent.includes('اتحفظ')"); 
    if not pg.locator('#modal.hidden').count(): pg.click('#modalClose')
    pg.click('[data-tab=compose]'); pg.set_input_files('#attachmentFile',str(T/'offer.png'))
    pg.click('[data-tab=settings]'); pg.click('#detectMedia'); modal_click(pg,'الصورة والكلام'); pg.wait_for_selector('#modal:not(.hidden)'); pg.click('#modalClose')
    pg.click('[data-tab=contacts]'); pg.fill('#search','1033300'); pg.wait_for_timeout(300); pg.click('#selAll')
    pg.click('[data-tab=compose]'); pg.fill('#campaignName','عمرة رجب'); pg.fill('#messageText','أهلًا {name}، عرض عمرة رجب 15 يوم.')
    pg.fill('#pMin','20'); pg.fill('#pMax','20'); pg.wait_for_timeout(600); pg.click('#sendAutomatic')
    pg.wait_for_function("document.getElementById('liveName').textContent.includes('عمرة رجب')",timeout=30000)
    pg.wait_for_timeout(5000)
    pg.click('[data-tab=library]'); pg.wait_for_timeout(1200)
    step('library count: '+pg.inner_text('#libCount')+' | cards='+str(pg.locator('#libGrid .lib-card').count()))
    img_ok=pg.evaluate("(()=>{const i=document.querySelector('#libGrid img.lib-thumb');return i?i.complete&&i.naturalWidth>0:false})()")
    step('image thumbnail loads: '+str(img_ok))
    # copy text
    pg.locator('#libGrid .lib-card', has_text='✉ رسالة').locator('button',has_text='نسخ').click(); pg.wait_for_timeout(400)
    step('clipboard text: '+pg.evaluate("navigator.clipboard.readText()"))
    # copy image
    pg.locator('#libGrid .lib-card', has_text='🖼 صورة').locator('button',has_text='نسخ').click(); pg.wait_for_timeout(800)
    step('toast: '+pg.locator('.toast').last.inner_text())
    types=pg.evaluate("navigator.clipboard.read().then(items=>items.map(i=>i.types.join(',')).join(';'))")
    step('clipboard image types: '+types)
    # add a video, then filter
    pg.set_input_files('#libUpload',str(T/'clip.mp4')); pg.wait_for_timeout(1500)
    pg.click('#libFilter button[data-f=video]'); pg.wait_for_timeout(300)
    step('videos shown: '+str(pg.locator('#libGrid .lib-card').count())+' | '+pg.inner_text('#libCount'))
    pg.click('#libFilter button[data-f=all]')
    # use the text in a new campaign: clear message first, then use
    pg.click('[data-tab=compose]'); pg.fill('#messageText',''); pg.click('#removeAttachmentFile') if pg.is_visible('#removeAttachmentFile') else None
    pg.wait_for_timeout(400)
    step('suggest box visible: '+str(pg.is_visible('#libSuggest'))+' chips='+str(pg.locator('#libSuggest .lib-chip').count())+' media='+str(pg.locator('#libSuggest .lib-mini').count()))
    pg.locator('#libSuggest .lib-chip').first.click(); pg.wait_for_timeout(400)
    step('message after suggestion: '+pg.input_value('#messageText'))
    pg.locator('#libSuggest img.lib-mini').first.click(); pg.wait_for_timeout(800)
    step('attachment after suggestion: '+pg.inner_text('#attachmentFileStatus'))
    pg.click('[data-tab=library]'); pg.wait_for_timeout(500)
    pg.mouse.move(5,5); pg.screenshot(path=str(T/'d_library.png'))
    # delete video
    pg.locator('#libGrid .lib-card', has_text='🎬 فيديو').locator('button',has_text='🗑').click(); modal_click(pg,'احذف'); pg.wait_for_timeout(800)
    step('after delete: '+pg.inner_text('#libCount'))
    # file:// page sees the same library with images
    p2=b.new_context(viewport={'width':1440,'height':950}).new_page(); p2.on('pageerror',lambda e:errs.append('file:'+str(e)))
    p2.goto('file://'+str(T/'app'/'Campaign_Manager.html')); p2.wait_for_timeout(3500); p2.click('[data-tab=library]'); p2.wait_for_timeout(1500)
    step('file:// library: '+p2.inner_text('#libCount')+' img loads='+str(p2.evaluate("(()=>{const i=document.querySelector('#libGrid img.lib-thumb');return i?i.complete&&i.naturalWidth>0:false})()")))
    b.close()
print('ERR',errs)

from playwright.sync_api import sync_playwright
import os
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':1440,'height':950}).new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_timeout(3500); pg.click('[data-tab=settings]'); pg.wait_for_timeout(600)
    print('before:',pg.inner_text('#autostartBadge'))
    pg.click('#autostartOn'); pg.wait_for_selector('#modal:not(.hidden)'); print('modal:',pg.inner_text('#modalTitle')); pg.click('#modalClose')
    print('after on:',pg.inner_text('#autostartBadge'),'| off button visible:',pg.is_visible('#autostartOff'))
    print('file exists:',os.path.exists('/tmp/startup/Campaign Manager Pro.vbs'))
    print(open('/tmp/startup/Campaign Manager Pro.vbs',encoding='utf-16').read())
    pg.locator('#autostartCard').screenshot(path='d_autostart.png')
    pg.click('#autostartOff'); pg.wait_for_timeout(700)
    print('after off:',pg.inner_text('#autostartBadge'),'| file exists:',os.path.exists('/tmp/startup/Campaign Manager Pro.vbs'))
    print('ERR',errs); b.close()

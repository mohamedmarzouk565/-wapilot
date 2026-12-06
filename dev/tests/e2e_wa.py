from pathlib import Path
from playwright.sync_api import sync_playwright
T=Path(__file__).resolve().parent; errs=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':1440,'height':950},accept_downloads=True); pg=ctx.new_page()
    pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function("document.getElementById('statTotal').textContent!=='0'",timeout=20000)
    pg.click('[data-tab=settings]'); pg.fill('#easyToken','test-token-123456'); pg.click('#connectEasy')
    pg.wait_for_function("document.getElementById('easyInstance').textContent.includes('inst1')",timeout=15000)
    pg.click('[data-tab=contacts]'); before=pg.inner_text('#statTotal')
    pg.click('#waPull'); pg.wait_for_function("document.getElementById('waResult').textContent.includes('لقينا')||document.getElementById('waResult').textContent.includes('⚠')",timeout=30000)
    print('PULL:',pg.inner_text('#waResult').replace('\n',' / '))
    with pg.expect_download() as d: pg.click('#waExcel')
    path=T/'wa_out.xlsx'; d.value.save_as(path); print('excel saved', d.value.suggested_filename, path.stat().st_size,'bytes')
    pg.click('#waAdd'); pg.wait_for_timeout(800)
    print('ADD:',pg.inner_text('#waResult').replace('\n',' / '),'| total before',before,'after',pg.inner_text('#statTotal'))
    pg.set_input_files('#extractFile',[str(T/'chat_export.txt'),str(T/'contacts.vcf')]); pg.wait_for_timeout(1000)
    print('FILES:',pg.inner_text('#waResult').replace('\n',' / '))
    pg.mouse.move(5,5); pg.locator('#waNumbersCard').screenshot(path=str(T/'d_wacard.png'))
    b.close()
print('ERR',errs)
import openpyxl
wb=openpyxl.load_workbook(T/'wa_out.xlsx'); ws=wb.active
print('excel rows:',[[c.value for c in r] for r in ws.iter_rows()])

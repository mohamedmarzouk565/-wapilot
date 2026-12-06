"""Assemble app_template.html from the edited parts. Fails loudly if any anchor text is missing."""
from pathlib import Path

W = Path(__file__).resolve().parent
lines = (W / 'head.html').read_text('utf-8').split('\n')
_c = next(i for i, l in enumerate(lines) if l.startswith('<section id="tab-compose"'))
_f = next(i for i, l in enumerate(lines) if l.startswith('</div></div><div class="foot">'))
top = '\n'.join(lines[:_c])          # up to end of contacts tab
bottom = '\n'.join(lines[_f:]).rstrip()  # footer, mini bar, modal (to the end)


def rep(text, old, new, count=1):
    if text.count(old) < 1:
        raise SystemExit('anchor not found: ' + old[:80])
    return text.replace(old, new, count)


EXTRA_CSS = r"""
/* V3 */
.step-title{display:flex;align-items:center;gap:9px;font-weight:800;font-size:15px;margin:20px 0 10px;color:var(--text)}
.step-no{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--blue);color:#fff;font-size:13px;font-weight:800;flex:none}
.bridge-box h3{display:flex;align-items:center;gap:9px}
.pacing-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}
@media(max-width:900px){.pacing-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.switchline{display:flex;gap:8px;align-items:center;margin:6px 0 10px;line-height:1.7}
.paste-zone{border:1px dashed var(--line);border-radius:10px;padding:10px;margin-top:8px;cursor:text}
.paste-zone:focus{outline:2px solid var(--blue)}
.wa-bubble{white-space:pre-wrap;background:#dcf8c6!important;color:#111!important;border-color:#bfe3a5!important;border-radius:12px 12px 2px 12px;line-height:1.8}
.wa-bubble img,.wa-bubble video{display:block;max-width:100%;max-height:200px;border-radius:8px;margin-bottom:8px}
.format-rows{display:grid;gap:10px;margin-top:8px}
.format-row{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--panel)}
.checklist{display:grid;gap:8px}
.checklist div{padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--panel2);line-height:1.7}
.pause-box{margin-top:10px;padding:12px;border-radius:10px;background:#fff4dc;color:#5b3d00;border:1px solid #f1cf86;line-height:1.9}
.bridge-qr{display:none}
.linked-box{border:1px solid #3c9d7a;background:rgba(39,160,110,.12);border-radius:12px;padding:12px;margin-bottom:12px;line-height:1.9}.linked-grid{display:flex;gap:18px;flex-wrap:wrap;margin:6px 0 10px}
.auto-card{margin-top:22px;padding:16px;border-radius:14px;border:2px solid #2f9e74;background:linear-gradient(125deg,rgba(40,170,120,.14),rgba(20,60,90,.12))}
.sent-ok{color:var(--green);font-weight:700}.sent-fail{color:var(--red);font-weight:700}
"""

THEME = (W / 'theme.css').read_text('utf-8')
st = top.index('<style>'); en = top.index('</style></head>')
top = top[:st] + '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap"><style>' + THEME + top[en:]
top = rep(top, '</style></head>', '</style><!--CM_BRIDGE--></head>')
top = rep(top, '<title>Campaign Manager | إدارة الأرقام والحملات</title>', '<title>مدير حملات العمرة والحج — Campaign Manager</title>')
top = rep(top, '<body>', '<body data-view="contacts">')
top = rep(top, '<div class="logo">✉</div><div><h1>Campaign Manager <span style="color:#47bbff">Pro</span></h1>', '<div class="logo">🕋</div><div><h1>مدير حملات <span class="accent">العمرة والحج</span></h1>')
top = rep(top, '<h2>كل أرقام عملائك في مكان واحد</h2>', '<h2>كل عملائك وعروضك في مكان واحد ✨</h2>')
top = rep(top, 'ارفع Excel أو CSV، نظّف الأرقام، ثم كوّن قوائم إرسال من الملف الحالي أو السجل المحفوظ.<br>الدول المختلطة مدعومة: 010، 002010، +20، 05، 9665، 009665، +966، بالإضافة لأرقام دولية وأرقام مكتوبة بالأرقام العربية. ويتم منع التكرار بعد توحيد الصيغ.',
          'ارفع شيت Excel بأرقام عملائك، اكتب العرض مرة واحدة، والبرنامج يبعته على واتساب عبر WaPilot برسالة ورا رسالة وبهدوء يحمي رقمك.<br>بيفهم أرقام مصر والسعودية بكل الصيغ (010 ، +20 ، 05 ، +966 ...) ومش بيكرر رقم أبدًا.')
top = rep(top, 'نسخة نسخة المرفقات • رفع ولصق Ctrl+V', 'V3 • عروض العمرة والحج عبر WaPilot')
top = rep(top, '<span class="pill">● Number History — تخزين محلي</span>', '<span class="pill" id="savePill">● الحفظ: جاري التحميل…</span>')
start = top.index('<div id="launchHint"')
end = top.index('</div>', start) + len('</div>')
top = top[:start] + (
    '<div id="launchHint" class="note hidden" style="margin-bottom:15px;font-size:14px;line-height:2">'
    '<b>⚠ البرنامج مفتوح كملف بس، ومش متوصل بالسيرفر المحلي.</b><br>'
    'إدارة الأرقام شغالة هنا، لكن <b>الإرسال والحفظ الدائم</b> محتاجين تشغّل <b>OPEN_CAMPAIGN_MANAGER.pyw</b> (أو START_CAMPAIGN_MANAGER.bat) الأول، '
    'وبعدها افتح <b>Campaign_Manager.html</b> اللي بيتعمل جنبه، أو الرابط <a href="http://127.0.0.1:8765/" target="_blank" rel="noopener">http://127.0.0.1:8765</a>.'
    '<br><button class="btn secondary sm" id="retryBridge" type="button">↻ جرّب الاتصال تاني</button></div>'
) + top[end:]
top = rep(top, '<div class="metric"><span>الحملات المحفوظة</span><strong id="statCampaigns">0</strong></div>',
          '<div class="metric"><span>اتبعتلهم قبل كده</span><strong id="statSent">0</strong></div>')
top = rep(top, '<div class="field"><label>الترتيب</label>',
          '<div class="field"><label for="sentFilter">الإرسال</label><select id="sentFilter"><option value="all">الكل</option><option value="never">ما اتبعتلهمش لسه</option><option value="sent">اتبعتلهم قبل كده</option><option value="failed">آخر محاولة فشلت</option></select></div><div class="field"><label>الترتيب</label>')
start = top.index('<section class="card"><h3>🔒 الخصوصية')
end = top.index('</section>', start) + len('</section>')
top = top[:start] + ('<section class="card"><h3>💾 الحفظ</h3><div class="note" id="saveNote">الأرقام والحملات بتتحفظ في المتصفح، '
                     'ولما البرنامج يكون شغال بتتحفظ كمان في فولدر <b>data</b> جنب البرنامج — فمش هتضيع لو فتحته من متصفح تاني أو قفلته. '
                     'برضه اعمل «تصدير نسخة احتياطية» كل فترة.</div></section>') + top[end:]
top = rep(top, '<th>تاريخ أول إضافة</th>', '<th>آخر إرسال</th>')

bottom = rep(bottom, 'Campaign Manager V2.9 • تصميم RTL متجاوب • التخزين المحلي يعتمد على المتصفح والملف الحالي • الإرسال الآلي عبر WaPilot يتطلب تشغيل الخادم المحلي وإعداد API حقيقي وموافقات تواصل',
             'Campaign Manager Pro V3 • الإرسال عبر WaPilot برسالة واحدة كل مرة وفواصل عشوائية • البيانات محفوظة على جهازك')
bottom = rep(bottom, '<button type="button" id="miniStop" class="btn danger sm">إيقاف</button>',
             '<span class="btnbar"><button type="button" id="miniOpen" class="btn secondary sm">عرض</button><button type="button" id="miniStop" class="btn danger sm">إيقاف مؤقت</button></span>')
# A starting first line only (lines[180] begins with the closing of the old settings card)
bottom = rep(bottom, '</div></div><div class="foot">', '</div></div><div class="foot">')

libs = (W / 'libs.html').read_text('utf-8')
app = (W / 'app.js').read_text('utf-8')
bridge = (W / 'bridge.js').read_text('utf-8')
mid = (W / 'mid.html').read_text('utf-8')

html = top + '\n' + mid + '\n' + bottom + '\n' + libs + '\n<script>\n' + app + '\n</script><script>\n' + bridge + '\n</script></body></html>\n'
(W.parent / 'app_template.html').write_text(html, 'utf-8')  # writes ../app_template.html
print('ok', len(html))

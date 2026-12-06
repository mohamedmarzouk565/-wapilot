# -*- coding: utf-8 -*-
"""Campaign Manager Pro V3 — one-click launcher (double-click on Windows, needs Python 3.9+).
Starts the local server on 127.0.0.1 and opens the program in the browser.
If the program is already running it just opens it again (no second copy, no lost data).
"""
import os
import sys
import threading
import webbrowser
from pathlib import Path

import tkinter as tk
from tkinter import messagebox

ROOT = Path(__file__).resolve().parent
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))

url = None
server = None

root = tk.Tk()
root.title('Campaign Manager Pro V3')
root.geometry('500x260')
root.minsize(440, 230)
root.configure(bg='#101f3a')

tk.Label(root, text='Campaign Manager Pro V3', fg='#ffffff', bg='#101f3a', font=('Segoe UI', 17, 'bold')).pack(pady=(22, 5))
status = tk.StringVar(value='جاري التشغيل...')
tk.Label(root, textvariable=status, fg='#b9d5ed', bg='#101f3a', font=('Segoe UI', 11), wraplength=460).pack(pady=6)
controls = tk.Frame(root, bg='#101f3a')
controls.pack(pady=(7, 8))


def open_browser():
    if url:
        webbrowser.open(url, new=2)


def shutdown():
    if server is not None:
        try:
            server.shutdown()
            server.server_close()
        except Exception:
            pass
    root.destroy()


def launch():
    global server, url
    try:
        import server as backend
        existing = backend.find_existing()
        if existing:
            url = existing
            status.set('البرنامج كان شغال بالفعل — فتحناه لك.\nممكن تقفل الشباك ده.')
            open_btn.configure(state=tk.NORMAL)
            root.after(300, open_browser)
            return
        server = backend.bind_local_server()
        url = backend.prepare(server)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        open_btn.configure(state=tk.NORMAL)
        status.set('✅ البرنامج شغال — سيب الشباك ده مفتوح طول ما بتبعت\n' + url)
        root.after(400, open_browser)
    except Exception as exc:
        status.set('❌ البرنامج ما اشتغلش')
        messagebox.showerror('خطأ في التشغيل', str(exc))


open_btn = tk.Button(controls, text='🌐 افتح البرنامج', command=open_browser, state=tk.DISABLED, bg='#12a8eb',
                     fg='#ffffff', font=('Segoe UI', 11, 'bold'), relief='flat', padx=17, pady=9)
open_btn.pack(side='left', padx=6)
tk.Button(controls, text='إيقاف وإغلاق', command=shutdown, bg='#31435d', fg='#ffffff', font=('Segoe UI', 11),
          relief='flat', padx=17, pady=9).pack(side='left', padx=6)
tk.Label(root, text='الأرقام والحملات محفوظة في فولدر data جنب البرنامج', fg='#9ebbd4', bg='#101f3a',
         font=('Segoe UI', 9)).pack(pady=(1, 7))
root.protocol('WM_DELETE_WINDOW', shutdown)
root.after(250, launch)
root.mainloop()

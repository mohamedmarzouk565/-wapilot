"""Fake WaPilot for tests. Port 9001 = api host, 9002 = legacy host. Logs every request to log.jsonl."""
import json, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

LOG = Path(__file__).with_name('log.jsonl')
STATE = {'connected': True, 'restricted': False}
TOKEN = 'test-token-123456'


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)

    def rec(self, body=None):
        with open(LOG, 'a') as f:
            f.write(json.dumps({'host': self.server.server_port, 'method': self.command, 'path': self.path,
                                'body': {k: (v[:40] if isinstance(v, str) else v) for k, v in (body or {}).items()}}) + '\n')

    def do_GET(self):
        self.rec()
        if self.path.startswith('/api/v2/inst1/contacts') and self.headers.get('token') == TOKEN:
            if 'page=2' in self.path:
                return self.send(200, {'data': [{'id': {'_serialized': '201277700003@c.us'}, 'pushname': 'منى'},
                                                {'id': '201277700001@c.us', 'name': 'أحمد (مكرر)'},
                                                {'id': '966500000009@s.whatsapp.net', 'notify': 'Ali'}], 'meta': {'last_page': 2}})
            return self.send(200, {'data': [{'id': '201277700001@c.us', 'name': 'أحمد'}, {'id': '201277700002@c.us', 'name': ''},
                                            {'id': '120363001@g.us', 'name': 'جروب العمرة'}, {'id': '99887766554433@lid'},
                                            {'id': '201000000000@c.us', 'name': 'أنا'}, {'id': 'status@broadcast'}], 'meta': {'last_page': 2}})
        if self.path.startswith('/mock/set'):
            STATE['connected'] = 'on' in self.path
            return self.send(200, STATE)
        if self.path.startswith('/mock/restrict'):
            STATE['restricted'] = 'on' in self.path
            return self.send(200, STATE)
        if self.headers.get('token') != TOKEN: return self.send(401, {'message': 'bad token'})
        if self.path == '/api/v2/instances':
            return self.send(200, {'data': [{'instance_uniquename': 'inst1', 'connection_state': 'connected' if STATE['connected'] else 'disconnected', 'phone': '201000000000'}]})
        if self.path == '/api/v2/instances/inst1/status':
            return self.send(200, {'data': {'connection_state': 'connected' if STATE['connected'] else 'disconnected'}})
        if self.path == '/api/v2/instances/inst1/qr-code':
            return self.send(200, {'qr': '2@FAKEQRPAYLOADFORTESTINGONLY1234567890'})
        if self.path.startswith('/mock/set'):
            STATE['connected'] = 'on' in self.path
            return self.send(200, STATE)
        self.send(404, {'message': 'not found'})

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(n)
        if self.path == '/upload':  # fake catbox.moe
            ok = b'name="reqtype"' in raw and b'name="fileToUpload"' in raw
            self.rec({'upload_bytes': len(raw), 'valid_multipart': ok})
            out = ((b'https://files.example.test/x1.png' if b'\x89PNG' in raw else b'https://files.example.test/v1.mp4') if ok else b'bad')
            self.send_response(200); self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out); return
        ctype = self.headers.get('Content-Type', '')
        if ctype.startswith('multipart/form-data'):
            import re as _re
            body = {}
            for part in raw.split(b'--' + ctype.split('boundary=')[1].encode()):
                m = _re.search(rb'name="([^"]+)"(?:; filename="([^"]*)")?', part)
                if not m: continue
                val = part.split(b'\r\n\r\n', 1)[1].rsplit(b'\r\n', 1)[0] if b'\r\n\r\n' in part else b''
                body[m.group(1).decode()] = {'__file__': m.group(2).decode(), 'size': len(val), 'png': val[:4] == b'\x89PNG'} if m.group(2) is not None else val.decode('utf-8', 'replace')
        else:
            body = json.loads(raw or b'{}')
        self.rec(body)
        if self.headers.get('token') != TOKEN: return self.send(401, {'message': 'bad token'})
        legacy = self.server.server_port == 9002
        if STATE.get('restricted') and self.path.startswith('/api/v2/inst1/send'):
            return self.send(463, {'message': 'Reachout Timelock: your account is restricted'})
        if self.path == '/api/v2/inst1/send-message':
            if legacy:  # legacy host only accepts token in body
                if body.get('token') != TOKEN: return self.send(401, {'message': 'token missing'})
            if not STATE['connected']:
                return self.send(200, {'success': False, 'message': 'Instance not connected'})
            chat = str(body.get('chat_id', ''))
            if 'text' not in body or not chat.isdigit():
                return self.send(422, {'message': 'chat_id and text are required'})
            if chat.endswith('999'):
                return self.send(422, {'message': 'number is not on whatsapp'})
            return self.send(200, {'success': True, 'data': {'id': 'MSG' + chat[-4:]}})
        # realistic WaPilot (from the operator's screenshots): send-media 404; others 422 until right fields
        if self.path == '/api/v2/inst1/send-image' and not legacy:
            img = body.get('image')
            if not body.get('chat_id'): return self.send(422, {'message': 'Validation failed', 'errors': {'chat_id': ['The chat id field is required.']}})
            if img is None: return self.send(422, {'message': 'Validation failed', 'errors': {'image': ['The image field is required.']}})
            if not isinstance(img, dict): return self.send(422, {'message': 'Validation failed', 'errors': {'image': ['The image must be a file.']}})
            if not img.get('png'): return self.send(422, {'message': 'Validation failed', 'errors': {'image': ['The image must be an image.']}})
            return self.send(200, {'success': True, 'id': 'IMG1'})
        if self.path == '/api/v2/inst1/send-video' and not legacy:
            if not str(body.get('video_url', '')).startswith('https://'): return self.send(422, {'message': 'Validation failed', 'errors': {'video_url': ['The video url field is required.']}})
            return self.send(200, {'success': True, 'id': 'VID1'})
        if self.path == '/api/v2/inst1/send-file' and not legacy:
            return self.send(422, {'message': 'Validation failed.'})
        if self.path == '/api/v2/inst1/send-media' and False:
            # like WaPilot: needs media_type + https media_url + file_name; caption is ignored
            if not str(body.get('media_url', '')).startswith('https://') or not body.get('file_name') or body.get('media_type') not in ('image', 'video', 'document'):
                return self.send(422, {'message': 'media_type, media_url (https) and file_name are required'})
            return self.send(200, {'success': True, 'id': 'MEDIA1'})
        self.send(404, {'message': 'route not found'})


if __name__ == '__main__':
    LOG.write_text('')
    for port in (9001, 9002):
        s = ThreadingHTTPServer(('127.0.0.1', port), H)
        threading.Thread(target=s.serve_forever, daemon=True).start()
    print('mock up', flush=True)
    threading.Event().wait()

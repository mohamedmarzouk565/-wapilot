#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Campaign Manager Pro V3 — local bridge between the browser page and WaPilot.

* Runs only on 127.0.0.1 (never reachable from the internet). Python 3.9+, no extra packages.
* Saves everything in the "data" folder next to this file, so numbers, campaigns,
  WaPilot settings and campaign progress survive closing the browser or the program.
* Sends one message at a time with random pauses, rests, a daily cap, and stops by
  itself when WhatsApp disconnects, so a campaign can be continued later.
"""
import base64
import binascii
import datetime as dt
import errno
import hashlib
import io
import json
import os
import random
import re
import secrets
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "vendor"))
try:
    import qrcode
    from qrcode.image.svg import SvgPathImage
except ImportError:  # pragma: no cover
    qrcode = None
    SvgPathImage = None

VERSION = '3.0'
API_HOST = os.environ.get('CM_WAPILOT_API', 'https://api.wapilot.net')        # official v2 host
LEGACY_HOST = os.environ.get('CM_WAPILOT_LEGACY', 'https://wapilot.net')      # older host used by V2.x
PORT, LAST_PORT = 8765, 8770
TEMPLATE = ROOT / 'app_template.html'
DIRECT_HTML = ROOT / 'Campaign_Manager.html'
DATA = ROOT / 'data'
JOBS_DIR = DATA / 'jobs'
MEDIA_DIR = DATA / 'media'
CONFIG_FILE = DATA / 'config.json'
STORE_FILE = DATA / 'store.json'
STATS_FILE = DATA / 'daily_stats.json'
KEY_FILE = DATA / 'key.txt'
HOSTED_FILE = DATA / 'hosted_media.json'
LIB_DIR = DATA / 'library'
LIB_FILE = LIB_DIR / 'library.json'
# WaPilot fetches media from a public link, so a picked/pasted file is uploaded once to a free file host.
UPLOAD_HOSTS = [h for h in os.environ.get('CM_UPLOAD_HOSTS', 'https://catbox.moe/user/api.php|https://litterbox.catbox.moe/resources/internals/api.php').split('|') if h]
MAX_MEDIA = 16 * 1024 * 1024
MIN_DELAY = max(1, int(os.environ.get('CM_MIN_DELAY', '20')))  # floor between messages (tests can lower it)
PHONE_RE = re.compile(r'[1-9]\d{8,14}')
INSTANCE_RE = re.compile(r'[a-zA-Z0-9_-]{1,100}')

lock = threading.RLock()
jobs = {}
active_job = None

DEFAULT_PACING = {'min_delay': 45, 'max_delay': 90, 'break_every': 20, 'break_minutes': 10, 'hour_limit': 25,
                  'daily_limit': 150, 'status_every': 10, 'start_hour': 0, 'end_hour': 24}
MINUTE = max(1, int(os.environ.get('CM_MINUTE_SECONDS', '60')))  # tests can shrink a minute
MOBILE_PORT = int(os.environ.get('CM_MOBILE_PORT', '8780'))
DEFAULT_CONFIG = {'mobile_enabled': False, 'mobile_key': '', 'token': '', 'instance': '', 'text_format': '', 'media_format': '', 'media_text_separate': False, 'smart_media': {},
                  'custom_text_path': '', 'custom_text_template': '',
                  'custom_media_path': '', 'custom_media_template': '',
                  'pacing': dict(DEFAULT_PACING)}


# ---------------------------------------------------------------- storage helpers
def ensure_dirs():
    for d in (DATA, JOBS_DIR, MEDIA_DIR, LIB_DIR):
        d.mkdir(parents=True, exist_ok=True)


def read_json(path, default):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path, obj):
    """Atomic write: a crash never leaves a half-written file."""
    tmp = path.with_suffix(path.suffix + '.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def load_config():
    cfg = dict(DEFAULT_CONFIG)
    cfg.update(read_json(CONFIG_FILE, {}))
    pacing = dict(DEFAULT_PACING)
    pacing.update(cfg.get('pacing') or {})
    cfg['pacing'] = clean_pacing(pacing)
    cfg.setdefault('media_text_separate', False)
    return cfg


def save_config():
    with lock:
        write_json(CONFIG_FILE, config)


def clean_pacing(p):
    def num(key, lo, hi):
        try:
            v = int(float(p.get(key, DEFAULT_PACING[key])))
        except (TypeError, ValueError):
            v = DEFAULT_PACING[key]
        return max(lo, min(hi, v))
    out = {'min_delay': num('min_delay', MIN_DELAY, 3600), 'max_delay': num('max_delay', MIN_DELAY, 3600),
           'break_every': num('break_every', 0, 1000), 'break_minutes': num('break_minutes', 1, 600),
           'daily_limit': num('daily_limit', 1, 5000), 'status_every': num('status_every', 1, 100),
           'start_hour': num('start_hour', 0, 23), 'end_hour': num('end_hour', 1, 24),
           'hour_limit': num('hour_limit', 1, 500)}
    if out['end_hour'] <= out['start_hour']:
        out['end_hour'] = min(24, out['start_hour'] + 1)
    if out['max_delay'] < out['min_delay']:
        out['max_delay'] = out['min_delay']
    return out


def access_key():
    ensure_dirs()
    key = ''
    try:
        key = KEY_FILE.read_text('utf-8').strip()
    except OSError:
        pass
    if not re.fullmatch(r'[a-f0-9]{48}', key):
        key = secrets.token_hex(24)
        KEY_FILE.write_text(key, 'utf-8')
    return key


def today():
    return dt.date.today().isoformat()


def sent_today():
    with lock:
        s = read_json(STATS_FILE, {})
        return int(s.get(today(), 0))


def count_sent():
    with lock:
        s = read_json(STATS_FILE, {})
        s = {k: v for k, v in s.items() if k >= (dt.date.today() - dt.timedelta(days=30)).isoformat()}
        s[today()] = int(s.get(today(), 0)) + 1
        write_json(STATS_FILE, s)


ensure_dirs()
config = load_config()
ACCESS_KEY = access_key()


# ---------------------------------------------------------------- WaPilot HTTP
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # never forward the token to another address


_opener = urllib.request.build_opener(_NoRedirect)


def _mask(t):
    return re.sub(r'\d{9,15}', '•••', str(t))


RESTRICT_WORDS = ('restricted', 'restriction', 'timelock', 'time-lock', 'reachout', 'reach out', '463', 'banned',
                  'temporarily blocked', 'account is blocked', 'spam', 'محظور', 'مقيد', 'تقييد')


def parse_validation(raw):
    """Field-level errors from a validation reply, as [(field, message)].
    Handles {"errors": {"image": ["..."]}}, {"errors": [{"field": .., "message": ..}]}, ["image is required"], nested data."""
    try:
        obj = json.loads(raw.decode('utf-8')) if isinstance(raw, (bytes, bytearray)) else raw
    except (ValueError, UnicodeDecodeError, AttributeError):
        return []
    out = []

    def add(field, msg):
        field = str(field or '').strip().split('.')[-1] if field else ''
        msg = _mask(msg if isinstance(msg, str) else ' '.join(map(str, msg)) if isinstance(msg, list) else msg)[:160]
        if not field:
            m = re.search(r"(?:the |field |param(?:eter)? )?['\"`]?([A-Za-z_][A-Za-z0-9_]{1,40})['\"`]? (?:field |is |must |are |should |has )", msg, re.I)
            field = m.group(1) if m else ''
        if field and field.lower() not in ('the', 'this', 'validation', 'request', 'value', 'data', 'field'):
            out.append((field, msg))

    def walk(node, depth=0):
        if depth > 4:
            return
        if isinstance(node, dict):
            for key in ('errors', 'error', 'details', 'detail', 'validation', 'fields', 'data', 'message'):
                v = node.get(key)
                if isinstance(v, dict):
                    if key in ('errors', 'details', 'validation', 'fields') or all(isinstance(x, (list, str)) for x in v.values()):
                        for f, m in v.items():
                            if isinstance(m, (list, str)):
                                add(f, m)
                    else:
                        walk(v, depth + 1)
                elif isinstance(v, list) and key in ('errors', 'details', 'detail', 'validation', 'fields', 'message'):
                    for it in v:
                        if isinstance(it, dict):
                            f = it.get('field') or it.get('param') or it.get('path') or it.get('property') or it.get('key')
                            if isinstance(it.get('loc'), list) and it['loc']:
                                f = it['loc'][-1]
                            add(f, it.get('message') or it.get('msg') or it.get('error') or '')
                        elif isinstance(it, str):
                            add('', it)
        elif isinstance(node, list):
            for it in node:
                if isinstance(it, str):
                    add('', it)
    walk(obj)
    seen, uniq = set(), []
    for f, m in out:
        if f not in seen:
            seen.add(f)
            uniq.append((f, m))
    return uniq[:12]


def short_reason(raw):
    try:
        obj = json.loads(raw.decode('utf-8'))
    except (ValueError, UnicodeDecodeError, AttributeError):
        return ''
    base = ''
    if isinstance(obj, dict):
        for key in ('message', 'error', 'detail', 'msg', 'reason'):
            v = obj.get(key)
            if isinstance(v, str) and v.strip():
                base = _mask(v.strip())[:160]
                break
            if isinstance(v, dict):
                for k2 in ('message', 'detail'):
                    if isinstance(v.get(k2), str):
                        base = _mask(v[k2])[:160]
                        break
                if base:
                    break
    fields = parse_validation(obj)
    if fields:
        base = (base + ' — ' if base else '') + ' | '.join(f'{f}: {m}' for f, m in fields[:4])
    return base


class ProviderError(Exception):
    """kind: auth | rate | endpoint | recipient | network | response | disconnected"""
    def __init__(self, kind, message, code=None, fields=None, detail=''):
        super().__init__(message)
        self.kind = kind
        self.code = code
        self.fields = fields or []
        self.detail = detail


def _auth_headers():
    with lock:
        token = config['token']
    if not token:
        raise ProviderError('auth', 'أدخل مفتاح WaPilot (Token) من تبويب «إعدادات الربط» أولًا')
    return token, {'token': token, 'Authorization': 'Bearer ' + token, 'Accept': 'application/json'}


def _exchange(req, timeout):
    try:
        with _opener.open(req, timeout=timeout) as resp:
            raw = resp.read(1024 * 1024)
            code = resp.status
    except urllib.error.HTTPError as exc:
        body = b''
        try:
            body = exc.read(8192)
        except Exception:
            pass
        reason = short_reason(body)
        fields = parse_validation(body)
        detail = _mask(body[:400].decode('utf-8', 'replace'))
        c = exc.code
        suffix = f' — {reason}' if reason else ''
        if c in (301, 302, 303, 307, 308):
            raise ProviderError('endpoint', f'العنوان ده بيحوّل لعنوان تاني (HTTP {c})', c) from None
        if c in (401, 403):
            raise ProviderError('auth', f'WaPilot رفض المفتاح أو الاشتراك منتهي (HTTP {c}){suffix}', c) from None
        if c == 429:
            raise ProviderError('rate', 'WaPilot طلب تهدئة الإرسال (HTTP 429)', c) from None
        if c in (404, 405):
            raise ProviderError('endpoint', f'مسار الإرسال ده مش موجود عند WaPilot (HTTP {c}){suffix}', c) from None
        if c == 463 or any(w in (reason or '').lower() for w in RESTRICT_WORDS):
            raise ProviderError('restricted', f'⛔ واتساب قيّد الرقم (HTTP {c}){suffix}', c) from None
        if c in (400, 409, 413, 415, 422):
            raise ProviderError('recipient', f'WaPilot رفض الرسالة (HTTP {c}){suffix}', c, fields, detail) from None
        if c >= 500:
            raise ProviderError('network', f'خطأ مؤقت في سيرفر WaPilot (HTTP {c}){suffix}', c) from None
        raise ProviderError('response', f'رد غير متوقع من WaPilot (HTTP {c}){suffix}', c) from None
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError) as exc:
        raise ProviderError('network', 'مفيش اتصال بـ WaPilot — راجع الإنترنت') from exc
    if not raw:
        return {'http_status': code}
    try:
        result = json.loads(raw.decode('utf-8'))
    except (ValueError, UnicodeDecodeError):
        return {'http_status': code, 'text': raw[:200].decode('utf-8', 'replace')}
    if isinstance(result, dict):
        status = str(result.get('status', '')).lower()
        if result.get('success') is False or status in ('error', 'failed', 'failure', 'rejected') or \
                (result.get('error') and result.get('success') is not True):
            reason = short_reason(raw) or 'بدون تفاصيل'
            low = reason.lower()
            if any(w in low for w in RESTRICT_WORDS):
                raise ProviderError('restricted', f'⛔ واتساب قيّد الرقم — {reason}')
            if any(w in low for w in ('not connected', 'disconnected', 'logged out', 'not logged', 'session', 'qr')):
                raise ProviderError('disconnected', f'واتساب مش متصل في WaPilot — {reason}')
            if any(w in low for w in ('token', 'unauthor', 'subscription', 'expired', 'plan')):
                raise ProviderError('auth', f'مشكلة في المفتاح أو الاشتراك — {reason}')
            raise ProviderError('recipient', f'WaPilot رفض الرسالة — {reason}', None, parse_validation(raw),
                                _mask(raw[:400].decode('utf-8', 'replace')))
    return result


def http_json(method, url, payload=None, timeout=30):
    token, headers = _auth_headers()
    data = json.dumps(payload, ensure_ascii=False).encode('utf-8') if payload is not None else None
    if data is not None:
        headers['Content-Type'] = 'application/json'
    return _exchange(urllib.request.Request(url, data=data, headers=headers, method=method), timeout)


def http_multipart(url, fields, file_field, filename, mime, raw, timeout=120):
    """POST a real file upload (multipart/form-data) — for accounts that want the picture itself, not a link."""
    token, headers = _auth_headers()
    body, ctype = _multipart({k: str(v) for k, v in fields.items()}, file_field, filename, mime, raw)
    headers['Content-Type'] = ctype
    return _exchange(urllib.request.Request(url, data=body, headers=headers, method='POST'), timeout)


def api(method, path, payload=None):
    return http_json(method, API_HOST + '/api' + path, payload)


def instance_or_fail():
    with lock:
        inst = config['instance']
    if not inst or not INSTANCE_RE.fullmatch(inst):
        raise ProviderError('auth', 'اختار حساب واتساب (Instance) من «إعدادات الربط» الأول')
    return inst


def list_instances():
    data = api('GET', '/v2/instances')
    cand = data
    for _ in range(2):
        if isinstance(cand, dict):
            for key in ('instances', 'data', 'results', 'items'):
                if key in cand:
                    cand = cand[key]
                    break
    out = []
    if isinstance(cand, list):
        for item in cand[:100]:
            if isinstance(item, dict):
                name = next((str(item.get(k)) for k in ('instance_uniquename', 'instance_unique_name', 'instance_id',
                                                       'uniquename', 'id', 'name') if item.get(k)), '')
                status = next((str(item.get(k)) for k in ('connection_state', 'state', 'status') if item.get(k)), '')
                phone = next((str(item.get(k)) for k in ('phone', 'phone_number', 'number', 'wa_number') if item.get(k)), '')
                if name and INSTANCE_RE.fullmatch(name[:100]):
                    out.append({'id': name[:100], 'status': status[:60], 'phone': phone[:30]})
    return out


CONNECTED_WORDS = ('connected', 'working', 'open', 'ready', 'active', 'online', 'authenticated', 'true')


def instance_status():
    """Returns (connected: bool|None, label). None means 'could not tell'."""
    inst = instance_or_fail()
    try:
        data = api('GET', f'/v2/instances/{urllib.parse.quote(inst)}/status')
    except ProviderError as exc:
        if exc.kind in ('endpoint', 'response'):
            # Fallback: the instances list usually carries the state too.
            for row in list_instances():
                if row['id'] == inst:
                    label = row['status'] or 'unknown'
                    return (label.lower() in CONNECTED_WORDS) if row['status'] else None, label
            return None, 'unknown'
        raise
    if isinstance(data, dict) and isinstance(data.get('data'), dict):
        data = data['data']
    label = ''
    if isinstance(data, dict):
        for k in ('connection_state', 'state', 'status', 'connected', 'is_connected'):
            if k in data and str(data[k]).strip():
                label = str(data[k])
                break
    low = label.strip().lower()
    if not low:
        return None, 'unknown'
    if low in CONNECTED_WORDS:
        return True, label
    return False, label


def qr_from_payload(obj):
    if isinstance(obj, str):
        v = obj.strip()
        if v.startswith(('data:image/png;base64,', 'data:image/jpeg;base64,', 'data:image/webp;base64,')):
            return v if len(v) < 900_000 else None
        if v.startswith('iVBORw0KGgo') and len(v) < 900_000:
            return 'data:image/png;base64,' + v
        if 25 <= len(v) <= 4096 and not v.startswith(('http:', 'https:', 'data:')) and qrcode is not None:
            img = qrcode.make(v, image_factory=SvgPathImage, box_size=6, border=3)
            buf = io.BytesIO()
            img.save(buf)
            return 'data:image/svg+xml;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')
        return None
    if isinstance(obj, (list, tuple)):
        for c in obj:
            r = qr_from_payload(c)
            if r:
                return r
    if isinstance(obj, dict):
        for key in ('qr_data_url', 'qr_code', 'qrCode', 'qr', 'base64', 'image', 'qr_text', 'qrText', 'code', 'data', 'result'):
            if key in obj:
                r = qr_from_payload(obj[key])
                if r:
                    return r
    return None


# ---------------------------------------------------------------- send formats
# Each format: id -> (host_key, path_suffix, body builder). WaPilot's public v2 send route is
# POST {host}/api/v2/{instance}/send-message with header "token". The exact field names for
# media are not public, so the program tests candidates on YOUR number once and remembers
# the one that really arrived.
def _host(key):
    return API_HOST if key == 'api' else LEGACY_HOST


TEXT_FORMATS = {
    'legacy_chat': ('legacy', 'send-message', lambda c, m, t: {'token': t, 'chat_id': c, 'text': m}),
    'api_chat': ('api', 'send-message', lambda c, m, t: {'chat_id': c, 'text': m}),
    'api_chat_cus': ('api', 'send-message', lambda c, m, t: {'chat_id': c + '@c.us', 'text': m}),
    'api_phone': ('api', 'send-message', lambda c, m, t: {'phone': c, 'message': m}),
    'legacy_chat_cus': ('legacy', 'send-message', lambda c, m, t: {'token': t, 'chat_id': c + '@c.us', 'text': m}),
}
TEXT_ORDER = ['api_chat', 'legacy_chat', 'api_chat_cus', 'legacy_chat_cus', 'api_phone']
TEXT_LABELS = {'api_chat': 'api.wapilot.net — chat_id + text', 'legacy_chat': 'wapilot.net — chat_id + text (طريقة النسخة القديمة)',
               'api_chat_cus': 'api.wapilot.net — chat_id@c.us', 'legacy_chat_cus': 'wapilot.net — chat_id@c.us',
               'api_phone': 'api.wapilot.net — phone + message'}

# Media builders receive (chat, caption, media dict, token). media: {kind, src, b64, mime, name}
MEDIA_SHAPES = [
    # WaPilot API v2 media route, as used by a working public integration: POST /api/v2/<instance>/send-media
    ('media_doc', 'send-media', lambda c, m, x: {'chat_id': c, 'media_type': x['kind'], 'media_url': x['src'], 'file_name': x['name'], 'caption': m}),
    ('media_doc_document', 'send-media', lambda c, m, x: {'chat_id': c, 'media_type': 'document', 'media_url': x['src'], 'file_name': x['name'], 'caption': m}),
    ('image_url', 'send-image', lambda c, m, x: {'chat_id': c, 'url': x['src'], 'caption': m}),
    ('image_field', 'send-image', lambda c, m, x: {'chat_id': c, 'image': x['src'], 'caption': m}),
    ('media_url', 'send-media', lambda c, m, x: {'chat_id': c, 'media_url': x['src'], 'caption': m, 'media_type': x['kind']}),
    ('media_url_type', 'send-media', lambda c, m, x: {'chat_id': c, 'url': x['src'], 'caption': m, 'type': x['kind']}),
    ('file_url', 'send-file', lambda c, m, x: {'chat_id': c, 'url': x['src'], 'caption': m, 'file_name': x['name']}),
    ('video_url', 'send-video', lambda c, m, x: {'chat_id': c, 'url': x['src'], 'caption': m}),
    ('image_media_url', 'send-image', lambda c, m, x: {'chat_id': c, 'media_url': x['src'], 'caption': m}),
    ('file_media_url', 'send-file', lambda c, m, x: {'chat_id': c, 'media_url': x['src'], 'caption': m, 'file_name': x['name']}),
    ('media_file', 'send-media', lambda c, m, x: {'chat_id': c, 'file': x['src'], 'caption': m, 'type': x['kind']}),
    ('image_b64', 'send-image', lambda c, m, x: {'chat_id': c, 'image': x['b64'], 'mimetype': x['mime'], 'caption': m}),
]


def media_formats_for(kind_host_first):
    out = []
    for host in kind_host_first:
        for sid, path, fn in MEDIA_SHAPES:
            out.append(f'{host}:{sid}')
    return out


def media_format(fid):
    try:
        host, sid = fid.split(':', 1)
    except ValueError:
        return None
    for s, path, fn in MEDIA_SHAPES:
        if s == sid and host in ('api', 'legacy'):
            return host, path, fn
    return None


def media_label(fid):
    f = media_format(fid)
    if not f:
        return fid
    host, path, fn = f
    sample = fn('PHONE', 'TEXT', {'src': 'URL', 'b64': 'BASE64', 'mime': 'MIME', 'name': 'NAME', 'kind': 'image'})
    return f"{'api.wapilot.net' if host == 'api' else 'wapilot.net'}/{path} — " + ', '.join(sample.keys())


def migrate_media_format():
    """Older saved image methods that went through send-message delivered the words without the
    picture; forget them so the operator detects again (once)."""
    with lock:
        mf = config.get('media_format') or ''
        if mf and mf != 'custom' and (mf.endswith((':message_media', ':message_media_file')) or not media_format(mf)):
            config['media_format'] = ''
            config['media_text_separate'] = False
            save_config()


migrate_media_format()


def chat_for(phone):
    """Recipient in the same shape as the confirmed text format."""
    with lock:
        tf = config.get('text_format') or ''
    return phone + '@c.us' if tf.endswith('_cus') else phone


def media_src(att):
    """Everything WaPilot may want for an attachment."""
    if att.get('url'):
        return {'kind': att['type'], 'src': att['url'], 'b64': att.get('base64') or att['url'], 'mime': att.get('mime') or '',
                'name': att.get('name') or 'file'}
    data_url = f"data:{att['mime']};base64,{att['base64']}"
    return {'kind': att['type'], 'src': data_url, 'b64': att['base64'], 'mime': att['mime'], 'name': att.get('name') or 'file'}


def substitute(value, variables, pattern):
    if isinstance(value, dict):
        return {k: substitute(v, variables, pattern) for k, v in value.items()}
    if isinstance(value, list):
        return [substitute(v, variables, pattern) for v in value]
    if isinstance(value, str):
        return pattern.sub(lambda m: variables[m.group()[1:-1]], value)
    return value


def send_custom(path, template, variables):
    if not path.startswith('/'):
        path = '/' + path
    if '://' in path or '..' in path or not re.fullmatch(r'/[A-Za-z0-9_/{}.-]{1,200}', path):
        raise ProviderError('endpoint', 'المسار المخصص لازم يكون مسار نسبي زي /v2/{instance_id}/send-message')
    try:
        body = json.loads(template)
    except ValueError:
        raise ProviderError('endpoint', 'قالب JSON المخصص فيه خطأ') from None
    pattern = re.compile('|'.join(re.escape('{' + k + '}') for k in variables))
    path = path.replace('{instance_id}', urllib.parse.quote(variables['instance_id']))
    return api('POST', path, substitute(body, variables, pattern))


def send_text(phone, message, fmt=None):
    inst = instance_or_fail()
    with lock:
        token = config['token']
        fmt = fmt or config.get('text_format') or 'legacy_chat'
        cpath, ctmpl = config.get('custom_text_path'), config.get('custom_text_template')
    if fmt == 'custom':
        return send_custom(cpath, ctmpl, {'instance_id': inst, 'phone': phone, 'message': message})
    host, suffix, fn = TEXT_FORMATS.get(fmt, TEXT_FORMATS['legacy_chat'])
    chat = phone
    url = f'{_host(host)}/api/v2/{urllib.parse.quote(inst)}/{suffix}'
    return http_json('POST', url, fn(chat, message, token))


def send_media(phone, message, att, fmt=None):
    if fmt is None:
        spec = smart_spec_for(att['type'])
        if spec:
            return smart_post(spec, phone, message, att)
    inst = instance_or_fail()
    with lock:
        token = config['token']
        fmt = fmt or config.get('media_format') or ''
        cpath, ctmpl = config.get('custom_media_path'), config.get('custom_media_template')
    x = media_src(att)
    if fmt == 'custom':
        variables = {'instance_id': inst, 'phone': phone, 'message': message, 'media_url': x['src'],
                     'media_type': x['kind'], 'media_base64': x['b64'], 'media_data_url': x['src'],
                     'media_mime': x['mime'], 'media_name': x['name']}
        return send_custom(cpath, ctmpl, variables)
    f = media_format(fmt)
    if not f:
        raise ProviderError('endpoint', 'لسه ما اتحددتش طريقة إرسال الصور. من «إعدادات الربط» اضغط «اكتشاف طريقة إرسال الصورة».')
    host, suffix, fn = f
    body = fn(chat_for(phone), message, x)
    if host == 'legacy':
        body = dict(body, token=token)
    url = f'{_host(host)}/api/v2/{urllib.parse.quote(inst)}/{suffix}'
    return http_json('POST', url, body, timeout=90)



# ---------------------------------------------------------------- smart media detection
# WaPilot accounts differ in field names for media. Instead of a fixed guess list, read the
# validation reply ("image: The image field is required.") and fix the request step by step.
SMART_PATHS = {'image': ['send-image', 'send-file', 'send-document', 'send-media'],
               'video': ['send-video', 'send-file', 'send-document', 'send-media']}
FILE_WORDS = ('must be a file', 'uploaded', 'must be an image', 'must be a video', 'mimes', 'file upload',
              'must be a file of type', 'multipart', 'binary', 'upload a file', 'instance of uploadedfile')


def guess_value(field):
    f = field.lower()
    if 'chat' in f or f in ('phone', 'number', 'to', 'recipient', 'jid', 'receiver', 'mobile', 'phone_number', 'wa_id'):
        return '{chat}'
    if 'caption' in f or f in ('text', 'message', 'body', 'msg', 'content', 'description'):
        return '{caption}'
    if 'mime' in f or f in ('content_type', 'contenttype'):
        return '{mime}'
    if f in ('file_name', 'filename', 'name', 'fname', 'document_name'):
        return '{name}'
    if 'base64' in f or f in ('b64', 'data'):
        return '{b64}'
    if 'type' in f:
        return '{kind}'
    if 'url' in f or 'link' in f or f in ('image', 'video', 'file', 'media', 'document', 'audio', 'path', 'source', 'src', 'attachment'):
        return '{src}'
    return None


def smart_ctx(phone, message, att):
    x = media_src(att)
    return {'chat': chat_for(phone), 'caption': message, 'src': x['src'], 'b64': x['b64'], 'name': x['name'],
            'mime': x['mime'] or ({'image': 'image/jpeg', 'video': 'video/mp4'}.get(att['type'], '')), 'kind': att['type']}


def smart_fill(fields, ctx, token, host):
    out = {}
    for k, v in fields.items():
        if isinstance(v, str):
            for name, val in ctx.items():
                v = v.replace('{' + name + '}', str(val))
        out[k] = v
    if host == 'legacy':
        out.setdefault('token', token)
    return out


def smart_post(spec, phone, message, att):
    inst = instance_or_fail()
    with lock:
        token = config['token']
    ctx = smart_ctx(phone, message, att)
    url = f"{_host(spec['host'])}/api/v2/{urllib.parse.quote(inst)}/{spec['path']}"
    body = smart_fill(spec['fields'], ctx, token, spec['host'])
    if spec.get('file_field'):
        if not att.get('base64'):
            raise ProviderError('recipient', 'الطريقة دي محتاجة الملف نفسه — اختار الصورة من الجهاز مش رابط')
        return http_multipart(url, body, spec['file_field'], ctx['name'], ctx['mime'], base64.b64decode(att['base64']))
    return http_json('POST', url, body, timeout=90)


def smart_label(spec):
    host = 'api.wapilot.net' if spec['host'] == 'api' else 'wapilot.net'
    keys = list(spec['fields'].keys()) + ([spec['file_field'] + ' (ملف)'] if spec.get('file_field') else [])
    return f"{host}/{spec['path']} — " + ', '.join(keys)


def spec_uses(spec, token):
    return any(isinstance(v, str) and token in v for v in spec['fields'].values())


def _derive(spec, fields, has_file):
    """New specs to try, learnt from field errors."""
    out = []
    flds = dict(spec['fields'])
    file_field = spec.get('file_field')
    changed = False
    alt = []
    for f, msg in fields:
        low = msg.lower()
        if any(w in low for w in FILE_WORDS) and has_file:
            nf = {k: v for k, v in flds.items() if k != f and v not in ('{src}', '{b64}')}
            out.append({**spec, 'fields': nf, 'file_field': f})
            continue
        if any(w in low for w in ('not allowed', 'prohibited', 'unexpected', 'not permitted', 'extra')) and f in flds:
            flds.pop(f)
            changed = True
            continue
        if f not in flds and f != file_field:
            v = guess_value(f)
            if v:
                flds[f] = v
                changed = True
            continue
        cur = flds.get(f)
        if cur == '{src}':
            alt.append({**spec, 'fields': {**flds, f: '{b64}'}})
            if has_file:
                nf = {k: v for k, v in flds.items() if k != f}
                alt.append({**spec, 'fields': nf, 'file_field': f})
        elif cur == '{chat}':
            alt.append({**spec, 'fields': {**flds, f: '{chat}@c.us'}})
        elif cur == '{kind}':
            alt.append({**spec, 'fields': {**flds, f: '{mime}'}})
    if changed:
        out.insert(0, {**spec, 'fields': flds})
    return out + alt


def _battery(host, path, kind, has_file):
    base = {'chat_id': '{chat}', 'caption': '{caption}'}
    specs = []
    for fld in ('url', 'media', 'media_url', 'link', 'file', 'file_url', kind, kind + '_url'):
        specs.append({'host': host, 'path': path, 'fields': {**base, fld: '{src}'}})
    specs.append({'host': host, 'path': path, 'fields': {**base, 'url': '{src}', 'mimetype': '{mime}', 'filename': '{name}'}})
    specs.append({'host': host, 'path': path, 'fields': {'phone': '{chat}', 'message': '{caption}', 'url': '{src}'}})
    if has_file:
        for fld in ('file', kind, 'media'):
            specs.append({'host': host, 'path': path, 'fields': dict(base), 'file_field': fld})
    return specs


def smart_try(host, path, phone, message, att, log):
    """Returns a working spec, or None. Appends human-readable notes to log."""
    kind = att['type']
    has_file = bool(att.get('base64'))
    queue = [{'host': host, 'path': path, 'fields': {'chat_id': '{chat}', 'caption': '{caption}', kind: '{src}'}}]
    tried, battery_added, first = set(), False, True
    for _ in range(18):
        if not queue:
            break
        spec = queue.pop(0)
        key = json.dumps(spec, sort_keys=True)
        if key in tried:
            continue
        tried.add(key)
        try:
            smart_post(spec, phone, message, att)
            return spec
        except ProviderError as exc:
            if exc.kind in ('auth', 'network', 'rate', 'disconnected', 'restricted'):
                raise
            if exc.kind == 'endpoint' and first:
                log.append(f'{path}: مش موجود (404)')
                return None
            first = False
            if exc.fields:
                log.append(f'{path} [{", ".join(list(spec["fields"]) + ([spec["file_field"] + "(ملف)"] if spec.get("file_field") else []))}]: '
                           + ' | '.join(f'{f}: {m}' for f, m in exc.fields[:3]))
                queue[:0] = _derive(spec, exc.fields, has_file)
            else:
                log.append(f'{path} [{", ".join(spec["fields"])}]: {exc}' + (f' — {exc.detail[:140]}' if exc.detail and exc.detail not in str(exc) else ''))
                if not battery_added:
                    queue += _battery(host, path, kind, has_file)
                    battery_added = True
    return None


def smart_spec_for(kind):
    with lock:
        sm = config.get('smart_media') or {}
        return sm.get(kind)


def media_ready(kind):
    with lock:
        return bool(smart_spec_for(kind) or config.get('media_format'))


def media_needs_link(att):
    spec = smart_spec_for(att['type']) if att else None
    if spec:
        return spec_uses(spec, '{src}') and not att.get('url')
    with lock:
        mf = config.get('media_format') or ''
    return needs_link(mf)


def media_needs_data(att):
    """Keep the file bytes in the campaign (upload / base64 methods)."""
    spec = smart_spec_for(att['type']) if att else None
    if spec:
        return bool(spec.get('file_field')) or spec_uses(spec, '{b64}')
    with lock:
        mf = config.get('media_format') or ''
    return mf == 'custom' or not needs_link(mf)


pending_smart = {}


def deliver(phone, message, att=None):
    if att:
        with lock:
            separate = bool(config.get('media_text_separate'))
        result = send_media(phone, message, att)
        if separate and message.strip():
            time.sleep(random.uniform(2, 4))
            send_text(phone, message)
        return result
    return send_text(phone, message)




# ---------------------------------------------------------------- saved library (messages, images, videos)
EXT_BY_MIME = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
               'video/mp4': '.mp4', 'video/3gpp': '.3gp', 'video/quicktime': '.mov', 'video/webm': '.webm'}


def lib_load():
    items = read_json(LIB_FILE, [])
    return items if isinstance(items, list) else []


def lib_save(items):
    write_json(LIB_FILE, items[:5000])


def lib_public(item):
    return {k: item.get(k) for k in ('id', 'type', 'text', 'name', 'mime', 'url', 'created', 'used', 'last_used', 'size', 'title')}


def lib_add_text(text, title=''):
    text = (text or '').strip()
    if not text:
        return None
    key = hashlib.sha256(text.encode('utf-8')).hexdigest()
    now = int(time.time() * 1000)
    with lock:
        items = lib_load()
        for it in items:
            if it.get('type') == 'text' and it.get('sha') == key:
                it['used'] = int(it.get('used') or 0) + 1
                it['last_used'] = now
                if title and not it.get('title'):
                    it['title'] = title[:80]
                lib_save(items)
                return it
        it = {'id': uuid.uuid4().hex, 'type': 'text', 'text': text[:4000], 'sha': key, 'created': now,
              'used': 1, 'last_used': now, 'title': (title or '')[:80]}
        items.insert(0, it)
        lib_save(items)
        return it


def lib_add_media(att, title=''):
    """Keep a copy of a picture/video in data/library (once per file)."""
    if not att:
        return None
    now = int(time.time() * 1000)
    if att.get('base64'):
        raw = base64.b64decode(att['base64'])
        key = hashlib.sha256(raw).hexdigest()
    else:
        raw, key = None, hashlib.sha256(att['url'].encode('utf-8')).hexdigest()
    with lock:
        items = lib_load()
        for it in items:
            if it.get('sha') == key and it.get('type') in ('image', 'video'):
                it['used'] = int(it.get('used') or 0) + 1
                it['last_used'] = now
                if att.get('url') and att['url'].startswith('https://') and not it.get('url'):
                    it['url'] = att['url']
                lib_save(items)
                return it
        it = {'id': uuid.uuid4().hex, 'type': att['type'], 'sha': key, 'name': att.get('name') or 'file',
              'mime': att.get('mime') or '', 'created': now, 'used': 1, 'last_used': now, 'title': (title or '')[:80],
              'url': att.get('url') if str(att.get('url', '')).startswith('https://') else ''}
        if raw is not None:
            fname = it['id'] + EXT_BY_MIME.get(it['mime'], '')
            (LIB_DIR / fname).write_bytes(raw)
            it['file'] = fname
            it['size'] = len(raw)
        items.insert(0, it)
        lib_save(items)
        return it


def lib_note_link(sha, link):
    with lock:
        items = lib_load()
        changed = False
        for it in items:
            if it.get('sha') == sha and not it.get('url'):
                it['url'] = link
                changed = True
        if changed:
            lib_save(items)


def lib_remember(message, att, title=''):
    """Called for every real send (campaign / test): never let a saved copy break sending."""
    try:
        lib_add_text(message, title)
        if att:
            lib_add_media(att, title)
    except Exception:
        pass

# ---------------------------------------------------------------- numbers from WhatsApp chats
CHAT_PATHS = ['/{inst}/chats', '/{inst}/contacts', '/instances/{inst}/chats', '/instances/{inst}/contacts',
              '/{inst}/get-chats', '/{inst}/get-contacts']
NAME_KEYS = ('name', 'pushname', 'pushName', 'notify', 'verifiedName', 'formattedName', 'contact_name', 'title', 'short')
ID_KEYS = ('id', 'jid', 'chat_id', 'chatId', 'remoteJid', 'number', 'phone', 'wa_id', 'user', '_serialized', 'contact')
BARE_OK = ('number', 'phone', 'wa_id', 'user')


def _jid_phone(value, key):
    """'2010...@c.us' / '...@s.whatsapp.net' -> digits; bare digits only for phone-like keys."""
    if not isinstance(value, str):
        return None, ''
    v = value.strip()
    low = v.lower()
    for tag, kind in (('@g.us', 'group'), ('@broadcast', 'other'), ('@newsletter', 'other'), ('@lid', 'lid')):
        if low.endswith(tag):
            return None, kind
    m = re.fullmatch(r'\+?(\d{8,15})@(?:c\.us|s\.whatsapp\.net)', v)
    if m:
        return m.group(1), 'ok'
    if key in BARE_OK:
        m = re.fullmatch(r'\+?(\d{8,15})', re.sub(r'[\s\-()]', '', v))
        if m:
            return m.group(1), 'ok'
    return None, ''


def extract_chat_numbers(obj):
    found, stats = {}, {'group': 0, 'lid': 0, 'other': 0}

    def walk(node, depth=0):
        if depth > 12:
            return
        if isinstance(node, dict):
            name = next((str(node[k]).strip() for k in NAME_KEYS if isinstance(node.get(k), str) and node[k].strip()), '')
            for k in ID_KEYS:
                val = node.get(k)
                if isinstance(val, dict):
                    val = val.get('_serialized') or val.get('user') and (str(val.get('user')) + '@' + str(val.get('server') or 'c.us'))
                phone, kind = _jid_phone(val, k)
                if phone:
                    if phone not in found or (name and not found[phone]):
                        found[phone] = name[:80]
                    break
                if kind in stats:
                    stats[kind] += 1
                    break
            for v in node.values():
                if isinstance(v, (dict, list)):
                    walk(v, depth + 1)
        elif isinstance(node, list):
            for v in node[:200000]:
                walk(v, depth + 1)
    walk(obj)
    return found, stats


def _next_page(data, page):
    if isinstance(data, dict):
        for holder in (data, data.get('meta') if isinstance(data.get('meta'), dict) else None,
                       data.get('pagination') if isinstance(data.get('pagination'), dict) else None):
            if not holder:
                continue
            last = holder.get('last_page') or holder.get('total_pages') or holder.get('pages')
            if isinstance(last, int) and page < last:
                return page + 1
            if holder.get('next_page_url') or holder.get('has_more') is True:
                return page + 1
    return None


def pull_whatsapp_numbers():
    inst = instance_or_fail()
    with lock:
        remembered = config.get('chats_path') or ''
    own = ''
    try:
        own = next((r['phone'] for r in list_instances() if r['id'] == inst), '')
    except ProviderError:
        pass
    own = re.sub(r'\D', '', own or '')
    order = []
    if remembered:
        order.append(remembered)
    for host in ('api', 'legacy'):
        for path in CHAT_PATHS:
            key = host + ':' + path
            if key not in order:
                order.append(key)
    tried = []
    for key in order:
        host, path = key.split(':', 1)
        base = f"{_host(host)}/api/v2" + path.replace('{inst}', urllib.parse.quote(inst))
        found, stats, page, pages = {}, {'group': 0, 'lid': 0, 'other': 0}, 1, 0
        try:
            while True:
                data = http_json('GET', base + (f'?page={page}' if page > 1 else ''), timeout=60)
                f, st = extract_chat_numbers(data)
                pages += 1
                for ph, nm in f.items():
                    if ph not in found or (nm and not found[ph]):
                        found[ph] = nm
                for k in stats:
                    stats[k] += st[k]
                nxt = _next_page(data, page)
                if not nxt or pages >= 300:
                    break
                page = nxt
        except ProviderError as exc:
            if exc.kind in ('auth', 'network', 'rate', 'disconnected', 'restricted'):
                raise
            tried.append(f'{path}: {exc}')
            continue
        if own:
            found.pop(own, None)
        if not found and not stats['lid']:
            tried.append(f'{path}: رجع رد مفيهوش أرقام')
            continue
        with lock:
            config['chats_path'] = key
            save_config()
        return {'source': ('api.wapilot.net' if host == 'api' else 'wapilot.net') + path.replace('{inst}', inst),
                'numbers': [{'phone': ph, 'name': nm} for ph, nm in found.items()], 'pages': pages, **stats}
    raise ProviderError('endpoint', 'WaPilot ما وفّرش قائمة الشاتات من الـAPI لحسابك. استخدم «استخرج أرقام من ملف» بدلها. التفاصيل: '
                        + ' | '.join(tried[:4]))


# ---------------------------------------------------------------- attachments
def read_attachment(value):
    if not value:
        return None
    if not isinstance(value, dict) or value.get('type') not in ('image', 'video'):
        raise ValueError('المرفق لازم يكون صورة أو فيديو')
    kind = value['type']
    if value.get('base64'):
        enc, mime = value['base64'], str(value.get('mime') or '')
        if not re.fullmatch(kind + r'/[a-zA-Z0-9.+-]{1,80}', mime):
            raise ValueError('نوع الملف غير مدعوم')
        if not isinstance(enc, str) or len(enc) > ((MAX_MEDIA + 2) // 3) * 4 + 8:
            raise ValueError('أقصى حجم للملف 16 ميجابايت')
        try:
            base64.b64decode(enc, validate=True)
        except (binascii.Error, ValueError):
            raise ValueError('تعذّرت قراءة الملف') from None
        return {'type': kind, 'base64': enc, 'mime': mime, 'name': re.sub(r'[^\w.\- ]', '', str(value.get('name') or 'file'))[:120] or 'file'}
    url = value.get('url')
    if not isinstance(url, str) or len(url) > 4096 or re.search(r'\s|[\x00-\x1f\x7f]', url):
        raise ValueError('اكتب رابط HTTPS مباشر للصورة/الفيديو')
    p = urllib.parse.urlsplit(url)
    if p.scheme != 'https' or not p.hostname or p.username or p.password:
        raise ValueError('اكتب رابط HTTPS مباشر للصورة/الفيديو')
    name = os.path.basename(p.path) or 'file'
    return {'type': kind, 'url': url, 'name': name[:120], 'mime': ''}


def _multipart(fields, file_field, filename, mime, data):
    boundary = '----cm' + secrets.token_hex(12)
    out = io.BytesIO()
    for k, v in fields.items():
        out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    safe = re.sub(r'[^A-Za-z0-9._-]', '_', filename) or 'file'
    out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{safe}"\r\n'
              f'Content-Type: {mime}\r\n\r\n'.encode())
    out.write(data)
    out.write(f'\r\n--{boundary}--\r\n'.encode())
    return out.getvalue(), 'multipart/form-data; boundary=' + boundary


def host_attachment(att):
    """Give a local file a public https link (once per file, remembered), because WaPilot downloads
    media from a link. Returns the attachment with 'url' added; keeps the original data too."""
    if not att or att.get('url'):
        return att
    raw = base64.b64decode(att['base64'])
    key = hashlib.sha256(raw).hexdigest()
    with lock:
        known = read_json(HOSTED_FILE, {})
    if isinstance(known.get(key), str) and known[key].startswith('https://'):
        return dict(att, url=known[key])
    ext = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
           'video/mp4': '.mp4', 'video/3gpp': '.3gp', 'video/quicktime': '.mov'}.get(att['mime'], '')
    name = att.get('name') or 'offer'
    if ext and not name.lower().endswith(ext):
        name = re.sub(r'\.[A-Za-z0-9]{1,5}$', '', name) + ext
    errors = []
    for host in UPLOAD_HOSTS:
        fields = {'reqtype': 'fileupload'}
        if 'litterbox' in host:
            fields['time'] = '72h'
        body, ctype = _multipart(fields, 'fileToUpload', name, att['mime'], raw)
        req = urllib.request.Request(host, data=body, method='POST',
                                     headers={'Content-Type': ctype, 'User-Agent': 'CampaignManager/3'})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                link = r.read(2048).decode('utf-8', 'replace').strip()
        except Exception as exc:
            errors.append(f'{urllib.parse.urlsplit(host).hostname}: {exc.__class__.__name__}')
            continue
        if re.fullmatch(r'https://[^\s<>"]{8,400}', link):
            if 'litterbox' not in host:  # permanent links are remembered; temporary ones are not
                with lock:
                    known = read_json(HOSTED_FILE, {})
                    known[key] = link
                    write_json(HOSTED_FILE, known)
                lib_note_link(key, link)
            return dict(att, url=link)
        errors.append(f'{urllib.parse.urlsplit(host).hostname}: رد غير متوقع')
    raise ValueError('ما قدرناش نرفع الصورة علشان نعملها رابط يقدر WaPilot يفتحه (' + '، '.join(errors) +
                     '). جرّب تاني، أو ارفع الصورة على أي موقع وحط «رابط مباشر» في خانة الرابط بدل الملف.')


def needs_link(fmt):
    """Does this send format carry the media as a link (true for every format except raw base64)?"""
    if not fmt:
        return True
    if fmt == 'custom':
        with lock:
            t = config.get('custom_media_template') or ''
        return '{media_url}' in t
    return not fmt.endswith(':image_b64')


def save_job_media(jid, att):
    if not att:
        return
    write_json(MEDIA_DIR / f'{jid}.json', att)


def media_info(att):
    if not att:
        return None
    return {'type': att.get('type'), 'name': att.get('name') or '', 'url': att.get('url') or ''}


def prepare_campaign_media(att):
    """Check the method is known for this kind, upload once if a link is needed, drop bytes not needed."""
    if not att:
        return None
    if not media_ready(att['type']):
        what = 'الفيديو' if att['type'] == 'video' else 'الصور'
        raise ValueError(f'لسه ما اتحددتش طريقة إرسال {what}. من «إعدادات الربط» اعمل «اكتشاف» مرة واحدة وانت مختار نفس النوع.')
    if media_needs_link(att):
        att = host_attachment(att)
    if att.get('url') and not media_needs_data(att):
        att.pop('base64', None)
    return att


def load_job_media(jid):
    return read_json(MEDIA_DIR / f'{jid}.json', None)


# ---------------------------------------------------------------- campaign jobs
PUBLIC_JOB_KEYS = ('id', 'name', 'status', 'total', 'processed', 'accepted', 'failed', 'last_error', 'message', 'media_info',
                   'pause_reason', 'created', 'has_media', 'pacing', 'auto', 'skipped')
LIVE_STATES = ('running', 'sending', 'waiting', 'resting', 'cooldown', 'daily_wait', 'night_wait', 'restricted_wait', 'hour_wait')


def job_file(jid):
    return JOBS_DIR / f'{jid}.json'


def persist(job):
    snapshot = {k: v for k, v in job.items() if not k.startswith('_')}
    write_json(job_file(job['id']), snapshot)


def load_jobs():
    for path in sorted(JOBS_DIR.glob('*.json')):
        j = read_json(path, None)
        if not isinstance(j, dict) or not re.fullmatch(r'[a-f0-9]{32}', str(j.get('id', ''))):
            continue
        if j.get('status') in LIVE_STATES:
            j['_was_live'] = True
            j['status'] = 'paused'
            j['pause_reason'] = 'البرنامج اتقفل أثناء الإرسال. اضغط «استكمال» علشان يكمّل من مكان ما وقف.'
        j['cancel'] = False
        j['next_send_at'] = None
        jobs[j['id']] = j


def pause(job, reason, error=''):
    job['status'] = 'paused'
    job['pause_reason'] = reason
    if error:
        job['last_error'] = error
    job['next_send_at'] = None


def wait_until(job, seconds, status):
    """Cancel-aware wait. Returns False if stopped/paused meanwhile."""
    with lock:
        job['status'] = status
        job['next_send_at'] = time.time() + seconds
        persist(job)
    while True:
        with lock:
            if job['cancel']:
                return False
            remaining = job['next_send_at'] - time.time()
            if status == 'restricted_wait' and (config.get('guard') or {}).get('restricted_until', 0) <= time.time():
                return True             # the operator said the number is fine — go on now
        if remaining <= 0:
            return True
        time.sleep(min(0.25, remaining))


def seconds_until_tomorrow_morning(hour=10):
    now = dt.datetime.now()
    nxt = (now + dt.timedelta(days=1)).replace(hour=hour, minute=0, second=0, microsecond=0)
    return max(60, int((nxt - now).total_seconds()))


def seconds_until_window(start_hour, end_hour, now=None):
    """0 if now is inside the daily sending hours, else seconds until they start again."""
    now = now or dt.datetime.now()
    if start_hour <= now.hour < end_hour:
        return 0
    nxt = now.replace(hour=start_hour, minute=0, second=0, microsecond=0)
    if now.hour >= end_hour:
        nxt += dt.timedelta(days=1)
    return max(30, int((nxt - now).total_seconds()))


def keep_awake(on):
    """Windows: stop the laptop from sleeping while a campaign is running (screen may still turn off)."""
    if sys.platform != 'win32':
        return
    try:
        import ctypes
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if on else 0))
    except Exception:
        pass



# ---------------------------------------------------------------- safety guard (warm-up ladder + restriction stop)
# Research-based defaults: start low, raise slowly only after clean days, drop back on any restriction,
# stop completely for 24h when WhatsApp restricts (sending while restricted extends it).
RESTRICT_HOURS = float(os.environ.get('CM_RESTRICT_HOURS', '24'))
GUARD_DEFAULT = {'enabled': True, 'start': 25, 'step': 5, 'days_per_step': 3, 'max': 80, 'min': 10,
                 'level': 25, 'clean_days': 0, 'day': '', 'last_active': '', 'restricted_until': 0,
                 'restricted_at': 0, 'restricted_reason': '', 'restricted_day': '', 'events': []}
send_times = []          # timestamps of accepted sends (hourly cap)


def guard():
    with lock:
        g = dict(GUARD_DEFAULT)
        g.update(config.get('guard') or {})
        config['guard'] = g
        return g


def guard_event(g, kind, note):
    g['events'] = ([{'t': int(time.time() * 1000), 'type': kind, 'level': g['level'], 'note': note}] + list(g.get('events') or []))[:40]


def guard_roll(now_day=None):
    """Once per new day: count yesterday as clean (if it sent and wasn't restricted) and step up after N clean days."""
    with lock:
        g = guard()
        day = now_day or today()
        if g['day'] == day:
            return g
        prev = g['day']
        if prev:
            stats = read_json(STATS_FILE, {})
            sent_prev = int(stats.get(prev, 0))
            if g.get('restricted_day') == prev:
                g['clean_days'] = 0
            elif sent_prev >= max(5, g['level'] // 2):
                g['clean_days'] += 1
                g['last_active'] = prev
                if g['clean_days'] >= g['days_per_step'] and g['level'] < g['max']:
                    g['level'] = min(g['max'], g['level'] + g['step'])
                    g['clean_days'] = 0
                    guard_event(g, 'up', f'{g["days_per_step"]} أيام من غير قيد ← الحد زاد لـ {g["level"]}')
            # Long silence: the number cools down again (re-enter warm-up gently)
            if g.get('last_active'):
                try:
                    idle = (dt.date.fromisoformat(day) - dt.date.fromisoformat(g['last_active'])).days
                except ValueError:
                    idle = 0
                if idle > 3 and g['level'] > g['start']:
                    g['level'] = max(g['start'], g['level'] - g['step'])
                    g['clean_days'] = 0
                    guard_event(g, 'down', f'مفيش إرسال {idle} أيام ← الحد نزل لـ {g["level"]}')
        g['day'] = day
        config['guard'] = g
        save_config()
        return g


def guard_restrict(reason):
    """WhatsApp restricted the number: stop everything for RESTRICT_HOURS and lower the ladder."""
    with lock:
        g = guard()
        now = time.time()
        if g['restricted_until'] > now:
            return g
        old = g['level']
        g['level'] = g['start'] if g['level'] > g['start'] else max(g['min'], g['level'] - g['step'])
        g['clean_days'] = 0
        g['restricted_at'] = int(now)
        g['restricted_until'] = int(now + RESTRICT_HOURS * 3600)
        g['restricted_day'] = today()
        g['restricted_reason'] = str(reason)[:200]
        guard_event(g, 'restricted', f'اتقيد بعد {sent_today()} رسالة النهارده (الحد كان {old}) ← الحد الجديد {g["level"]}')
        config['guard'] = g
        save_config()
        return g


def guard_clear():
    with lock:
        g = guard()
        g['restricted_until'] = 0
        guard_event(g, 'cleared', 'اتلغى الإيقاف يدويًا (الرقم سليم)')
        config['guard'] = g
        save_config()
        return g


def guard_limit(pacing):
    g = guard()
    return g['level'] if g['enabled'] else pacing['daily_limit']


def guard_public():
    g = guard_roll()
    now = time.time()
    return {'enabled': g['enabled'], 'level': g['level'], 'start': g['start'], 'step': g['step'],
            'days_per_step': g['days_per_step'], 'max': g['max'], 'min': g['min'], 'clean_days': g['clean_days'],
            'restricted': g['restricted_until'] > now, 'restricted_until': g['restricted_until'] * 1000,
            'restricted_at': g['restricted_at'] * 1000, 'restricted_reason': g['restricted_reason'],
            'events': g.get('events', [])[:15], 'sent_today': sent_today(),
            'sent_last_hour': len([t for t in send_times if now - t < 3600])}


def render_message(template, name):
    return template.replace('{name}', name or 'عميلنا العزيز')


def work(jid):
    global active_job
    att = load_job_media(jid)
    media_rev = jobs[jid].get('media_rev', 0)
    since_status = 0
    cooldowns = 0
    keep_awake(True)
    try:
        while True:
            with lock:
                job = jobs.get(jid)
                if not job:
                    return
                if job['cancel']:
                    if job['status'] not in ('stopped', 'paused'):
                        job['status'] = 'stopped'
                    persist(job)
                    return
                if job['processed'] >= job['total']:
                    job['status'] = 'finished'
                    job['next_send_at'] = None
                    persist(job)
                    return
                pacing = job['pacing']
                i = job['processed']
                rec = job['recipients'][i]
                if job.get('media_rev', 0) != media_rev:      # message/picture was edited while running
                    media_rev = job.get('media_rev', 0)
                    att = load_job_media(jid)
                message = render_message(job['message'], rec.get('name'))
            keep_awake(True)
            # Auto-send respects daily sending hours (no messages at night).
            if job.get('auto'):
                gap = seconds_until_window(pacing['start_hour'], pacing['end_hour'])
                if gap:
                    wait_until(job, gap, 'night_wait')
                    continue
            # ⛔ Restricted: wait it out completely, then make sure WhatsApp is linked again.
            g = guard_roll()
            if g['restricted_until'] > time.time():
                with lock:
                    job['pause_reason'] = '⛔ الرقم اتقيد — الإرسال واقف لحد ما القيد يخلص، وبعدها هيكمّل لوحده بحد أقل.'
                wait_until(job, g['restricted_until'] - time.time() + 5, 'restricted_wait')
                with lock:
                    job['pause_reason'] = ''
                if job['cancel']:
                    continue
                try:
                    connected, label = instance_status()
                except ProviderError:
                    connected, label = None, ''
                if connected is False:
                    with lock:
                        pause(job, f'القيد خلص بس واتساب مش متصل في WaPilot ({label}). اعمل QR من «إعدادات الربط» ثم اضغط «استكمال» — هيكمّل بالتسخين.')
                        persist(job)
                    return
                continue
            # Daily cap from the warm-up ladder (or the manual limit when safe mode is off).
            if sent_today() >= guard_limit(pacing):
                wait_until(job, seconds_until_tomorrow_morning(pacing.get('start_hour', 0)), 'daily_wait')
                continue
            # Hourly cap.
            now = time.time()
            with lock:
                send_times[:] = [t for t in send_times if now - t < 3600]
                hour_full = len(send_times) >= pacing.get('hour_limit', 25)
                oldest = send_times[0] if send_times else now
            if hour_full:
                wait_until(job, oldest + 3600 - now + 1, 'hour_wait')
                continue
            # Check WhatsApp connection every N messages so we never keep hitting a dead session.
            if since_status >= pacing['status_every']:
                since_status = 0
                try:
                    connected, label = instance_status()
                    if connected is False:
                        with lock:
                            pause(job, f'واتساب مش متصل في WaPilot (الحالة: {label}). اربطه بالـQR من «إعدادات الربط» ثم اضغط «استكمال».')
                            persist(job)
                        return
                except ProviderError:
                    pass
            with lock:
                job['status'] = 'sending'
                job['next_send_at'] = None
            try:
                result = deliver(rec['phone'], message, att)
                ok, err = True, ''
            except ProviderError as exc:
                ok, err, kind = False, str(exc), exc.kind
            except Exception as exc:  # pragma: no cover
                ok, err, kind = False, f'خطأ داخلي: {exc}', 'response'
            restricted_now = False
            with lock:
                stamp = int(time.time() * 1000)
                if ok:
                    ref = ''
                    if isinstance(result, dict):
                        inner = result.get('data') if isinstance(result.get('data'), dict) else {}
                        ref = str(result.get('id') or result.get('message_id') or inner.get('id') or '')[:80]
                    job['results'].append({'i': i, 'phone': rec['phone'], 'ok': True, 'at': stamp, 'ref': ref})
                    job['accepted'] += 1
                    job['processed'] += 1
                    job['consecutive_fail'] = 0
                    job['last_error'] = ''
                    since_status += 1
                    cooldowns = 0
                    count_sent()
                    send_times.append(time.time())
                elif kind == 'recipient':
                    job['results'].append({'i': i, 'phone': rec['phone'], 'ok': False, 'at': stamp, 'error': err})
                    job['failed'] += 1
                    job['processed'] += 1
                    job['consecutive_fail'] = job.get('consecutive_fail', 0) + 1
                    job['last_error'] = err
                    since_status = pacing['status_every']  # force a connection check next round
                    if job['consecutive_fail'] >= 3:
                        pause(job, '3 رسائل ورا بعض اترفضت. ممكن الأرقام مش عليها واتساب أو الحساب فيه مشكلة. راجع آخر خطأ ثم اضغط «استكمال».', err)
                        persist(job)
                        return
                elif kind in ('restricted', 'disconnected'):
                    # WhatsApp restricted the number (users see it drop the QR link too): stop for the day.
                    job['last_error'] = err
                    restricted_now = True
                elif kind == 'rate' and cooldowns < 2:
                    cooldowns += 1
                    job['last_error'] = err
                else:
                    reasons = {
                        'auth': 'المفتاح أو الاشتراك فيه مشكلة. صلّحه من «إعدادات الربط» ثم اضغط «استكمال».',
                        'endpoint': 'طريقة الإرسال مش مضبوطة. من «إعدادات الربط» اعمل «اكتشاف طريقة الإرسال» ثم اضغط «استكمال».',
                        'disconnected': 'واتساب اتفصل من WaPilot. اربطه بالـQR ثم اضغط «استكمال».',
                        'network': 'النت فصل أو WaPilot مش بيرد. اتأكد من النت ثم اضغط «استكمال».',
                        'rate': 'WaPilot طلب يوقف الإرسال شوية أكتر من مرة. استنى ساعة ثم اضغط «استكمال».',
                    }
                    pause(job, reasons.get(kind, 'حصل خطأ غير متوقع. راجع آخر خطأ ثم اضغط «استكمال».'), err)
                    persist(job)
                    return
                persist(job)
                done = job['processed'] >= job['total']
                sent_count = job['accepted']
            if restricted_now:
                guard_restrict(err)
                continue
            if done:
                continue
            if not ok and kind == 'rate':
                if not wait_until(job, 15 * 60, 'cooldown'):
                    continue
                continue
            # Long rest every N accepted messages, otherwise a random gap.
            if ok and pacing['break_every'] and sent_count % pacing['break_every'] == 0:
                if not wait_until(job, pacing['break_minutes'] * MINUTE, 'resting'):
                    continue
            else:
                gap = random.uniform(pacing['min_delay'], pacing['max_delay'])
                with lock:
                    recent = job['results'][-20:]
                    fails = sum(1 for r in recent if not r.get('ok'))
                    slow = len(recent) >= 8 and fails / len(recent) >= 0.2
                    job['slow'] = slow
                if slow:
                    gap *= 1.5          # gentle: half again as slow while failures are high
                if not wait_until(job, gap, 'waiting'):
                    continue
    finally:
        keep_awake(False)
        with lock:
            job = jobs.get(jid)
            if job:
                job['next_send_at'] = None
                persist(job)
            if active_job == jid:
                active_job = None


def start_worker(jid):
    global active_job
    active_job = jid
    t = threading.Thread(target=work, args=(jid,), daemon=True)
    jobs[jid]['_thread'] = t
    t.start()


def public_job(job, since=0):
    out = {k: job.get(k) for k in PUBLIC_JOB_KEYS}
    out['remaining'] = max(0, job['total'] - job['processed'])
    out['percent'] = round(job['processed'] * 100 / max(1, job['total']))
    nxt = job.get('next_send_at')
    out['seconds_to_next'] = max(0, int(nxt - time.time() + 0.999)) if nxt else 0
    since = max(0, min(int(since), len(job['results'])))
    out['results'] = job['results'][since:since + 500]
    out['results_total'] = len(job['results'])
    out['sent_today'] = sent_today()
    out['guard'] = guard_public()
    out['slow'] = bool(job.get('slow'))
    if job.get('auto'):
        size = max(1, int(job['pacing'].get('break_every') or 20))
        out['batch_size'] = size
        out['batch_no'] = min(job['accepted'] // size + 1, max(1, -(-job['total'] // size)))
        out['batch_total'] = max(1, -(-job['total'] // size))
        out['in_batch'] = job['accepted'] % size
    return out


def already_sent_phones():
    """Every number that got a message accepted in any previous campaign."""
    out = set()
    with lock:
        for j in jobs.values():
            for r in j.get('results', []):
                if r.get('ok'):
                    out.add(r.get('phone'))
    return out


# ---------------------------------------------------------------- store (numbers + campaigns)
def load_store():
    s = read_json(STORE_FILE, {})
    if not isinstance(s, dict):
        s = {}
    return {'contacts': s.get('contacts') if isinstance(s.get('contacts'), list) else [],
            'campaigns': s.get('campaigns') if isinstance(s.get('campaigns'), list) else [],
            'updated': int(s.get('updated') or 0)}


def save_store(body):
    contacts = body.get('contacts')
    campaigns = body.get('campaigns')
    if not isinstance(contacts, list) or not isinstance(campaigns, list) or len(contacts) > 500000:
        raise ValueError('بيانات الحفظ غير صالحة')
    clean = []
    for r in contacts:
        if isinstance(r, dict) and isinstance(r.get('phone'), str) and re.fullmatch(r'\d{9,15}', r['phone']):
            clean.append(r)
    stamp = int(time.time() * 1000)
    with lock:
        if STORE_FILE.exists():
            # Keep one rolling backup of the previous save.
            try:
                os.replace(STORE_FILE, DATA / 'store_backup.json')
            except OSError:
                pass
        write_json(STORE_FILE, {'contacts': clean, 'campaigns': campaigns[:2000], 'updated': stamp})
    return stamp


# ---------------------------------------------------------------- HTTP handler
class Handler(BaseHTTPRequestHandler):
    server_version = 'CampaignManager/3'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        if sys.stderr is None or self.path.startswith('/bridge'):
            return
        try:
            super().log_message(fmt, *args)
        except Exception:
            pass

    # ---- phone on the same Wi-Fi: only with the secret link (it sets a cookie once)
    def is_remote(self):
        return self.client_address[0] not in ('127.0.0.1', '::1', '::ffff:127.0.0.1')

    def mobile_ok(self):
        with lock:
            key, on = config.get('mobile_key') or '', config.get('mobile_enabled')
        if not (on and key):
            return False
        for part in self.headers.get('Cookie', '').split(';'):
            k, _, v = part.strip().partition('=')
            if k == 'cm_m' and secrets.compare_digest(v, key):
                return True
        return False

    # ---- security: same-origin page, or the generated Campaign_Manager.html (file://) with the key
    def origin_kind(self):
        origin = self.headers.get('Origin', '')
        port = self.server.server_port
        if self.is_remote():
            host = self.headers.get('Host', '')
            return 'same' if origin in ('', f'http://{host}') and self.mobile_ok() else 'bad'
        if origin in ('', f'http://127.0.0.1:{port}', f'http://localhost:{port}'):
            return 'same'
        if origin in ('null', 'file://'):
            return 'file'
        return 'bad'

    def cors(self):
        if self.origin_kind() == 'file':
            self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', 'null'))
            self.send_header('Vary', 'Origin')

    def authorized(self):
        if self.is_remote() and not self.mobile_ok():
            return False
        kind = self.origin_kind()
        if kind == 'bad':
            return False
        if self.headers.get('X-CM-Request') != 'v3':
            return False
        if kind == 'file':
            return secrets.compare_digest(self.headers.get('X-CM-Key', ''), ACCESS_KEY)
        site = self.headers.get('Sec-Fetch-Site', '')
        return site in ('', 'same-origin', 'none')

    def respond(self, code, obj):
        blob = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(blob)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.cors()
        self.end_headers()
        self.wfile.write(blob)

    def fail(self, exc, code=400):
        self.respond(code, {'error': str(exc), 'kind': getattr(exc, 'kind', '')})

    def do_OPTIONS(self):
        if self.origin_kind() != 'file':
            self.send_response(403)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', 'null'))
        self.send_header('Access-Control-Allow-Methods', 'GET, POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-CM-Request, X-CM-Key')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def body(self):
        if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
            raise ValueError('محتوى JSON فقط')
        n = int(self.headers.get('Content-Length') or '0')
        if n <= 0 or n > 80 * 1024 * 1024:
            raise ValueError('حجم الطلب غير مدعوم')
        obj = json.loads(self.rfile.read(n).decode('utf-8'))
        if not isinstance(obj, dict):
            raise ValueError('JSON Object مطلوب')
        return obj

    def do_GET(self):
        parts = urllib.parse.urlsplit(self.path)
        path = parts.path
        if self.is_remote() and not self.mobile_ok():
            q0 = urllib.parse.parse_qs(parts.query)
            key = (q0.get('k') or [''])[0]
            with lock:
                good, mk = config.get('mobile_enabled'), config.get('mobile_key') or ''
            if good and mk and key and secrets.compare_digest(key, mk):
                self.send_response(303)
                self.send_header('Set-Cookie', f'cm_m={mk}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict')
                self.send_header('Location', '/')
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            blob = ('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
                    '<body style="font-family:sans-serif;direction:rtl;padding:30px;line-height:2">'
                    '<h2>🔒 مدير حملات العمرة والحج</h2>افتح البرنامج من الموبايل عن طريق الكود (QR) اللي في '
                    '«إعدادات الربط» ← «فتح البرنامج من الموبايل» على اللابتوب.</body>').encode('utf-8')
            self.send_response(403)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(blob)))
            self.end_headers()
            self.wfile.write(blob)
            return
        if path in ('/', '/index.html', '/attachments', '/attachments/'):
            return self.serve_page()
        if path == '/bridge/ping':
            # Harmless: lets the launcher detect an already-running copy.
            return self.respond(200, {'app': 'campaign-manager', 'version': VERSION})
        q = urllib.parse.parse_qs(parts.query)
        if path == '/bridge/library/file':
            return self.serve_library_file(q)
        if not self.authorized():
            return self.respond(403, {'error': 'طلب غير مصرح به'})
        try:
            if path == '/bridge/library':
                return self.respond(200, {'items': [lib_public(i) for i in lib_load()]})
            if path == '/bridge/health':
                return self.respond(200, self.health())
            if path == '/bridge/store':
                return self.respond(200, load_store())
            if path == '/bridge/instances':
                return self.respond(200, {'instances': list_instances()})
            if path == '/bridge/status':
                connected, label = instance_status()
                return self.respond(200, {'connected': connected, 'status': label})
            if path == '/bridge/qr':
                inst = instance_or_fail()
                qr = qr_from_payload(api('GET', f'/v2/instances/{urllib.parse.quote(inst)}/qr-code'))
                if not qr:
                    raise ProviderError('response', 'WaPilot ما رجّعش QR. لو الحساب متصل أصلًا مش محتاج QR. أو افتح صفحة الحساب في WaPilot.')
                return self.respond(200, {'image': qr})
            if path == '/bridge/job':
                with lock:
                    job = jobs.get(q.get('id', [''])[0])
                    if not job:
                        return self.respond(404, {'error': 'الحملة مش موجودة'})
                    return self.respond(200, public_job(job, q.get('since', ['0'])[0] or 0))
            if path == '/bridge/wa-numbers':
                return self.respond(200, pull_whatsapp_numbers())
            if path == '/bridge/autostart':
                return self.respond(200, autostart_status())
            if path == '/bridge/mobile':
                return self.respond(200, mobile_info())
            if path == '/bridge/jobs':
                with lock:
                    rows = sorted(jobs.values(), key=lambda j: j.get('created', 0), reverse=True)[:30]
                    return self.respond(200, {'jobs': [public_job(j, 10 ** 9) for j in rows], 'active': active_job})
        except ProviderError as exc:
            return self.fail(exc)
        except Exception as exc:
            return self.fail(exc)
        return self.respond(404, {'error': 'Not Found'})

    def serve_library_file(self, q):
        same = (self.headers.get('Sec-Fetch-Site', '') in ('same-origin', 'none', '') and self.origin_kind() == 'same'
                and (not self.is_remote() or self.mobile_ok()))
        keyed = secrets.compare_digest((q.get('key') or [''])[0], ACCESS_KEY)
        if not (same or keyed):
            return self.respond(403, {'error': 'طلب غير مصرح به'})
        iid = (q.get('id') or [''])[0]
        item = next((i for i in lib_load() if i.get('id') == iid and i.get('file')), None)
        path = (LIB_DIR / item['file']) if item else None
        if not path or not path.is_file() or path.parent != LIB_DIR:
            return self.respond(404, {'error': 'الملف مش موجود'})
        data = path.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', item.get('mime') or 'application/octet-stream')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'private, max-age=86400')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if (q.get('download') or [''])[0] == '1':
            safe = re.sub(r'[^A-Za-z0-9._-]', '_', item.get('name') or 'file')
            self.send_header('Content-Disposition', f'attachment; filename="{safe}"')
        self.cors()
        self.end_headers()
        self.wfile.write(data)

    def serve_page(self):
        if not TEMPLATE.exists():
            return self.respond(404, {'error': 'app_template.html مش موجود جنب server.py'})
        data = TEMPLATE.read_bytes().replace(b'<!--CM_BRIDGE-->', b'<script>window.CM_SERVED=1</script>', 1)
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

    def health(self):
        with lock:
            c = config
            return {'version': VERSION, 'configured': bool(c['token']), 'instance': c['instance'],
                    'token_hint': ('••••••' + c['token'][-4:]) if c['token'] else '',
                    'text_format': c.get('text_format') or '', 'text_label': TEXT_LABELS.get(c.get('text_format') or '', 'custom' if c.get('text_format') == 'custom' else ''),
                    'media_format': c.get('media_format') or ('smart' if c.get('smart_media') else ''), 'media_text_separate': bool(c.get('media_text_separate')),
                    'media_kinds': {k: smart_label(v) for k, v in (c.get('smart_media') or {}).items()}, 'media_label': media_label(c.get('media_format')) if c.get('media_format') not in ('', 'custom') else c.get('media_format') or '',
                    'pacing': c['pacing'], 'sent_today': sent_today(), 'active_job': active_job, 'guard': guard_public(),
                    'custom_text_path': c.get('custom_text_path', ''), 'custom_text_template': c.get('custom_text_template', ''),
                    'custom_media_path': c.get('custom_media_path', ''), 'custom_media_template': c.get('custom_media_template', '')}

    def do_POST(self):
        global active_job
        if not self.authorized():
            return self.respond(403, {'error': 'طلب غير مصرح به'})
        path = urllib.parse.urlsplit(self.path).path
        try:
            b = self.body()
            if path == '/bridge/store':
                return self.respond(200, {'ok': True, 'updated': save_store(b)})
            if path == '/bridge/library/add':
                title = str(b.get('title') or '')
                it = None
                if b.get('text'):
                    it = lib_add_text(str(b['text']), title)
                if b.get('attachment'):
                    it = lib_add_media(read_attachment(b['attachment']), title)
                if not it:
                    raise ValueError('مفيش حاجة تتحفظ')
                return self.respond(200, {'item': lib_public(it)})
            if path == '/bridge/library/delete':
                iid = str(b.get('id') or '')
                with lock:
                    items = lib_load()
                    keep = []
                    for it in items:
                        if it.get('id') == iid:
                            if it.get('file'):
                                try:
                                    (LIB_DIR / it['file']).unlink()
                                except OSError:
                                    pass
                            continue
                        keep.append(it)
                    lib_save(keep)
                return self.respond(200, {'ok': True})
            if path == '/bridge/library/use':
                iid = str(b.get('id') or '')
                with lock:
                    items = lib_load()
                    for it in items:
                        if it.get('id') == iid:
                            it['used'] = int(it.get('used') or 0) + 1
                            it['last_used'] = int(time.time() * 1000)
                    lib_save(items)
                return self.respond(200, {'ok': True})
            if path == '/bridge/setup':
                token = str(b.get('token') or '').strip()
                if token:
                    if not 12 <= len(token) <= 4096:
                        raise ValueError('المفتاح شكله غلط (قصير جدًا أو طويل جدًا)')
                    old_token = config['token']
                    with lock:
                        config['token'] = token
                    try:
                        rows = list_instances()
                    except ProviderError:
                        with lock:
                            config['token'] = old_token  # keep the working key if the new one is wrong
                        raise
                else:
                    rows = list_instances()
                if b.get('reset_instance'):
                    with lock:
                        config['instance'] = ''
                    if len(rows) > 1:
                        save_config()
                        return self.respond(200, {'instance': '', 'instances': rows})
                chosen = str(b.get('instance') or '').strip()
                with lock:
                    if chosen:
                        if chosen not in [r['id'] for r in rows]:
                            raise ValueError('الحساب ده مش موجود في WaPilot')
                        config['instance'] = chosen
                    elif len(rows) == 1:
                        config['instance'] = rows[0]['id']
                    elif config['instance'] not in [r['id'] for r in rows]:
                        config['instance'] = ''
                    save_config()
                    return self.respond(200, {'instance': config['instance'], 'instances': rows})
            if path == '/bridge/unlink':
                with lock:
                    if active_job:
                        raise ValueError('أوقف الحملة الشغالة الأول')
                    config['token'] = config['instance'] = ''
                    save_config()
                return self.respond(200, {'ok': True})
            if path == '/bridge/guard':
                with lock:
                    g = guard()
                    def num(k, lo, hi):
                        try:
                            return max(lo, min(hi, int(float(b.get(k, g[k])))))
                        except (TypeError, ValueError):
                            return g[k]
                    if 'enabled' in b:
                        g['enabled'] = b.get('enabled') is True
                    for k, lo, hi in (('start', 1, 1000), ('step', 0, 200), ('days_per_step', 1, 30), ('max', 1, 5000), ('min', 1, 1000)):
                        g[k] = num(k, lo, hi)
                    if g['min'] > g['start']:
                        g['min'] = g['start']
                    if g['max'] < g['start']:
                        g['max'] = g['start']
                    if b.get('reset_level'):
                        g['level'], g['clean_days'] = g['start'], 0
                        guard_event(g, 'reset', f'الحد اترجّع للبداية ({g["start"]})')
                    g['level'] = max(g['min'], min(g['max'], g['level']))
                    config['guard'] = g
                    save_config()
                return self.respond(200, {'guard': guard_public()})
            if path == '/bridge/autostart':
                return self.respond(200, autostart_set(b.get('enabled') is True))
            if path == '/bridge/mobile':
                if self.is_remote():
                    raise ValueError('ده بيتغيّر من اللابتوب بس')
                return self.respond(200, mobile_set(b.get('enabled') is True, b.get('regenerate') is True))
            if path == '/bridge/guard/clear':
                guard_clear()
                return self.respond(200, {'guard': guard_public()})
            if path == '/bridge/pacing':
                with lock:
                    config['pacing'] = clean_pacing(b)
                    save_config()
                    return self.respond(200, {'pacing': config['pacing']})
            if path == '/bridge/custom':
                with lock:
                    if active_job:
                        raise ValueError('أوقف الحملة قبل تغيير الإعدادات')
                    for k in ('custom_text_path', 'custom_text_template', 'custom_media_path', 'custom_media_template'):
                        v = str(b.get(k) or '').strip()
                        if k.endswith('template') and v:
                            json.loads(v)
                        config[k] = v[:15000]
                    if b.get('use_text') and config['custom_text_path'] and config['custom_text_template']:
                        config['text_format'] = 'custom'
                    if b.get('use_media') and config['custom_media_path'] and config['custom_media_template']:
                        config['media_format'] = 'custom'
                    save_config()
                return self.respond(200, {'ok': True})
            if path == '/bridge/detect':
                return self.respond(200, self.detect(b))
            if path == '/bridge/confirm-format':
                kind, fid = b.get('kind'), str(b.get('id') or '')
                with lock:
                    if kind == 'text' and fid in TEXT_FORMATS:
                        config['text_format'] = fid
                    elif kind == 'media' and fid.startswith('smart:') and fid[6:] in pending_smart:
                        sm = dict(config.get('smart_media') or {})
                        sm[fid[6:]] = pending_smart.pop(fid[6:])
                        config['smart_media'] = sm
                        config['media_text_separate'] = b.get('text_separate') is True
                    elif kind == 'media' and media_format(fid):
                        config['media_format'] = fid
                        config['media_text_separate'] = b.get('text_separate') is True
                    else:
                        raise ValueError('صيغة غير معروفة')
                    save_config()
                return self.respond(200, {'ok': True})
            if path == '/bridge/forget-format':
                with lock:
                    config['text_format' if b.get('kind') == 'text' else 'media_format'] = ''
                    if b.get('kind') != 'text':
                        config['media_text_separate'] = False
                        config['smart_media'] = {}
                    save_config()
                return self.respond(200, {'ok': True})
            if path == '/bridge/test':
                phone = re.sub(r'\D', '', str(b.get('phone', '')))
                if not PHONE_RE.fullmatch(phone):
                    raise ValueError('اكتب رقمك بالصيغة الدولية مثل 2010xxxxxxxx')
                msg = str(b.get('message') or '').strip()
                if not msg or len(msg) > 4000:
                    raise ValueError('اكتب نص الرسالة')
                att = read_attachment(b.get('attachment'))
                with lock:
                    mf = config.get('media_format') or ''
                if att:
                    lib_remember('', att)
                if att and media_needs_link(att):
                    att = host_attachment(att)
                deliver(phone, msg, att)
                return self.respond(200, {'ok': True})
            if path == '/bridge/campaign':
                return self.respond(200, self.new_campaign(b))
            if path == '/bridge/job/update':
                jid = str(b.get('job_id') or '')
                with lock:
                    job = jobs.get(jid)
                    if not job:
                        raise ValueError('الحملة مش موجودة')
                    if job['status'] == 'finished':
                        raise ValueError('الحملة دي خلصت — ابدأ حملة جديدة')
                msg = b.get('message')
                if msg is not None:
                    msg = str(msg).strip()
                    if not msg or len(msg) > 4000:
                        raise ValueError('اكتب نص الرسالة (لحد 4000 حرف)')
                new_att = None
                if b.get('attachment') and not b.get('remove_attachment'):
                    new_att = prepare_campaign_media(read_attachment(b['attachment']))
                with lock:
                    if msg is not None:
                        job['message'] = msg
                    if b.get('remove_attachment'):
                        try:
                            (MEDIA_DIR / f'{jid}.json').unlink()
                        except OSError:
                            pass
                        job['has_media'], job['media_info'] = False, None
                    elif new_att:
                        save_job_media(jid, new_att)
                        job['has_media'], job['media_info'] = True, media_info(new_att)
                    job['media_rev'] = job.get('media_rev', 0) + 1
                    persist(job)
                lib_remember(msg or '', new_att, job.get('name', ''))
                return self.respond(200, {'ok': True, 'message': job['message'], 'media_info': job.get('media_info')})
            if path in ('/bridge/stop', '/bridge/pause', '/bridge/resume'):
                jid = str(b.get('job_id') or '')
                if path == '/bridge/resume':
                    # If the old worker of this job is still winding down after a pause, let it finish first.
                    for _ in range(40):
                        with lock:
                            job = jobs.get(jid)
                            t = job.get('_thread') if job else None
                            busy = active_job == jid and t is not None and t.is_alive() and job['cancel']
                        if not busy:
                            break
                        time.sleep(0.1)
                with lock:
                    job = jobs.get(jid)
                    if not job:
                        raise ValueError('الحملة مش موجودة')
                    if path == '/bridge/resume':
                        if active_job and active_job != jid:
                            raise ValueError('فيه حملة تانية شغالة. أوقفها الأول.')
                        if active_job == jid:
                            return self.respond(200, {'ok': True})
                        if job['status'] in ('finished',):
                            raise ValueError('الحملة دي خلصت')
                        job['cancel'] = False
                        job['status'] = 'running'
                        job['pause_reason'] = ''
                        job['consecutive_fail'] = 0
                        persist(job)
                        start_worker(jid)
                    else:
                        job['cancel'] = True
                        if path == '/bridge/pause':
                            pause(job, 'وقفتها بنفسك. اضغط «استكمال» وقت ما تحب.')
                        else:
                            job['status'] = 'stopped'
                            job['pause_reason'] = ''
                        persist(job)
                return self.respond(200, {'ok': True})
        except ProviderError as exc:
            return self.fail(exc)
        except Exception as exc:
            return self.fail(exc)
        return self.respond(404, {'error': 'Not Found'})

    def detect(self, b):
        """Try ONE candidate format on the operator's own number, starting at index `start`.
        Candidates that WaPilot rejects are skipped automatically (nothing is sent for them).
        The first accepted one is returned so the operator can confirm it really arrived."""
        kind = b.get('kind')
        phone = re.sub(r'\D', '', str(b.get('phone', '')))
        if not PHONE_RE.fullmatch(phone):
            raise ValueError('اكتب رقمك أنت بالصيغة الدولية (مثال 2010xxxxxxxx)')
        if b.get('own_number') is not True:
            raise ValueError('أكد إن الرقم ده رقمك')
        start = max(0, int(b.get('start') or 0))
        tried = []
        upload_note = ''
        if kind == 'text':
            order = TEXT_ORDER
            att = None
        elif kind == 'media':
            return self.detect_media(b, phone, start)
        else:
            raise ValueError('نوع غير معروف')
        for idx in range(start, len(order)):
            fid = order[idx]
            n = idx + 1
            text = f"{b.get('message') or 'تجربة Campaign Manager'} (#{n})"
            try:
                if kind == 'text':
                    send_text(phone, text, fid)
                    label = TEXT_LABELS.get(fid, fid)
                else:
                    send_media(phone, text, att, fid)
                    label = media_label(fid)
                return {'found': True, 'id': fid, 'label': label, 'number': n, 'next': idx + 1,
                        'total': len(order), 'tried': tried, 'media_link': (att or {}).get('url', '') if kind == 'media' else ''}
            except ProviderError as exc:
                if exc.kind in ('auth', 'network', 'disconnected', 'rate', 'restricted'):
                    raise
                tried.append({'number': n, 'error': str(exc)})
        out = {'found': False, 'total': len(order), 'tried': tried}
        if kind == 'media' and upload_note:
            out['upload_error'] = upload_note
        return out

    def detect_media(self, b, phone, start):
        att = read_attachment(b.get('attachment'))
        if not att:
            raise ValueError('اختار صورة أو فيديو في تبويب «إنشاء حملة» الأول')
        upload_note = ''
        if not att.get('url'):
            try:
                att = host_attachment(att)       # keeps the file bytes too, for upload-style methods
            except ValueError as exc:
                upload_note = str(exc)
        with lock:
            tf = config.get('text_format') or ''
        hosts = ['legacy', 'api'] if tf.startswith('legacy') else ['api', 'legacy']
        steps = [(h, path) for h in hosts for path in SMART_PATHS[att['type']]]
        log = []
        base_msg = b.get('message') or 'تجربة Campaign Manager'
        for idx in range(start, len(steps)):
            host, path = steps[idx]
            spec = smart_try(host, path, phone, f'{base_msg} (#{idx + 1})', att, log)
            if spec:
                pending_smart[att['type']] = spec
                return {'found': True, 'id': 'smart:' + att['type'], 'label': smart_label(spec), 'number': idx + 1,
                        'next': idx + 1, 'total': len(steps), 'tried': [{'number': i + 1, 'error': t} for i, t in enumerate(log)],
                        'media_link': att.get('url', '')}
        out = {'found': False, 'total': len(steps), 'tried': [{'number': i + 1, 'error': t} for i, t in enumerate(log)]}
        if upload_note:
            out['upload_error'] = upload_note
        return out

    def new_campaign(self, b):
        with lock:
            if active_job:
                raise ValueError('فيه حملة شغالة دلوقتي. وقفها أو استنى تخلص.')
        rows = b.get('recipients')
        text = b.get('message')
        if not isinstance(rows, list) or not rows or len(rows) > 100000:
            raise ValueError('مفيش أرقام محددة للإرسال')
        if not isinstance(text, str) or not text.strip() or len(text) > 4000:
            raise ValueError('اكتب نص الرسالة')
        att = read_attachment(b.get('attachment'))
        lib_remember(text, att, str(b.get('name') or ''))
        if att and not media_ready(att['type']):
            what = 'الفيديو' if att['type'] == 'video' else 'الصور'
            raise ValueError(f'لسه ما اتحددتش طريقة إرسال {what}. من «إعدادات الربط» اعمل «اكتشاف» جنب الصورة/الفيديو على رقمك مرة واحدة (بنفس نوع الملف).')
        instance_or_fail()
        if att and media_needs_link(att):
            att = host_attachment(att)          # upload once — not 16 MB with every message
        if att and att.get('url') and not media_needs_data(att):
            att.pop('base64', None)
        recipients, seen = [], set()
        for r in rows:
            if not isinstance(r, dict):
                continue
            if r.get('consent') == 'optout':  # people who asked to stop are skipped silently
                continue
            ph = str(r.get('phone', ''))
            if PHONE_RE.fullmatch(ph) and ph not in seen:
                seen.add(ph)
                recipients.append({'phone': ph, 'name': str(r.get('name') or '')[:80]})
        auto = b.get('auto') is True
        skipped = 0
        if auto:  # never message the same person twice in auto mode
            done = already_sent_phones()
            before = len(recipients)
            recipients = [r for r in recipients if r['phone'] not in done]
            skipped = before - len(recipients)
            if not recipients:
                raise ValueError('كل الأرقام دي اتبعتلها قبل كده. مفيش حد باقي للإرسال التلقائي.')
        if not recipients:
            raise ValueError('مفيش أرقام صالحة في التحديد')
        pacing = clean_pacing(b.get('pacing') or config['pacing'])
        jid = uuid.uuid4().hex
        job = {'id': jid, 'name': str(b.get('name') or 'حملة')[:100], 'status': 'running', 'total': len(recipients),
               'processed': 0, 'accepted': 0, 'failed': 0, 'last_error': '', 'pause_reason': '', 'cancel': False,
               'next_send_at': None, 'created': int(time.time() * 1000), 'recipients': recipients, 'message': text,
               'results': [], 'pacing': pacing, 'has_media': bool(att), 'consecutive_fail': 0,
               'auto': auto, 'skipped': skipped, 'media_info': media_info(att), 'media_rev': 0}
        save_job_media(jid, att)
        with lock:
            if active_job:
                raise ValueError('فيه حملة شغالة دلوقتي.')
            jobs[jid] = job
            persist(job)
            start_worker(jid)
        return {'job_id': jid, 'total': len(recipients), 'skipped': skipped}




# ---------------------------------------------------------------- phone access (same Wi-Fi)
mobile_server = None


def lan_ips():
    ips = []
    try:
        s_ = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s_.connect(('8.8.8.8', 80))          # no packet is sent; just picks the Wi-Fi address
        ips.append(s_.getsockname()[0])
        s_.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith('127.'):
                ips.append(ip)
    except OSError:
        pass
    return [ip for ip in ips if not ip.startswith('127.')]


def start_mobile():
    global mobile_server
    if mobile_server:
        return True
    try:
        srv = LocalServer(('0.0.0.0', MOBILE_PORT), Handler)
    except OSError:
        return False
    mobile_server = srv
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return True


def stop_mobile():
    global mobile_server
    srv, mobile_server = mobile_server, None
    if srv:
        threading.Thread(target=lambda: (srv.shutdown(), srv.server_close()), daemon=True).start()


def mobile_info():
    with lock:
        on, key = bool(config.get('mobile_enabled')), config.get('mobile_key') or ''
    ips = lan_ips()
    out = {'enabled': on, 'running': bool(mobile_server), 'port': MOBILE_PORT, 'ips': ips, 'urls': [], 'qr': ''}
    if on and key and ips:
        out['urls'] = [f'http://{ip}:{MOBILE_PORT}/?k={key}' for ip in ips]
        if qrcode is not None:
            img = qrcode.make(out['urls'][0], image_factory=SvgPathImage, box_size=8, border=2)
            buf = io.BytesIO()
            img.save(buf)
            out['qr'] = 'data:image/svg+xml;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')
    return out


def mobile_set(enabled, regenerate=False):
    with lock:
        if regenerate or not config.get('mobile_key'):
            config['mobile_key'] = secrets.token_urlsafe(24)
        config['mobile_enabled'] = bool(enabled)
        save_config()
    if enabled:
        if not start_mobile():
            raise ValueError(f'المنفذ {MOBILE_PORT} مشغول — اقفل البرنامج وافتحه تاني')
    else:
        stop_mobile()
    if regenerate and enabled:
        stop_mobile()
        start_mobile()
    return mobile_info()

# ---------------------------------------------------------------- start with Windows
# Windows runs everything in the user's Startup folder at sign-in. We drop a tiny .vbs there that
# opens OPEN_CAMPAIGN_MANAGER.pyw (no console window). Auto-send then resumes by itself.
AUTOSTART_NAME = 'Campaign Manager Pro.vbs'


def startup_dir():
    override = os.environ.get('CM_STARTUP_DIR')
    if override:
        return Path(override)
    if sys.platform != 'win32':
        return None
    appdata = os.environ.get('APPDATA')
    return Path(appdata) / 'Microsoft' / 'Windows' / 'Start Menu' / 'Programs' / 'Startup' if appdata else None


def autostart_status():
    d = startup_dir()
    if not d:
        return {'supported': False, 'enabled': False}
    f = d / AUTOSTART_NAME
    return {'supported': True, 'enabled': f.exists(), 'path': str(f)}


def autostart_set(enabled):
    d = startup_dir()
    if not d:
        raise ValueError('الخاصية دي على ويندوز بس')
    f = d / AUTOSTART_NAME
    if not enabled:
        if f.exists():
            f.unlink()
        return autostart_status()
    launcher = ROOT / 'OPEN_CAMPAIGN_MANAGER.pyw'
    if not launcher.exists():
        raise ValueError('مش لاقي OPEN_CAMPAIGN_MANAGER.pyw جنب البرنامج')
    exe = Path(sys.executable)
    pyw = exe.with_name('pythonw.exe') if exe.name.lower() == 'python.exe' else exe
    q = lambda x: str(x).replace('"', '""')
    if pyw.exists() and pyw.name.lower() == 'pythonw.exe':
        cmd = f'""{q(pyw)}"" ""{q(launcher)}""'
    else:  # fall back to the .pyw file association
        cmd = f'""{q(launcher)}""'
    vbs = ("' Campaign Manager Pro — starts the program when you sign in to Windows\r\n"
           f'CreateObject("WScript.Shell").CurrentDirectory = "{q(ROOT)}"\r\n'
           f'CreateObject("WScript.Shell").Run "{cmd}", 1, False\r\n')
    d.mkdir(parents=True, exist_ok=True)
    f.write_text(vbs, encoding='utf-16')   # UTF-16 so Arabic folder names work in VBScript
    return autostart_status()

# ---------------------------------------------------------------- startup
class LocalServer(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):
        if sys.platform == 'win32':
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def running_copy(port):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/bridge/ping', timeout=1.5) as r:
            return json.loads(r.read().decode('utf-8')).get('app') == 'campaign-manager'
    except Exception:
        return False


def bind_local_server():
    for port in range(PORT, LAST_PORT + 1):
        try:
            return LocalServer(('127.0.0.1', port), Handler)
        except OSError as exc:
            if exc.errno not in (errno.EADDRINUSE, 10048, 10013):
                raise
    raise OSError(f'كل المنافذ {PORT}–{LAST_PORT} مشغولة')


def find_existing():
    for port in range(PORT, LAST_PORT + 1):
        if running_copy(port):
            return f'http://127.0.0.1:{port}/'
    return None


def write_direct_html(port):
    """Campaign_Manager.html: the same page, but able to talk to this server when opened
    by double-click (file://). It carries a private key so other websites can't use the bridge."""
    if not TEMPLATE.exists():
        return
    html = TEMPLATE.read_text('utf-8')
    inject = ('<script>window.CM_BRIDGE=' + json.dumps({'base': f'http://127.0.0.1:{port}', 'key': ACCESS_KEY}) + ';</script>')
    html = html.replace('<!--CM_BRIDGE-->', inject, 1)
    tmp = DIRECT_HTML.with_suffix('.tmp')
    tmp.write_text(html, 'utf-8')
    os.replace(tmp, DIRECT_HTML)


def prepare(server):
    load_jobs()
    # An auto-send that was running when the laptop/program closed continues by itself.
    live_auto = [j for j in jobs.values() if j.get('_was_live') and j.get('auto') and j['processed'] < j['total']]
    if live_auto:
        j = max(live_auto, key=lambda x: x.get('created', 0))
        with lock:
            j['status'], j['pause_reason'], j['cancel'] = 'running', '', False
            persist(j)
            start_worker(j['id'])
    write_direct_html(server.server_port)
    with lock:
        if config.get('mobile_enabled') and config.get('mobile_key'):
            start_mobile()
    return f'http://127.0.0.1:{server.server_port}/'


def main():
    existing = find_existing()
    if existing:
        print('البرنامج شغال بالفعل:', existing, flush=True)
        webbrowser.open(existing)
        return
    with bind_local_server() as server:
        url = prepare(server)
        print('Campaign Manager Pro V3 شغال على', url, flush=True)
        print('سيب الشباك ده مفتوح طول ما بتستخدم البرنامج. للإيقاف اقفل الشباك.', flush=True)
        try:
            webbrowser.open(url)
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()

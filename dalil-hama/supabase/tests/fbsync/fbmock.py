"""Firebase Realtime Database وهمي لاختبار tasbih-sync: GET للمسارات، وPATCH على الجذر بزيادات .sv
بقواعد مستودع المسبحة (database.rules.json): زيادة 0..99999، اليدوي الأسبوعي ≤ 99999، اسم 1..30 (UTF-16)، أسبوع week_N_YYYY.
التحكم: POST /_ctl {"set": {...}} | {"inc": {"path": n}} | {"patch": ["503"|"401"|"cut", ...]} | {"get_fail": n} | {"clear_log": true}
| {"gone": true|false} (المشروع محذوف: 404 لكل طلب كما يردّ Firebase)
GET /_state يعيد {"db": ..., "log": [...]}."""
import json
import re
import socket
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

DB = {}
CTL = {'patch': [], 'get_fail': 0, 'gone': False}
LOG = []
LOCK = threading.Lock()
WEEK = re.compile(r'^week_[0-9]{1,2}_20[0-9]{2}$')
BAD = re.compile(r'[.#$\[\]\x00-\x1f\x7f]')


def u16(s):
    return len(s.encode('utf-16-le')) // 2


def get(parts):
    n = DB
    for p in parts:
        if not isinstance(n, dict) or p not in n:
            return None
        n = n[p]
    return n


def inc(parts, d):
    n = DB
    for p in parts[:-1]:
        n = n.setdefault(p, {})
    n[parts[-1]] = n.get(parts[-1], 0) + d


def allowed(parts, d):
    if not parts or any(p == '' or BAD.search(p) for p in parts):
        return 400
    if not isinstance(d, int) or isinstance(d, bool) or d < 0 or d > 99999:
        return 401
    top = parts[0]
    if top == 'totalCount' and len(parts) == 1:
        return 0
    if top in ('leaderboard', 'weeklyManualAdditions') and len(parts) == 3:
        if not WEEK.match(parts[1]) or not 1 <= u16(parts[2]) <= 30:
            return 401
        if top == 'weeklyManualAdditions' and (get(parts) or 0) + d > 99999:
            return 401
        return 0
    if top in ('allTimeTotals', 'allTimeManualTotals') and len(parts) == 2:
        return 0 if 1 <= u16(parts[1]) <= 30 else 401
    return 401


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, code, obj=None, empty=False):
        body = b'' if empty else json.dumps(obj, ensure_ascii=False).encode()   # المسار الغائب: null كما في Firebase
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def parts(self):
        u = urlsplit(self.path)
        p = unquote(u.path)
        assert p.endswith('.json'), p
        return [x for x in p[1:-5].split('/') if x], u.query

    def do_GET(self):
        if self.path == '/_state':
            with LOCK:
                return self.reply(200, {'db': DB, 'log': LOG})
        with LOCK:
            LOG.append(['GET', unquote(self.path)])
            if CTL['gone']:
                return self.reply(404, {'error': 'Firebase error. Please ensure that you spelled the name of your Firebase correctly'})
            if CTL['get_fail']:
                CTL['get_fail'] -= 1
                return self.reply(503, {'error': 'Service Unavailable'})
            parts, _ = self.parts()
            return self.reply(200, get(parts))

    def do_POST(self):
        c = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'{}')
        with LOCK:
            if 'set' in c:
                DB.clear()
                DB.update(c['set'])
            for k, v in c.get('inc', {}).items():
                inc([x for x in k.split('/') if x], v)
            if 'patch' in c:
                CTL['patch'] = list(c['patch'])
            if 'get_fail' in c:
                CTL['get_fail'] = c['get_fail']
            if 'gone' in c:
                CTL['gone'] = bool(c['gone'])
            if c.get('clear_log'):
                LOG.clear()
        self.reply(200, {'ok': True})

    def do_PATCH(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        with LOCK:
            LOG.append(['PATCH', unquote(self.path), raw.decode('utf-8')])
            if CTL['gone']:
                return self.reply(404, {'error': 'Firebase error. Please ensure that you spelled the name of your Firebase correctly'})
            mode = CTL['patch'].pop(0) if CTL['patch'] else None
            if mode == '503':
                return self.reply(503, {'error': 'Service Unavailable'})
            if mode == '401':
                return self.reply(401, {'error': 'Permission denied'})
            root, q = self.parts()
            if root or self.headers.get('Content-Type') != 'application/json':
                return self.reply(400, {'error': 'expected a multi-path PATCH on the root'})
            ops = []
            for k, v in json.loads(raw).items():
                parts = [x for x in k.split('/') if x]
                d = v.get('.sv', {}).get('increment') if isinstance(v, dict) and isinstance(v.get('.sv'), dict) else None
                code = allowed(parts, d)
                if code:
                    return self.reply(code, {'error': 'Permission denied' if code == 401 else 'Invalid path'})
                ops.append((parts, d))
            for parts, d in ops:
                inc(parts, d)
            if mode == 'cut':   # كُتب ثم انقطع الاتصال قبل الردّ
                self.close_connection = True
                try:
                    self.connection.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                return
            if q == 'print=silent':
                return self.reply(204, empty=True)
            return self.reply(200, json.loads(raw))


ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()

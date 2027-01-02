"""اختبار الأمر dalil-hama-site tasbih-sync كاملاً: السكربت الحقيقي على قاعدة dh_test مع Firebase وهمي (fbmock.py) بقواعد المشروع.
محلياً فقط، لا على السيرفر. يحتاج root وPostgreSQL فيه قاعدة dh_test بكل الهجرات (كاختبارات SQL)، ثم:
    python3 -I dalil-hama/supabase/tests/fbsync/run_test.py
يمسح بيانات المسبحة في dh_test، ويطبع «ALL TASBIH-SYNC TESTS PASSED» إن نجح."""
import fcntl
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.normpath(os.path.join(HERE, '..', '..', '..', 'deploy', 'server', 'dalil-hama-site'))
ADMIN = '33333333-3333-3333-3333-333333333333'
FAILS = []


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p


PORT = free_port()
URL = 'http://127.0.0.1:%d' % PORT
mock = subprocess.Popen([sys.executable, '-I', os.path.join(HERE, 'fbmock.py'), str(PORT)])
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
for _ in range(50):
    try:
        opener.open(URL + '/_state', timeout=1).read()
        break
    except OSError:
        time.sleep(0.1)

tmp = tempfile.mkdtemp(prefix='fbsync.')
os.makedirs(tmp + '/etc')
os.makedirs(tmp + '/state')
open(tmp + '/etc/backend-local', 'w').close()
ENV = {k: v for k, v in os.environ.items() if 'proxy' not in k.lower()}
ENV.update(DH_DB='dh_test', DH_ETC=tmp + '/etc', DH_STATE=tmp + '/state', DH_BASE=tmp + '/base', DH_TASBIH_FB=URL)


def ok(c, m):
    print(('ok: ' if c else 'FAIL: ') + m, flush=True)
    if not c:
        FAILS.append(m)


def ctl(obj):
    req = urllib.request.Request(URL + '/_ctl', data=json.dumps(obj).encode(), method='POST', headers={'Content-Type': 'application/json'})
    opener.open(req, timeout=5).read()


def fb():
    return json.loads(opener.open(URL + '/_state', timeout=5).read())


def sql(q):
    r = subprocess.run(['runuser', '-u', 'postgres', '--', 'psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'dh_test', '-f', '-'],
                       input=q, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit('psql: ' + r.stderr)
    return r.stdout.strip()


def run(*args, fb_url=None):
    env = dict(ENV)
    if fb_url:
        env['DH_TASBIH_FB'] = fb_url
    r = subprocess.run(['bash', SCRIPT, 'tasbih-sync', *args], env=env, capture_output=True, text=True, timeout=300)
    out = (r.stdout + r.stderr).strip()
    print('   └ ' + out.replace('\n', '\n     '), flush=True)
    return r.returncode, out


def sync(name, ops):
    return json.loads(sql("select public.tasbih_sync('dev_%s', %s, %s::jsonb);" % (
        name.encode().hex()[:12], "'" + name + "'", "'" + json.dumps(ops) + "'")))


def claim(name):
    return sql("select public.tasbih_claim('dev_%s', '%s');" % (name.encode().hex()[:12], name))


def counter():
    return int(sql('select n from tasbih.counter'))


def week(name):
    return int(sql("select coalesce((select n from tasbih.weeks where week = tasbih.week_of() and name = '%s'), 0)" % name))


def same(msg):
    d = fb()['db']
    lb = d.get('leaderboard', {})
    rows = sql("select name || chr(9) || n from tasbih.weeks where week = tasbih.week_of() and tasbih.fb_key_ok(name)").splitlines()
    bad = []
    for r in rows:
        name, n = r.split('\t')
        f = lb.get(WK, {}).get(name, 0) + lb.get(WK2, {}).get(name, 0)
        if f != int(n):
            bad.append('%s: هنا %s وفي Firebase %s' % (name, n, f))
    if counter() != d.get('totalCount'):
        bad.append('العدّاد %s وtotalCount %s' % (counter(), d.get('totalCount')))
    ok(not bad, msg + ('' if not bad else ' — ' + '; '.join(bad)))


WK, WK2 = sql("select tasbih.fb_week_key(tasbih.week_of()) || ' ' || tasbih.fb_week_key(tasbih.week_of() + 7)").split()
sql("""
truncate tasbih.pins, tasbih.names, tasbih.weeks, tasbih.totals, tasbih.ops, tasbih.hits, tasbih.fb_base, tasbih.similar_ok, tasbih.renamed,
         tasbih.fb_mirror, tasbih.fb_inflight;
update tasbih.counter set n = 0;
update tasbih.fb_state set pulled_at = null, pushed_at = null, pulled = 0, pushed = 0, dropped = 0, capped = 0, err = null, err_at = null;
update tasbih.settings set v = case k when 'manual_week' then 99999 when 'op_max' then 20000 when 'taps_day' then 200000 else v end;
""")
ctl({'set': {'totalCount': 1000, 'leaderboard': {WK: {'قديم': 300}, WK2: {'قديم': 10}},
             'weeklyManualAdditions': {WK: {'قديم': 20}}, 'allTimeTotals': {'قديم': 900}, 'allTimeManualTotals': {'قديم': 50},
             'nameOwners': {'قديم': {'deviceId': 'dev_old0001', 'lastActive': 1764800000000}}}, 'clear_log': True})

print('— قبل أول استيراد')
claim('جديد')
sync('جديد', [{'id': 'a1', 'n': 100}, {'id': 'a2', 'n': 40, 'm': 1}])
rc, out = run()
ok(rc == 0 and 'تنتظر أول استيراد' in out and not fb()['log'], 'لا طلب إلى Firebase قبل أول استيراد')

print('— الاستيراد الأول من الإدارة')
imp = sql("""
insert into auth.users (id, email) values ('%s', 'fbsync-test@x') on conflict do nothing;
insert into public.admins (user_id, email, role) values ('%s', 'fbsync-test@x', 'owner') on conflict do nothing;
set request.jwt.claim.sub = '%s';
set role authenticated;
select public.admin_tasbih_import(%s::jsonb);
""" % (ADMIN, ADMIN, ADMIN, "$x$" + json.dumps(fb()['db'], ensure_ascii=False) + "$x$"))
ok(json.loads(imp.splitlines()[-1])['first'] is True and counter() == 1140, 'الاستيراد الأول: العدّاد = Firebase + ما حُسب قبله')

print('— الجولة الأولى')
rc, out = run()
ok(rc == 0 and out.startswith('✓') and '3 دفعة' in out, 'تدفع ما انتظر (3 دفعات)')
same('متطابقان بعد الجولة الأولى')
d = fb()['db']
ok(d['allTimeTotals'].get('جديد') == 140 and d['weeklyManualAdditions'][WK].get('جديد') == 40 and d['allTimeManualTotals'].get('جديد') == 40,
   'الإجمالي واليدوي في مساراتهما')
ok(all(e[1] == '/.json?print=silent' for e in fb()['log'] if e[0] == 'PATCH'), 'PATCH على الجذر بلا ردّ مطوّل')

print('— النسخ القديمة والجديدة معاً')
ctl({'inc': {'leaderboard/%s/قديم' % WK: 25, 'allTimeTotals/قديم': 25, 'totalCount': 25}})
ctl({'inc': {'leaderboard/%s/قديم' % WK2: 5, 'weeklyManualAdditions/%s/قديم' % WK2: 5, 'allTimeTotals/قديم': 5,
             'allTimeManualTotals/قديم': 5, 'totalCount': 5}})
sync('جديد', [{'id': 'a3', 'n': 7}])
rc, out = run()
ok(rc == 0 and '+30 (الأسبوع +30)' in out and '2 دفعة' in out, 'تسحب زيادات النسخ القديمة وحدها وتدفع الجديد')
same('متطابقان: لا عدّ مكرر')
ok(sql("select n || ' ' || manual from tasbih.totals where name = 'قديم'") == '930 55', 'إجمالي النسخة القديمة ويدويها')

print('— Firebase يرفض مؤقتاً (503)')
sync('جديد', [{'id': 'a4', 'n': 3}])
ctl({'patch': ['503']})
rc, out = run()
ok(rc == 0 and out.startswith('!') and 'HTTP 503' in out and 'توقف الدفع' in out, 'خطأ 503 يوقف الدفع')
ok(sql("select (select todo from tasbih.fb_mirror where k = 'total') || ' ' || (select count(*) from tasbih.fb_inflight) || ' ' || (err like 'دفع: HTTP 503%') from tasbih.fb_state") == '3 0 true',
   'وتعود الدفعات إلى الانتظار ويُسجَّل الخطأ')
rc, out = run()
same('وتصل في الجولة التالية')

print('— كُتب في Firebase وانقطع الردّ')
sync('جديد', [{'id': 'a5', 'n': 9}])
ctl({'patch': ['cut']})
rc, out = run()
ok(rc == 0 and 'توقف الدفع' in out, 'انقطاع الردّ يوقف الدفع')
ok(sql("select (select sent from tasbih.fb_mirror where k = 'total') || ' ' || (select todo from tasbih.fb_mirror where k = 'week:%s:جديد')" % WK) == '9 9',
   'ما انقطع ردّه يُعدّ واصلاً، والباقي ينتظر')
rc, out = run()
same('ولا يُعدّ مرتين')

print('— رفض قواعد Firebase')
sql("select tasbih.fb_queue(tasbih.week_of(), 'جديد', 0, 99990);")
rc, out = run()
ok(rc == 0 and 'رفض Firebase 1' in out and sql("select err like 'دفع: HTTP 401%' from tasbih.fb_state") == 't', 'اليدوي فوق 99999 يرفضه Firebase فيُسقط')
same('والباقي سليم')

print('— Firebase لا يُوصل إليه')
rc, out = run(fb_url='http://127.0.0.1:%d' % free_port())
ok(rc == 0 and 'تعذّر السحب' in out and sql("select err like 'سحب: URLError%' from tasbih.fb_state") == 't', 'تعذّر الاتصال: يُسجَّل ولا يتوقف الأمر')
ctl({'get_fail': 1})
rc, out = run()
ok(rc == 0 and 'HTTP 503' in out, 'وخطأ القراءة كذلك')
rc, out = run()
same('ويكمل بعدها')

print('— قفل الجولة والهدوء')
lock = open(tmp + '/state/.tasbih.lock', 'a')
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
rc, out = run()
ok(rc == 0 and 'تعمل الآن' in out, 'جولة ثانية لا تتداخل')
fcntl.flock(lock, fcntl.LOCK_UN)
lock.close()
sync('جديد', [{'id': 'a6', 'n': 2}])
rc, out = run('--quiet')
ok(rc == 0 and out == '', '--quiet لا يطبع شيئاً')
same('وتعمل')

print('— سطر الحالة')
r = subprocess.run(['bash', SCRIPT, 'status'], env=dict(ENV, DH_SOURCE_SHA='0' * 40, DH_HOST='fbsync.invalid', DH_BACKUP_DIR=tmp + '/bk'),
                   capture_output=True, text=True, timeout=120)
line = [l for l in r.stdout.splitlines() if 'Firebase' in l]
print('   └ ' + (line[0] if line else r.stdout + r.stderr))
ok(line and 'سحب ' in line[0] and 'ينتظر 0' in line[0], 'status يعرض المزامنة')

print('— الأمر على قاعدة قبل 0025')
r = subprocess.run(['bash', SCRIPT, 'tasbih-sync'], env=dict(ENV, DH_DB='postgres'), capture_output=True, text=True)
ok(r.returncode == 0 and 'install-db' in r.stdout, 'قاعدة لم تُحدَّث: يطلب install-db ولا يفشل')

print('— حذف Firebase كله، ثم المشروع نفسه: لا يتغير عندنا شيء')


def ours():
    return sql("select (select n from tasbih.counter) || ' ' || (select coalesce(sum(n), 0) || ' ' || coalesce(sum(manual), 0) from tasbih.weeks)"
               " || ' ' || (select coalesce(sum(n), 0) || ' ' || coalesce(sum(manual), 0) from tasbih.totals) || ' ' || (select count(*) from tasbih.names)")


before = ours()
ctl({'set': {}})
rc, out = run()
ok(rc == 0 and out.startswith('✓') and ours() == before, 'حذف بيانات Firebase كلها لا يغيّر عندنا شيئاً')
sync('جديد', [{'id': 'a7', 'n': 4}])
rc, out = run()
rc2, out2 = run()
ok(rc == 0 and rc2 == 0 and counter() == int(before.split()[0]) + 4 and fb()['db'].get('totalCount') == 4
   and fb()['db'].get('leaderboard', {}).get(WK, {}).get('جديد') == 4, 'والجديد يُحسب عندنا كالمعتاد ويصل Firebase وحده')
ctl({'gone': True})
sync('جديد', [{'id': 'a8', 'n': 3}])
before = ours()
rc, out = run()
ok(rc == 0 and 'HTTP 404' in out and ours() == before and sql("select err like 'سحب: HTTP 404%' from tasbih.fb_state") == 't',
   'حذف المشروع: يُسجَّل الخطأ للإدارة ولا يتغير عندنا شيء')
ctl({'gone': False})
rc, out = run()
ok(rc == 0 and fb()['db'].get('totalCount') == 7, 'وإن عاد يصله ما انتظر')

sql("delete from public.admins where user_id = '%s'; delete from auth.users where id = '%s';" % (ADMIN, ADMIN))
mock.terminate()
print('\n%d FAIL' % len(FAILS) if FAILS else '\nALL TASBIH-SYNC TESTS PASSED')
sys.exit(1 if FAILS else 0)

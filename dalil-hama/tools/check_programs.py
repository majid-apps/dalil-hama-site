#!/usr/bin/env python3
"""فحص فصل البرامج (docs/PROGRAMS.md): python3 dalil-hama/tools/check_programs.py
يتأكد أن كل برنامج في مجلده وحده، وأن حذفه لا يترك أثراً. يُشغَّل قبل كل إصدار فيه تعديل على برنامج أو حذفه."""
import re, sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
PUB, SB = ROOT / 'public', ROOT / 'supabase'
# مجلدات الدليل نفسه؛ وكل مجلد آخر في public/ برنامج مستقل
CORE = {'assets', 'admin', 'privacy', 'r'}
bad = []
rd = lambda p: p.read_text(encoding='utf-8')
progs = sorted(d.name for d in PUB.iterdir() if d.is_dir() and d.name not in CORE)
reg = rd(PUB / 'assets/js/programs.js')
lines = {m[1]: m[0] for m in re.finditer(r'^  ([a-z]+): \{.*\},$', reg, re.M)}

def ok(c, msg):
    if not c: bad.append(msg)

# 1) السجل: كل ملف مذكور موجود، ومن مجلد برنامجه، وبرقم إصدار
for pid, line in lines.items():
    ok(pid in progs, f'programs.js: سطر {pid} بلا مجلد public/{pid}/')
    for f in re.findall(r"(?:site|css|lazy|admin): '([^']+)'", line):
        m = re.fullmatch(rf'/{pid}/([\w.-]+)\?v=\d+', f)
        ok(m and (PUB / pid / m[1]).exists(), f'programs.js: {f} غير موجود أو خارج مجلد {pid}')
        if f.split('?')[0].endswith('.css'):
            ok(f'href="{f}"' in rd(PUB / 'index.html'), f'index.html: لا سطر <link> مطابق لـ{f}')
# 2) لا برنامج يستورد من برنامج آخر، ولا من الدليل غير الملفات المشتركة
for pid in progs:
    for p in (PUB / pid).rglob('*'):
        if p.suffix not in ('.js', '.html', '.css'): continue
        t = rd(p); rel = p.relative_to(PUB)
        for f in re.findall(r"""(?:from\s+|import\(|(?:src|href)=)["']([^"']+?\.(?:js|css))(?:\?v=\d+)?["']""", t):
            own = f.startswith('./') or f.startswith(f'/{pid}/')
            ok(own or f in ('/assets/js/core.js', '/assets/js/qr.js', '/assets/js/theme.js', '/assets/css/app.css'), f'{rel}: يستورد {f}')
            if own: ok((PUB / pid / f.rsplit('/', 1)[1]).exists(), f'{rel}: {f} غير موجود')
# 3) ملفات الدليل لا تذكر مجلد برنامج إلا في السجل وقائمة النسخة الكاملة وبين علامات index.html
for p in [*PUB.glob('assets/js/*.js'), *PUB.glob('assets/css/*.css'), PUB / 'sw.js', PUB / 'admin/index.html', PUB / 'r/index.html']:
    if p.name == 'programs.js': continue
    t = re.sub(r'const SITE_FILES = \[.*?\];', '', rd(p), flags=re.S)
    t = re.sub(r'(?m)(^|\s)//.*$|/\*.*?\*/', '', t, flags=re.S) if p.suffix == '.js' else t
    for f in re.findall(r"""["'`(]/([a-z]+)/""", t):
        ok(f not in progs, f'{p.relative_to(PUB)}: يذكر /{f}/ خارج السجل')
for m in re.finditer(r'(?:href|src)="/([a-z]+)/[^"]*"[^\n]*', rd(PUB / 'index.html')):
    if m[1] in progs: ok(f'برنامج: {m[1]}' in m[0], f'index.html: سطر {m[1]} بلا علامة «برنامج: {m[1]}»')
# 4) SITE_FILES = كل ملفات public/ فعلاً (عدا ملفات القارئ والخطوط المتروكة عمداً في مجلدات الدليل)
listed = set(re.findall(r"'([^']+)'", re.search(r'const SITE_FILES = \[(.*?)\];', rd(PUB / 'assets/js/admin.js'), re.S)[1]))
real = {str(p.relative_to(PUB)) for pid in progs for p in (PUB / pid).rglob('*') if p.is_file()}
for f in sorted(real - listed): bad.append(f'SITE_FILES ينقصه {f}')
for f in sorted(f for f in listed if f != 'release.txt' and not (PUB / f).exists()): bad.append(f'SITE_FILES فيه ملف غير موجود: {f}')
# 5) القاعدة: كل مخطط برنامج له ملف حذف واختبار، ولا تتقاطع المخططات
schemas = {}
for p in sorted((SB / 'migrations').glob('*.sql')):
    for s in re.findall(r'create schema (?:if not exists )?([a-z]+)', rd(p), re.I):
        if s not in ('private', 'auth', 'extensions', 'if'): schemas[s] = p.name
for s in schemas:
    ok((SB / f'drop/{s}.sql').exists(), f'لا ملف حذف: supabase/drop/{s}.sql')
    ok((SB / f'tests/{s}.sql').exists(), f'لا اختبار: supabase/tests/{s}.sql')
# 6) النسخ المرقَّمة ?v= واحدة أينما ذُكر الملف: ما يحفظه sw.js للعمل بلا إنترنت هو ما تطلبه الصفحة نفسه
used = {}
for p in PUB.rglob('*'):
    if p.suffix not in ('.js', '.html') or 'vendor' in p.parts: continue
    for f, v in re.findall(r"""["'`(](\.{0,2}/[\w./-]+\.(?:js|css))\?v=(\d+)""", rd(p)):
        full = (PUB / f[1:]).resolve() if f.startswith('/') else (p.parent / f).resolve()
        used.setdefault(full, {}).setdefault(v, []).append(str(p.relative_to(PUB)))
for f, vs in used.items(): ok(len(vs) == 1, f'{f.relative_to(PUB)}: نسخ مختلفة {vs}')

print(f'البرامج: {"، ".join(progs)}\nلها أزرار أو شاشة في الدليل: {"، ".join(lines)}\nمخططات القاعدة: {"، ".join(schemas)}')
print('\n'.join(f'✗ {b}' for b in bad) if bad else '✓ كل برنامج منفصل في مجلده')
sys.exit(bool(bad))

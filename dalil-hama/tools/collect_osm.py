#!/usr/bin/env python3
"""جمع أنشطة حماة من OpenStreetMap (Overpass) كمرشحين pending. كود فقط بلا أرقام.
الاستعمال: DH_TOK='eyJ...' python3 -I collect_osm.py [--dry]
الرمز من المتغير فقط، لا يُحفظ في ملف. إسناد: © OpenStreetMap contributors (ODbL)."""
import os, sys, re, json, time, urllib.request, urllib.parse
BBOX = (34.95, 36.55, 35.35, 37.00)
OVERPASS = ['https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter']
API = 'https://dalil-hama.majid.cfd/rest/v1/'
DRY = '--dry' in sys.argv

def api(method, path, body=None, prefer=None):
    path = urllib.parse.quote(path, safe="/?&=,.*()%{}:")
    h = {'apikey': 'local', 'Authorization': 'Bearer ' + os.environ['DH_TOK'], 'Content-Type': 'application/json'}
    if prefer: h['Prefer'] = prefer
    r = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    return json.loads(urllib.request.urlopen(r, timeout=60).read() or 'null')

def norm(raw):
    out = []
    for part in re.split(r'[;,/]|\s{2,}|\s-\s', raw or ''):
        d = re.sub(r'\D', '', part.translate(str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789')))
        if d.startswith('00963'): d = '0' + d[5:]
        elif d.startswith('963'): d = '0' + d[3:]
        elif re.fullmatch(r'9\d{8}', d): d = '0' + d
        elif re.fullmatch(r'33\d{6,7}|[3]\d{6}', d) and False: pass
        if re.fullmatch(r'09\d{8}', d) or re.fullmatch(r'013\d{7}', d): out.append(d)
        elif re.fullmatch(r'33\d{7}', d): out.append('0' + '13' + d[2:])
    return list(dict.fromkeys(out))

def fetch():
    q = '[out:json][timeout:120];(nwr["phone"]({b});nwr["contact:phone"]({b});nwr["contact:mobile"]({b}););out center tags;'.format(b=','.join(map(str, BBOX)))
    for attempt in range(4):
        for u in OVERPASS:
            try:
                r = urllib.request.Request(u, data=urllib.parse.urlencode({'data': q}).encode())
                return json.loads(urllib.request.urlopen(r, timeout=150).read())['elements']
            except Exception as e:
                print('overpass fail', u, str(e)[:80], file=sys.stderr)
        time.sleep(15 * (attempt + 1))
    return []

def cat_of(t):
    a, s, o, h = t.get('amenity'), t.get('shop'), t.get('office'), t.get('healthcare')
    if a in ('restaurant', 'fast_food', 'food_court'): return 7
    if a in ('cafe',): return 8
    if a == 'pharmacy': return 4
    if a in ('doctors', 'clinic') or h in ('doctor', 'clinic'): return 2
    if a == 'dentist' or h == 'dentist': return 3
    if a == 'hospital': return 1
    if a == 'bank' or a == 'bureau_de_change': return 35
    if a == 'fuel': return 24
    if a in ('school', 'kindergarten'): return 38
    if a in ('college', 'university', 'language_school', 'driving_school'): return 39
    if a == 'place_of_worship': return 40
    if a == 'car_repair' or s == 'car_repair': return 22
    if a == 'hotel' or t.get('tourism') in ('hotel', 'guest_house', 'hostel'): return 30
    if s == 'bakery' or s == 'confectionery' or s == 'pastry': return 9
    if s in ('supermarket', 'convenience', 'greengrocer', 'grocery'): return 10
    if s == 'butcher': return 11
    if s in ('clothes', 'shoes', 'boutique', 'fashion'): return 12
    if s in ('jewelry',): return 13
    if s in ('gift', 'perfumery', 'florist'): return 14
    if s in ('mobile_phone', 'telecommunication'): return 15
    if s in ('electronics', 'computer'): return 99
    if s in ('electrical', 'appliance'): return 16
    if s in ('furniture', 'carpet', 'bed'): return 17
    if s in ('stationery', 'books'): return 18
    if s in ('hardware', 'doityourself', 'paint', 'building_materials'): return 19
    if s in ('hairdresser', 'beauty', 'cosmetics') or t.get('craft') == 'hairdresser': return 21
    if s in ('car', 'car_parts', 'tyres'): return 23
    if o in ('lawyer',): return 33
    if o in ('architect', 'engineer'): return 34
    if o in ('travel_agent',): return 31
    if o: return 36
    if t.get('craft'): return 25
    if s: return 20
    return 45

def main():
    have = set()
    off = 0
    while True:
        rows = api('GET', 'listings?select=phones&order=id.asc&offset=%d&limit=1000' % off)
        for r in rows: have.update(r['phones'] or [])
        if len(rows) < 1000: break
        off += 1000
    for r in api('GET', 'excluded_phones?select=phone&limit=1000') or []:
        have.add(r.get('phone'))
    els = fetch()
    new, seen = [], set()
    for e in els:
        t = e.get('tags', {})
        name = t.get('name:ar') or t.get('name')
        phones = norm(';'.join(t.get(k, '') for k in ('phone', 'contact:phone', 'contact:mobile')))
        if not name or not phones: continue
        fresh = [p for p in phones if p not in have and p not in seen]
        if not fresh: continue
        seen.update(fresh)
        c = e.get('center') or e
        row = dict(name=name, category_id=cat_of(t), phones=fresh, status='pending', source='admin',
                   admin_note='المصدر: OpenStreetMap (%s/%s) © OpenStreetMap contributors' % (e['type'], e['id']))
        if t.get('addr:street'): row['address'] = ' '.join(filter(None, [t.get('addr:street'), t.get('addr:housenumber')]))
        if 'lat' in c: row['lat'], row['lng'] = c['lat'], c['lon']
        new.append(row)
    print('osm elements %d، جديد %d' % (len(els), len(new)))
    if DRY: return
    for i in range(0, len(new), 50):
        api('POST', 'listings', new[i:i+50], 'return=minimal')
    print('أُضيف', len(new))

main()

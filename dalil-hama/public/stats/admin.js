// «عداد الدليل» في الإدارة (طلب مجيد 1/1): أعداد كل الأبواب، تُحسب من القاعدة كلما فُتحت الشاشة أو ضُغط «تحديث»، ومعها أعلى رقم وصل إليه كل باب.
// بلا جدول ولا دالة جديدة: «الأعلى» يُحفظ في settings.stats_peak (للإدارة وحدها)، وإعلانات البوابات تُعرف كلها منذ أولها من رقم آخر إعلان.
import { esc, fmtNum } from '/assets/js/core.js';

const PEAK = '/rest/v1/settings?key=eq.stats_peak&select=value';
const FAJR = 'https://majid.cfd/fajr/admin/'; const FAJR_ORIGIN = 'https://majid.cfd';

/** أعداد «فرسان الفجر وحور السحر» من لوحتها نفسها (خادمها مستقل): تُفتح في إطار مخفي ويُطلب منها العدّ. null إن لم تردّ */
function campaign() {
  return new Promise((done) => {
    const f = Object.assign(document.createElement('iframe'), { src: FAJR, hidden: true, title: 'أعداد الحملة' });
    let ask; let quit;
    const end = (s) => { clearInterval(ask); clearTimeout(quit); window.removeEventListener('message', got); f.remove(); done(s); };
    const got = (e) => { if (e.origin === FAJR_ORIGIN && e.source === f.contentWindow && e.data && e.data.t === 'stats') end(e.data.s || null); };
    window.addEventListener('message', got);
    f.onload = () => { ask = setInterval(() => f.contentWindow && f.contentWindow.postMessage({ t: 'stats?' }, FAJR_ORIGIN), 700); };
    quit = setTimeout(() => end(null), 8000);
    document.body.append(f);
  });
}

export function mount(kit) {
  const { api, errMsg, A } = kit;
  const rpc = (fn, body = {}) => api(`/rest/v1/rpc/${fn}`, { method: 'POST', body, quiet: true });

  /** كل بطاقة دخلت الدليل منذ أوله ولو حُذفت: من سجل التعديلات (الاستيراد الأول وكل «إضافة» بعده). يُحفظ آخر ما عُدّ فلا يُقرأ إلا الجديد */
  async function cardsEver(log) {
    let { last = 0, n = 0 } = log || {};
    if (!last) n = (await api('/rest/v1/audit_log?select=changes&action=eq.import&listing_name=like.*استيراد*', { quiet: true })).reduce((t, r) => t + (Number(r.changes && r.changes.count) || 0), 0);
    for (let page = 1000; page === 1000;) {
      const rows = await api(`/rest/v1/audit_log?select=id&action=eq.create&id=gt.${last}&order=id.asc&limit=1000`, { quiet: true });
      page = rows.length; n += page; if (page) last = rows[page - 1].id;
    }
    return { last, n };
  }

  /** المسبحة: من دالة إدارتها، ومن كل مسجد فيه مشتركون عدد من سبّح هذا الأسبوع */
  async function tasbih() {
    const over = (m) => rpc('admin_tasbih_overview', m ? { p_mosque: m } : {});
    try {
      const d = await over();
      const joined = (d.mosques || []).filter((m) => Number(m.names) > 0);
      const each = await Promise.all(joined.map((m) => (m.id === d.mosque ? d : over(m.id))));
      const sum = (list, k) => list.reduce((t, x) => t + (Number(x[k]) || 0), 0);
      const week = d.current && d.current.start;
      return { mosques: joined.filter((m) => m.id !== 'gen').length, /* «محبّو النبي» قائمة بلا مسجد */ names: sum(joined, 'names'), people: each.reduce((t, x) => t + (Number(((x.weeks || []).find((w) => w.start === week) || {}).people) || 0), 0), week: sum(joined, 'week'), total: Number(d.total) || 0 };
    } catch { return null; }
  }

  /** كل صفوف استعلام، ألفاً بعد ألف */
  async function all(path) {
    const out = [];
    for (let page = 1000; page === 1000;) { const rows = await api(`/rest/v1/${path}&limit=1000&offset=${out.length}`, { quiet: true }); page = rows.length; out.push(...rows); }
    return out;
  }
  /** الزيارات والبحث وأزرار البطاقات: اليوم، ومنذ البداية من daily_stats */
  async function traffic(today) {
    try {
      const [days, terms, recs, [done]] = await Promise.all([
        all('daily_stats?select=day,kind,count&order=day.asc,kind.asc'), all('search_terms?select=hits,misses&order=term.asc'),
        all('listing_stats?select=recs&recs=gt.0&order=listing_id.asc'), api('/rest/v1/settings?key=eq.match_done&select=value', { quiet: true }),
      ]);
      const row = (kind, label, sub) => { const mine = days.filter((d) => d.kind === kind); return [`t_${kind}`, label, mine.reduce((t, d) => t + (d.day === today ? d.count : 0), 0), mine.reduce((t, d) => t + d.count, 0), sub]; };
      const log = Object.entries((done && done.value) || {}).filter(([, v]) => v > 0);
      const since = (key, label, n, sub) => [key, label, '', n, sub];
      return [
        ['🔎 الزيارات والبحث', [
          row('visit', 'زيارات الدليل'), row('search', 'عمليات البحث'),
          since('t_terms', 'عبارات بحث مختلفة', terms.length, true), since('t_misses', 'عبارات بلا نتيجة', terms.filter((t) => t.misses > 0).length, true),
          row('view', 'فتح البطاقات'), row('call', 'ضغط «اتصال»'), row('whatsapp', 'ضغط «واتساب»'), row('map', 'فتح الخريطة'), row('share', 'المشاركة'), row('report', 'البلاغات'),
          since('t_recs', 'التوصيات', recs.reduce((t, r) => t + r.recs, 0))], '', 'اليوم'],
        ['🤝 المطابقات', [
          since('m_sent', 'رسائل أُرسلت', log.filter(([k]) => k.startsWith('s:')).length), since('m_phones', 'أرقام رُوسلت', log.filter(([k]) => k.startsWith('p:')).length)], '', ''],
      ];
    } catch { return [['🔎 الزيارات والبحث', [], 'تعذّر العدّ، حدّث ثانية.', 'اليوم']]; }
  }

  /** أرقام الهاتف المختلفة في البطاقات المنشورة (الرقم المكرر يُعدّ مرة) */
  async function phones() {
    try {
      const rows = await all('listings?status=eq.approved&select=phones,address,lat&order=id');
      return { nums: new Set(rows.flatMap((r) => r.phones || [])).size, addr: rows.filter((r) => r.address).length, places: rows.filter((r) => r.lat).length };
    } catch { return {}; }
  }

  async function count() {
    const ads = (p) => rpc(`${p}_admin`, { p_act: 'ads' }).then((r) => r.ads || []).catch(() => null);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' }).format(new Date());
    const [s, souq, amal, darb, shahn, off, ts, fj, tr, { nums, addr, places }] = await Promise.all([
      rpc('admin_stats'), ads('souq'), ads('amal'), ads('darb'), ads('shahn'),
      api('/rest/v1/settings?key=eq.offers&select=value', { quiet: true }), tasbih(), campaign(), traffic(new Date().toISOString().slice(0, 10)), // daily_stats يومه بتوقيت UTC
      phones(),
    ]);
    const items = (off[0] && off[0].value && off[0].value.items) || [];
    const num = (k) => Number(s && s[k]) || 0;
    const total = num('approved') + num('pending') + num('hidden') + num('rejected');
    // صف: [المفتاح، الاسم، الآن، كل ما دخل منذ البداية إن عُرف، فرعي]
    const board = (key, name, list, kinds) => {
      if (!list) return [[key, name, null]];
      const live = list.filter((a) => a.status === 'live');
      return [[key, name, live.length, list.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0)],
        ...kinds.map(([k, label]) => [`${key}_${k}`, label, live.filter((a) => a.kind === k).length, 0, true])];
    };
    return [
      ['الدليل', [
        ['cards', 'كل البطاقات', total, total], ['approved', 'المنشورة', num('approved'), 0, true], ['pending', 'المرشحة', num('pending'), 0, true],
        ['hidden', 'المخفية', num('hidden'), 0, true], ['rejected', 'المرفوضة', num('rejected'), 0, true],
        ['nums', 'أرقام الهاتف', nums], ['addr', 'العناوين', addr], ['places', 'المواقع على الخريطة', places], ['phone', 'منشورة برقم هاتف', num('approved') - num('no_phone'), 0, true], ['loc', 'منشورة بموقع', num('approved') - num('no_location'), 0, true],
        ['cats', 'التصنيفات', A.cats.length], ['areas', 'الأحياء والقرى', A.areas.length]]],
      ['البوابات', [
        ['offers', '🔥 العروض السارية', new Set(items.filter((o) => !o.u || o.u >= today).map((o) => o.id)).size, new Set(items.map((o) => o.id)).size],
        ...board('souq', '🛒 سوق حماة', souq, [['offer', 'معروض'], ['want', 'مطلوب'], ['lost', 'مفقودات']]),
        ...board('amal', '💼 العمل', amal, [['seek', 'يبحث عن عمل'], ['need', 'مطلوب للعمل']]),
        ...board('darb', '🚗 رفيق الدرب', darb, []),
        ...board('shahn', '📦 اشحنلي', shahn, [])]],
      ['📿 المسبحة', [
        ['ts_mosques', 'المساجد التي فيها مشتركون', ts && ts.mosques], ['ts_names', 'المشتركون', ts && ts.names], ['ts_people', 'من سبّح هذا الأسبوع', ts && ts.people],
        ['ts_week', 'تسبيح هذا الأسبوع', ts && ts.week], ['ts_total', 'مجموع التسبيح', ts && ts.total]]],
      ['💪 فرسان الفجر وحور السحر 🌙', [
        ['fj_mosques', 'المساجد التي فيها مشتركون', fj && fj.mosques], ['fj_active', 'المساجد المفعّلة', fj && fj.active],
        ['fj_boys', 'الفرسان', fj && fj.boys], ['fj_boys_mosques', 'مساجد فيها فرسان', fj && fj.boysMosques, 0, true], ['fj_boys_today', 'أثبت يومه اليوم', fj && fj.boysToday, 0, true],
        ['fj_girls', 'الحور', fj && fj.girls], ['fj_girls_mosques', 'مساجد فيها حور', fj && fj.girlsMosques, 0, true], ['fj_girls_today', 'أثبتت يومها اليوم', fj && fj.girlsToday, 0, true],
        ['fj_new', 'انضموا خلال 24 ساعة', fj && fj.new24h]], fj ? '' : 'لم تردّ لوحة الحملة: افتح «الحملة» مرة وسجّل الدخول، ثم حدّث.'],
      ...tr,
    ];
  }

  async function view(el) {
    el.innerHTML = '<p class="muted">جارٍ العدّ…</p>';
    let groups; let peak; let raised = false;
    try {
      let row; [groups, [row]] = await Promise.all([count(), api(PEAK, { quiet: true })]);
      peak = { ...((row && row.value) || {}) };
      const log = await cardsEver(peak.log);
      groups[0][1][0][3] = Math.max(log.n, groups[0][1][0][2]);
      if (!peak.log || log.last !== peak.log.last) { peak.log = log; raised = true; }
    } catch (e) {
      el.innerHTML = `<div class="empty"><h3>تعذّر العدّ</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => view(el); return;
    }
    if (!location.hash.startsWith('#stats')) return;
    for (const [, rows] of groups) {
      for (const [key, , now, ever] of rows) {
        const top = Math.max(peak[key] || 0, now || 0, ever || 0);
        if (top > (peak[key] || 0)) { peak[key] = top; raised = true; }
      }
    }
    if (raised) api('/rest/v1/settings?on_conflict=key', { method: 'POST', quiet: true, body: { key: 'stats_peak', value: peak, is_public: false }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } }).catch(() => {});
    const rowOf = (key) => groups.flatMap((g) => g[1]).find((r) => r[0] === key) || [];
    const cell = 'padding:9px 6px;border-top:1px solid var(--line)';
    // الشامل (طلب مجيد 2/1): البطاقات وإعلانات البوابات منذ أولها، ومعها العروض وأرقام الهاتف والعناوين ومشتركو المسبحة والحملة
    const parts = [['cards', 'بطاقة'], ['souq', 'إعلان سوق'], ['amal', 'عمل'], ['darb', 'رفيق الدرب'], ['shahn', 'اشحنلي']];
    const base = parts.reduce((t, [k]) => t + (peak[k] || 0), 0);
    const people = ['ts_names', 'fj_boys', 'fj_girls'].reduce((t, k) => t + (peak[k] || 0), 0);
    parts.push(['offers', 'عرض'], ['nums', 'رقم هاتف'], ['addr', 'عنوان'], ['places', 'موقع']);
    const grand = parts.reduce((t, [k]) => t + (peak[k] || 0), people);
    // للرئيسية: ما زاد به الشامل على المنشور الآن، فيزيد العدد هناك مع كل إضافة
    const extra = Math.max(0, base - (rowOf('approved')[2] || 0));
    if (rowOf('approved')[2]) api('/rest/v1/settings?on_conflict=key', { method: 'POST', quiet: true, body: { key: 'grand', value: { extra, people }, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } }).catch(() => {});
    const table = ([title, rows, hint, head = 'الآن']) => `<div class="panel" style="margin-top:12px"><h2>${title}</h2>
      <table style="width:100%;border-collapse:collapse"><thead><tr class="muted"><th style="text-align:start;padding:4px 6px">الباب</th><th style="padding:4px 6px">${head}</th><th style="padding:4px 6px">منذ البداية</th></tr></thead><tbody>
      ${rows.map(([key, name, now, , sub]) => `<tr><td style="${cell}${sub ? ';padding-inline-start:22px' : ';font-weight:700'}">${name}</td><td style="${cell};text-align:center">${now === '' ? '' : now === null || now === undefined ? '—' : fmtNum(now)}</td><td style="${cell};text-align:center;font-weight:700;color:var(--brand)">${peak[key] ? fmtNum(peak[key]) : '—'}</td></tr>`).join('')}
      </tbody></table>${hint ? `<p class="muted" style="font-size:13px;margin:8px 0 0">${hint}</p>` : ''}</div>`;
    // العداد الشامل في أعلى الشاشة مع زر نسخه للمجموعات (طلب مجيد 1/1 و2/1): رقم كبير لكل باب
    const val = (key, col = 2) => { const n = rowOf(key)[col]; return n === null || n === undefined || n === '' ? '—' : fmtNum(n); };
    // [الاسم، المفتاح، الوحدة، مفتاح عدد الجوامع، العمود (3 = منذ البداية)]
    const main = [['📿 المسبحة', 'ts_names', 'مشترك', 'ts_mosques'], ['✨ التسبيحات', 'ts_total', 'تسبيحة'],
      ['💪 فرسان الفجر', 'fj_boys', 'فارس', 'fj_boys_mosques'], ['🌙 حور السحر', 'fj_girls', 'مشتركة', 'fj_girls_mosques'],
      ['📇 البطاقات', 'approved', 'بطاقة'], ['📞 أرقام الهاتف', 'nums', 'رقم هاتف'], ['🔥 العروض', 'offers', 'عرض سارٍ'], ['👀 الزيارات', 't_visit', 'زيارة', '', 3], ['🔎 البحث', 't_search', 'عملية بحث', '', 3]];
    const post = ['🌟 دليل حماة بالأرقام 🌟', ...main.map(([label, key, unit, ms, col]) => `${label}: ${val(key, col)} ${unit}${ms ? ` · 🕌 الجوامع: ${val(ms)}` : ''}`), 'https://dalil-hama.majid.cfd'].join('\n');
    const mainCard = `<div class="panel" style="margin-top:12px"><h2>📊 العداد الشامل</h2>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">${main.map(([label, key, unit, ms, col]) => `<div style="border:1px solid var(--line);border-radius:14px;padding:12px 8px;text-align:center">
        <div class="muted" style="font-size:13px">${label}</div><div style="font-size:24px;font-weight:700;color:var(--brand)">${val(key, col)}</div>
        <div class="muted" style="font-size:12px">${ms ? `🕌 الجوامع: ${val(ms)}` : unit}</div></div>`).join('')}</div>
      <button class="btn btn-soft btn-block" type="button" data-copy style="margin-top:10px">📋 نسخ للمنشور</button></div>`;
    el.innerHTML = `<button class="btn btn-primary btn-block" type="button" data-again>🔄 تحديث الأعداد</button>
      <p class="muted" style="margin:8px 0 0">آخر تحديث: ${new Date().toLocaleTimeString('ar-SY-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}</p>
      ${mainCard}
      <div class="panel" style="margin-top:12px;text-align:center"><div class="muted">العدد الشامل منذ البداية حتى الآن</div>
        <div style="font-size:40px;font-weight:700;color:var(--brand)">${fmtNum(grand)}</div>
        <div class="muted" style="font-size:13px">${parts.map(([k, l]) => `${fmtNum(peak[k] || 0)} ${l}`).join(' + ')} + ${fmtNum(people)} مشترك</div></div>
      ${groups.map(table).join('')}
      <p class="muted" style="font-size:13px">«منذ البداية»: في كل البطاقات وسوق حماة والعمل ورفيق الدرب واشحنلي هو كل ما دخل، ولو حُذف أو أُضيف بالخطأ. وفي بقية الأسطر أعلى رقم سُجّل منذ تشغيل العداد. والزيارات والبحث منذ بدء عدّها.</p>`;
    el.querySelector('[data-again]').onclick = () => view(el);
    el.querySelector('[data-copy]').onclick = (e) => { const b = e.currentTarget; navigator.clipboard.writeText(post).then(() => { b.textContent = '✅ نُسخ'; }, () => { b.textContent = 'تعذّر النسخ'; }); };
  }

  const quick = () => '<a class="btn btn-soft" href="#stats">📊 عداد الدليل</a>';
  return { view, quick };
}

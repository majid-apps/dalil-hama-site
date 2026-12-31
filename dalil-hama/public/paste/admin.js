// «لصق جماعي» في إدارة الدليل (طلب مجيد 30/12): أمر يُعطى لأي برنامج ذكاء اصطناعي مع الإعلانات، وناتجه يُلصق هنا
// فيُضاف دفعة واحدة: الإعلانات إلى بواباتها منشورة، والمحل أو المهني الذي لا بطاقة له إلى المرشحين.
import { esc, normalize, normalizePhone, toLatinDigits } from '/assets/js/core.js';

const BOARDS = { souq: '🛒 السوق', amal: '💼 العمل', darb: '🚗 رفيق الدرب', shahn: '📦 اشحنلي' };
const KINDS = { souq: ['offer', 'want', 'lost'], amal: ['need', 'seek'], darb: ['offer', 'want'], shahn: ['truck', 'load'] };

/** أمر الاستخراج بتصنيفات الدليل وأحيائه الحالية */
export function prompt(cats = [], areas = []) {
  return `أنت مساعد يستخرج الإعلانات لدليل مدينة حماة. سألصق لك بعد هذا الأمر منشورات وإعلانات (نصوصاً أو صوراً). أعد JSON فقط بلا أي شرح: مصفوفة، لكل إعلان عنصر واحد.

[{"card": {"name": "", "category": "", "phones": [], "area": "", "address": "", "description": ""},
  "ads": [{"portal": "", "kind": "", "deal": "", "cat": "", "title": "", "note": "", "phone": "", "area": "", "from": "", "to": ""}]}]

البوابات (portal وkind):
- souq (السوق): offer = يبيع أو يؤجر أو يعرض بضاعة، want = يطلب أو يشتري، lost = مفقود أو موجود. deal: sale أو rent أو free أو swap أو loan، وللمفقود lost أو found. cat: estate (عقار) أو car أو device (موبايل وكمبيوتر وشاشة) أو medical أو home (أثاث وأدوات منزلية) أو work (آلات ومعدات مهنية) أو other.
- amal (العمل): need = مطلوب موظف أو عامل، seek = يبحث عن عمل أو يعرض خدمته.
- darb (نقل الركاب): offer = صاحب سيارة أو مكتب سفر أو تكسي، want = يبحث عن سيارة. رحلات العمرة والحج ليست darb: ضعها souq بنوع offer وcat other. املأ from وto إن ذُكرا.
- shahn (نقل البضائع): truck = سيارة نقل أو ورشة نقل عفش، load = بضاعة تحتاج سيارة. املأ from وto إن ذُكرا.

البطاقة (card): فقط إن كان صاحب الإعلان محلاً أو مكتباً أو معرضاً أو معملاً أو ورشة أو طبيباً أو مدرّساً أو صاحب مهنة أو سيارة خدمة. من يبيع غرضه أو بيته الخاص: "card": null.

القواعد:
- الإعلان الواحد قد يدخل أكثر من بوابة: ضع له أكثر من عنصر في ads. وما لا يناسب أي بوابة (طبيب مثلاً): "ads": [].
- لا تكرر إعلاناً ورد مرتين. ولا تخترع رقماً ولا اسماً ولا عنواناً: ما لم يُذكر اتركه فارغاً. ما لا رقم له ولا عنوان تجاهله.
- الأرقام بأرقام إنكليزية: الجوال 09xxxxxxxx، والأرضي 013xxxxxxx (و033 تصير 013). +9639… تصير 09…
- title: الغرض باختصار (60 حرفاً على الأكثر). note: التفاصيل (300 حرف)، وفيها السعر والعروض والمواعيد كما وردت.
- في البطاقة لا أسعار ولا عروض ولا دوام ولا مديح. address: «الشارع، جانب/مقابل المعلم، البناء، الطابق» بلا اسم الحي ولا «حماة».
- ما هو خارج محافظة حماة: اكتب اسم المدينة في area، وبلا بطاقة.
- category من هذه القائمة حرفياً: ${cats.map((c) => c.name).join('، ')}.
- area من هذه القائمة إن أمكن: ${areas.map((a) => a.name).join('، ')}.`;
}

const txt = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
const phone = (p) => { const n = normalizePhone(toLatinDigits(String(p || ''))); return /^(09\d{8}|013\d{7}|\d{4})$/.test(n) ? n : ''; };

/** من نص الناتج (ولو حوله كلام أو سياج ```) إلى { cards, ads, skipped } */
export function parse(text, cats = []) {
  const s = String(text || ''); const i = s.indexOf('['); const j = s.lastIndexOf(']');
  if (i < 0 || j < i) throw new Error('لا توجد قائمة JSON في النص');
  let list;
  try { list = JSON.parse(s.slice(i, j + 1)); } catch { throw new Error('الناتج ليس JSON صحيحاً: اطلب من البرنامج إعادته كاملاً'); }
  const cards = []; const ads = []; const skipped = []; const seen = new Set();
  for (const it of Array.isArray(list) ? list : []) {
    const c = it && it.card;
    if (c && txt(c.name, 80)) {
      const phones = [...new Set([].concat(c.phones || []).map(phone).filter(Boolean))];
      const cat = cats.find((x) => normalize(x.name) === normalize(c.category)) || cats.find((x) => x.name === 'أخرى');
      const key = `c:${phones[0] || normalize(c.name)}`;
      if (!phones.length && !txt(c.address, 1)) skipped.push(`${c.name}: بلا رقم ولا عنوان`);
      else if (!seen.has(key)) {
        seen.add(key);
        cards.push({ name: txt(c.name, 80), category_id: cat ? cat.id : null, phones, area: txt(c.area, 60) || null, address: txt(c.address, 200) || null, description: txt(c.description, 500) || null });
      }
    }
    for (const a of (it && it.ads) || []) {
      let b = a.portal; const p = phone(a.phone); const title = txt(a.title, 60); let note = txt(a.note, 300);
      if (b === 'darb' || b === 'shahn') note = note || title;   // بوابتا النقل بلا عنوان: لا يُنشر إعلان فارغ
      // العمرة والحج ليست رفيق درب
      if (b === 'darb' && /(?:^| )(?:ال)?(?:عمره|حج)(?: |$)/.test(normalize(`${title} ${note} ${a.to || ''}`))) { b = 'souq'; a.kind = 'offer'; a.deal = 'sale'; a.cat = 'other'; }
      if (!BOARDS[b] || !KINDS[b].includes(a.kind)) { skipped.push(`${title || note.slice(0, 30)}: بوابة أو نوع غير معروف`); continue; }
      if (!/^09/.test(p)) { skipped.push(`${title || note.slice(0, 30)}: بلا رقم جوال`); continue; }
      const key = `${b}:${a.kind}:${p}:${normalize(`${title || note} ${a.from || ''} ${a.to || ''}`)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const body = { kind: a.kind, phone: p, note };
      if (b === 'souq') Object.assign(body, { deal: a.deal || (a.kind === 'lost' ? 'lost' : 'sale'), cat: a.cat || 'other', title, area: txt(a.area, 60) });
      else if (b === 'amal') Object.assign(body, { title, area: txt(a.area, 60) });
      else Object.assign(body, { from: txt(a.from, 60), to: txt(a.to, 60) });
      ads.push({ portal: b, body });
    }
  }
  return { cards, ads, skipped };
}

/** أهو منشور من قبل؟ الرقم نفسه مع العنوان نفسه، أو الملاحظة نفسها في بوابتي النقل */
const same = (b, a, p) => a.phone === p.phone && a.kind === p.kind && (b === 'darb' || b === 'shahn' ? normalize(`${a.note} ${a.from || ''} ${a.to || ''}`) === normalize(`${p.note} ${p.from || 'حماة المدينة'} ${p.to || 'حماة المدينة'}`) : normalize(a.title) === normalize(p.title));

export function mount(kit) {
  const { A, api, toast, errMsg } = kit;

  function view(el) {
    el.innerHTML = `<div class="panel"><p style="margin-top:0"><b>١.</b> انسخ الأمر والصقه في أي برنامج ذكاء اصطناعي، ثم أرسل له الإعلانات.</p>
      <button class="btn btn-gold" type="button" data-copy>انسخ أمر الاستخراج</button>
      <details style="margin-top:8px"><summary>عرض الأمر</summary><pre style="white-space:pre-wrap;font-size:12px">${esc(prompt(A.cats, A.areas))}</pre></details></div>
      <div class="panel"><p style="margin-top:0"><b>٢.</b> الصق ناتجه هنا.</p>
      <textarea class="input" rows="8" dir="ltr" data-text placeholder='[{"card": …, "ads": […]}]'></textarea>
      <p><button class="btn btn-primary" type="button" data-check>افحص</button></p><div data-out></div></div>`;
    const out = el.querySelector('[data-out]'); const box = el.querySelector('[data-text]');
    let got = null;
    el.onclick = async (e) => {
      if (e.target.closest('[data-copy]')) {
        try { await navigator.clipboard.writeText(prompt(A.cats, A.areas)); toast('نُسخ الأمر'); } catch { el.querySelector('details').open = true; toast('تعذّر النسخ: انسخه من «عرض الأمر»', true); }
        return;
      }
      if (e.target.closest('[data-check]')) {
        got = null;
        try { got = parse(box.value, A.cats); } catch (er) { out.innerHTML = `<p style="color:var(--danger)">${esc(er.message)}</p>`; return; }
        const rows = [...got.ads.map((a) => `${BOARDS[a.portal]}: ${a.body.title || a.body.note.slice(0, 40)} · ${a.body.phone}`), ...got.cards.map((c) => `📇 مرشح: ${c.name} · ${c.phones[0] || c.address}`)];
        out.innerHTML = `<p><b>${got.ads.length}</b> إعلاناً و<b>${got.cards.length}</b> بطاقة${got.skipped.length ? `، وتُرك ${got.skipped.length}` : ''}</p>
          <ul>${rows.map((r) => `<li>${esc(r)}</li>`).join('')}${got.skipped.map((r) => `<li class="muted">تُرك: ${esc(r)}</li>`).join('')}</ul>
          ${rows.length ? '<button class="btn btn-primary btn-block" type="button" data-add>أضف الكل (الإعلانات تُنشر فوراً)</button>' : ''}`;
        return;
      }
      const go = e.target.closest('[data-add]');
      if (!go || !got) return;
      go.disabled = true; go.textContent = 'جارٍ الإضافة…';
      const n = { ads: 0, cards: 0, old: 0 }; const failed = []; const left = [];
      const post = (path, body, headers) => api(path, { method: 'POST', body, headers, quiet: true });
      const live = {};
      for (const { portal: b, body } of got.ads) {
        try {
          live[b] = live[b] || (await post(`/rest/v1/rpc/${b}_admin`, { p_act: 'ads', p_arg: {} })).ads;
          if (live[b].some((a) => same(b, a, body))) { n.old++; continue; }
          const r = await post(`/rest/v1/rpc/${b}_add`, { p: body });
          if (r.ok) { n.ads++; live[b].push(body); } else { failed.push(body.title || body.note.slice(0, 40)); left.push({ card: null, ads: [{ portal: b, ...body }] }); }
        } catch (er) { failed.push(`${body.title || body.note.slice(0, 40)}: ${errMsg(er)}`); left.push({ card: null, ads: [{ portal: b, ...body }] }); }
      }
      for (const c of got.cards) {
        try {
          const has = c.phones.length
            ? (await api(`/rest/v1/listings?phones=ov.%7B${c.phones.join(',')}%7D&select=id&limit=1`)).length
            : A.listings.some((x) => normalize(x.name) === normalize(c.name));
          if (has) { n.old++; continue; }
          await post('/rest/v1/listings', { ...c, status: 'pending', source: 'admin', admin_note: '📥 لصق جماعي' }, { Prefer: 'return=representation' });
          n.cards++;
        } catch (er) { failed.push(`${c.name}: ${errMsg(er)}`); left.push({ card: { ...c, category: (A.cats.find((x) => x.id === c.category_id) || {}).name }, ads: [] }); }
      }
      got = null; box.value = left.length ? JSON.stringify(left) : '';
      out.innerHTML = `<p><b>أُضيف ${n.ads} إعلاناً و${n.cards} مرشحاً.</b> موجود من قبل: ${n.old}.</p>${failed.length ? `<p style="color:var(--danger)">لم يُضف:</p><ul>${failed.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}<p><a class="btn btn-soft" href="#match">انظر المطابقات</a></p>`;
    };
  }
  return { view };
}

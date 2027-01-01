// صفحة صاحب البطاقة: «انشر من بطاقتكم» (migration 0101). يُنشر فوراً برقم البطاقة، ويحذفه صاحبه من هنا.
import { rpc, esc } from './core.js';
import { shrink } from '/souq/pics.js?v=1';

const CAT = { estate: 'عقارات', car: 'سيارات ودراجات', device: 'موبايلات وإلكترونيات', home: 'أثاث وأدوات منزلية', work: 'معدات محلات ومهن', medical: 'أدوات طبية', other: 'متفرقات' };
const ERR = {
  max: 'وصلتم الحد: احذفوا إعلاناً سارياً ثم أضيفوا غيره.', rate: 'محاولات كثيرة خلال وقت قصير. حاولوا لاحقاً.', banned: 'هذا الرقم موقوف عن النشر.',
  title: 'اكتبوا عنواناً من حرفين على الأقل.', bad: 'تحققوا من المعلومات المكتوبة.', expired: 'انتهت صلاحية هذا الرابط.', mobile: 'النشر يحتاج رقم جوال في البطاقة.',
};
const err = (e) => ERR[e] || 'تعذّر الإكمال. تحققوا من الإنترنت وحاولوا مجدداً.';
const BOARD = { offer: '🔥 عروض', souq: '🛒 السوق', amal: '💼 العمل', darb: '🚗 رفيق الدرب', shahn: '📦 اشحنلي' };

// ما يناسب تصنيف البطاقة: [board, kind, زر]
function choices(cat) {
  const has = (re) => re.test(cat);
  const travel = has(/سفر/); const truck = has(/توصيل|صهاريج/); const cars = has(/سيارات ومواصلات/);
  return [
    !has(/مستشف|عياد|مخابر|مراكز طبية|توصيل|صهاريج/) && ['offer', '', travel ? '🕋 عرض عمرة أو رحلة' : '🔥 أضف عرضاً'],
    (travel || cars) && ['darb', 'offer', '🚗 رحلة أو سيارة ركاب'],
    (truck || cars) && ['shahn', 'truck', '📦 سيارة نقل'],
    ['souq', 'offer', '🟢 معروض للبيع أو الإيجار'],
    ['souq', 'want', '🟠 مطلوب للشراء'],
    ['amal', 'need', '💼 مطلوب موظف أو عامل'],
    has(/ورشات|سباك|خدمات منزلية|توصيل/) && ['amal', 'seek', '🧰 اعرضوا خدمتكم'],
  ].filter(Boolean);
}

const field = (label, html) => `<label>${label}${html}</label>`;
const opts = (o) => Object.entries(o).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
const title = field('العنوان', '<input class="input" name="title" maxlength="60" required>');
const note = (label = 'التفاصيل <em>(اختياري)</em>') => field(label, '<textarea class="input" name="note" maxlength="300" rows="3"></textarea>');
const photo = field('صورة <em>(اختياري)</em>', '<input class="input" type="file" name="photo" accept="image/*">');
const route = field('من', '<input class="input" name="from" maxlength="60" value="حماة المدينة">') + field('إلى', '<input class="input" name="to" maxlength="60" value="حماة المدينة">');
const FORM = {
  offer: () => title + note() + field('مدة العرض', '<select class="input" name="days"><option value="1">يوم واحد</option><option value="3">3 أيام</option><option value="7" selected>أسبوع</option><option value="14">أسبوعان</option></select>') + photo,
  souq: (kind) => (kind === 'offer' ? field('البيع أو الإيجار', '<select class="input" name="deal"><option value="sale">للبيع</option><option value="rent">للإيجار</option></select>') : '')
    + field('القسم', `<select class="input" name="cat">${opts(CAT)}</select>`) + title + note() + photo,
  amal: (kind) => field(kind === 'need' ? 'من تطلبون؟' : 'خدمتكم', '<input class="input" name="title" maxlength="60" required>') + note(),
  darb: () => route + note(),
  shahn: () => route + note(),
};

export function mountPosts(el, token, category) {
  const list = choices(category || '');
  const menu = async (msg = '') => {
    el.innerHTML = `<h2 style="font-size:18px;margin:18px 0 4px">📢 انشروا من بطاقتكم</h2><p class="o-note" style="margin:0 0 10px">يظهر فوراً برقمكم على بطاقتكم وفي «🔥 عروض»، وتحذفونه من هنا متى شئتم.</p>${msg ? `<p role="status"><b>${msg}</b></p>` : ''}
      <div class="o-acts">${list.map(([b, k, t], i) => `<button class="btn btn-soft btn-lg" type="button" data-new="${i}">${t}</button>`).join('')}</div><div data-mine></div>`;
    el.querySelectorAll('[data-new]').forEach((b) => { b.onclick = () => form(...list[Number(b.dataset.new)]); });
    const r = await rpc('owner_posts', { p_token: token }).catch(() => null);
    const box = el.querySelector('[data-mine]');
    if (!r || !r.ok) { el.innerHTML = ''; return; }   // القاعدة لم تُحدَّث بعد، أو الرابط لا ينشر
    if (!box || !r.posts.length) return;
    box.innerHTML = `<h2 style="font-size:16px;margin:16px 0 4px">المنشور الآن</h2>${r.posts.map((p, i) => `<div style="display:flex;gap:8px;align-items:center;border-top:1px solid var(--line);padding:8px 0"><span style="flex:1;min-width:0;overflow-wrap:anywhere"><small class="muted">${BOARD[p.board]}</small><br>${esc(p.title)}</span><button class="btn btn-soft" type="button" data-del="${i}">حذف</button></div>`).join('')}`;
    box.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
      const p = r.posts[Number(b.dataset.del)];
      if (!window.confirm(`حذف «${p.title}»؟`)) return;
      b.disabled = true;
      const x = await rpc('owner_unpost', { p_token: token, p_board: p.board, p_id: p.id }).catch(() => null);
      menu(x && x.ok ? 'حُذف ✓' : err(x && x.error));
    }; });
  };
  const form = (board, kind, label) => {
    el.innerHTML = `<h2 style="font-size:18px;margin:18px 0 10px">${label}</h2><form class="o-form">${FORM[board](kind)}<p data-st role="status" style="margin:0"></p>
      <div class="o-acts"><button class="btn btn-primary btn-lg" type="submit">انشروا</button><button class="btn btn-soft" type="button" data-back>رجوع</button></div></form>`;
    const f = el.querySelector('form');
    el.querySelector('[data-back]').onclick = () => menu();
    f.onsubmit = async (e) => {
      e.preventDefault(); e.stopPropagation();
      const btn = f.querySelector('[type=submit]'); const st = f.querySelector('[data-st]');
      const fd = new FormData(f); const p = { board, kind };
      for (const [k, v] of fd) if (k !== 'photo') p[k] = String(v).trim();
      btn.disabled = true; st.textContent = 'جارٍ النشر…';
      const file = fd.get('photo');
      if (file && file.size) {
        p.pic = await shrink(file);
        if (!p.pic) { btn.disabled = false; st.textContent = 'تعذّرت قراءة الصورة، اختاروا غيرها.'; return; }
      }
      const r = await rpc('owner_post', { p_token: token, p }).catch(() => null);
      if (r && r.ok) menu('نُشر ✓'); else { btn.disabled = false; st.textContent = err(r && r.error); }
    };
  };
  menu();
}

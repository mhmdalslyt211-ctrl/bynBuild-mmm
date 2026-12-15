'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let T = sessionStorage.getItem('t'), cur = 'stats', ROWS = [], grp = 'day', uq = '', ofil = '', dfil = 'pending';

async function api(m, p, b) {
  const r = await fetch('/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(T ? { Authorization: 'Bearer ' + T } : {}) }, body: b ? JSON.stringify(b) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && T) logout(); throw new Error(d.error || 'خطأ'); }
  return d;
}
function logout() { sessionStorage.removeItem('t'); T = null; boot(); }

const NAMES = { stats: 'الإحصائيات والتقارير', orders: 'الطلبات', deposits: 'الإيداعات', users: 'المستخدمون والموظفون', games: 'الألعاب', products: 'المنتجات والأسعار',
  suppliers: 'الموردون', payment_methods: 'وسائل الدفع', tickets: 'الدعم الفني', notify: 'الإشعارات', settings: 'إعدادات البريد وواتساب', logs: 'سجل إرسال الرموز', audit: 'سجل العمليات' };
const CRUD = {
  games: [['name', 'الاسم'], ['image_url', 'رابط الصورة'], ['category', 'التصنيف'], ['description', 'الوصف'], ['sort', 'الترتيب', 'number'], ['active', 'مفعّل', 'bool']],
  products: [['game_id', 'رقم اللعبة', 'number'], ['name', 'اسم الفئة'], ['cost_price', 'سعر الشراء من المورد', 'number'], ['sell_price', 'سعر البيع', 'number'], ['fee_percent', 'عمولة/رسوم %', 'number'],
    ['supplier_id', 'رقم المورد (اختياري)', 'number'], ['supplier_sku', 'رمز المنتج لدى المورد'], ['active', 'مفعّل', 'bool']],
  suppliers: [['name', 'اسم المورد'], ['base_url', 'رابط API'], ['api_key', 'مفتاح API (يُخزَّن مشفّراً ولا يُعرض)'], ['active', 'مفعّل', 'bool']],
  payment_methods: [['name', 'الاسم'], ['details', 'تعليمات الدفع للعميل'], ['country', 'السوق (SA أو YE)'], ['currency', 'العملة (SAR أو YER)'], ['fee_percent', 'رسوم الدفع %', 'number'], ['active', 'مفعّل', 'bool']],
};
const SET = [['smtp_host', 'خادم SMTP'], ['smtp_port', 'منفذ SMTP'], ['smtp_user', 'مستخدم SMTP'], ['smtp_pass', 'كلمة مرور SMTP'], ['smtp_from', 'بريد المُرسِل'],
  ['wa_phone_id', 'WhatsApp Phone Number ID'], ['wa_token', 'WhatsApp Access Token'], ['wa_template', 'اسم قالب Authentication'], ['wa_lang', 'لغة القالب (ar)'],
  ['otp_ttl_min', 'صلاحية الرمز (دقائق)'], ['otp_max_attempts', 'أقصى محاولات تحقق'], ['otp_resend_sec', 'الانتظار بين الإرسالات (ثانية)'], ['otp_hourly_max', 'أقصى رموز في الساعة']];

function tbl(cols, rows) {
  return '<div class="w"><table><tr>' + cols.map(c => `<th>${esc(c[1])}</th>`).join('') + '</tr>' +
    rows.map(r => '<tr>' + cols.map(c => `<td>${c[2] ? c[2](r) : esc(r[c[0]])}</td>`).join('') + '</tr>').join('') + '</table></div>';
}
const btn = (a, label, d = {}, cls = '') => `<button class="${cls}" data-a="${a}" ${Object.entries(d).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${label}</button>`;
const day = s => esc(String(s).slice(0, 16).replace('T', ' '));

const VIEWS = {
  async stats() {
    const [s, r] = await Promise.all([api('GET', '/admin/stats'), api('GET', '/admin/report?group=' + grp)]);
    const cards = [['العملاء', s.users], ['طلبات ناجحة', s.ok], ['طلبات فاشلة', s.failed], ['طلبات معلقة', s.pending], ['مبيعات SAR', (s.sales_by_currency || []).find(x => x.currency === 'SAR')?.sales ?? 0], ['مبيعات YER', (s.sales_by_currency || []).find(x => x.currency === 'YER')?.sales ?? 0],
      ['إيداعات بانتظار المراجعة', s.pending_deposits], ['عملاء السعودية / اليمن', `${s.sar_users} / ${s.yer_users}`]];
    return `<div class="cards">${cards.map(([k, v]) => `<div class="c"><small>${k}</small><b>${esc(v)}</b></div>`).join('')}</div>` +
      btn('grp', 'يومي', { g: 'day' }, grp === 'day' ? '' : 'o') + btn('grp', 'شهري', { g: 'month' }, grp === 'month' ? '' : 'o') +
      tbl([['d', 'التاريخ', r => esc(String(r.d).slice(0, 10))], ['currency', 'العملة'], ['orders', 'الطلبات'], ['sales', 'المبيعات'], ['cost', 'تكلفة الموردين'], ['fees', 'الرسوم'], ['profit', 'الربح']], r);
  },
  async orders() {
    const r = await api('GET', '/admin/orders?status=' + ofil);
    const sel = `<select id="of">${['', 'pending', 'processing', 'completed', 'failed'].map(x => `<option value="${x}" ${x === ofil ? 'selected' : ''}>${x || 'الكل'}</option>`).join('')}</select>` + btn('ofil', 'تصفية');
    return sel + tbl([['ref', 'الرقم'], ['email', 'العميل'], ['game', 'اللعبة'], ['product', 'الفئة'], ['player_id', 'Player ID'], ['price', 'السعر'], ['currency', 'العملة'], ['cost', 'التكلفة'], ['supplier', 'المورد'], ['status', 'الحالة'], ['note', 'ملاحظة'], ['created_at', 'التاريخ', r => day(r.created_at)],
      ['x', '', r => ['pending', 'processing'].includes(r.status) ? (r.status === 'pending' && r.supplier ? btn('ord', 'إرسال للمورد', { id: r.id, act: 'dispatch' }) : '') + btn('ord', 'تم التنفيذ', { id: r.id, act: 'complete' }) + btn('ord', 'فشل + استرداد', { id: r.id, act: 'fail' }, 'o') : '']], r);
  },
  async deposits() {
    const r = await api('GET', '/admin/deposits?status=' + dfil);
    const sel = `<select id="df">${['pending', 'approved', 'rejected', ''].map(x => `<option value="${x}" ${x === dfil ? 'selected' : ''}>${x || 'الكل'}</option>`).join('')}</select>` + btn('dfil', 'تصفية');
    return sel + tbl([['ref', 'الرقم'], ['email', 'العميل'], ['method', 'الوسيلة'], ['amount', 'المبلغ'], ['currency', 'العملة'], ['fee', 'الرسوم'], ['reference_no', 'رقم العملية'], ['status', 'الحالة'], ['created_at', 'التاريخ', r => day(r.created_at)],
      ['x', '', r => r.status === 'pending' ? btn('dep', 'قبول (تم التحقق من الدفع)', { id: r.id, act: 'approve' }) + btn('dep', 'رفض', { id: r.id, act: 'reject' }, 'o') : '']], r);
  },
  async users() {
    const r = await api('GET', '/admin/users?s=' + encodeURIComponent(uq));
    return `<input id="us" placeholder="بحث بالبريد أو الجوال" value="${esc(uq)}">` + btn('usearch', 'بحث') +
      tbl([['id', '#'], ['email', 'البريد'], ['phone', 'الجوال'], ['role', 'الدور'], ['perms', 'الصلاحيات', r => esc((r.perms || []).join(','))], ['balance', 'الرصيد'], ['currency', 'العملة'], ['blocked', 'محظور', r => r.blocked ? 'نعم' : ''],
        ['x', '', r => btn('ublock', r.blocked ? 'إلغاء الحظر' : 'حظر', { id: r.id, b: r.blocked ? '0' : '1' }, 'o') + btn('ubal', 'تعديل الرصيد', { id: r.id }) + btn('urole', 'الدور/الصلاحيات', { id: r.id, role: r.role, perms: (r.perms || []).join(',') }, 'o')]], r);
  },
  async tickets() {
    const r = await api('GET', '/admin/tickets');
    return tbl([['id', '#'], ['email', 'العميل'], ['subject', 'الموضوع'], ['message', 'الرسالة'], ['reply', 'الرد'], ['x', '', r => r.reply ? '' : btn('tkreply', 'رد', { id: r.id })]], r);
  },
  async notify() {
    return `<div class="f"><input id="nt" placeholder="العنوان"><input id="nb" placeholder="النص" size="40"><input id="nu" placeholder="رقم مستخدم (فارغ = للجميع)">${btn('nsend', 'إرسال')}</div>`;
  },
  async settings() {
    const s = await api('GET', '/admin/settings');
    return `<div class="f">${SET.map(([k, l]) => `<label style="width:100%">${l}<br><input id="s_${k}" value="${esc(s[k])}" style="width:100%"></label>`).join('')}${btn('savecfg', 'حفظ الإعدادات')}</div>
      <p>قالب واتساب يجب أن يكون من نوع Authentication ومعتمداً من Meta. الأسرار تُخزَّن مشفّرة ولا تُعرض.</p>`;
  },
  async logs() {
    return tbl([['id', '#'], ['channel', 'القناة'], ['target', 'الوجهة'], ['status', 'الحالة'], ['error', 'الخطأ'], ['created_at', 'التاريخ', r => day(r.created_at)]], await api('GET', '/admin/message-log'));
  },
  async audit() {
    return tbl([['id', '#'], ['admin', 'المنفّذ'], ['action', 'الإجراء'], ['detail', 'التفاصيل'], ['created_at', 'التاريخ', r => day(r.created_at)]], await api('GET', '/admin/audit'));
  },
};
for (const n of Object.keys(CRUD)) VIEWS[n] = async () => {
  const d = CRUD[n], rows = await api('GET', '/admin/' + n);
  ROWS = rows;
  const form = `<div class="f"><input type="hidden" id="f_id">` + d.map(([k, l, t]) => t === 'bool' ? `<label><input type="checkbox" id="f_${k}" checked> ${l}</label>` : `<input id="f_${k}" placeholder="${esc(l)}" title="${esc(l)}">`).join('') + btn('crudSave', 'حفظ', { n }) + btn('crudNew', 'جديد', { n }, 'o') + '</div>';
  const cols = [['id', '#'], ...d.filter(f => f[0] !== 'api_key').slice(0, 6).map(f => [f[0], f[1]])];
  cols.push(['x', '', r => btn('crudEdit', 'تعديل', { n, id: r.id }, 'o') + btn('crudDel', 'حذف', { n, id: r.id }, 'o') + (n === 'products' ? btn('cprice', 'أسعار الدول', { id: r.id }) : '')]);
  return form + tbl(cols, rows);
};

const ACT = {
  async login() {
    const d = await api('POST', '/auth/login', { email: $('#le').value, password: $('#lp').value });
    if (!['admin', 'staff'].includes(d.user.role)) { await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + d.token } }); throw new Error('ليس لديك صلاحية الإدارة'); }
    T = d.token; sessionStorage.setItem('t', T); boot();
  },
  logout() { api('POST', '/auth/logout').catch(() => {}).finally(logout); },
  grp(d) { grp = d.g; open(cur); },
  ofil() { ofil = $('#of').value; open('orders'); },
  dfil() { dfil = $('#df').value; open('deposits'); },
  usearch() { uq = $('#us').value; open('users'); },
  async ord(d) { const note = d.act === 'complete' ? '' : (d.act === 'fail' ? prompt('سبب الفشل (يظهر للعميل):', '') : ''); if (note === null) return; await api('POST', `/admin/orders/${d.id}/${d.act}`, { note }); open('orders'); },
  async dep(d) { if (!confirm(d.act === 'approve' ? 'هل تحققت فعلياً من وصول المبلغ؟' : 'رفض الإيداع؟')) return; await api('POST', `/admin/deposits/${d.id}/${d.act}`, {}); open('deposits'); },
  async ublock(d) { await api('PATCH', '/admin/users/' + d.id, { blocked: d.b === '1' }); open('users'); },
  async ubal(d) { const a = prompt('المبلغ (موجب للإضافة، سالب للخصم):'); if (!a) return; const note = prompt('سبب التعديل:'); if (!note) return; await api('POST', `/admin/users/${d.id}/balance`, { amount: +a, note }); open('users'); },
  async urole(d) { const role = prompt('الدور: user / staff / admin', d.role); if (!role) return; const perms = prompt('الصلاحيات (users,deposits,orders,catalog,suppliers,settings,reports,support)', d.perms); if (perms === null) return; await api('PATCH', '/admin/users/' + d.id, { role, perms: perms.split(',').map(x => x.trim()).filter(Boolean) }); open('users'); },
  async tkreply(d) { const reply = prompt('نص الرد:'); if (!reply) return; await api('POST', `/admin/tickets/${d.id}/reply`, { reply }); open('tickets'); },
  async nsend() { await api('POST', '/admin/notify', { title: $('#nt').value, body: $('#nb').value, user_id: $('#nu').value }); alert('تم الإرسال'); },
  async savecfg() { const b = {}; SET.forEach(([k]) => b[k] = $('#s_' + k).value); await api('PUT', '/admin/settings', b); alert('تم الحفظ'); open('settings'); },
  crudNew() { document.querySelectorAll('.f input').forEach(i => { if (i.type === 'checkbox') i.checked = true; else i.value = ''; }); },
  crudEdit(d) {
    const r = ROWS.find(x => String(x.id) === d.id); if (!r) return;
    $('#f_id').value = r.id;
    CRUD[d.n].forEach(([k,, t]) => { const el = $('#f_' + k); if (t === 'bool') el.checked = !!r[k]; else el.value = k === 'api_key' ? '' : (r[k] ?? ''); });
    window.scrollTo(0, 0);
  },
  async crudSave(d) {
    const b = {};
    CRUD[d.n].forEach(([k,, t]) => { const el = $('#f_' + k); if (t === 'bool') b[k] = el.checked; else if (t === 'number') b[k] = el.value === '' ? null : +el.value; else if (!(k === 'api_key' && !el.value)) b[k] = el.value; });
    const id = $('#f_id').value;
    await api(id ? 'PUT' : 'POST', `/admin/${d.n}${id ? '/' + id : ''}`, b); open(d.n);
  },
  async crudDel(d) { if (!confirm('حذف؟ (إن كان مرتبطاً بطلبات سيُعطَّل بدل الحذف)')) return; const r = await api('DELETE', `/admin/${d.n}/${d.id}`); if (r.deactivated) alert('تم التعطيل لارتباطه بطلبات سابقة'); open(d.n); },
  async cprice(d) {
    const cur0 = await api('GET', `/admin/products/${d.id}/country-prices`);
    const t = prompt('أسعار حسب مفتاح الدولة، مثال: SA:10.5,YE:900 (فارغ = حذف الكل)', cur0.map(x => `${x.country}:${x.price}`).join(','));
    if (t === null) return;
    const rows = t.split(',').map(x => x.split(':')).filter(x => x.length === 2).map(([country, price]) => ({ country: country.trim(), price: +price }));
    await api('PUT', `/admin/products/${d.id}/country-prices`, { rows });
    alert('تم الحفظ');
  },
};

async function open(v) {
  cur = v;
  $('#view').innerHTML = '<p>جارٍ التحميل…</p>';
  try { $('#view').innerHTML = await VIEWS[v](); } catch (e) { $('#view').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.open) return open(b.dataset.open);
    if (b.dataset.a && ACT[b.dataset.a]) await ACT[b.dataset.a](b.dataset);
  } catch (x) { alert(x.message); }
});
function boot() {
  if (!T) {
    $('#root').innerHTML = `<div id="login"><h3>لوحة الإدارة</h3><input id="le" placeholder="البريد الإلكتروني" type="email"><input id="lp" placeholder="كلمة المرور" type="password">${btn('login', 'دخول')}</div>`;
    return;
  }
  $('#root').innerHTML = `<header><b>لوحة الإدارة</b>${btn('logout', 'خروج', {}, 'o')}</header><nav>${Object.entries(NAMES).map(([k, v]) => `<button class="o" data-open="${k}">${v}</button>`).join('')}</nav><main id="view"></main>`;
  open('stats');
}
boot();

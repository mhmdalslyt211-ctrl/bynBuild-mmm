'use strict';
const express = require('express'), { Pool } = require('pg'), bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'),
  crypto = require('crypto'), nodemailer = require('nodemailer'), helmet = require('helmet'),
  rateLimit = require('express-rate-limit'), fs = require('fs'), path = require('path');

const SECRET = process.env.APP_SECRET || '';
if (SECRET.length < 32) { console.error('APP_SECRET (32+ chars) is required'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const KEY = crypto.createHash('sha256').update(SECRET).digest();
const enc = t => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
const dec = s => { const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };

const q = (t, p) => pool.query(t, p).then(r => r.rows);
const q1 = (t, p) => q(t, p).then(r => r[0]);
const E = (status, message) => Object.assign(new Error(message), { status });
const wrap = f => (req, res, next) => f(req, res, next).catch(e => {
  if (e.status) return res.status(e.status).json({ error: e.message });
  if (e.code === '23514') return res.status(400).json({ error: 'الرصيد غير كافٍ' });
  if (e.code === '23505') return res.status(409).json({ error: 'عملية مكررة' });
  if (['23502', '22P02', '23503'].includes(e.code)) return res.status(400).json({ error: 'بيانات غير صالحة' });
  console.error(e); res.status(500).json({ error: 'خطأ في الخادم' });
});
const tx = async f => { const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await f(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); } };
const mkref = p => p + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
const log = (adminId, action, detail = '') => q('INSERT INTO audit(admin_id,action,detail) VALUES($1,$2,$3)', [adminId, action, String(detail).slice(0, 500)]).catch(() => {});
const notify = (uid, title, body) => q('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)', [uid, title, body]).catch(() => {});

// ---------- settings ----------
const SECRETS = ['smtp_pass', 'wa_token'];
const ALLOWED = ['smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'smtp_from', 'wa_token', 'wa_phone_id', 'wa_template', 'wa_lang',
  'otp_ttl_min', 'otp_max_attempts', 'otp_resend_sec', 'otp_hourly_max'];
const DEF = { otp_ttl_min: '10', otp_max_attempts: '5', otp_resend_sec: '60', otp_hourly_max: '5', wa_lang: 'ar', smtp_port: '587' };
async function cfg() {
  const o = { ...DEF };
  for (const r of await q('SELECT key,value FROM settings')) o[r.key] = SECRETS.includes(r.key) ? dec(r.value) : r.value;
  return o;
}

// ---------- OTP ----------
const hashOtp = (code, uid, ch) => crypto.createHmac('sha256', SECRET).update(`${uid}:${ch}:${code}`).digest('hex');
async function sendMail(c, to, code) {
  if (!c.smtp_host) throw new Error('SMTP not configured');
  const t = nodemailer.createTransport({ host: c.smtp_host, port: +c.smtp_port, secure: +c.smtp_port === 465,
    auth: c.smtp_user ? { user: c.smtp_user, pass: c.smtp_pass } : undefined });
  await t.sendMail({ from: c.smtp_from || c.smtp_user, to, subject: 'رمز التحقق',
    text: `رمز التحقق الخاص بك: ${code}\nصالح لمدة ${c.otp_ttl_min} دقائق. لا تشاركه مع أي شخص.` });
}
async function sendWa(c, to, code) {
  if (!c.wa_token || !c.wa_phone_id || !c.wa_template) throw new Error('WhatsApp not configured');
  const r = await fetch(`https://graph.facebook.com/v21.0/${c.wa_phone_id}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + c.wa_token, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name: c.wa_template, language: { code: c.wa_lang },
      components: [{ type: 'body', parameters: [{ type: 'text', text: code }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }] } }) });
  if (!r.ok) throw new Error('WA ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
async function sendOtp(u, ch, purpose, target) {
  const c = await cfg();
  if (ch === 'phone' && !u.wa_consent) throw E(403, 'لا توجد موافقة على استقبال رسائل واتساب');
  const last = await q1('SELECT created_at FROM otps WHERE user_id=$1 AND channel=$2 ORDER BY id DESC LIMIT 1', [u.id, ch]);
  if (last && Date.now() - new Date(last.created_at) < c.otp_resend_sec * 1000) throw E(429, 'انتظر قليلاً قبل طلب رمز جديد');
  const n = await q1("SELECT count(*)::int n FROM otps WHERE user_id=$1 AND channel=$2 AND created_at>now()-interval '1 hour'", [u.id, ch]);
  if (n.n >= +c.otp_hourly_max) throw E(429, 'تجاوزت الحد المسموح لطلب الرموز، حاول لاحقاً');
  await q('UPDATE otps SET used=true WHERE user_id=$1 AND channel=$2 AND used=false', [u.id, ch]);
  const code = String(crypto.randomInt(100000, 1000000));
  await q('INSERT INTO otps(user_id,channel,purpose,target,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+make_interval(mins=>$6))',
    [u.id, ch, purpose, target, hashOtp(code, u.id, ch), +c.otp_ttl_min]);
  try {
    if (ch === 'email') await sendMail(c, target, code); else await sendWa(c, target, code);
    await q("INSERT INTO message_log(user_id,channel,target,status) VALUES($1,$2,$3,'sent')", [u.id, ch, target]);
  } catch (e) {
    console.error('otp send failed', ch, e.message);
    await q("INSERT INTO message_log(user_id,channel,target,status,error) VALUES($1,$2,$3,'failed',$4)", [u.id, ch, target, String(e.message).slice(0, 300)]);
    throw E(502, 'تعذر إرسال الرمز حالياً');
  }
}
async function checkOtp(uid, ch, purpose, code) {
  const c = await cfg();
  const o = await q1('SELECT * FROM otps WHERE user_id=$1 AND channel=$2 AND purpose=$3 AND used=false ORDER BY id DESC LIMIT 1', [uid, ch, purpose]);
  if (!o || new Date(o.expires_at) < new Date()) throw E(400, 'الرمز منتهي أو غير موجود، اطلب رمزاً جديداً');
  if (o.attempts >= +c.otp_max_attempts) { await q('UPDATE otps SET used=true WHERE id=$1', [o.id]); throw E(429, 'تجاوزت عدد المحاولات، اطلب رمزاً جديداً'); }
  await q('UPDATE otps SET attempts=attempts+1 WHERE id=$1', [o.id]);
  const a = Buffer.from(hashOtp(String(code || ''), uid, ch)), b = Buffer.from(o.code_hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw E(400, 'الرمز غير صحيح');
  if (!await q1('UPDATE otps SET used=true WHERE id=$1 AND used=false RETURNING id', [o.id])) throw E(400, 'الرمز مستخدم');
}

// ---------- wallet ledger (append-only) ----------
async function ledger(c, { uid, type, amount, order_id = null, deposit_id = null, note = '', idem = null }) {
  const u = await c.query('SELECT currency FROM users WHERE id=$1 FOR UPDATE', [uid]);
  if (!u.rowCount) throw E(404, 'المستخدم غير موجود');
  const currency = u.rows[0].currency;
  const w = await c.query('UPDATE wallets SET balance=balance+$3,updated_at=now() WHERE user_id=$1 AND currency=$2 RETURNING balance', [uid, currency, amount]);
  if (!w.rowCount) throw E(409, 'محفظة العملة غير مهيأة');
  const b = w.rows[0].balance;
  await c.query('INSERT INTO ledger(ref,user_id,type,amount,balance_after,currency,order_id,deposit_id,note,idem_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [mkref('T'), uid, type, amount, b, currency, order_id, deposit_id, note, idem]);
}

// ---------- orders & suppliers ----------
async function completeOrder(id, note = '') {
  const o = await q1("UPDATE orders SET status='completed',note=CASE WHEN $2='' THEN note ELSE $2 END,updated_at=now() WHERE id=$1 AND status IN('pending','processing') RETURNING *", [id, note]);
  if (o) await notify(o.user_id, 'تم تنفيذ طلبك', `الطلب ${o.ref} مكتمل`);
  return o;
}
const failOrder = (id, note = '') => tx(async c => {
  const o = (await c.query("UPDATE orders SET status='failed',note=$2,updated_at=now() WHERE id=$1 AND status IN('pending','processing') RETURNING *", [id, note])).rows[0];
  if (!o) return null;
  await ledger(c, { uid: o.user_id, type: 'refund', amount: o.price, order_id: o.id, note: 'استرداد الطلب ' + o.ref, idem: `order:${o.id}:refund` });
  await c.query('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)', [o.user_id, 'تعذر تنفيذ الطلب', `تم استرداد ${o.price} إلى محفظتك (${o.ref})`]);
  return o;
});
async function supplierReq(o, post) {
  const s = await q1('SELECT s.base_url,s.api_key_enc,s.active,p.supplier_sku sku FROM orders o JOIN products p ON p.id=o.product_id JOIN suppliers s ON s.id=o.supplier_id WHERE o.id=$1', [o.id]);
  if (!s || !s.active) return null;
  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': o.ref };
  if (s.api_key_enc) headers.Authorization = 'Bearer ' + dec(s.api_key_enc);
  const url = post ? s.base_url : `${s.base_url}${s.base_url.includes('?') ? '&' : '?'}reference=${encodeURIComponent(o.ref)}`;
  const r = await fetch(url, { method: post ? 'POST' : 'GET', headers, signal: AbortSignal.timeout(20000),
    body: post ? JSON.stringify({ sku: s.sku, player_id: o.player_id, reference: o.ref }) : undefined });
  const d = await r.json().catch(() => ({}));
  return { status: String(d.status || '').toLowerCase() };
}
async function applyResult(o, r) {
  if (!r) return;
  if (['completed', 'success'].includes(r.status)) await completeOrder(o.id, 'نُفّذ لدى المورد');
  else if (['failed', 'rejected'].includes(r.status)) await failOrder(o.id, 'فشل التنفيذ لدى المورد');
}
async function dispatch(id) {
  // claiming pending->processing atomically guarantees a single dispatch per order
  const o = await q1("UPDATE orders SET status='processing',updated_at=now() WHERE id=$1 AND status='pending' RETURNING *", [id]);
  if (!o) return false;
  try {
    const r = await supplierReq(o, true);
    if (!r) await q("UPDATE orders SET note='المورد غير مفعّل - تابع يدوياً' WHERE id=$1", [id]);
    await applyResult(o, r);
  } catch (e) {
    console.error('dispatch', e.message);
    await q("UPDATE orders SET note='تعذر الاتصال بالمورد - بانتظار المتابعة' WHERE id=$1", [id]);
  }
  return true;
}
setInterval(async () => {
  try {
    for (const o of await q("SELECT * FROM orders WHERE status='processing' AND supplier_id IS NOT NULL AND updated_at<now()-interval '2 minutes' LIMIT 20")) {
      try { await applyResult(o, await supplierReq(o, false)); } catch (e) { console.error('poll', e.message); }
    }
  } catch (e) { console.error(e.message); }
}, 120000);

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'https:'], connectSrc: ["'self'"] } } }));
app.use(express.json({ limit: '100kb' }));
app.use(rateLimit({ windowMs: 60000, limit: 300 }));
const authLimit = rateLimit({ windowMs: 600000, limit: 40 });
app.use('/admin', express.static(path.join(__dirname, '../public')));
const api = express.Router();
app.use('/api', api);

const auth = wrap(async (req, res, next) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) throw E(401, 'غير مصرح');
  let p; try { p = jwt.verify(h.slice(7), SECRET); } catch { throw E(401, 'انتهت الجلسة'); }
  const s = await q1('SELECT 1 x FROM sessions WHERE jti=$1 AND revoked=false AND expires_at>now()', [p.jti]);
  const u = s && await q1('SELECT * FROM users WHERE id=$1', [p.uid]);
  if (!u || u.blocked) throw E(401, 'انتهت الجلسة');
  req.user = u; req.jti = p.jti; next();
});
const PERMS = ['users', 'deposits', 'orders', 'catalog', 'suppliers', 'settings', 'reports', 'support'];
const P = perm => [auth, (req, res, next) => {
  const u = req.user;
  if (u.role === 'admin' || (u.role === 'staff' && u.perms.includes(perm))) return next();
  res.status(403).json({ error: 'لا تملك الصلاحية' });
}];
const pub = async u => {
  const w = await q1('SELECT balance FROM wallets WHERE user_id=$1 AND currency=$2', [u.id, u.currency]);
  return { id: u.id, email: u.email, phone: u.phone, country: u.country, currency: u.currency, role: u.role, perms: u.perms, balance: w ? w.balance : '0.00', email_verified: u.email_verified, phone_verified: u.phone_verified };
};
const emailOf = v => String(v || '').trim().toLowerCase();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/, PHONE_RE = /^[1-9]\d{7,14}$/;
async function newSession(u) {
  const jti = crypto.randomUUID();
  await q("INSERT INTO sessions(jti,user_id,expires_at) VALUES($1,$2,now()+interval '30 days')", [jti, u.id]);
  return jwt.sign({ uid: u.id, jti }, SECRET, { expiresIn: '30d' });
}

// ----- auth -----
api.post('/auth/register', authLimit, wrap(async (req, res) => {
  const email = emailOf(req.body.email), phone = String(req.body.phone || '').replace(/\D/g, ''), pw = String(req.body.password || ''), dial = String(req.body.country || '').replace(/\D/g, ''), country = dial === '966' ? 'SA' : dial === '967' ? 'YE' : '';
  if (!country) throw E(400, 'المتجر متاح حالياً للسعودية واليمن فقط');
  const currency = country === 'SA' ? 'SAR' : 'YER';
  if (!EMAIL_RE.test(email)) throw E(400, 'بريد إلكتروني غير صالح');
  if (!PHONE_RE.test(phone)) throw E(400, 'رقم الجوال غير صالح');
  if (pw.length < 8) throw E(400, 'كلمة المرور 8 أحرف على الأقل');
  if (req.body.wa_consent !== true) throw E(400, 'يلزم الموافقة على استقبال رمز واتساب');
  const hash = await bcrypt.hash(pw, 11);
  let u = await q1('SELECT * FROM users WHERE email=$1', [email]);
  if (u && u.email_verified && u.phone_verified) throw E(409, 'البريد مسجل مسبقاً');
  if (u && u.role !== 'user') throw E(409, 'البريد مسجل مسبقاً');
  if (u && u.currency && u.currency !== currency) {
    const prior = await q1('SELECT balance FROM wallets WHERE user_id=$1 AND currency=$2', [u.id, u.currency]);
    const activity = await q1('SELECT 1 FROM ledger WHERE user_id=$1 LIMIT 1', [u.id]);
    if ((prior && +prior.balance > 0) || activity) throw E(409, 'لا يمكن تغيير دولة الحساب بعد وجود رصيد أو حركات مالية');
  }
  try {
    u = u ? await q1('UPDATE users SET phone=$2,country=$3,currency=$4,pass_hash=$5,wa_consent=true,email_verified=false,phone_verified=false WHERE id=$1 RETURNING *', [u.id, phone, country, currency, hash])
      : await q1('INSERT INTO users(email,phone,country,currency,pass_hash,wa_consent) VALUES($1,$2,$3,$4,$5,true) RETURNING *', [email, phone, country, currency, hash]);
    await q('INSERT INTO wallets(user_id,currency,balance) VALUES($1,$2,0) ON CONFLICT(user_id,currency) DO NOTHING', [u.id, currency]);
  } catch (e) { if (e.code === '23505') throw E(409, 'رقم الجوال مسجل مسبقاً'); throw e; }
  const errors = {};
  for (const [ch, target] of [['email', u.email], ['phone', u.phone]]) {
    try { await sendOtp(u, ch, 'register', target); } catch (e) { errors[ch] = e.message; }
  }
  res.json({ ok: true, errors });
}));
api.post('/auth/verify', authLimit, wrap(async (req, res) => {
  const u = await q1('SELECT * FROM users WHERE email=$1', [emailOf(req.body.email)]), ch = req.body.channel;
  if (!u || !['email', 'phone'].includes(ch)) throw E(400, 'الرمز غير صحيح');
  await checkOtp(u.id, ch, 'register', req.body.code);
  res.json(await q1(`UPDATE users SET ${ch}_verified=true WHERE id=$1 RETURNING email_verified,phone_verified`, [u.id]));
}));
api.post('/auth/resend', authLimit, wrap(async (req, res) => {
  const u = await q1('SELECT * FROM users WHERE email=$1', [emailOf(req.body.email)]), ch = req.body.channel;
  if (u && ['email', 'phone'].includes(ch) && !u[ch + '_verified']) await sendOtp(u, ch, 'register', ch === 'email' ? u.email : u.phone);
  res.json({ ok: true });
}));
api.post('/auth/login', authLimit, wrap(async (req, res) => {
  const u = await q1('SELECT * FROM users WHERE email=$1', [emailOf(req.body.email)]);
  if (u && u.locked_until && new Date(u.locked_until) > new Date()) throw E(429, 'الحساب مقفل مؤقتاً بسبب محاولات خاطئة، حاول بعد 15 دقيقة');
  const ok = u && await bcrypt.compare(String(req.body.password || ''), u.pass_hash);
  if (!ok) {
    if (u) {
      await q("UPDATE users SET failed_logins=CASE WHEN failed_logins+1>=5 THEN 0 ELSE failed_logins+1 END,locked_until=CASE WHEN failed_logins+1>=5 THEN now()+interval '15 minutes' ELSE locked_until END WHERE id=$1", [u.id]);
      await log(null, 'login_failed', u.email);
    }
    throw E(401, 'البريد أو كلمة المرور غير صحيحة');
  }
  if (u.blocked) throw E(403, 'الحساب محظور');
  if (!u.email_verified || !u.phone_verified)
    return res.status(403).json({ error: 'يجب توثيق البريد والجوال أولاً', code: 'unverified', email_verified: u.email_verified, phone_verified: u.phone_verified });
  await q('UPDATE users SET failed_logins=0,locked_until=NULL WHERE id=$1', [u.id]);
  res.json({ token: await newSession(u), user: await pub(u) });
}));
api.post('/auth/logout', auth, wrap(async (req, res) => { await q('UPDATE sessions SET revoked=true WHERE jti=$1', [req.jti]); res.json({ ok: true }); }));
api.post('/auth/forgot', authLimit, wrap(async (req, res) => {
  const u = await q1('SELECT * FROM users WHERE email=$1', [emailOf(req.body.email)]);
  if (u && u.email_verified && !u.blocked) await sendOtp(u, 'email', 'reset', u.email);
  res.json({ ok: true });
}));
api.post('/auth/reset', authLimit, wrap(async (req, res) => {
  const pw = String(req.body.password || '');
  if (pw.length < 8) throw E(400, 'كلمة المرور 8 أحرف على الأقل');
  const u = await q1('SELECT * FROM users WHERE email=$1', [emailOf(req.body.email)]);
  if (!u) throw E(400, 'الرمز غير صحيح');
  await checkOtp(u.id, 'email', 'reset', req.body.code);
  await q('UPDATE users SET pass_hash=$2,failed_logins=0,locked_until=NULL WHERE id=$1', [u.id, await bcrypt.hash(pw, 11)]);
  await q('UPDATE sessions SET revoked=true WHERE user_id=$1', [u.id]);
  await log(null, 'password_reset', u.email);
  res.json({ ok: true });
}));

// ----- profile -----
api.get('/me', auth, wrap(async (req, res) => res.json(await pub(req.user))));
api.get('/config', auth, wrap(async (req, res) => res.json({ currency: req.user.currency, country: req.user.country, supported: ['SA','YE'] })));
api.post('/me/change', auth, authLimit, wrap(async (req, res) => {
  const u = req.user, kind = req.body.kind;
  if (!['email', 'phone'].includes(kind)) throw E(400, 'نوع غير صحيح');
  if (!await bcrypt.compare(String(req.body.password || ''), u.pass_hash)) throw E(403, 'كلمة المرور غير صحيحة');
  const v = kind === 'email' ? emailOf(req.body.value) : String(req.body.value || '').replace(/\D/g, '');
  if (!(kind === 'email' ? EMAIL_RE : PHONE_RE).test(v)) throw E(400, 'القيمة غير صالحة');
  if (await q1(`SELECT id FROM users WHERE ${kind}=$1 AND id<>$2`, [v, u.id])) throw E(409, 'القيمة مستخدمة مسبقاً');
  await q(`UPDATE users SET pending_${kind}=$2 WHERE id=$1`, [u.id, v]);
  await sendOtp(u, kind, 'change_' + kind, v);
  res.json({ ok: true });
}));
api.post('/me/change/verify', auth, authLimit, wrap(async (req, res) => {
  const u = req.user, kind = req.body.kind;
  if (!['email', 'phone'].includes(kind)) throw E(400, 'نوع غير صحيح');
  const v = u['pending_' + kind];
  if (!v) throw E(400, 'لا يوجد طلب تغيير');
  await checkOtp(u.id, kind, 'change_' + kind, req.body.code);
  try { await q(`UPDATE users SET ${kind}=$2,pending_${kind}=NULL,${kind}_verified=true WHERE id=$1`, [u.id, v]); }
  catch (e) { if (e.code === '23505') throw E(409, 'القيمة مستخدمة مسبقاً'); throw e; }
  await q('UPDATE sessions SET revoked=true WHERE user_id=$1 AND jti<>$2', [u.id, req.jti]);
  await log(u.id, 'change_' + kind, v);
  res.json({ ok: true });
}));

// ----- catalog / orders -----
api.get('/games', auth, wrap(async (req, res) => res.json(await q("SELECT id,name,image_url,COALESCE(NULLIF(category,''),'عام') category,description FROM games WHERE active ORDER BY sort,id"))));
api.get('/games/:id/products', auth, wrap(async (req, res) => res.json(await q(
  'SELECT p.id,p.name,cp.price,$3::text currency FROM products p JOIN country_prices cp ON cp.product_id=p.id AND cp.country=$2 WHERE p.game_id=$1 AND p.active ORDER BY cp.price',
  [parseInt(req.params.id) || 0, req.user.country, req.user.currency]))));
api.post('/orders', auth, wrap(async (req, res) => {
  const pid = parseInt(req.body.product_id), player = String(req.body.player_id || '').trim(), key = String(req.body.idem_key || '').slice(0, 100);
  if (!pid || player.length < 3 || player.length > 64 || !key) throw E(400, 'بيانات الطلب غير مكتملة');
  const out = await tx(async c => {
    await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.user.id]);
    const dup = (await c.query('SELECT * FROM orders WHERE user_id=$1 AND idem_key=$2', [req.user.id, key])).rows[0];
    if (dup) return { order: dup, dup: true };
    const p = (await c.query('SELECT p.*,cp.price FROM products p JOIN games g ON g.id=p.game_id AND g.active JOIN country_prices cp ON cp.product_id=p.id AND cp.country=$2 WHERE p.id=$1 AND p.active', [pid, req.user.country])).rows[0];
    if (!p) throw E(404, 'المنتج غير متاح');
    const fee = +(p.price * p.fee_percent / 100).toFixed(2);
    const o = (await c.query('INSERT INTO orders(ref,user_id,product_id,player_id,price,cost,fee,idem_key,supplier_id,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
      [mkref('O'), req.user.id, pid, player, p.price, p.cost_price, fee, key, p.supplier_id, req.user.currency])).rows[0];
    await ledger(c, { uid: req.user.id, type: 'purchase', amount: -p.price, order_id: o.id, note: `${p.name} - ${player}`, idem: `order:${o.id}:purchase` });
    return { order: o };
  });
  if (!out.dup && out.order.supplier_id) dispatch(out.order.id).catch(e => console.error(e.message));
  res.json({ ref: out.order.ref, status: out.order.status });
}));
api.get('/orders', auth, wrap(async (req, res) => res.json(await q(
  'SELECT o.ref,o.status,o.price,o.currency,o.player_id,o.note,o.created_at,p.name product,g.name game FROM orders o JOIN products p ON p.id=o.product_id JOIN games g ON g.id=p.game_id WHERE o.user_id=$1 ORDER BY o.id DESC LIMIT 100', [req.user.id]))));

// ----- wallet / deposits -----
api.get('/wallet', auth, wrap(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 300);
  const u = await q1('SELECT balance FROM wallets WHERE user_id=$1 AND currency=$2', [req.user.id, req.user.currency]);
  res.json({ balance: u ? u.balance : '0.00', currency: req.user.currency, country: req.user.country, items: await q('SELECT ref,type,amount,balance_after,currency,note,created_at FROM ledger WHERE user_id=$1 ORDER BY id DESC LIMIT $2', [req.user.id, limit]) });
}));
api.get('/payment-methods', auth, wrap(async (req, res) => res.json(await q('SELECT id,name,details,currency,country FROM payment_methods WHERE active AND country=$1 AND currency=$2 ORDER BY id', [req.user.country, req.user.currency]))));
api.post('/deposits', auth, wrap(async (req, res) => {
  const mid = parseInt(req.body.method_id), amt = Math.round(+req.body.amount * 100) / 100, ref = String(req.body.reference_no || '').trim().slice(0, 100);
  if (!mid || !(amt > 0) || amt > 1e7 || ref.length < 3) throw E(400, 'بيانات الإيداع غير مكتملة');
  const m = await q1('SELECT * FROM payment_methods WHERE id=$1 AND active AND country=$2 AND currency=$3', [mid, req.user.country, req.user.currency]);
  if (!m) throw E(404, 'وسيلة الدفع غير متاحة لهذا البلد أو العملة');
  try {
    res.json(await q1('INSERT INTO deposits(ref,user_id,method_id,amount,fee,reference_no,currency) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ref,status',
      [mkref('D'), req.user.id, mid, amt, +(amt * m.fee_percent / 100).toFixed(2), ref, req.user.currency]));
  } catch (e) { if (e.code === '23505') throw E(409, 'رقم العملية مستخدم سابقاً'); throw e; }
}));
api.get('/deposits', auth, wrap(async (req, res) => res.json(await q(
  'SELECT d.ref,d.amount,d.currency,d.status,d.created_at,m.name method FROM deposits d JOIN payment_methods m ON m.id=d.method_id WHERE d.user_id=$1 ORDER BY d.id DESC LIMIT 100', [req.user.id]))));

// ----- support / notifications -----
api.get('/tickets', auth, wrap(async (req, res) => res.json(await q('SELECT subject,message,reply,status,created_at FROM tickets WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [req.user.id]))));
api.post('/tickets', auth, wrap(async (req, res) => {
  const s = String(req.body.subject || '').trim().slice(0, 150), m = String(req.body.message || '').trim().slice(0, 2000);
  if (s.length < 3 || m.length < 5) throw E(400, 'أكمل الموضوع والتفاصيل');
  await q('INSERT INTO tickets(user_id,subject,message) VALUES($1,$2,$3)', [req.user.id, s, m]);
  res.json({ ok: true });
}));
api.get('/notifications', auth, wrap(async (req, res) => res.json(await q('SELECT title,body,created_at FROM notifications WHERE user_id=$1 OR user_id IS NULL ORDER BY id DESC LIMIT 100', [req.user.id]))));

// ================= admin =================
const adm = express.Router();
api.use('/admin', adm);

adm.get('/stats', P('reports'), wrap(async (req, res) => {
  const s = await q1(`SELECT (SELECT count(*) FROM users WHERE role='user')::int users,
    (SELECT count(*) FROM orders WHERE status='completed')::int ok, (SELECT count(*) FROM orders WHERE status='failed')::int failed,
    (SELECT count(*) FROM orders WHERE status IN('pending','processing'))::int pending,
    (SELECT count(*) FROM deposits WHERE status='pending')::int pending_deposits,
    (SELECT count(*) FROM users WHERE currency='SAR')::int sar_users,
    (SELECT count(*) FROM users WHERE currency='YER')::int yer_users`);
  s.sales_by_currency = await q("SELECT currency,sum(price) sales,sum(price-cost-fee) order_profit FROM orders WHERE status='completed' GROUP BY currency ORDER BY currency");
  s.deposit_fees_by_currency = await q("SELECT currency,sum(fee) deposit_fees FROM deposits WHERE status='approved' GROUP BY currency ORDER BY currency");
  s.liabilities_by_currency = await q('SELECT currency,sum(balance) liabilities FROM wallets GROUP BY currency ORDER BY currency');
  res.json(s);
}));
adm.get('/report', P('reports'), wrap(async (req, res) => {
  const g = req.query.group === 'month' ? 'month' : 'day';
  res.json(await q(`SELECT date_trunc('${g}',created_at)::date d,currency,count(*)::int orders,sum(price) sales,sum(cost) cost,sum(fee) fees,sum(price-cost-fee) profit
    FROM orders WHERE status='completed' AND created_at>now()-interval '${g === 'month' ? '12 months' : '60 days'}' GROUP BY 1,currency ORDER BY 1 DESC,currency`));
}));

adm.get('/users', P('users'), wrap(async (req, res) => res.json(await q(
  `SELECT u.id,u.email,u.phone,u.country,u.currency,u.role,u.perms,COALESCE(w.balance,0) balance,u.blocked,u.email_verified,u.phone_verified,u.created_at FROM users u LEFT JOIN wallets w ON w.user_id=u.id AND w.currency=u.currency
   WHERE ($1='' OR u.email ILIKE '%'||$1||'%' OR u.phone LIKE '%'||$1||'%') ORDER BY u.id DESC LIMIT 200`, [String(req.query.s || '')]))));
adm.patch('/users/:id', P('users'), wrap(async (req, res) => {
  const id = parseInt(req.params.id), b = req.body;
  if ((b.role !== undefined || b.perms !== undefined) && req.user.role !== 'admin') throw E(403, 'للمدير فقط');
  if (b.role !== undefined && !['user', 'staff', 'admin'].includes(b.role)) throw E(400, 'دور غير صحيح');
  if (id === req.user.id && (b.blocked || (b.role && b.role !== 'admin'))) throw E(400, 'لا يمكنك تعديل حسابك');
  const perms = Array.isArray(b.perms) ? b.perms.filter(x => PERMS.includes(x)) : null;
  const u = await q1('UPDATE users SET blocked=COALESCE($2,blocked),role=COALESCE($3,role),perms=COALESCE($4,perms) WHERE id=$1 RETURNING id,email,role,blocked',
    [id, b.blocked ?? null, b.role ?? null, perms]);
  if (!u) throw E(404, 'غير موجود');
  if (b.blocked) await q('UPDATE sessions SET revoked=true WHERE user_id=$1', [id]);
  await log(req.user.id, 'user_update', JSON.stringify({ id, ...b }));
  res.json(u);
}));
adm.post('/users/:id/balance', P('users'), wrap(async (req, res) => {
  const id = parseInt(req.params.id), a = Math.round(+req.body.amount * 100) / 100, note = String(req.body.note || '').trim();
  if (!a || note.length < 3) throw E(400, 'المبلغ والسبب مطلوبان');
  await tx(async c => {
    if (!(await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [id])).rowCount) throw E(404, 'غير موجود');
    await ledger(c, { uid: id, type: 'adjust', amount: a, note });
  });
  await log(req.user.id, 'balance_adjust', `${id}:${a}:${note}`);
  res.json({ ok: true });
}));

adm.get('/orders', P('orders'), wrap(async (req, res) => res.json(await q(
  `SELECT o.id,o.ref,o.status,o.price,o.currency,o.cost,o.fee,o.player_id,o.note,o.created_at,u.email,p.name product,g.name game,s.name supplier
   FROM orders o JOIN users u ON u.id=o.user_id JOIN products p ON p.id=o.product_id JOIN games g ON g.id=p.game_id LEFT JOIN suppliers s ON s.id=o.supplier_id
   WHERE ($1='' OR o.status=$1) ORDER BY o.id DESC LIMIT 200`, [String(req.query.status || '')]))));
adm.post('/orders/:id/:act', P('orders'), wrap(async (req, res) => {
  const id = parseInt(req.params.id), act = req.params.act, note = String(req.body.note || '').slice(0, 300);
  let r;
  if (act === 'complete') r = await completeOrder(id, note || 'تنفيذ يدوي');
  else if (act === 'fail') r = await failOrder(id, note || 'رُفض من الإدارة');
  else if (act === 'dispatch') r = await dispatch(id);
  else throw E(400, 'إجراء غير معروف');
  if (!r) throw E(409, 'حالة الطلب لا تسمح بهذا الإجراء');
  await log(req.user.id, 'order_' + act, `${id} ${note}`);
  res.json({ ok: true });
}));

adm.get('/deposits', P('deposits'), wrap(async (req, res) => res.json(await q(
  `SELECT d.id,d.ref,d.amount,d.currency,d.fee,d.reference_no,d.status,d.created_at,u.email,m.name method FROM deposits d
   JOIN users u ON u.id=d.user_id JOIN payment_methods m ON m.id=d.method_id WHERE ($1='' OR d.status=$1) ORDER BY d.id DESC LIMIT 200`, [String(req.query.status || '')]))));
adm.post('/deposits/:id/:act', P('deposits'), wrap(async (req, res) => {
  const id = parseInt(req.params.id), act = req.params.act;
  if (!['approve', 'reject'].includes(act)) throw E(400, 'إجراء غير معروف');
  const d = await tx(async c => {
    const d = (await c.query("UPDATE deposits SET status=$2,admin_id=$3 WHERE id=$1 AND status='pending' RETURNING *", [id, act === 'approve' ? 'approved' : 'rejected', req.user.id])).rows[0];
    if (!d) return null;
    if (act === 'approve') await ledger(c, { uid: d.user_id, type: 'deposit', amount: d.amount, deposit_id: d.id, note: 'إيداع ' + d.ref, idem: `deposit:${d.id}` });
    await c.query('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)', [d.user_id, act === 'approve' ? 'تم قبول الإيداع' : 'تم رفض الإيداع', `${d.ref} - ${d.amount}`]);
    return d;
  });
  if (!d) throw E(409, 'تمت معالجة هذا الإيداع مسبقاً');
  await log(req.user.id, 'deposit_' + act, `${id} ${d.amount}`);
  res.json({ ok: true });
}));

// generic CRUD
const TBL = {
  games: ['name', 'image_url', 'category', 'description', 'sort', 'active'],
  products: ['game_id', 'name', 'cost_price', 'sell_price', 'fee_percent', 'supplier_id', 'supplier_sku', 'active'],
  suppliers: ['name', 'base_url', 'api_key_enc', 'active'],
  payment_methods: ['name', 'details', 'fee_percent', 'country', 'currency', 'active'],
};
for (const [t, f] of Object.entries(TBL)) {
  const perm = { suppliers: 'suppliers', payment_methods: 'deposits' }[t] || 'catalog';
  const cols = f.filter(k => k !== 'api_key_enc').join(',');
  const prep = b => { b = { ...b }; if (t === 'suppliers' && b.api_key) b.api_key_enc = enc(String(b.api_key)); return b; };
  adm.get('/' + t, P(perm), wrap(async (req, res) => res.json(await q(`SELECT id,${cols} FROM ${t} ORDER BY id`))));
  adm.post('/' + t, P(perm), wrap(async (req, res) => {
    const b = prep(req.body), k = f.filter(x => b[x] !== undefined);
    if (!k.length) throw E(400, 'لا توجد بيانات');
    const r = await q1(`INSERT INTO ${t}(${k.join(',')}) VALUES(${k.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, k.map(x => b[x]));
    await log(req.user.id, t + '_create', JSON.stringify({ id: r.id, name: b.name }));
    res.json(r);
  }));
  adm.put('/' + t + '/:id', P(perm), wrap(async (req, res) => {
    const b = prep(req.body), k = f.filter(x => b[x] !== undefined);
    if (!k.length) throw E(400, 'لا توجد بيانات');
    const r = await q1(`UPDATE ${t} SET ${k.map((x, i) => `${x}=$${i + 1}`).join(',')} WHERE id=$${k.length + 1} RETURNING id`, [...k.map(x => b[x]), parseInt(req.params.id)]);
    if (!r) throw E(404, 'غير موجود');
    await log(req.user.id, t + '_update', JSON.stringify({ id: r.id, name: b.name }));
    res.json(r);
  }));
  adm.delete('/' + t + '/:id', P(perm), wrap(async (req, res) => {
    const id = parseInt(req.params.id);
    try { await q(`DELETE FROM ${t} WHERE id=$1`, [id]); await log(req.user.id, t + '_delete', id); res.json({ ok: true }); }
    catch (e) {
      if (e.code !== '23503') throw e;
      await q(`UPDATE ${t} SET active=false WHERE id=$1`, [id]);
      await log(req.user.id, t + '_deactivate', id);
      res.json({ ok: true, deactivated: true });
    }
  }));
}
adm.get('/products/:id/country-prices', P('catalog'), wrap(async (req, res) => res.json(await q('SELECT country,price FROM country_prices WHERE product_id=$1 ORDER BY country', [parseInt(req.params.id) || 0]))));
adm.put('/products/:id/country-prices', P('catalog'), wrap(async (req, res) => {
  const id = parseInt(req.params.id), rows = (Array.isArray(req.body.rows) ? req.body.rows : []).filter(r => ['SA','YE'].includes(String(r.country)) && Number.isFinite(+r.price) && +r.price > 0);
  await tx(async c => {
    await c.query('DELETE FROM country_prices WHERE product_id=$1', [id]);
    for (const r of rows) await c.query('INSERT INTO country_prices(product_id,country,price) VALUES($1,$2,$3) ON CONFLICT(product_id,country) DO UPDATE SET price=EXCLUDED.price', [id, (['SA','YE'].includes(String(r.country)) ? String(r.country) : ''), +r.price]);
  });
  await log(req.user.id, 'country_prices', `${id}: ${JSON.stringify(rows)}`);
  res.json({ ok: true });
}));

adm.get('/tickets', P('support'), wrap(async (req, res) => res.json(await q('SELECT t.id,t.subject,t.message,t.reply,t.status,t.created_at,u.email FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 100'))));
adm.post('/tickets/:id/reply', P('support'), wrap(async (req, res) => {
  const reply = String(req.body.reply || '').trim().slice(0, 2000);
  if (!reply) throw E(400, 'اكتب الرد');
  const t = await q1("UPDATE tickets SET reply=$2,status='closed' WHERE id=$1 RETURNING user_id,subject", [parseInt(req.params.id), reply]);
  if (!t) throw E(404, 'غير موجود');
  await notify(t.user_id, 'رد الدعم الفني', t.subject);
  await log(req.user.id, 'ticket_reply', req.params.id);
  res.json({ ok: true });
}));
adm.post('/notify', P('support'), wrap(async (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 100), body = String(req.body.body || '').trim().slice(0, 500);
  if (!title || !body) throw E(400, 'العنوان والنص مطلوبان');
  await q('INSERT INTO notifications(user_id,title,body) VALUES($1,$2,$3)', [parseInt(req.body.user_id) || null, title, body]);
  await log(req.user.id, 'notify', title);
  res.json({ ok: true });
}));

adm.get('/settings', P('settings'), wrap(async (req, res) => {
  const c = await cfg(), o = {};
  for (const k of ALLOWED) o[k] = SECRETS.includes(k) ? (c[k] ? '********' : '') : (c[k] ?? '');
  res.json(o);
}));
adm.put('/settings', P('settings'), wrap(async (req, res) => {
  for (const k of ALLOWED) {
    let v = req.body[k];
    if (v === undefined || v === null) continue;
    v = String(v).trim();
    if (SECRETS.includes(k)) { if (!v || v === '********') continue; v = enc(v); }
    await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value', [k, v]);
  }
  await log(req.user.id, 'settings_update', Object.keys(req.body).join(','));
  res.json({ ok: true });
}));
adm.get('/message-log', P('settings'), wrap(async (req, res) => res.json(await q('SELECT id,user_id,channel,target,status,error,created_at FROM message_log ORDER BY id DESC LIMIT 200'))));
adm.get('/audit', P('settings'), wrap(async (req, res) => res.json(await q('SELECT a.id,a.action,a.detail,a.created_at,u.email admin FROM audit a LEFT JOIN users u ON u.id=a.admin_id ORDER BY a.id DESC LIMIT 200'))));

// ---------- start ----------
(async () => {
  await pool.query(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8'));
  const { ADMIN_EMAIL: e, ADMIN_PASSWORD: p, ADMIN_PHONE: ph } = process.env;
  if (e && p && ph && !await q1("SELECT 1 x FROM users WHERE role='admin' LIMIT 1")) {
    const admin = await q1("INSERT INTO users(email,phone,country,currency,pass_hash,email_verified,phone_verified,wa_consent,role) VALUES($1,$2,'SA','SAR',$3,true,true,true,'admin') RETURNING id",
      [e.toLowerCase(), ph.replace(/\D/g, ''), await bcrypt.hash(p, 11)]);
    await q("INSERT INTO wallets(user_id,currency,balance) VALUES($1,'SAR',0) ON CONFLICT DO NOTHING", [admin.id]);
  }
  app.listen(+process.env.PORT || 3000, () => console.log('API up'));
})().catch(e => { console.error(e); process.exit(1); });

// كلمات السر على السيرفر (supabase/security.sql)
// • الدخول بيتراجع على السيرفر، ولو صح الجهاز بياخد جلسة "الموظفين" — هي بس اللي تقدر تقرا/تكتب البيانات.
// • الجهاز بيحتفظ بـ hash (PBKDF2) لكلمة السر اللي دخلت عليه — عشان يقدر يفتح لو النت قطع.
// • قبل ما كلمات السر تتنقل للسيرفر (أول مرة): الطريقة القديمة، وأول دخول أدمن بينقلها.
import { getSupabase, getSettings, resolveLogin, saveSettings, markStaffSession } from './db';
import { needSecondFactor, verifyCode } from './twofa';

const CACHE_KEY = 'saqqa_cred_cache'; // [{ id, role, name, salt, hash }]
const MODE_KEY = 'saqqa_creds_ok'; // '1' = كلمات السر على السيرفر
const CLEAN_KEY = 'saqqa_clean_codes'; // الأكواد القديمة لسه في إعدادات السحابة
const REP_KEY = 'saqqa_rep_auth'; // { token, name, role }
const REP_CACHE = 'saqqa_rep_cache'; // [{ salt, hash, name, role }]

export function serverMode() {
  try { return localStorage.getItem(MODE_KEY) === '1'; } catch { return false; }
}

// ---------- طلب للسيرفر ----------
// بيرجع data، أو null لو الدالة مش موجودة، أو بيرمي 'offline' لو مفيش وصول
async function rpc(name, args) {
  const client = getSupabase();
  if (!client) throw new Error('offline');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline');
  const q = client.rpc(name, args);
  if (typeof q.retry === 'function') q.retry(false);
  let res;
  try {
    res = await Promise.race([q, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 12000))]);
  } catch {
    throw new Error('offline');
  }
  if (res.error) {
    if (res.error.code === 'PGRST202' || /Could not find the function/i.test(res.error.message || '')) return null;
    if (!res.error.code) throw new Error('offline'); // مشكلة شبكة
    throw new Error(res.error.message || 'rpc');
  }
  return res.data;
}

// ---------- hash محلي ----------
const enc = new TextEncoder();
function hex(buf) { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
async function pbkdf2(pass, saltHex) {
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, key, 256));
}
async function makeHash(pass) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await pbkdf2(pass, salt) };
}
function readJSON(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } }
function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

async function cacheCred(pass, c) {
  const list = readJSON(CACHE_KEY, []).filter((x) => x.id !== c.id);
  list.push({ id: c.id, role: c.role, name: c.name, ...(await makeHash(pass)) });
  writeJSON(CACHE_KEY, list);
}
async function cachedMatch(pass, roles) {
  for (const c of readJSON(CACHE_KEY, [])) {
    if (roles && !roles.includes(c.role)) continue;
    try { if ((await pbkdf2(pass, c.salt)) === c.hash) return c; } catch {}
  }
  return null;
}
// السيرفر قال الكلمة غلط — لو كانت محفوظة على الجهاز (اتغيرت/اتمسحت) نشيلها
async function forgetCached(pass) {
  const list = readJSON(CACHE_KEY, []);
  const keep = [];
  for (const c of list) {
    let hit = false;
    try { hit = (await pbkdf2(pass, c.salt)) === c.hash; } catch {}
    if (!hit) keep.push(c);
  }
  if (keep.length !== list.length) writeJSON(CACHE_KEY, keep);
}

// ---------- كاش التحقق بخطوتين (نفس مفتاح lib/twofa.js) ----------
function rememberTotp(r) {
  const cache = readJSON('saqqa_2fa_cache', {}) || {};
  if (!r.twofa) { writeJSON('saqqa_2fa_cache', { enabled: false, secrets: {}, at: new Date().toISOString() }); return; }
  const secrets = { ...(cache.secrets || {}) };
  if (r.totp && r.totp_role) secrets[r.totp_role] = r.totp;
  writeJSON('saqqa_2fa_cache', { enabled: true, secrets, at: new Date().toISOString() });
}

// ---------- جلسة الموظفين ----------
async function signInStaff(email, pw) {
  const client = getSupabase();
  if (!client || !email || !pw) return false;
  try {
    const { data } = await client.auth.getSession();
    if (data?.session?.user?.email === email) { markStaffSession(true); return true; }
    const { error } = await Promise.race([
      client.auth.signInWithPassword({ email, password: pw }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000)),
    ]);
    markStaffSession(!error);
    return !error;
  } catch {
    return false;
  }
}

// كلمات السر الحساسة بتتشال من الجهاز بعد ما تتنقل للسيرفر (ومن الإعدادات المتزامنة)
function stripLocalSecrets() {
  // من التخزين الخام: getSettings() بتخبّي الأكواد أول ما الجهاز يبقى server mode، فمش هنعرف إن نسخة السحابة لسه فيها
  const raw = readJSON('saqqa_settings', null);
  if (!raw) return;
  if ((raw.cashiers || []).some((c) => c.pin) || (raw.repUsers || []).some((r) => r.code)) localStorage.setItem(CLEAN_KEY, '1');
  for (const k of ['adminPassword', 'accountantPassword', 'pin', 'inquiryPassword']) delete raw[k];
  raw.cashiers = (raw.cashiers || []).map(({ pin, ...c }) => c);
  raw.repUsers = (raw.repUsers || []).map(({ code, ...r }) => r);
  writeJSON('saqqa_settings', raw);
}
// نسخة السحابة بتتنضف بعد ما جلسة الأدمن تفتح (قبلها الرفع بيترفض لو البيانات مقفولة)
function cleanCloudSettings() {
  if (localStorage.getItem(CLEAN_KEY) !== '1') return;
  localStorage.removeItem(CLEAN_KEY);
  saveSettings({});
}

function setServerMode() {
  try {
    if (localStorage.getItem(MODE_KEY) !== '1') {
      localStorage.setItem(MODE_KEY, '1');
      stripLocalSecrets();
    }
  } catch {}
}

// القايمة اللي بتتنقل للسيرفر أول مرة — من إعدادات جهاز الأدمن
function bootstrapList() {
  const s = getSettings();
  const list = [
    { id: 'admin', role: 'admin', name: 'الأدمن', password: s.adminPassword },
    { id: 'accountant', role: 'accountant', name: 'المحاسب', password: s.accountantPassword },
    { id: 'cashier', role: 'cashier', name: 'كاشير', password: s.pin },
    { id: 'inquiry', role: 'inquiry', name: '', password: s.inquiryPassword || '261179' },
  ];
  for (const c of s.cashiers || []) if (c.id && c.name && c.pin) list.push({ id: 'cashier:' + c.id, role: 'cashier', name: c.name, password: c.pin });
  for (const r of s.repUsers || []) if (r.name && r.code) list.push({ id: 'rep:' + (r.id || r.name), role: 'rep', name: r.name, password: r.code });
  return list.filter((x) => String(x.password || '').trim());
}

const LOGIN_ERRORS = {
  wrong: 'كلمة السر غير صحيحة',
  code: 'الكود غلط — اتأكد إن ساعة الموبايل مظبوطة وجرّب الكود الجديد',
  weak_admin: 'لازم تغيّر كلمة سر الأدمن الافتراضية الأول (من لوحة الأدمن) قبل ما ننقل كلمات السر للسيرفر',
};
function errText(r) {
  if (r.error === 'locked') return `محاولات غلط كتير — استنى ${Math.ceil((r.wait || 900) / 60)} دقيقة وجرّب تاني`;
  return LOGIN_ERRORS[r.error] || 'حصل خطأ — جرّب تاني';
}

// ---------- الدخول ----------
// بيرجع: { ok, user } | { need_code, offline } | { error }
export async function login(password, code) {
  const pass = String(password || '').trim();
  if (!pass) return { error: 'اكتب كلمة السر' };
  let r;
  try {
    r = await rpc('saqqa_login', { p_password: pass, p_code: code || null });
  } catch {
    return offlineLogin(pass, code);
  }
  // السيرفر لسه من غير security.sql (أو رد مش مفهوم) — الطريقة القديمة
  if (!r || typeof r !== 'object' || Array.isArray(r) || !('ok' in r)) return legacyLogin(pass, code);
  if (r.bootstrap) {
    const u = resolveLogin(pass);
    if (!u) return { error: LOGIN_ERRORS.wrong };
    if (u.role !== 'admin') return legacyLogin(pass, code);
    // أول دخول أدمن: ننقل كلمات السر للسيرفر وندخل بيها
    let b;
    try { b = await rpc('saqqa_creds_bootstrap', { p_list: bootstrapList(), p_code: code || null }); }
    catch { return legacyLogin(pass, code); }
    if (b && b.need_code) return { need_code: true, error: code ? errText(b) : '' };
    // كلمة سر الأدمن لسه الافتراضية: يدخل زي الأول، والنقل بيحصل بعد ما يغيّرها
    if (b && b.error === 'weak_admin') return legacyLogin(pass, code);
    if (b && !b.ok && b.error !== 'exists') return { error: errText(b) };
    return login(pass, code);
  }
  setServerMode();
  if (r.need_code) return { need_code: true, error: code ? errText(r) : '' };
  if (!r.ok) {
    if (r.error === 'wrong') forgetCached(pass);
    return { error: errText(r) };
  }
  rememberTotp(r);
  const user = { role: r.role, name: r.name };
  await cacheCred(pass, { id: r.cred, role: r.role, name: r.name });
  const signed = await signInStaff(r.email, r.pw);
  if (signed && r.role === 'admin') cleanCloudSettings();
  return { ok: true, user, synced: signed };
}

// قبل نقل كلمات السر (أو السيرفر لسه قديم): الطريقة القديمة + التحقق بخطوتين من الكاش/السيرفر القديم
async function legacyLogin(pass, code) {
  const u = resolveLogin(pass);
  if (!u) return { error: LOGIN_ERRORS.wrong };
  const st = await needSecondFactor(); // بيعرف لوحده لو مفيش نت (ويمنع جهاز جديد خالص)
  if (st.block) return { error: st.block };
  if (!st.need) return { ok: true, user: u };
  if (!code) return { need_code: true, offline: st.offline };
  const v = await verifyCode(u.role, code, st.offline);
  return v.ok ? { ok: true, user: u } : { need_code: true, offline: st.offline, error: v.error };
}

async function offlineLogin(pass, code) {
  const c = await cachedMatch(pass, ['admin', 'accountant', 'cashier']);
  if (!c) {
    if (!serverMode()) return legacyLogin(pass, code);
    return { error: 'مفيش نت، وكلمة السر دي مادخلتش على الجهاز ده قبل كده — شغّل النت وجرّب تاني' };
  }
  const cache = readJSON('saqqa_2fa_cache', {}) || {};
  if (cache.enabled) {
    if (!code) return { need_code: true, offline: true };
    const v = await verifyCode(c.role, code, true);
    if (!v.ok) return { need_code: true, offline: true, error: v.error };
  }
  return { ok: true, user: { role: c.role, name: c.name }, offline: true };
}

// ---------- تأكيد كلمة سر (موافقة الأدمن / فتح القفل) ----------
// roles: الأدوار المقبولة. بيرجع { ok, role, name } — السيرفر الأول، ولو مفيش نت الجهاز
export async function checkPassword(password, roles) {
  const pass = String(password || '').trim();
  if (!pass) return { ok: false };
  if (serverMode()) {
    try {
      const r = await rpc('saqqa_check_password', { p_password: pass, p_roles: roles });
      if (r && r.ok) { await cacheCred(pass, { id: r.cred, role: r.role, name: r.name }); return { ok: true, role: r.role, name: r.name }; }
      if (r && r.error === 'wrong') { forgetCached(pass); return { ok: false }; }
      if (r && r.error === 'locked') return { ok: false, error: errText(r) };
      // مفيش جلسة على الجهاز — نتحقق من الجهاز
    } catch {}
    const c = await cachedMatch(pass, roles);
    return c ? { ok: true, role: c.role, name: c.name } : { ok: false };
  }
  const s = getSettings();
  const map = { admin: s.adminPassword, accountant: s.accountantPassword, cashier: s.pin };
  for (const role of roles) {
    if (map[role] && pass === map[role]) return { ok: true, role };
    if (role === 'cashier') {
      const c = (s.cashiers || []).find((x) => x.pin && x.pin === pass);
      if (c) return { ok: true, role, name: c.name };
    }
  }
  const c = await cachedMatch(pass, roles);
  return c ? { ok: true, role: c.role, name: c.name } : { ok: false };
}

// موافقة الأدمن من على جهاز الكاشير (تجاوز حد الائتمان / خصم أكبر من المسموح / مسح أصناف)
export async function verifyAdminPassword(pass) {
  return (await checkPassword(pass, ['admin'])).ok;
}

// ---------- إدارة كلمات السر (لوحة الأدمن) ----------
const SET_ERRORS = {
  admin: 'كلمة سر الأدمن الحالية غلط',
  auth: 'الجهاز ده مش متصل بجلسة الموظفين — اعمل خروج ودخول تاني وانت متصل بالنت',
  clash: 'كلمة السر دي مستخدمة لحد تاني — اختار غيرها',
  short: 'كلمة السر لازم ٤ حروف/أرقام على الأقل',
  weak_admin: 'كلمة سر الأدمن لازم ٦ حروف على الأقل ومش الافتراضية',
  empty: 'اكتب كلمة السر',
  bad: 'بيانات مش مظبوطة',
};
function setErr(r) {
  if (r && r.error === 'locked') return errText(r);
  return SET_ERRORS[r?.error] || 'حصل خطأ';
}

export async function listCreds() {
  try {
    const r = await rpc('saqqa_creds_list', {});
    return Array.isArray(r) ? r : null;
  } catch { return null; }
}

export async function setCred(adminPassword, { id, role, name, password }) {
  try {
    const r = await rpc('saqqa_creds_set', {
      p_admin_password: String(adminPassword || '').trim(), p_id: id, p_role: role,
      p_name: name || '', p_password: password ? String(password).trim() : '',
    });
    if (r && r.ok) {
      if (password) await cacheCred(String(password).trim(), { id, role, name });
      return { ok: true };
    }
    return { ok: false, error: setErr(r) };
  } catch { return { ok: false, error: 'مش قادر أوصل للسيرفر — اتأكد من النت' }; }
}

export async function deleteCred(adminPassword, id) {
  try {
    const r = await rpc('saqqa_creds_delete', { p_admin_password: String(adminPassword || '').trim(), p_id: id });
    if (r && r.ok) {
      writeJSON(CACHE_KEY, readJSON(CACHE_KEY, []).filter((x) => x.id !== id));
      return { ok: true };
    }
    return { ok: false, error: setErr(r) };
  } catch { return { ok: false, error: 'مش قادر أوصل للسيرفر — اتأكد من النت' }; }
}

// ---------- المندوبين ----------
export function repAuth() { return readJSON(REP_KEY, null); }
export function repToken() { return repAuth()?.token || ''; }
export function repLogout() { try { localStorage.removeItem(REP_KEY); } catch {} }

// { ok, name, role } | { error }
export async function repLogin(code) {
  const c = String(code || '').trim();
  if (!c) return { error: 'اكتب الكود' };
  try {
    const r = await rpc('saqqa_rep_login', { p_code: c });
    if (r && r.ok) {
      writeJSON(REP_KEY, { token: r.token, name: r.name || '', role: r.role });
      const list = readJSON(REP_CACHE, []).filter((x) => x.name !== (r.name || '') || x.role !== r.role);
      list.push({ name: r.name || '', role: r.role, ...(await makeHash(c)) });
      writeJSON(REP_CACHE, list.slice(-5));
      return { ok: true, name: r.name || '', role: r.role };
    }
    if (r) return { error: r.error === 'locked' ? errText(r) : 'الكود غلط' };
  } catch {}
  // مفيش نت: كود دخل على الموبايل ده قبل كده
  for (const x of readJSON(REP_CACHE, [])) {
    try {
      if ((await pbkdf2(c, x.salt)) !== x.hash) continue;
      // مندوب تاني على نفس الموبايل: توكن اللي قبله مايتستخدمش باسمه
      const cur = repAuth();
      if (!cur || (cur.name || '') !== x.name || cur.role !== x.role) writeJSON(REP_KEY, { token: '', name: x.name, role: x.role });
      return { ok: true, name: x.name, role: x.role, offline: true };
    } catch {}
  }
  return { error: 'الكود غلط (أو مفيش نت وده أول دخول على الموبايل ده)' };
}

// ---------- نسخ السيرفر اليومية (supabase/backups.sql) ----------
export async function listServerBackups() {
  try {
    const r = await rpc('saqqa_backup_list', {});
    return Array.isArray(r) ? r : null;
  } catch { return null; }
}

// بيرجّع { ok, json } — نفس شكل ملف "نزّل نسخة" فبيترجع من "استرجاع من ملف"
export async function getServerBackup(id, adminPassword) {
  try {
    const r = await rpc('saqqa_backup_get', { p_id: id, p_admin_password: String(adminPassword || '').trim() });
    if (r && r.ok && r.data) return { ok: true, json: JSON.stringify(r.data) };
    return { ok: false, error: setErr(r) };
  } catch { return { ok: false, error: 'مش قادر أوصل للسيرفر — اتأكد من النت' }; }
}

export async function takeServerBackup(adminPassword) {
  try {
    const r = await rpc('saqqa_backup_take', { p_admin_password: String(adminPassword || '').trim() });
    if (r && r.ok) return { ok: true };
    if (r && r.error === 'recent') return { ok: false, error: 'فيه نسخة اتاخدت من أقل من ٥ دقايق' };
    return { ok: false, error: setErr(r) };
  } catch { return { ok: false, error: 'مش قادر أوصل للسيرفر — اتأكد من النت' }; }
}

// التحقق بخطوتين لدخول الموظفين (Google Authenticator / Microsoft Authenticator)
// التحقق الأساسي على السيرفر (supabase/2fa.sql) — السر في جدول مقفول.
// بعد أول دخول صح الجهاز بيحتفظ بالسر عشان يقدر يتحقق لوحده لو النت قطع.
import { getSupabase } from './db';

const CACHE_KEY = 'saqqa_2fa_cache'; // { enabled, secrets: { admin, accountant, cashier }, at }
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const ROLE_LABEL = { admin: 'الأدمن', accountant: 'المحاسب', cashier: 'الكاشير' };

// ---------- TOTP ----------
function b32decode(s) {
  const clean = String(s || '').toUpperCase().replace(/[\s=]/g, '');
  let bits = 0, val = 0;
  const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('bad base32');
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((val >>> bits) & 255);
      val &= (1 << bits) - 1;
    }
  }
  return new Uint8Array(out);
}

export function newSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0, val = 0, out = '';
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(val >>> bits) & 31];
    }
    val &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(val << (5 - bits)) & 31];
  return out;
}

async function totpAt(secret, step) {
  const key = await crypto.subtle.importKey('raw', b32decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(step / 2 ** 32));
  view.setUint32(4, step >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[19] & 15;
  const bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 1000000).padStart(6, '0');
}

export function cleanCode(code) {
  return String(code || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
}

async function totpOk(secret, code) {
  const c = cleanCode(code);
  if (c.length !== 6) return false;
  const t = Math.floor(Date.now() / 1000 / 30);
  for (const d of [-1, 0, 1]) if ((await totpAt(secret, t + d)) === c) return true;
  return false;
}

export function otpauthUrl(secret, role) {
  const label = encodeURIComponent(`ALSAKA:${ROLE_LABEL[role] || role}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=ALSAKA&algorithm=SHA1&digits=6&period=30`;
}

// ---------- كاش الجهاز ----------
function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch { return null; }
}
function writeCache(c) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...c, at: new Date().toISOString() })); } catch {}
}

// ---------- السيرفر ----------
async function rpc(name, args) {
  const client = getSupabase();
  if (!client) throw new Error('no-cloud');
  const q = client.rpc(name, args);
  if (typeof q.retry === 'function') q.retry(false);
  const res = await Promise.race([
    q,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000)),
  ]);
  if (res.error) {
    // دالة مش موجودة = السحابة لسه من غير ملف 2fa.sql
    if (res.error.code === 'PGRST202' || /Could not find the function/i.test(res.error.message || '')) return null;
    throw new Error(res.error.message || 'rpc');
  }
  return res.data;
}

export async function fetchStatus() {
  const data = await rpc('saqqa_2fa_status', {});
  if (!data) return { enabled: false, roles: [], missing: true };
  const cache = readCache() || { secrets: {} };
  writeCache({ ...cache, enabled: !!data.enabled, secrets: data.enabled ? cache.secrets || {} : {} });
  return data;
}

// الجهاز ده عليه شغل حقيقي (كان متزامن قبل كده)؟ — جهاز جديد خالص مايدخلش من غير ما يتأكد من السيرفر
function deviceHasHistory() {
  try {
    return !!(localStorage.getItem('saqqa_cloud_url') || localStorage.getItem('saqqa_sync_products')
      || localStorage.getItem('saqqa_full_push_done'));
  } catch { return false; }
}

// قبل ما نطلب الكود: محتاجين كود للدور ده؟
// { need: bool, offline: bool, block?: 'رسالة' }
export async function needSecondFactor() {
  try {
    const st = await fetchStatus();
    return { need: !!st.enabled, offline: false };
  } catch {
    const cache = readCache();
    if (cache) return { need: !!cache.enabled, offline: true };
    if (deviceHasHistory()) return { need: false, offline: true };
    return { need: false, offline: true, block: 'مش قادر أوصل للسيرفر — اتأكد من النت وجرّب تاني (أول دخول على جهاز جديد لازم يبقى فيه نت)' };
  }
}

// التحقق من الكود: { ok, error? }
export async function verifyCode(role, code, offline) {
  const c = cleanCode(code);
  if (c.length !== 6) return { ok: false, error: 'الكود ٦ أرقام' };
  if (!offline) {
    try {
      const r = await rpc('saqqa_2fa_verify', { p_role: role, p_code: c });
      if (r == null) return { ok: true };
      if (r.ok) {
        const cache = readCache() || {};
        const secrets = { ...(cache.secrets || {}) };
        if (r.secret) secrets[r.role || role] = r.secret;
        writeCache({ enabled: !!r.enabled, secrets });
        return { ok: true };
      }
      if (r.locked) return { ok: false, error: `محاولات غلط كتير — استنى ${Math.ceil((r.wait || 600) / 60)} دقيقة وجرّب تاني` };
      return { ok: false, error: 'الكود غلط — اتأكد إن ساعة الموبايل مظبوطة وجرّب الكود الجديد' };
    } catch {
      // النت قطع في النص — نكمّل بالتحقق المحلي لو الجهاز عارف السر
    }
  }
  const cache = readCache() || {};
  const secret = cache.secrets?.[role] || cache.secrets?.admin;
  if (!secret) return { ok: false, error: 'مفيش نت والجهاز ده لسه ماتحققش قبل كده — شغّل النت وجرّب تاني' };
  if (await totpOk(secret, c)) return { ok: true };
  return { ok: false, error: 'الكود غلط' };
}

const SET_ERRORS = {
  code: 'الكود من التطبيق الجديد غلط — اتأكد إنك مسحت الـ QR وجرّب الكود الجديد',
  admin_code: 'كود الأدمن الحالي غلط',
  admin_first: 'لازم تفعّل كود الأدمن الأول',
  secret: 'السر مش صالح',
  role: 'دور مش معروف',
};

export async function setRoleSecret(role, secret, code, adminCode) {
  try {
    const r = await rpc('saqqa_2fa_set', { p_role: role, p_secret: secret, p_code: cleanCode(code), p_admin_code: cleanCode(adminCode) });
    if (r == null) return { ok: false, error: 'السحابة لسه مافيهاش خاصية التحقق بخطوتين' };
    if (r.ok) {
      const cache = readCache() || {};
      writeCache({ enabled: true, secrets: { ...(cache.secrets || {}), [role]: secret } });
      return { ok: true };
    }
    if (r.error === 'locked') return { ok: false, error: `محاولات غلط كتير — استنى ${Math.ceil((r.wait || 600) / 60)} دقيقة` };
    return { ok: false, error: SET_ERRORS[r.error] || 'حصل خطأ' };
  } catch {
    return { ok: false, error: 'مش قادر أوصل للسيرفر — اتأكد من النت' };
  }
}

export async function clearRole(role, adminCode) {
  try {
    const r = await rpc('saqqa_2fa_clear', { p_role: role, p_admin_code: cleanCode(adminCode) });
    if (r == null) return { ok: true };
    if (r.ok) {
      const cache = readCache() || {};
      const secrets = { ...(cache.secrets || {}) };
      if (role === 'admin') writeCache({ enabled: false, secrets: {} });
      else { delete secrets[role]; writeCache({ ...cache, secrets }); }
      return { ok: true };
    }
    if (r.error === 'locked') return { ok: false, error: `محاولات غلط كتير — استنى ${Math.ceil((r.wait || 600) / 60)} دقيقة` };
    return { ok: false, error: SET_ERRORS[r.error] || 'حصل خطأ' };
  } catch {
    return { ok: false, error: 'مش قادر أوصل للسيرفر — اتأكد من النت' };
  }
}

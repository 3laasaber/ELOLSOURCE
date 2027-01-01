// طبقة البيانات: تخزين محلي فوري (يشتغل بدون إنترنت) + مزامنة سحابية مع Supabase عند توفرها
import { createClient } from '@supabase/supabase-js';
import { uid, todayISO } from './format';
import { assertSaleStock } from './saleStock';
import { assertInvoicePayment } from './salePayment';
import { goodsRevenue, roundMoney } from './accounting';
import { CLOUD_DEFAULT, hasCloudDefault } from './cloudDefault';

const KEYS = {
  products: 'saqqa_products',
  customers: 'saqqa_customers',
  invoices: 'saqqa_invoices',
  payments: 'saqqa_payments',
  expenses: 'saqqa_expenses',
  suppliers: 'saqqa_suppliers',
  purchases: 'saqqa_purchases',
  quotes: 'saqqa_quotes',
  stocktakes: 'saqqa_stocktakes',
  daycloses: 'saqqa_daycloses',
  extras: 'saqqa_extras', // شيكات وأقساط وموظفين — نوع كل سجل في kind
  audit: 'saqqa_audit',
  settings: 'saqqa_settings',
  pending: 'saqqa_pending_sync',
};

let sb = null;

// إعداد السحابة من جوه البرنامج (صفحة الإعدادات) — من غير متغيرات بيئة ولا Redeploy
export function getCloudConfig() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('saqqa_sb_conf');
    if (!raw) return null;
    const c = JSON.parse(raw);
    return c && c.url && c.key ? c : null;
  } catch {
    return null;
  }
}

export function setCloudConfig(url, key) {
  if (typeof window === 'undefined') return;
  if (url && key) localStorage.setItem('saqqa_sb_conf', JSON.stringify({ url: url.trim(), key: key.trim() }));
  else localStorage.removeItem('saqqa_sb_conf');
  localStorage.removeItem('saqqa_full_push_done'); // إعداد جديد = رفعة شاملة جديدة
  sb = null; // إعادة إنشاء الاتصال بالبيانات الجديدة
}

let _cloudUrl = '';

export function getSupabase() {
  if (sb) return sb;
  // الأولوية: الإعداد المدمج في الموقع ← env vars في Vercel ← إعداد الجهاز (المتصفح)
  // (المدمج الأول: لو فيه env قديم في Vercel بيشاور على سحابة ماتت، مايغلبش السحابة الجديدة)
  const builtIn = hasCloudDefault();
  let url = builtIn ? CLOUD_DEFAULT.url : process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key = builtIn ? CLOUD_DEFAULT.key : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    const c = getCloudConfig();
    if (c) {
      url = c.url;
      key = c.key;
    }
  }
  if (url && key) {
    _cloudUrl = url;
    sb = createClient(url, key, { db: { timeout: 25000 }, auth: { persistSession: true, autoRefreshToken: true } });
  }
  return sb;
}

// ---------- جلسة الموظفين ----------
// الجهاز بياخد الجلسة دي بعد دخول صح على السيرفر (lib/auth.js) — ومحفوظة على الجهاز.
// بعد قفل البيانات (supabase/lock.sql) الجداول بتسمح للجلسة دي بس، فالجهاز اللي من غيرها
// مايسحبش ولا يرفع (عشان مايفتكرش إن السحابة فاضية) — وبيطلب دخول تاني.
let _secCache = null;
export async function secStatus(force) {
  if (!force && _secCache && Date.now() - _secCache.at < 10 * 60000) return _secCache;
  const client = getSupabase();
  if (!client) return null;
  try {
    const r = await withTimeout(noRetry(client.rpc('saqqa_sec_status')), 10000, 'sec');
    if (r.error) {
      if (r.error.code === 'PGRST202') _secCache = { locked: false, creds: false, at: Date.now() };
      return _secCache;
    }
    _secCache = { ...(r.data || {}), at: Date.now() };
    try { localStorage.setItem('saqqa_sec', JSON.stringify(_secCache)); } catch {}
    return _secCache;
  } catch {
    if (_secCache) return _secCache;
    try { return JSON.parse(localStorage.getItem('saqqa_sec') || 'null'); } catch { return null; }
  }
}

let _staffOk = false; // آخر نتيجة معروفة — للي محتاج يعرف من غير انتظار
export async function hasStaffSession() {
  const client = getSupabase();
  if (!client) return false;
  try {
    const { data } = await client.auth.getSession();
    _staffOk = !!data?.session;
  } catch {
    _staffOk = false;
  }
  return _staffOk;
}

// جداول فيها بيانات حساسة (مرتبات وشيكات): السيرفر بيقبلها من جلسة موظفين بس.
// الجهاز اللي لسه من غير جلسة بيسيبها محفوظة عنده ومستنية، من غير ما توقف مزامنة الباقي.
const STAFF_TABLES = new Set(['extras']);
const isHeld = (table, staff) => STAFF_TABLES.has(table) && (!staff || isKnownMissing(table));

let _needLogin = false;
export function needsRelogin() { return _needLogin; }
export function markStaffSession(ok) { if (ok) setNeedLogin(false); }
function setNeedLogin(v) {
  if (_needLogin === v) return;
  _needLogin = v;
  try { window.dispatchEvent(new Event('saqqa-need-login')); } catch {}
}

// مسموح للجهاز يزامن دلوقتي؟
async function canSync() {
  if (await hasStaffSession()) { setNeedLogin(false); return true; }
  const st = await secStatus();
  if (!st) return false; // مش عارفين — مانخاطرش
  if (st.locked) { setNeedLogin(true); return false; }
  return true;
}

// هل السحابة متاحة لكل زوار الموقع (مدمجة/env) — يبقى مش محتاجين نحط الإعداد في الروابط
export function cloudBuiltIn() {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL || hasCloudDefault());
}

// إعداد السحابة مضمّن في رابط (QR الأدمن / روابط الفواتير) — بيظبط الجهاز الجديد تلقائياً
export function cloudConfigFromHash() {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash;
  if (!hash.startsWith('#c=')) return false;
  const clearHash = () => history.replaceState(null, '', window.location.pathname + window.location.search);
  // 🔒 أمان: لو الموقع فيه سحابة مدمجة، أي رابط مايقدرش يغيّرها —
  //    يمنع إن حد يبعت رابط خبيث يحوّل جهاز الكاشير/الأدمن لقاعدة بيانات غريبة
  if (cloudBuiltIn()) { clearHash(); return false; }
  try {
    const [url, key] = JSON.parse(atob(hash.slice(3)));
    if (!url || !key) { clearHash(); return false; }
    // 🔒 أمان: لازم يكون URL بتاع Supabase فعلاً (https + نطاق supabase)
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in|net)\/?$/i.test(String(url).trim())) { clearHash(); return false; }
    // 🔒 أمان: مانغيّرش إعداد جهاز متظبط قبل كده لقاعدة مختلفة من مجرد رابط
    const existing = getCloudConfig();
    if (existing && existing.url && existing.url !== url) { clearHash(); return false; }
    setCloudConfig(url, key);
    clearHash();
    return true;
  } catch { clearHash(); return false; }
}

export function cloudLinkHash() {
  // السحابة مدمجة في الموقع (env أو ملف)؟ يبقى الرابط ينضف — والـ QR يبقى أصغر وأسهل مسح
  if (cloudBuiltIn()) return '';
  const c = getCloudConfig();
  if (!c) return '';
  return '#c=' + btoa(JSON.stringify([c.url, c.key]));
}

export function cloudEnabled() {
  return !!getSupabase();
}

// ---------- تخزين محلي ----------
// كاش للقراءة: JSON.parse لـ٣٧٠٠ صنف أو آلاف الفواتير كان بيتكرر مع كل استدعاء ويتقّل الشاشات.
// بنقارن النص المتخزن بآخر نص فكّيناه — لو هو هو نرجّع النتيجة الجاهزة من غير parse.
// (المقارنة بالنص نفسه بتضمن إن أي كتابة من تاب تاني أو من أي مكان تاني تتشاف على طول)
const _parsed = new Map(); // key -> { raw, val }

function loadLocal(key, fallback) {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const hit = _parsed.get(key);
    let val;
    if (hit && hit.raw === raw) val = hit.val;
    else {
      val = JSON.parse(raw);
      _parsed.set(key, { raw, val });
    }
    // نسخة من المصفوفة عشان push/sort/splice عند اللي بينادي مايبوّظوش الكاش
    return Array.isArray(val) ? val.slice() : val;
  } catch {
    return fallback;
  }
}

function saveLocal(key, value) {
  if (typeof window === 'undefined') return false;
  const write = (v) => {
    const raw = JSON.stringify(v);
    localStorage.setItem(key, raw);
    _parsed.set(key, { raw, val: Array.isArray(v) ? v.slice() : v });
  };
  try {
    write(value);
    return true;
  } catch (e) {
    // تخزين الجهاز اتملى (غالباً من صور الأصناف المتخزنة كـ base64).
    // نجرب تاني من غير الصور بدل ما البيانات كلها تضيع.
    try {
      if (Array.isArray(value) && value.some((x) => x && x.image)) {
        write(value.map((x) => (x && x.image ? { ...x, image: '' } : x)));
        return true;
      }
    } catch {}
    console.warn('تخزين الجهاز اتملى — ' + key, e);
    return false;
  }
}

// ---------- المزامنة السحابية ----------
function queuePush(table, type, payload) {
  const pending = loadLocal(KEYS.pending, []);
  const id = payload && payload.id;
  // نسخة أقدم لنفس الصف لسه مستنية؟ نشيلها — آخر نسخة بس هي اللي هتتبعت.
  // من غير ده الطابور كان بيكبر مع كل عملية (صنف اتباع ٥٠ مرة = ٥٠ نسخة بالصورة)
  // ولما النت أو السيرفر يقع أيام، البرنامج كان بيتقّل ويملّى تخزين الجهاز.
  // (وقت الرفع مابنلمسش الطابور عشان الرفع شغال على ترتيبه)
  const next = flushing ? pending : pending.filter((op) => !(op.table === table && op.payload && op.payload.id === id));
  next.push({ table, type, payload, at: todayISO() });
  if (!saveLocal(KEYS.pending, next)) {
    // التخزين اتملى: نشيل الصور من النسخ المستنية (الصورة لسه موجودة في الصنف نفسه على الجهاز)
    saveLocal(KEYS.pending, next.map((op) => (op.payload && op.payload.image ? { ...op, payload: { ...op.payload, image: undefined } } : op)));
  }
  flushPending();
}

// زي queuePush بس لدفعة كاملة مرة واحدة — الطابور بيتقري ويتكتب مرة بدل مرة لكل صف
function queuePushMany(table, rows) {
  if (!rows.length) return;
  const pending = loadLocal(KEYS.pending, []);
  const ids = new Set(rows.map((r) => r.id));
  const at = todayISO();
  const next = flushing ? pending : pending.filter((op) => !(op.table === table && ids.has(op.payload?.id)));
  for (const row of rows) next.push({ table, type: 'upsert', payload: row, at });
  if (!saveLocal(KEYS.pending, next)) {
    saveLocal(KEYS.pending, next.map((op) => (op.payload && op.payload.image ? { ...op, payload: { ...op.payload, image: undefined } } : op)));
  }
  flushPending();
}

let flushing = false;
// جداول لسه متعملتش في السحابة: بنفتكرها ساعة عشان مانضربش السيرفر بطلبات هترجع خطأ
const _missingUntil = new Map();
function markMissing(table) { _missingUntil.set(table, Date.now() + 60 * 60 * 1000); }
function isKnownMissing(table) { return (_missingUntil.get(table) || 0) > Date.now(); }

// حد أقصى لحجم الطلب الواحد (الصور بتكبّر الصف) — عشان السيرفر مايرفضهوش
const MAX_BATCH_BYTES = 900 * 1024;
const MAX_BATCH_ROWS = 300;

let _flushRetryAt = 0; // بعد فشل الشبكة نستنى شوية بدل ما نحاول مع كل عملية

// حالة السحابة الحقيقية (مش بس "متظبطة ولا لأ") — بتظهر تحت القايمة
let _cloudFailing = false;
function markCloud(ok) {
  if (typeof window === 'undefined') return;
  _cloudFailing = !ok;
  if (ok) { try { localStorage.setItem('saqqa_cloud_ok_at', new Date().toISOString()); } catch {} }
}
export function cloudHealth() {
  if (typeof window === 'undefined') return { failing: false, lastOk: null, pending: 0 };
  const pending = loadLocal(KEYS.pending, []).filter((op) => !isHeld(op.table, _staffOk));
  let oldest = null;
  for (const op of pending) if (op.at && (!oldest || op.at < oldest)) oldest = op.at;
  return {
    failing: _cloudFailing,
    lastOk: localStorage.getItem('saqqa_cloud_ok_at'),
    pending: pending.length,
    oldestPending: oldest, // أقدم عملية مستنية تترفع
  };
}

// تنضيف الطابور المتراكم: نسخة واحدة (الأخيرة) لكل صف — بيتشغّل مع فتح البرنامج
// (الأجهزة اللي كانت شغالة والسيرفر واقع ممكن يكون عندها آلاف النسخ المكررة)
export function compactPending() {
  if (typeof window === 'undefined' || flushing) return 0;
  const pending = loadLocal(KEYS.pending, []);
  const keyOf = (op) => op.table + '|' + (op.payload && op.payload.id);
  const last = new Map();
  pending.forEach((op, i) => last.set(keyOf(op), i));
  const kept = pending.filter((op, i) => last.get(keyOf(op)) === i);
  if (kept.length < pending.length) saveLocal(KEYS.pending, kept);
  return pending.length - kept.length;
}

export async function flushPending({ force = false } = {}) {
  const client = getSupabase();
  if (!client || flushing) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!force && Date.now() < _flushRetryAt) return;
  if (!loadLocal(KEYS.pending, []).length) return;
  if (!(await canSync())) return;
  const staff = await hasStaffSession();
  const sendable = () => loadLocal(KEYS.pending, []).filter((op) => !isHeld(op.table, staff));
  if (flushing || !sendable().length) return;
  flushing = true;
  try {
    let failed = false;
    // كل لفة بتبعت دفعة واحدة لجدول واحد — بدل طلب لكل عملية
    for (let round = 0; round < 60; round++) {
      const before = loadLocal(KEYS.pending, []).length;
      const pending = sendable();
      if (!pending.length) break;
      const keyOf = (op) => op.table + '|' + (op.payload && op.payload.id);
      // نفس الصف اتعدّل كذا مرة (مخزون صنف اتباع ٢٠ مرة)؟ آخر نسخة بس هي اللي تتبعت
      const last = new Map();
      pending.forEach((op, i) => last.set(keyOf(op), i));
      const table = pending[0].table;
      const ops = pending.filter((op, i) => op.table === table && last.get(keyOf(op)) === i);

      const ups = [];
      let bytes = 0;
      for (const op of ops) {
        if (op.type !== 'upsert') continue;
        const row = { id: op.payload.id, data: op.payload, updated_at: op.payload.updated_at || todayISO() };
        const size = JSON.stringify(row).length;
        if (ups.length && (bytes + size > MAX_BATCH_BYTES || ups.length >= MAX_BATCH_ROWS)) break;
        ups.push({ op, row });
        bytes += size;
      }
      const dels = ops.filter((op) => op.type === 'delete').slice(0, MAX_BATCH_ROWS);

      let error = null;
      if (ups.length) ({ error } = await withTimeout(noRetry(client.from(table).upsert(ups.map((u) => u.row))), 30000, 'up:' + table));
      if (!error && dels.length) ({ error } = await withTimeout(noRetry(client.from(table).delete().in('id', dels.map((o) => o.payload.id))), 30000, 'del:' + table));

      if (error) {
        // Never acknowledge a failed upload, including a missing table.
        if (isMissingTable(error) || (STAFF_TABLES.has(table) && error.code === '42501')) markMissing(table);
        if (isHeld(table, staff)) continue; // جدول إضافي مش موجود على السحابة دي — مايوقفش الباقي
        failed = true; break;

      }
      // نشيل اللي اتبعت + أي نسخ أقدم لنفس الصفوف — من غير ما نلمس اللي اتضاف وإحنا مستنيين الرد
      const done = new Set([...ups.map((u) => keyOf(u.op)), ...dels.map(keyOf)]);
      const now = loadLocal(KEYS.pending, []);
      saveLocal(KEYS.pending, now.filter((op, i) => !(i < before && done.has(keyOf(op)))));
    }
    _flushRetryAt = failed ? Date.now() + 30000 : 0;
    markCloud(!failed);
  } catch {
    // مفيش إنترنت أو السيرفر واقع — هنحاول بعد نص دقيقة
    _flushRetryAt = Date.now() + 30000;
    markCloud(false);
  } finally {
    flushing = false;
  }
}

// رفع كل البيانات الموجودة للسحابة دفعة واحدة — أول ما السحابة تتفعل
// (البيانات اللي اتسجلت قبل التفعيل مش بتكون في طابور المزامنة، فلازم رفعة شاملة)
let pushingAll = false;
// رفع كل اللي على الجهاز — على دفعات حجمها محدود (الصور بتكبّر الصف، و٤٠٠ صف بالصور
// كانت ممكن توصل ١٢ ميجا في طلب واحد ويترفض)
const PUSH_TABLES = ['products', 'customers', 'invoices', 'payments', 'expenses', 'suppliers', 'purchases', 'quotes', 'stocktakes', 'daycloses', 'audit', 'extras'];

export async function pushAllToCloud({ onProgress } = {}) {
  const client = getSupabase();
  if (!client || pushingAll) return { ok: false, count: 0 };
  if (!(await canSync())) return { ok: false, count: 0 };
  pushingAll = true;
  let count = 0;
  try {
    const staff = await hasStaffSession();
    const all = PUSH_TABLES.filter((t) => !isHeld(t, staff)).map((t) => [t, loadLocal(KEYS[t], []).filter((r) => r && r.id)]);
    const total = all.reduce((n, [, l]) => n + l.length, 0);
    for (const [table, list] of all) {
      let batch = [];
      let bytes = 0;
      const send = async () => {
        if (!batch.length) return true;
        const { error } = await withTimeout(noRetry(client.from(table).upsert(batch)), 60000, 'push:' + table);
        if (error) {
          if (isMissingTable(error)) { markMissing(table); return false; } // نعدّي الجدول ونكمّل الباقي
          throw new Error(`${table}: ${error.message}`);
        }
        count += batch.length;
        if (onProgress) onProgress(count, total);
        batch = []; bytes = 0;
        return true;
      };
      let skip = false;
      for (const r of list) {
        const row = { id: r.id, data: r, updated_at: r.updated_at || todayISO() };
        const size = JSON.stringify(row).length;
        if (batch.length && (bytes + size > MAX_BATCH_BYTES || batch.length >= MAX_BATCH_ROWS)) {
          if (!(await send())) { skip = true; break; }
        }
        batch.push(row); bytes += size;
      }
      if (!skip) await send();
    }
    const s = getSettings();
    await withTimeout(noRetry(client.from('settings').upsert({ id: 'main', data: stripSecrets(s), updated_at: s.updated_at || todayISO() })), 30000, 'settings');
    localStorage.setItem('saqqa_full_push_done', '1');
    markCloud(true);
    return { ok: true, count };
  } catch (e) {
    return { ok: false, count, error: e.message };
  } finally {
    pushingAll = false;
  }
}

// ---------- الانتقال لسحابة جديدة ----------
// لما عنوان السحابة يتغير (السحابة القديمة ماتت وعملنا جديدة)، كل جهاز كان شغال مع
// القديمة عنده نسخة كاملة من البيانات. أول مرة يكلّم الجديدة:
//  ١) بيسحب كل اللي الأجهزة التانية رفعته قبله ويدمجه (الأحدث من كل صف بيكسب)
//  ٢) بيرفع اللي عنده بعد الدمج — فمحدش بيمسح شغل حد
// الجهاز الجديد خالص (عمره ما اتزامن) مابيرفعش حاجة: بيسحب بس — عشان أصناف
// الملف المدمج اللي بتتولّد عليه بمعرّفات جديدة ماتتكررش في السحابة.
const ORIGINAL_CLOUDS = ['https://etgropsyjnggzdgoqorc.supabase.co'];

export async function ensureCloudMigrated({ onProgress } = {}) {
  if (typeof window === 'undefined') return { skipped: true };
  const client = getSupabase();
  if (!client || !_cloudUrl) return { skipped: true };
  const seen = localStorage.getItem('saqqa_cloud_url');
  if (seen === _cloudUrl) return { skipped: true };
  // الأجهزة الموجودة كانت كلها على السحابة الأصلية — لو لسه هي هي، مفيش انتقال
  if (!seen && ORIGINAL_CLOUDS.includes(_cloudUrl)) {
    localStorage.setItem('saqqa_cloud_url', _cloudUrl);
    return { skipped: true };
  }
  const wasSynced = !!(localStorage.getItem('saqqa_sync_products') || localStorage.getItem('saqqa_full_push_done') === '1');
  // علامات السحب والتنضيف بتاعة السحابة القديمة مالهاش معنى هنا
  for (const t of PUSH_TABLES) {
    localStorage.removeItem('saqqa_sync_' + t);
    localStorage.removeItem('saqqa_sync_settings');
    localStorage.removeItem('saqqa_prune_' + t);
  }
  _missingUntil.clear();
  if (!wasSynced) {
    localStorage.setItem('saqqa_cloud_url', _cloudUrl);
    // جهاز جديد مافيهوش شغل حقيقي يترفع — من غير ده كان في الفتحة التانية بيرفع
    // الملف المدمج كله للسحابة. شغله الجديد بيترفع أول بأول من الطابور
    localStorage.setItem('saqqa_full_push_done', '1');
    return { fresh: true };
  }
  const pulled = await syncPull();
  if (!pulled) return { ok: false, error: 'pull' }; // السحابة مش بترد — نحاول المرة الجاية
  const res = await pushAllToCloud({ onProgress });
  if (!res.ok) return res;
  localStorage.setItem('saqqa_cloud_url', _cloudUrl);
  logAudit('نقل لسحابة جديدة', `اترفع ${res.count} سجل من الجهاز ده`);
  return { ok: true, migrated: true, count: res.count };
}

// بتتنادى مع فتح البرنامج: لو السحابة اتفعلت ولسه معملناش الرفعة الشاملة — نعملها
export async function ensureFullPush() {
  if (typeof window === 'undefined') return;
  if (!getSupabase()) return;
  const m = await ensureCloudMigrated();
  if (!m.skipped) return;
  if (localStorage.getItem('saqqa_full_push_done') === '1') return;
  await pushAllToCloud();
}

// سحب البيانات من السحابة ودمجها مع المحلي (الأحدث يكسب)
// سجل العمليات مش هنا: بيترفع من كل جهاز، بس بيتسحب لما الأدمن يفتح صفحته بس (fetchAuditCloud)
const SYNC_TABLES = ['products', 'customers', 'invoices', 'payments', 'expenses', 'suppliers', 'purchases', 'quotes', 'stocktakes', 'daycloses', 'extras'];
// الجداول اللي فيها حذف — الحذف من جهاز لازم يوصل للباقي (قبل كده الصف المحذوف كان بيفضل
// على الأجهزة التانية، ولو حد عدّله كان بيرجع تاني للسحابة)
const PRUNE_TABLES = ['products', 'customers', 'invoices', 'payments', 'expenses', 'purchases', 'quotes', 'extras'];

// آخر تعديل لكل جدول في طلب واحد (supabase: saqqa_changes) — بالميكروثانية كنص
// null = السحابة قديمة من غير الدالة (نسحب كله زي الأول) — false = السيرفر مش بيرد
let _noChangesFn = false;
async function fetchChanges(client) {
  if (_noChangesFn) return null;
  try {
    const { data, error } = await withTimeout(noRetry(client.rpc('saqqa_changes')), 15000, 'changes');
    if (error) {
      if (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || '')) { _noChangesFn = true; return null; }
      // خطأ من السيرفر نفسه (مش نت) — نرجع للسحب الكامل بدل ما نوقف المزامنة
      if (error.code) return null;
      return false;
    }
    return data || null;
  } catch {
    return false;
  }
}
export async function checkChanges() {
  const client = getSupabase();
  if (!client) return null;
  return fetchChanges(client);
}

// وقت بالميكروثانية من أي صيغة: «1797423417011966» أو «2026-12-16T12:16:57.011966+00:00»
function toMicros(v) {
  if (v == null || v === '') return null;
  const str = String(v);
  if (/^\d+$/.test(str)) return BigInt(str);
  const m = str.match(/^(.*T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(.*)$/);
  if (!m) { const t = Date.parse(str); return Number.isFinite(t) ? BigInt(t) * BigInt(1000) : null; }
  const base = Date.parse(m[1] + (m[3] || 'Z'));
  if (!Number.isFinite(base)) return null;
  return BigInt(base) * BigInt(1000) + BigInt(((m[2] || '') + '000000').slice(0, 6));
}
// السحابة فيها أحدث من آخر حاجة سحبناها؟
function isNewer(cloud, local) {
  const c = toMicros(cloud);
  if (c == null) return false; // الجدول فاضي على السحابة
  const l = toMicros(local);
  return l == null || c > l;
}
// تنضيف المحذوف بيتعمل مرة في اليوم — الحذف مابيغيّرش آخر وقت تعديل، فلازم نعدّي عليه
function pruneDue(table) {
  if (!PRUNE_TABLES.includes(table)) return false;
  try { return localStorage.getItem('saqqa_prune_' + table) !== new Date().toISOString().slice(0, 10); } catch { return false; }
}

// only: لستة جداول بعينها (من الـRealtime) — من غيرها بنسحب الكل
export async function syncPull(only) {
  const client = getSupabase();
  if (!client) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (!(await canSync())) return false;
  const staff = await hasStaffSession();
  let tables = (only && only.length ? SYNC_TABLES.filter((t) => only.includes(t)) : SYNC_TABLES)
    .filter((t) => !isKnownMissing(t) && !isHeld(t, staff));
  let settingsDue = !only || only.includes('settings');
  let changes = null;
  let ok = true;
  try {
    // سحب كامل؟ نسأل الأول «إيه اللي اتغير؟» في طلب واحد صغير، ونسحب الجداول اللي اتغيرت بس
    // (كان بيعمل ١٢ طلب كل مرة حتى لو مفيش ولا تعديل)
    if (!only || !only.length) {
      changes = await fetchChanges(client);
      if (changes === false) { markCloud(false); return false; }
      if (changes) {
        tables = tables.filter((t) => isNewer(changes[t], localStorage.getItem('saqqa_sync_' + t)) || pruneDue(t));
        settingsDue = isNewer(changes.settings, localStorage.getItem('saqqa_sync_settings'));
        // طلب متجر جديد؟ نفس الطلب بيقولنا — من غير سؤال دوري لوحده
        if (isNewer(changes.store_orders, localStorage.getItem('saqqa_sync_store_orders'))) {
          localStorage.setItem('saqqa_sync_store_orders', changes.store_orders);
          try { window.dispatchEvent(new Event('saqqa-orders-changed')); } catch {}
        }
      }
    }
    for (const table of tables) {
      // تزامن تزايدي: بنسحب بس اللي اتغير من آخر مرة — وبصفحات
      // عشان جدول أكبر من 1000 صف يوصل كامل (Supabase بيقطع عند 1000)
      const markerKey = 'saqqa_sync_' + table;
      const marker = (typeof window !== 'undefined' && localStorage.getItem(markerKey)) || '';
      const rows = [];
      let failed = false;
      for (let from = 0; from < 100000; from += 1000) {
        let qy = client.from(table).select('id,data,updated_at').order('updated_at', { ascending: true }).order('id', { ascending: true }).range(from, from + 999);
        if (marker) qy = qy.gt('updated_at', marker);
        const { data, error } = await withTimeout(noRetry(qy), 20000, 'pull:' + table);
        if (error) {
          if (isMissingTable(error)) markMissing(table); else ok = false;
          failed = true;
          break;
        }
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      if (failed && !ok) break; // السيرفر مش بيرد — مالوش لازمة نجرب باقي الجداول دلوقتي
      if (failed) continue;
      if (rows.length) {
        const local = loadLocal(KEYS[table], []);
        const byId = new Map(local.map((r) => [r.id, r]));
        let maxU = marker;
        const pendingIds = new Set(loadLocal(KEYS.pending, []).filter(op=>op.table===table).map(op=>op.payload?.id));
        for (const row of rows) {
          const remote = { ...row.data, id: row.id };
          const mine = byId.get(row.id);
          const pendingHere = pendingIds.has(row.id);
          if (!pendingHere && (!mine || (remote.updated_at || '') > (mine.updated_at || ''))) byId.set(row.id, remote);
          if (String(row.updated_at || '') > maxU) maxU = String(row.updated_at);
        }
        saveLocal(KEYS[table], [...byId.values()]);
        if (typeof window !== 'undefined' && maxU) localStorage.setItem(markerKey, maxU);
      }
      if (PRUNE_TABLES.includes(table)) await pruneDeleted(client, table, marker);
    }
    if (ok && settingsDue) {
      const { data: st } = await withTimeout(noRetry(client.from('settings').select('data').eq('id', 'main').maybeSingle()), 20000, 'settings');
      if (st && changes?.settings) localStorage.setItem('saqqa_sync_settings', changes.settings);
      if (st && st.data) {
        const local = loadLocal(KEYS.settings, null);
        if (!local || (st.data.updated_at || '') > (local.updated_at || '')) {
          saveLocal(KEYS.settings, mergeCloudSettings(st.data)); // كلمات السر المحلية بتفضل زي ما هي
        }
      }
    }
    applyProductsWipe();
    markCloud(ok);
    await flushPending();
    return ok;
  } catch {
    markCloud(false);
    return false;
  }
}

// مرة في اليوم لكل جدول: الصفوف اللي اتمسحت من السحابة بتتشال من الجهاز كمان.
// حمايات عشان رد غلط من السيرفر (فاضي أو ناقص) مايمسحش بيانات حقيقية:
//  - مابنمسحش لو فيه حاجة للجدول ده لسه مارفعتش
//  - مابنمسحش لو السحابة رجّعت صفر صف
//  - مابنمسحش لو اللي هيتمسح أكتر من ٣٠٪ من اللي على الجهاز
//  - مابنمسحش صف اتعدّل على الجهاز بعد آخر مرة سحبنا فيها (ممكن يكون لسه طالع)
async function pruneDeleted(client, table, prevMarker) {
  if (typeof window === 'undefined') return;
  const pruneKey = 'saqqa_prune_' + table;
  const today = new Date().toISOString().slice(0, 10);
  if (localStorage.getItem(pruneKey) === today) return;
  // أول سحب على الجهاز ده = نزل الجدول كله لسه، مفيش حاجة تتمسح
  if (!prevMarker) { localStorage.setItem(pruneKey, today); return; }
  if (loadLocal(KEYS.pending, []).some((op) => op.table === table)) return;
  const marker = localStorage.getItem('saqqa_sync_' + table) || '';
  if (!marker) return;
  const ids = new Set();
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await withTimeout(noRetry(client.from(table).select('id').range(from, from + 999)), 20000, 'ids');
    if (error) return;
    (data || []).forEach((r) => ids.add(r.id));
    if (!data || data.length < 1000) break;
  }
  localStorage.setItem(pruneKey, today);
  if (!ids.size) return;
  const local = loadLocal(KEYS[table], []);
  const gone = local.filter((r) => !ids.has(r.id) && String(r.updated_at || '') <= marker);
  if (!gone.length || gone.length > local.length * 0.3) return;
  const goneIds = new Set(gone.map((r) => r.id));
  saveLocal(KEYS[table], local.filter((r) => !goneIds.has(r.id)));
}

// مهلة زمنية لأي وعد — عشان أي عملية سحابة متعلّقش البرنامج لو النت وحش
// المكتبة بتعيد أي طلب فشل ٣ مرات لوحدها (بعد ١ و٢ و٤ ثواني) — يعني لما السيرفر واقع أو
// مضغوط، كل طلب بيبقى ٤. المزامنة عندنا ليها مواعيد إعادة خاصة بيها، فبنقفل إعادة المكتبة.
function noRetry(q) { return q && typeof q.retry === 'function' ? q.retry(false) : q; }

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout:' + (label || ''))), ms)),
  ]);
}

// إعادة ربط الجهاز بالسحابة من الصفر — آمن تماماً:
// 1) بيرفع أي شغل محلي لسه متبعتش  2) بيسحب كل حاجة من السحابة الأول
// 3) وبعد ما السحب ينجح بس بيستبدل النسخة المحلية — لو فشل مبيمسحش أي حاجة
// زرار واحد يخلي أي جهاز مطابق للسحابة 100% ويحل أي لخبطة قديمة
export async function resetFromCloud() {
  const client = getSupabase();
  if (!client) return { ok: false, reason: 'مفيش اتصال بالسحابة — اتأكد من النت' };
  if (!(await canSync())) return { ok: false, reason: 'الجهاز ده محتاج دخول تاني وهو متصل بالنت — اعمل خروج وادخل تاني' };
  const staff = await hasStaffSession();
  const tables = PUSH_TABLES.filter((t) => !isHeld(t, staff));
  try {
    // (1) نرفع الشغل المحلي الأول عشان ميضيعش
    await withTimeout(flushPending(), 12000, 'flush').catch(() => {});
    const left = loadLocal(KEYS.pending, []).filter((op) => !isHeld(op.table, staff)).length;
    if (left > 0) {
      return { ok: false, reason: `فيه ${left} عملية محلية لسه متبعتتش للسحابة — استنى النت يرجع وحاول تاني (عشان شغلك ميضيعش)` };
    }
    // (2) نسحب كل الجداول لنسخة مؤقتة — من غير ما نلمس المحلي لسه
    //     مهلة واحدة إجمالية على السحب كله (25ث): لو النت مقطوع بيرجع بسرعة بدل ما يعلّق
    //     ولو جدول واحد فيه خطأ سريع (مش موجود مثلاً) بنعديه ونسيب نسخته المحلية
    const fresh = {};
    await withTimeout(
      (async () => {
        for (const t of tables) {
          try {
            const rows = [];
            for (let from = 0; from < 100000; from += 1000) {
              const { data, error } = await client.from(t).select('id,data,updated_at').range(from, from + 999);
              if (error) throw new Error(t);
              rows.push(...(data || []));
              if (!data || data.length < 1000) break;
            }
            fresh[t] = rows.map((r) => ({ ...r.data, id: r.id }));
          } catch {
            /* جدول اتعدى — نسيب نسخته المحلية زي ما هي */
          }
        }
      })(),
      25000,
      'pull'
    );
    // لازم على الأقل الأصناف تنجح — دي القلب
    if (!fresh.products) throw new Error('products');
    const stRes = await withTimeout(noRetry(client.from('settings').select('data').eq('id', 'main').maybeSingle()), 8000, 'settings').catch(() => null);
    // (3) نجح السحب — دلوقتي بس نستبدل المحلي (الجداول اللي اتعدت بتفضل زي ما هي)
    for (const t of tables) {
      if (!fresh[t]) continue;
      localStorage.removeItem('saqqa_sync_' + t);
      localStorage.removeItem('saqqa_sync_settings');
      saveLocal(KEYS[t], t === 'products' ? dedupByCode(fresh[t]) : fresh[t]);
    }
    if (stRes?.data?.data) saveLocal(KEYS.settings, mergeCloudSettings(stRes.data.data));
    localStorage.setItem('saqqa_slash_fix', '3');
    localStorage.setItem('saqqa_seed_v', '999');
    localStorage.setItem('saqqa_full_push_done', '1');
    logAudit('إعادة ربط', 'الجهاز اتربط بالسحابة من جديد وسحب كل البيانات نضيفة');
    return { ok: true, counts: { products: loadLocal(KEYS.products, []).length, invoices: loadLocal(KEYS.invoices, []).length } };
  } catch (e) {
    const t = String(e?.message || '').startsWith('timeout')
      ? 'النت بطيء أو مقطوع — مفيش أي حاجة اتمسحت، جرب تاني لما النت يبقى أحسن'
      : 'فشل السحب من السحابة — مفيش أي حاجة اتمسحت، جرب تاني';
    return { ok: false, reason: t };
  }
}

// ---------- الإعدادات ----------
export const DEFAULT_SETTINGS = {
  companyName: 'السقا للأدوات المنزلية',
  docTitle: 'بيان أسعار',
  logoText: 'A',
  phones: 'أ/ صابر  ت/01001098968      أ/ محمد  ت/01062253291',
  address: '',
  currency: 'ج.م',
  pin: '7974',
  adminPassword: 'saber123456@',
  accountantPassword: '3333',
  inquiryPassword: '261179',
  cashiers: [], // كاشيرين بأسماء: [{ id, name, pin }] — الأدمن بيضيفهم ويحذفهم
  requireNamedCashier: false, // لو true: مفيش دخول بكلمة الكاشير العامة، لازم كاشير باسمه
  printerName: '',
  backupUrl: '',
  // إشعارات وتقارير الواتساب التلقائية للأدمن
  alerts: {
    enabled: false,
    adminPhone: '', // رقم واتساب الأدمن
    bigInvoice: 5000, // إشعار لو فاتورة أكبر من كده
    minMargin: 5, // % — أقل نسبة ربح مقبولة على الفاتورة، أقل من كده تحذير برتقالي
  },
  // مندوبين تطبيق الأسعار: كل واحد له كود دخول خاص [{ name, code }]
  repUsers: [],
  dailyReport: { enabled: false, hour: 21, server: false }, // تقرير آخر اليوم (server: يتبعت من السيرفر)
  debtReminder: {
    enabled: false,
    weekday: 4, // الخميس
    template: 'أهلاً {name} 🌹\nتحية طيبة من {company}.\nنذكر حضرتكم بأن المتبقي من حسابكم: {debt} {currency}.\nنتشرف بزيارتكم وشكراً لتعاملكم معنا 🙏',
  },
  perms: {
    allowPriceEdit: true, // الكاشير يعدل السعر في الفاتورة
    allowDiscount: true, // الكاشير يعمل خصومات
    maxDiscountPct: 0, // أقصى خصم للكاشير ٪ من الفاتورة (٠ = من غير حد) — أكتر منه محتاج موافقة الأدمن
    allowDeleteInvoice: false, // الكاشير يحذف فواتير
    cashierReports: false, // الكاشير يشوف التقارير والمبيعات
    cashierWhatsapp: false, // الكاشير يدخل صفحة الواتساب
    showStockInquiry: false, // إظهار المخزون في صفحة الاستعلام
  },
  // شكل البرنامج والقايمة: look = الشكل العام للأجهزة اللي ماظبطتش شكلها بنفسها
  ui: { look: null, order: [], groups: [], labels: {}, fav: [], homeHide: [] },
  // شاشة البيع
  pos: {
    payment: 'نقدي', tier: 'wholesale', printOnSave: true, autoNew: false, needCustomer: false, blockShort: false, sound: true,
    banner: true, browse: true, phone: true, rep: true, profit: true, haggle: false, hint: true,
  },
  invoiceStart: 9082,
  arabicDigits: true,
  lowStock: 5,
  publicBaseUrl: '',
  suggestSort: 'ذكي', // ترتيب اقتراحات الأصناف: ذكي / أبجدي / بالكود
  // تخصيص شكل فاتورة البيع (بيتظبط من لوحة الأدمن)
  invoice: {
    showLogo: true,
    logoSize: 'وسط', // صغير / وسط / كبير
    showQr: true,
    showTime: true,
    showCustomerNo: true,
    showAddressRow: true,
    colCode: true, // عمود رقم الصنف
    colNotes: true, // عمود الملاحظات
    fontSize: 'وسط', // صغير / وسط / كبير
    footerText: '', // سطر حر أسفل الفاتورة (سياسة الاستبدال مثلاً)
    showPageNo: true,
    autoPaginate: true, // قياس ارتفاع الصفوف وتوزيعها حسب مساحة الورق
    rowsPerPage: 40,
    paperMode: 'auto',
    shortLimit: 8,
    // خانات إضافية بيحددها الأدمن تظهر في جدول بيانات الفاتورة (مثلاً: سجل تجاري)
    customFields: [],
  },
  logoImage: '', // لوجو مخصص بيرفعه الأدمن (لو فاضي بيستخدم لوجو ALSAKA)
  // متجر الجملة للتجار — بيعرض الأصناف بسعر البيع
  store: {
    showOnInvoice: true, // نطبع QR ولينك المتجر على الفاتورة
    minOrder: 0, // أقل قيمة للطلب من المتجر (0 = من غير حد)
  },
  wa: {
    gatewayUrl: '',
    token: '',
    autoSend: false,
    sendInvoiceLink: true,
    thanksTemplate:
      'أهلاً {name} 🌹\nشكراً لتعاملكم مع السقا للأدوات المنزلية.\nفاتورتكم رقم {number} بإجمالي {total} {currency}.\n{link}\nنتشرف بزيارتكم دائماً 🙏',
  },
  updated_at: '',
};

// كلمات السر الحساسة: بتفضل محلية على كل جهاز ومبترفعش للسحابة (أمان إضافي)
// عشان لو حد وصل لمفتاح السحابة ميقدرش يقرا كلمة سر الأدمن/المحاسب
const SECRET_KEYS = ['adminPassword', 'accountantPassword', 'pin', 'inquiryPassword'];

// كلمات السر اتنقلت للسيرفر (lib/auth.js) — مابقاش فيه أي كلمة سر في الإعدادات خالص
function credsOnServer() {
  try { return typeof window !== 'undefined' && localStorage.getItem('saqqa_creds_ok') === '1'; } catch { return false; }
}
function dropLocalSecrets(o) {
  for (const k of SECRET_KEYS) delete o[k];
  if (Array.isArray(o.cashiers)) o.cashiers = o.cashiers.map(({ pin, ...c }) => c);
  if (Array.isArray(o.repUsers)) o.repUsers = o.repUsers.map(({ code, ...r }) => r);
  return o;
}

// نسخة الإعدادات اللي بتترفع للسحابة — من غير كلمات السر ولا توكن بوابة الواتساب
function stripSecrets(s) {
  const out = { ...s };
  for (const k of SECRET_KEYS) delete out[k];
  if (out.wa) out.wa = { ...out.wa, token: '' }; // توكن البوابة يفضل محلي — مايترفعش لصف مقروء للكل
  return out;
}

// دمج إعدادات السحابة مع الحفاظ على كلمات السر (وتوكن البوابة) المحلية — متجيش من السحابة أبداً
function mergeCloudSettings(cloud) {
  const local = loadLocal(KEYS.settings, null) || {};
  const kept = {};
  for (const k of SECRET_KEYS) if (local[k] !== undefined) kept[k] = local[k];
  const merged = { ...DEFAULT_SETTINGS, ...cloud, ...kept };
  // توكن البوابة المحلي بيفضل زي ما هو (السحابة بتيجي فاضية منه)
  if (local.wa?.token) merged.wa = { ...merged.wa, token: local.wa.token };
  if (credsOnServer()) dropLocalSecrets(merged);
  return merged;
}

export function getSettings() {
  const s = loadLocal(KEYS.settings, null);
  if (!s) return { ...DEFAULT_SETTINGS };
  const merged = {
    ...DEFAULT_SETTINGS,
    ...s,
    wa: { ...DEFAULT_SETTINGS.wa, ...(s.wa || {}) },
    perms: { ...DEFAULT_SETTINGS.perms, ...(s.perms || {}) },
    alerts: { ...DEFAULT_SETTINGS.alerts, ...(s.alerts || {}) },
    dailyReport: { ...DEFAULT_SETTINGS.dailyReport, ...(s.dailyReport || {}) },
    debtReminder: { ...DEFAULT_SETTINGS.debtReminder, ...(s.debtReminder || {}) },
    invoice: { ...DEFAULT_SETTINGS.invoice, ...(s.invoice || {}) },
    store: { ...DEFAULT_SETTINGS.store, ...(s.store || {}) },
    ui: { ...DEFAULT_SETTINGS.ui, ...(s.ui || {}) },
    pos: { ...DEFAULT_SETTINGS.pos, ...(s.pos || {}) },
    repUsers: Array.isArray(s.repUsers) ? s.repUsers : [],
  };
  // ترحيل كلمة السر القديمة للاستعلام على الأجهزة اللي متخزن عليها إعدادات قديمة
  if (merged.inquiryPassword === '1111') merged.inquiryPassword = '261179';
  if (credsOnServer()) dropLocalSecrets(merged);
  // بوابة الواتساب المدمجة في برامج الديسكتوب — إعداد جاهز تلقائياً
  if (!merged.wa.gatewayUrl) merged.wa.gatewayUrl = 'http://localhost:3900';
  if (!merged.wa.token) merged.wa.token = 'saqqa-secret';
  return merged;
}

export function getRole() {
  if (typeof window === 'undefined') return '';
  return sessionStorage.getItem('saqqa_role') || '';
}

export function isAdmin() {
  return getRole() === 'admin';
}

// اسم الكاشير اللي داخل دلوقتي (بيتسجل على الفاتورة)
export function getCashierName() {
  if (typeof window === 'undefined') return '';
  return sessionStorage.getItem('saqqa_cashier_name') || '';
}

// ---------- إدارة كاشيرين بأسماء (للأدمن) ----------
export function listCashiers() {
  return (getSettings().cashiers || []).filter((c) => c && c.name);
}

// إضافة/تعديل كاشير باسم وكلمة سر خاصة بيه
export function saveCashier({ id, name, pin }) {
  const s = getSettings();
  const list = [...(s.cashiers || [])];
  const clean = { id: id || uid(), name: String(name || '').trim(), pin: String(pin || '').trim() };
  if (!clean.name || !clean.pin) return { ok: false, reason: 'لازم اسم وكلمة سر' };
  // كلمة السر متبقاش متكررة مع أدمن/محاسب/كاشير عام أو كاشير تاني
  const clash =
    clean.pin === s.adminPassword || clean.pin === s.accountantPassword || clean.pin === s.pin ||
    list.some((c) => c.pin === clean.pin && c.id !== clean.id);
  if (clash) return { ok: false, reason: 'كلمة السر دي مستخدمة قبل كده — اختار غيرها' };
  const i = list.findIndex((c) => c.id === clean.id);
  if (i >= 0) list[i] = clean;
  else list.push(clean);
  saveSettings({ cashiers: list });
  logAudit('إدارة كاشير', `${i >= 0 ? 'تعديل' : 'إضافة'} كاشير: ${clean.name}`);
  return { ok: true };
}

export function deleteCashier(id) {
  const s = getSettings();
  const c = (s.cashiers || []).find((x) => x.id === id);
  saveSettings({ cashiers: (s.cashiers || []).filter((x) => x.id !== id) });
  if (c) logAudit('إدارة كاشير', `حذف كاشير: ${c.name}`);
}

// تسجيل الدخول: بيرجع الدور واسم الكاشير حسب كلمة السر المدخلة
export function resolveLogin(pin) {
  // بعد نقل كلمات السر للسيرفر: مفيش دخول بالكلمات المحلية القديمة (lib/auth.js بيتحقق)
  try { if (localStorage.getItem('saqqa_creds_ok') === '1') return null; } catch {}
  const s = getSettings();
  const p = String(pin || '').trim();
  if (p && p === s.adminPassword) return { role: 'admin', name: 'الأدمن' };
  if (p && p === s.accountantPassword) return { role: 'accountant', name: 'المحاسب' };
  const named = (s.cashiers || []).find((c) => c.pin && c.pin === p);
  if (named) return { role: 'cashier', name: named.name };
  // كلمة الكاشير العامة (لو مش مطلوب كاشير باسمه)
  if (!s.requireNamedCashier && p && p === s.pin) return { role: 'cashier', name: 'كاشير' };
  return null;
}

// النسخ الاحتياطي اليومي التلقائي على جوجل درايف العميل (عبر Apps Script)
// بيتبعت مرة واحدة في اليوم، والسكريبت بيحتفظ بآخر 7 نسخ فقط فمفيش استهلاك مساحة زيادة
export async function runDailyBackup() {
  if (typeof window === 'undefined') return;
  const s = getSettings();
  if (!s.backupUrl) return;
  const today = new Date().toDateString();
  if (localStorage.getItem('saqqa_last_backup') === today) return;
  try {
    await fetch(s.backupUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain' },
      body: exportBackup(),
    });
    localStorage.setItem('saqqa_last_backup', today);
  } catch {
    // هنحاول تاني في الفتحة الجاية
  }
}

// ---------- سجل العمليات (للأدمن) ----------
export function logAudit(action, details) {
  if (typeof window === 'undefined') return;
  const list = loadLocal(KEYS.audit, []);
  const row = {
    id: uid(),
    at: todayISO(),
    role: ({ admin: 'أدمن', accountant: 'محاسب' })[getRole()] || getCashierName() || 'كاشير',
    action,
    details,
    updated_at: todayISO(),
  };
  list.push(row);
  if (list.length > 1500) list.splice(0, list.length - 1500);
  saveLocal(KEYS.audit, list);
  queuePush('audit', 'upsert', row);
}

// صفحة سجل العمليات: نجيب آخر ١٠٠٠ عملية من كل الأجهزة — طلب واحد وقت فتح الصفحة بس
export async function fetchAuditCloud() {
  const client = getSupabase();
  if (!client) return false;
  try {
    const { data, error } = await withTimeout(noRetry(
      client.from('audit').select('id,data').order('updated_at', { ascending: false }).limit(1000)
    ), 20000, 'audit');
    if (error || !data) return false;
    const byId = new Map(loadLocal(KEYS.audit, []).map((r) => [r.id, r]));
    for (const row of data) if (!byId.has(row.id)) byId.set(row.id, { ...row.data, id: row.id });
    const list = [...byId.values()].sort((a, b) => (a.at || '').localeCompare(b.at || ''));
    if (list.length > 1500) list.splice(0, list.length - 1500);
    saveLocal(KEYS.audit, list);
    return true;
  } catch {
    return false;
  }
}

export function listAudit() {
  return loadLocal(KEYS.audit, []).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}

export function saveSettings(s) {
  const merged = { ...getSettings(), ...s, updated_at: todayISO() };
  if (credsOnServer()) dropLocalSecrets(merged);
  logAudit('تعديل إعدادات', 'تم حفظ إعدادات النظام');
  saveLocal(KEYS.settings, merged);
  const client = getSupabase();
  if (client) {
    // بنرفع الإعدادات من غير كلمات السر (بتفضل محلية على كل جهاز)
    client.from('settings').upsert({ id: 'main', data: stripSecrets(merged), updated_at: merged.updated_at }).then(() => {});
  }
  return merged;
}

// ---------- الأصناف ----------
// إزالة تكرار الأصناف بنفس الكود (بيحصل لو اترفعت من أكتر من جهاز) — نبقي الأحدث
function dedupByCode(list) {
  const byCode = new Map();
  for (const p of list) {
    const k = String(p.code);
    const prev = byCode.get(k);
    if (!prev || (p.updated_at || '') > (prev.updated_at || '')) byCode.set(k, p);
  }
  return [...byCode.values()];
}

export function listProducts() {
  return dedupByCode(loadLocal(KEYS.products, []));
}

// تنظيف تكرار الأصناف من التخزين المحلي والسحابة (للأدمن) — بيرجع كام صنف اتشال
export async function cleanupDuplicateProducts() {
  const all = loadLocal(KEYS.products, []);
  const keep = dedupByCode(all);
  const keepIds = new Set(keep.map((p) => p.id));
  const removed = all.filter((p) => !keepIds.has(p.id));
  saveLocal(KEYS.products, keep);
  const client = getSupabase();
  if (client && removed.length) {
    const ids = removed.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 200) {
      await client.from('products').delete().in('id', ids.slice(i, i + 200));
    }
  }
  if (removed.length) logAudit('تنظيف مكرر', `تم حذف ${removed.length} صنف مكرر`);
  return removed.length;
}

// استيراد مجمع سريع (لملفات PDF/إكسل الكبيرة) مع شريط تقدم "تم كذا من أصل كذا"
// الموجود (بالكود أو الاسم) بيتحدث سعره — الجديد بس اللي بيتضاف: مفيش تكرار أبداً
export async function bulkImportProducts(rows, onProgress) {
  const list = listProducts();
  const byCode = new Map(list.map((p) => [String(p.code).trim(), p]));
  const byName = new Map(list.map((p) => [nameMatchKey(p.name), p]));
  const now = todayISO();
  const touched = [];
  let added = 0;
  let updated = 0;
  let done = 0;
  let nextCode = list.reduce((m, p) => Math.max(m, Number(p.code) || 0), 0) + 1;
  for (const r of rows) {
    const code = String(r.code || '').trim();
    const existing = (code && byCode.get(code)) || byName.get(nameMatchKey(r.name)) || null;
    if (existing) {
      const upd = { ...existing, price: Number(r.price) || existing.price, updated_at: now };
      if (r.cost !== undefined && r.cost !== '') upd.cost = Number(r.cost) || existing.cost || 0;
      if (r.stock !== undefined && r.stock !== '') upd.stock = Number(r.stock) || 0;
      const i = list.findIndex((p) => p.id === existing.id);
      if (i >= 0) list[i] = upd;
      byCode.set(String(upd.code).trim(), upd);
      byName.set(nameMatchKey(upd.name), upd);
      touched.push(upd);
      updated++;
    } else {
      const row = {
        id: uid(),
        code: code || String(nextCode++),
        name: cleanProductName(r.name),
        price: Number(r.price) || 0,
        cost: Number(r.cost) || 0,
        stock: Number(r.stock) || 0,
        barcode: '',
        category: r.supplier || 'أدوات منزلية',
        updated_at: now,
      };
      list.push(row);
      byCode.set(String(row.code), row);
      byName.set(nameMatchKey(row.name), row);
      touched.push(row);
      added++;
    }
    done++;
    if (done % 50 === 0) {
      onProgress?.(done, rows.length);
      await new Promise((res) => setTimeout(res, 0)); // نسيب الشاشة تحدّث العداد
    }
  }
  saveLocal(KEYS.products, list);
  onProgress?.(rows.length, rows.length);
  // رفع دفعات كبيرة للسحابة — ولو النت واقع بيتحط في الطابور ويتبعت لما يرجع
  const client = getSupabase();
  const upRows = touched.map((p) => ({ id: p.id, data: p, updated_at: p.updated_at }));
  let pushed = false;
  if (client) {
    try {
      for (let i = 0; i < upRows.length; i += 400) {
        const { error } = await client.from('products').upsert(upRows.slice(i, i + 400));
        if (error) throw error;
      }
      pushed = true;
    } catch {}
  }
  if (!pushed) for (const p of touched) queuePush('products', 'upsert', p);
  logAudit('استيراد أصناف', `${added} صنف جديد و${updated} تحديث سعر`);
  return { added, updated };
}

// حذف كل الأصناف (زر الأدمن) — محلياً ومن السحابة، وبينتشر لكل الأجهزة عن طريق علامة في الإعدادات
export async function deleteAllProducts() {
  const n = loadLocal(KEYS.products, []).length;
  saveLocal(KEYS.products, []);
  const now = todayISO();
  if (typeof window !== 'undefined') {
    localStorage.setItem('saqqa_wipe_seen', now);
    localStorage.setItem('saqqa_seed_v', '999'); // متتحملش القائمة المدمجة تاني بعد الحذف
  }
  saveSettings({ productsWipedAt: now });
  const client = getSupabase();
  if (client) {
    try {
      const ids = [];
      for (let from = 0; from < 100000; from += 1000) {
        const { data, error } = await client.from('products').select('id').range(from, from + 999);
        if (error || !data) break;
        ids.push(...data.map((r) => r.id));
        if (data.length < 1000) break;
      }
      for (let i = 0; i < ids.length; i += 300) {
        await client.from('products').delete().in('id', ids.slice(i, i + 300));
      }
    } catch {}
  }
  logAudit('حذف كل الأصناف', `تم حذف ${n} صنف بواسطة الأدمن`);
  return n;
}

// تعبئة "سعر النقدي" بالجملة = سعر البيع + نسبة% — بدل ما تملاه صنف صنف
// mode: 'empty' يطبّق على اللي سعره النقدي فاضي بس · 'all' على الكل
export function bulkSetRetailPrice(pct, mode = 'empty') {
  const list = loadLocal(KEYS.products, []);
  const factor = 1 + (Number(pct) || 0) / 100;
  const now = todayISO();
  const touched = [];
  let changed = 0;
  for (const p of list) {
    const base = Number(p.price) || 0;
    if (base <= 0) continue; // مفيش سعر بيع نبني عليه
    if (mode === 'empty' && Number(p.priceRetail) > 0) continue; // مش بنلمس المملوء
    const rp = Math.round(base * factor * 100) / 100;
    if (rp !== Number(p.priceRetail)) {
      p.priceRetail = rp;
      p.updated_at = now;
      touched.push(p);
      changed++;
    }
  }
  if (changed) {
    saveLocal(KEYS.products, list);
    queuePushMany('products', touched);
    logAudit('تعبئة سعر النقدي', `تعبئة سعر النقدي لـ ${changed} صنف (سعر البيع + ${pct}%)`);
  }
  return changed;
}

// تعديل خانات في أصناف كتير مرة واحدة — patches: Map(id → { خانة: قيمة })
// بيتطبق على آخر نسخة من الصنف، فالخانات اللي ماتلمستش بتفضل زي ما هي
export function bulkPatchProducts(patches, action, details) {
  const list = loadLocal(KEYS.products, []);
  const now = todayISO();
  const touched = [];
  for (let i = 0; i < list.length; i++) {
    const patch = patches.get(list[i].id);
    if (!patch) continue;
    list[i] = { ...list[i], ...patch, updated_at: now };
    touched.push(list[i]);
  }
  if (!touched.length) return 0;
  if (!saveLocal(KEYS.products, list)) throw new Error('تخزين الجهاز اتملى — التعديل ما اتحفظش');
  queuePushMany('products', touched);
  logAudit(action, details || `${touched.length} صنف`);
  return touched.length;
}

// حذف مجموعة أصناف محددة مرة واحدة (أسرع بكتير من الحذف واحد واحد)
// لو المحدد هو كل الأصناف بيتحول تلقائياً لحذف الكل (اللي بينتشر لكل الأجهزة)
export async function deleteProductsBulk(ids) {
  const set = new Set(ids);
  const all = loadLocal(KEYS.products, []);
  const keep = all.filter((p) => !set.has(p.id));
  if (!keep.length && all.length) return deleteAllProducts();
  saveLocal(KEYS.products, keep);
  const arr = [...set];
  const client = getSupabase();
  let done = false;
  if (client) {
    try {
      for (let i = 0; i < arr.length; i += 300) {
        const { error } = await client.from('products').delete().in('id', arr.slice(i, i + 300));
        if (error) throw error;
      }
      done = true;
    } catch {}
  }
  if (!done) for (const id of arr) queuePush('products', 'delete', { id });
  logAudit('حذف أصناف', `تم حذف ${arr.length} صنف محدد`);
  return arr.length;
}

// لو الأدمن حذف كل الأصناف من جهاز — باقي الأجهزة بتمسح نسختها المحلية برضه أول ما تزامن
export function applyProductsWipe() {
  if (typeof window === 'undefined') return;
  const wipedAt = getSettings().productsWipedAt || '';
  if (!wipedAt) return;
  if (localStorage.getItem('saqqa_wipe_seen') === wipedAt) return;
  const list = loadLocal(KEYS.products, []).filter((p) => (p.updated_at || '') > wipedAt);
  saveLocal(KEYS.products, list);
  localStorage.setItem('saqqa_wipe_seen', wipedAt);
  localStorage.setItem('saqqa_seed_v', '999');
}

export function saveProduct(p) {
  const list = listProducts();
  const row = { ...p, id: p.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) {
    if (Number(list[i].price) !== Number(row.price)) {
      logAudit('تعديل سعر', `${row.name}: من ${list[i].price} إلى ${row.price}`);
    }
    list[i] = row;
  } else {
    list.push(row);
    logAudit('إضافة صنف', `${row.name} (كود ${row.code}) بسعر ${row.price}`);
  }
  saveLocal(KEYS.products, list);
  queuePush('products', 'upsert', row);
  // الصورة بتترفع ملف على Storage (لو فيه نت) — والصنف بيشيل اللينك بس بدل الصورة كلها
  if (typeof row.image === 'string' && row.image.startsWith('data:')) setTimeout(() => migrateProductImages(5), 0);
  return row;
}

// ---------- صور الأصناف على Storage ----------
// قبل كده الصورة كانت جوه بيانات الصنف (base64) فكانت بتتسحب وتترفع مع كل مزامنة.
// دلوقتي بتترفع مرة واحدة كملف، والصنف بيشيل اللينك بس (بضع حروف). الصور القديمة بتتنقل لوحدها.
const IMG_BUCKET = 'products';
let _imgBusy = false;
function dataUrlToBlob(d) {
  const [head, b64] = String(d).split(',');
  const type = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64 || '');
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}
export async function migrateProductImages(max = 20) {
  const client = getSupabase();
  if (!client || _imgBusy || typeof window === 'undefined') return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const todo = listProducts().filter((p) => typeof p.image === 'string' && p.image.startsWith('data:')).slice(0, max);
  if (!todo.length || !(await hasStaffSession())) return 0;
  _imgBusy = true;
  let n = 0;
  try {
    for (const p of todo) {
      const blob = dataUrlToBlob(p.image);
      const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      const path = `p/${String(p.id).replace(/[^\w-]/g, '')}-${Date.now()}.${ext}`;
      const up = await withTimeout(client.storage.from(IMG_BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false }), 30000, 'img').catch(() => null);
      if (!up || up.error) break; // نت/صلاحية — نحاول تاني بعدين
      const url = client.storage.from(IMG_BUCKET).getPublicUrl(path).data?.publicUrl;
      if (!url) break;
      const cur = listProducts().find((x) => x.id === p.id);
      if (!cur || cur.image !== p.image) continue; // اتعدل في النص — هيترفع في اللفة الجاية
      saveProduct({ ...cur, image: url });
      n++;
    }
  } finally {
    _imgBusy = false;
  }
  return n;
}

export function deleteProduct(id) {
  const p = listProducts().find((x) => x.id === id);
  if (p) logAudit('حذف صنف', `${p.name} (كود ${p.code})`);
  saveLocal(KEYS.products, listProducts().filter((x) => x.id !== id));
  queuePush('products', 'delete', { id });
}

export function findProduct(codeOrBarcode) {
  const q = String(codeOrBarcode || '').trim();
  if (!q) return null;
  return listProducts().find((p) => String(p.code) === q || String(p.barcode || '') === q) || null;
}

export function adjustStock(code, delta) {
  const list = listProducts();
  const i = list.findIndex((p) => String(p.code) === String(code));
  if (i < 0) return;
  list[i] = { ...list[i], stock: (Number(list[i].stock) || 0) + delta, updated_at: todayISO() };
  saveLocal(KEYS.products, list);
  queuePush('products', 'upsert', list[i]);
}

// ---------- العملاء ----------
export function listCustomers() {
  return loadLocal(KEYS.customers, []);
}

export function saveCustomer(c) {
  const list = listCustomers();
  const row = { ...c, id: c.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.customers, list);
  queuePush('customers', 'upsert', row);
  return row;
}

export function deleteCustomer(id) {
  saveLocal(KEYS.customers, listCustomers().filter((x) => x.id !== id));
  queuePush('customers', 'delete', { id });
}

// استيراد عملاء مجمّع (من PDF/إكسل) — الموجود بيتحدّث مش بيتكرر
// المطابقة بالتليفون الأول، وبعدين بالاسم — مفيش تكرار
export async function bulkImportCustomers(rows, onProgress) {
  const list = listCustomers();
  const byPhone = new Map(list.filter((c) => c.phone).map((c) => [String(c.phone).replace(/[^0-9]/g, ''), c]));
  const byName = new Map(list.map((c) => [String(c.name || '').replace(/\s+/g, ''), c]));
  const now = todayISO();
  const touched = [];
  let added = 0, updated = 0, done = 0;
  for (const r of rows) {
    const name = String(r.name || '').trim();
    if (!name) { done++; continue; }
    const phone = String(r.phone || '').replace(/[^0-9]/g, '');
    const existing = (phone && byPhone.get(phone)) || byName.get(name.replace(/\s+/g, '')) || null;
    if (existing) {
      const upd = { ...existing, updated_at: now };
      if (phone && !existing.phone) upd.phone = phone;
      if (r.address && !existing.address) upd.address = r.address;
      const i = list.findIndex((c) => c.id === existing.id);
      if (i >= 0) list[i] = upd;
      if (upd.phone) byPhone.set(upd.phone, upd);
      byName.set(name.replace(/\s+/g, ''), upd);
      touched.push(upd);
      updated++;
    } else {
      const row = {
        id: uid(),
        name,
        phone,
        address: r.address || '',
        openingBalance: Number(r.balance) || 0,
        priceType: 'نقدي',
        updated_at: now,
      };
      list.push(row);
      if (phone) byPhone.set(phone, row);
      byName.set(name.replace(/\s+/g, ''), row);
      touched.push(row);
      added++;
    }
    done++;
    if (done % 50 === 0) { onProgress?.(done, rows.length); await new Promise((res) => setTimeout(res, 0)); }
  }
  saveLocal(KEYS.customers, list);
  onProgress?.(rows.length, rows.length);
  const client = getSupabase();
  let pushed = false;
  if (client) {
    try {
      const up = touched.map((c) => ({ id: c.id, data: c, updated_at: c.updated_at }));
      for (let i = 0; i < up.length; i += 400) {
        const { error } = await client.from('customers').upsert(up.slice(i, i + 400));
        if (error) throw error;
      }
      pushed = true;
    } catch {}
  }
  if (!pushed) for (const c of touched) queuePush('customers', 'upsert', c);
  logAudit('استيراد عملاء', `${added} عميل جديد و${updated} تحديث`);
  return { added, updated };
}

// ---------- الفواتير ----------
export function listInvoices() {
  return loadLocal(KEYS.invoices, []).sort((a, b) => (b.number || 0) - (a.number || 0));
}

export function getInvoice(id) {
  return listInvoices().find((x) => x.id === id) || null;
}

export function nextInvoiceNumber() {
  const s = getSettings();
  const invoices = listInvoices();
  const maxNum = invoices.reduce((m, inv) => Math.max(m, Number(inv.number) || 0), 0);
  return Math.max(maxNum + 1, Number(s.invoiceStart) || 1);
}

export function saveInvoice(inv, { allowShortage = false } = {}) {
  const list = loadLocal(KEYS.invoices, []);
  const row = { ...inv, id: inv.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((x) => x.id === row.id);
  const isNew = i < 0;
  if (isNew && row.type !== 'مرتجع') {
    assertInvoicePayment(row); assertSaleStock(row.items, listProducts(), null, allowShortage);
    if (row.sourceOrderId && list.some(x=>x.sourceOrderId===row.sourceOrderId)) throw new Error('الطلب ده اتحول لفاتورة بالفعل');
    if (list.some(x=>String(x.number)===String(row.number))) throw new Error('رقم الفاتورة مستخدم بالفعل — افتح فاتورة جديدة');
  }
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.invoices, list);
  queuePush('invoices', 'upsert', row);
  // خصم المخزون عند إنشاء فاتورة جديدة (stockQty بتحسب العبوات: كرتونة = 12 قطعة مثلاً)
  if (isNew && row.type !== 'مرتجع') {
    for (const it of row.items || []) adjustStock(it.code, -(Number(it.stockQty ?? it.qty) || 0));
  }
  if (isNew && row.type === 'مرتجع') {
    for (const it of row.items || []) adjustStock(it.code, Number(it.stockQty ?? it.qty) || 0);
  }
  if (isNew && allowShortage && row.type !== 'مرتجع') logAudit('بيع برصيد غير كافٍ', `فاتورة ${row.number} — تأكيد البيع رغم نقص الرصيد المسجل`);
  if (isNew) logAudit('فاتورة بيع', `فاتورة ${row.number} لـ ${row.customer?.name} بصافي ${row.totals?.net}`);
  return row;
}

// تعديل فاتورة محفوظة: بنرجّع مخزون الأصناف القديمة وبنخصم الجديدة (فرق التعديل بيتحسب صح)
function assertInvoiceUnlinked(inv) {
  if (!inv || inv.type === 'مرتجع') return;
  const all = listInvoices();
  const linkedReturn = all.some(r=>r.type==='مرتجع' && (r.refId ? r.refId===inv.id : r.refNumber===inv.number && r.customer?.name===inv.customer?.name));
  const linkedPayment = listPayments().some(p=>(p.applied||[]).some(a=>a.invoiceId===inv.id));
  if (linkedReturn || linkedPayment || inv.settledInto || Number(inv.totals?.prevBalance)>0)
    throw new Error('الفاتورة مرتبطة بمرتجع أو تحصيل أو حساب سابق — راجع المحاسب قبل التعديل أو الحذف');
}
export function updateInvoice(inv, { allowShortage = false } = {}) {
  const old = getInvoice(inv.id);
  if (!old) return saveInvoice(inv, { allowShortage });
  assertInvoiceUnlinked(old);
  assertInvoicePayment({ ...old, ...inv });
  if (old.type !== 'مرتجع' && (inv.type ?? old.type) !== 'مرتجع') assertSaleStock(inv.items ?? old.items, listProducts(), old, allowShortage);
  const oldSign = old.type === 'مرتجع' ? -1 : 1;
  for (const it of old.items || []) adjustStock(it.code, oldSign * (Number(it.stockQty ?? it.qty) || 0));
  const row = { ...old, ...inv, updated_at: todayISO() };
  const list = loadLocal(KEYS.invoices, []);
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.invoices, list);
  queuePush('invoices', 'upsert', row);
  const newSign = row.type === 'مرتجع' ? 1 : -1;
  for (const it of row.items || []) adjustStock(it.code, newSign * (Number(it.stockQty ?? it.qty) || 0));
  if (allowShortage) logAudit('بيع برصيد غير كافٍ', `تعديل فاتورة ${row.number} — تأكيد البيع رغم نقص الرصيد المسجل`);
  logAudit('تعديل فاتورة', `فاتورة ${row.number} لـ ${row.customer?.name} — الصافي بقى ${row.totals?.net}`);
  return row;
}

export function deleteInvoice(id) {
  const inv = getInvoice(id);
  assertInvoiceUnlinked(inv);
  if (inv?.type === 'مرتجع') assertSaleStock(inv.items, listProducts());
  if (inv && inv.type !== 'مرتجع') {
    for (const it of inv.items || []) adjustStock(it.code, Number(it.stockQty ?? it.qty) || 0);
  }
  if (inv && inv.type === 'مرتجع') undoReturn(inv);
  if (inv) logAudit(inv.type === 'مرتجع' ? 'حذف مرتجع' : 'حذف فاتورة', `${inv.type === 'مرتجع' ? 'مرتجع' : 'فاتورة'} ${inv.number} لـ ${inv.customer?.name} بصافي ${inv.totals?.net}`);
  saveLocal(KEYS.invoices, loadLocal(KEYS.invoices, []).filter((x) => x.id !== id));
  queuePush('invoices', 'delete', { id });
}

// ---------- سندات القبض (تحصيل دفعات) ----------
export function listPayments() {
  return loadLocal(KEYS.payments, []).sort((a, b) => (b.number || 0) - (a.number || 0));
}

export function getPayment(id) {
  return loadLocal(KEYS.payments, []).find((x) => x.id === id) || null;
}

export function nextPaymentNumber() {
  return loadLocal(KEYS.payments, []).reduce((m, p) => Math.max(m, Number(p.number) || 0), 0) + 1;
}

// حفظ سند قبض: المبلغ بيتوزع على أقدم الفواتير المفتوحة (الأقدم أولاً)
// لو فيه targetInvoiceId (تحصيل مندوب لفاتورة معينة) بتتسدد هي الأول
export function savePayment(p) {
  const amount = roundMoney(p.amount);
  if (!Number.isFinite(amount) || amount <= 0 || !String(p.customerName || '').trim() || ['عميل نقدي','نقدي'].includes(String(p.customerName).trim()))
    throw new Error('اختر عميلًا محددًا ومبلغ تحصيل صحيحًا');
  const existing = p.sourceOrderId && listPayments().find(x=>x.sourceOrderId===p.sourceOrderId);
  if (existing) return existing;
  const invoices = loadLocal(KEYS.invoices, []);
  const open = invoices
    .filter((i) => i.type !== 'مرتجع' && i.customer?.name === p.customerName && (Number(i.totals?.remaining) || 0) > 0 && (!p.targetInvoiceId || i.id===p.targetInvoiceId))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  if (p.targetInvoiceId) {
    open.sort((a, b) => (a.id === p.targetInvoiceId ? -1 : b.id === p.targetInvoiceId ? 1 : 0));
  }
  const debt = roundMoney(open.reduce((s,i)=>s+Number(i.totals.remaining),0));
  if (amount > debt) throw new Error('مبلغ التحصيل أكبر من المديونية الحالية — الدفعات المقدمة تحتاج سندًا مستقلًا');
  let left = amount;
  const applied = [];
  for (const inv of open) {
    if (left <= 0) break;
    const rem = Number(inv.totals.remaining) || 0;
    const take = Math.min(rem, left);
    inv.totals = { ...inv.totals, remaining: roundMoney(rem - take) };
    inv.updated_at = todayISO();
    applied.push({ invoiceId: inv.id, invoiceNumber: inv.number, amount: take });
    queuePush('invoices', 'upsert', inv);
    left -= take;
  }
  saveLocal(KEYS.invoices, invoices);
  const row = { ...p, amount, debtBefore: debt, debtAfter: roundMoney(debt - amount), id: p.id || uid(), applied, updated_at: todayISO() };
  const list = loadLocal(KEYS.payments, []);
  list.push(row);
  saveLocal(KEYS.payments, list);
  queuePush('payments', 'upsert', row);
  logAudit('سند قبض', `سند ${row.number} من ${row.customerName} بمبلغ ${row.amount}`);
  return row;
}

// حذف سند (أدمن): بيرجع المبالغ اللي اتوزعت لنفس الفواتير
export function deletePayment(id) {
  const list = loadLocal(KEYS.payments, []);
  const p = list.find((x) => x.id === id);
  if (!p) return;
  const invoices = loadLocal(KEYS.invoices, []);
  for (const ap of p.applied || []) {
    const inv = invoices.find((i) => i.id === ap.invoiceId);
    if (inv) {
      inv.totals = { ...inv.totals, remaining: (Number(inv.totals?.remaining) || 0) + ap.amount };
      inv.updated_at = todayISO();
      queuePush('invoices', 'upsert', inv);
    }
  }
  saveLocal(KEYS.invoices, invoices);
  saveLocal(KEYS.payments, list.filter((x) => x.id !== id));
  queuePush('payments', 'delete', { id });
  logAudit('حذف سند قبض', `سند ${p.number} من ${p.customerName} بمبلغ ${p.amount}`);
}

// ---------- المصاريف اليومية (أكل، انتقالات، ...) ----------
export function listExpenses() {
  return loadLocal(KEYS.expenses, []).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

// مصروف اتدفع من بره الدرج (تحويل/خزنة صاحب المحل)؟ بيتحسب في الأرباح بس مابينقصش الدرج
export const isCashExpense = (e) => !e.method || e.method === 'نقدي';

export function saveExpense(x) {
  const list = loadLocal(KEYS.expenses, []);
  const row = { ...x, id: x.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((e) => e.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.expenses, list);
  queuePush('expenses', 'upsert', row);
  logAudit('مصروف', `${row.desc} — ${row.amount}${row.name ? ` (${row.name})` : ''}`);
  return row;
}

export function deleteExpense(id) {
  const x = loadLocal(KEYS.expenses, []).find((e) => e.id === id);
  if (x) logAudit('حذف مصروف', `${x.desc} — ${x.amount}`);
  saveLocal(KEYS.expenses, loadLocal(KEYS.expenses, []).filter((e) => e.id !== id));
  queuePush('expenses', 'delete', { id });
}

// أسماء المندوبين المستخدمة قبل كده (للاقتراح)
export function listReps() {
  const names = new Set();
  for (const inv of listInvoices()) if (inv.rep) names.add(inv.rep);
  return [...names];
}

// ---------- الموردين والمشتريات ----------
export function listSuppliers() {
  return loadLocal(KEYS.suppliers, []);
}

export function saveSupplier(sp) {
  const list = listSuppliers();
  const row = { ...sp, id: sp.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.suppliers, list);
  queuePush('suppliers', 'upsert', row);
  return row;
}

export function deleteSupplier(id) {
  const list = listSuppliers().filter((x) => x.id !== id);
  saveLocal(KEYS.suppliers, list);
  queuePush('suppliers', 'delete', { id });
}

// أسماء الموردين الحقيقية موجودة على كل صنف (خانة المورد = category)، مش في جدول الموردين لوحده.
// الدالة دي بتجمع كل أسماء الموردين من الأصناف + جدول الموردين مع رقم كل واحد وعدد أصنافه.
export function listAllSuppliers() {
  const table = listSuppliers();
  const phoneByName = new Map(table.map((s) => [String(s.name).trim(), s]));
  const countByName = new Map();
  for (const p of listProducts()) {
    const c = String(p.category || '').trim();
    if (!c || c === 'أدوات منزلية') continue;
    countByName.set(c, (countByName.get(c) || 0) + 1);
  }
  const names = new Set([...countByName.keys(), ...phoneByName.keys()]);
  return [...names]
    .map((name) => {
      const rec = phoneByName.get(name);
      return {
        id: rec?.id || 'cat:' + name, // 'cat:' = مورد جايّ من الأصناف لسه مالوش سجل هاتف
        name,
        phone: rec?.phone || '',
        count: countByName.get(name) || 0,
        hasRecord: !!rec,
      };
    })
    .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'ar'));
}

// تغيير اسم مورد: بيحدّث سجل الهاتف + كل الأصناف اللي اسم موردها القديم لحد الجديد
export function renameSupplier(oldName, newName, phone) {
  const on = String(oldName).trim(), nn = String(newName).trim();
  if (!nn) return 0;
  // 1) سجل الهاتف
  const table = listSuppliers();
  let rec = table.find((s) => String(s.name).trim() === on);
  if (rec) saveSupplier({ ...rec, name: nn, phone: phone ?? rec.phone });
  else saveSupplier({ name: nn, phone: phone || '' });
  // 2) كل الأصناف اللي موردها كان الاسم القديم
  if (on !== nn) {
    const all = loadLocal(KEYS.products, []);
    const now = todayISO();
    let n = 0;
    for (let i = 0; i < all.length; i++) {
      if (String(all[i].category || '').trim() === on) {
        all[i] = { ...all[i], category: nn, updated_at: now };
        queuePush('products', 'upsert', all[i]);
        n++;
      }
    }
    if (n) saveLocal(KEYS.products, all);
    return n;
  }
  return 0;
}

// تحديث رقم هاتف مورد بالاسم (من غير ما نغيّر الأصناف)
export function setSupplierPhone(name, phone) {
  const nm = String(name).trim();
  const table = listSuppliers();
  const rec = table.find((s) => String(s.name).trim() === nm);
  if (rec) saveSupplier({ ...rec, phone });
  else saveSupplier({ name: nm, phone });
}

// طلبات البضاعة (بدون أسعار) متخزنة مع المشتريات بعلامة kind='طلب' — فواتير الشراء الفعلية من غيرها
// نفس الجدول فيه كمان دفعات الموردين (kind='دفع') ومرتجعات المشتريات (kind='مرتجع')
const isRealPurchase = (p) => !p.kind || p.kind === 'شراء';

export function listPurchases() {
  return loadLocal(KEYS.purchases, [])
    .filter(isRealPurchase)
    .sort((a, b) => (b.number || 0) - (a.number || 0));
}

export function nextPurchaseNumber() {
  return loadLocal(KEYS.purchases, [])
    .filter(isRealPurchase)
    .reduce((m, p) => Math.max(m, Number(p.number) || 0), 0) + 1;
}

// ---------- طلبات بضاعة من الموردين (بدون أسعار) ----------
export function listOrders() {
  return loadLocal(KEYS.purchases, [])
    .filter((p) => p.kind === 'طلب')
    .sort((a, b) => (b.number || 0) - (a.number || 0));
}

export function getOrder(id) {
  return loadLocal(KEYS.purchases, []).find((p) => p.id === id && p.kind === 'طلب') || null;
}

export function nextOrderNumber() {
  return listOrders().reduce((m, p) => Math.max(m, Number(p.number) || 0), 0) + 1;
}

export function saveOrder(o) {
  const list = loadLocal(KEYS.purchases, []);
  const row = { ...o, kind: 'طلب', id: o.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.purchases, list);
  queuePush('purchases', 'upsert', row);
  if (row.supplier?.name && !listSuppliers().find((s) => s.name === row.supplier.name)) {
    saveSupplier({ name: row.supplier.name, phone: row.supplier.phone || '' });
  }
  logAudit('طلب بضاعة', `طلب ${row.number} من ${row.supplier?.name} — ${row.items?.length || 0} صنف`);
  return row;
}

export function setOrderStatus(id, status) {
  const list = loadLocal(KEYS.purchases, []);
  const i = list.findIndex((x) => x.id === id && x.kind === 'طلب');
  if (i < 0) return null;
  list[i] = { ...list[i], status, updated_at: todayISO() };
  saveLocal(KEYS.purchases, list);
  queuePush('purchases', 'upsert', list[i]);
  return list[i];
}

export function deleteOrder(id) {
  const x = getOrder(id);
  if (!x) return;
  logAudit('حذف طلب بضاعة', `طلب ${x.number} من ${x.supplier?.name}`);
  saveLocal(KEYS.purchases, loadLocal(KEYS.purchases, []).filter((p) => p.id !== id));
  queuePush('purchases', 'delete', { id });
}

// ---------- سجلات إضافية (شيكات، أقساط، موظفين، شهور المرتبات) ----------
// كلها في جدول واحد (extras) عشان المزامنة تفضل خفيفة: طلب واحد بدل جدول لكل نوع
export function listExtras(kind) {
  return loadLocal(KEYS.extras, []).filter((x) => x.kind === kind);
}
export function getExtra(id) {
  return loadLocal(KEYS.extras, []).find((x) => x.id === id) || null;
}
export function saveExtras(rows) {
  const list = loadLocal(KEYS.extras, []);
  const at = new Map(list.map((x, i) => [x.id, i]));
  const now = todayISO();
  const out = rows.map((x) => ({ ...x, id: x.id || uid(), updated_at: now }));
  for (const row of out) {
    if (at.has(row.id)) list[at.get(row.id)] = row;
    else list.push(row);
  }
  if (!saveLocal(KEYS.extras, list)) throw new Error('تخزين الجهاز اتملى — ما اتحفظش');
  queuePushMany('extras', out);
  return out;
}
export function deleteExtra(id) {
  saveLocal(KEYS.extras, loadLocal(KEYS.extras, []).filter((x) => x.id !== id));
  queuePush('extras', 'delete', { id });
}
// السجلات دي بتترفع ولا محفوظة على الجهاز ده بس؟ (محتاجة دخول أونلاين بكلمة السر مرة)
export async function extrasLocalOnly() {
  if (!getSupabase()) return true;
  return isHeld('extras', await hasStaffSession());
}

// ---------- عروض الأسعار (Quotations) ----------
export function listQuotes() {
  return loadLocal(KEYS.quotes, []).sort((a, b) => (b.number || 0) - (a.number || 0));
}
export function getQuote(id) {
  return loadLocal(KEYS.quotes, []).find((q) => q.id === id) || null;
}
export function nextQuoteNumber() {
  return listQuotes().reduce((m, q) => Math.max(m, Number(q.number) || 0), 0) + 1;
}
export function saveQuote(q) {
  const list = loadLocal(KEYS.quotes, []);
  const row = { ...q, id: q.id || uid(), updated_at: todayISO() };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row; else list.push(row);
  saveLocal(KEYS.quotes, list);
  queuePush('quotes', 'upsert', row);
  logAudit('عرض سعر', `عرض سعر ${row.number} لـ ${row.customer?.name || ''} — ${row.items?.length || 0} صنف`);
  return row;
}
export function setQuoteStatus(id, status) {
  const list = loadLocal(KEYS.quotes, []);
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return null;
  list[i] = { ...list[i], status, updated_at: todayISO() };
  saveLocal(KEYS.quotes, list);
  queuePush('quotes', 'upsert', list[i]);
  return list[i];
}
export function deleteQuote(id) {
  saveLocal(KEYS.quotes, loadLocal(KEYS.quotes, []).filter((q) => q.id !== id));
  queuePush('quotes', 'delete', { id });
}

// ---------- طلبات المتجر (من التجار أونلاين) ----------
// دي بتيجي من أجهزة التجار مش من أجهزة المحل، فبتتخزن في السحابة مباشرة
// وبتظهر في صفحة "طلبات المتجر" عند المحل (بتتزامن على كل الأجهزة)

// تأكيد إن فيه جلسة قبل الكتابة (مهم بعد تشديد الحماية على السحابة)
async function ensureSession() {}

// التاجر بيبعت طلبه → بيتخزن في السحابة ويوصل للمحل
export async function submitStoreOrder(order) {
  const client = getSupabase();
  if (!client) throw new Error('مفيش اتصال بالإنترنت دلوقتي — جرب تاني');
  const row = { ...order, id: order.id || uid() };
  // المندوب اللي داخل بكوده: السيرفر بيحط اسمه من التوكن (محدش يبعت باسم غيره)
  if (row.source === 'مندوب' && repTokenLocal()) {
    const q = await withTimeout(noRetry(client.rpc('saqqa_rep_submit', { p_token: repTokenLocal(), p_row: row })), 20000, 'rep');
    if (!q.error && q.data?.ok) return q.data.row || row;
    if (!q.error && q.data?.error === 'auth') throw Object.assign(new Error('ادخل بكودك تاني عشان الطلب يتبعت'), { auth: true });
    if (!q.error || !(q.error.code === 'PGRST202' || /Could not find the function/i.test(q.error.message || ''))) {
      throw new Error(q.error?.message || 'الطلب ماتقبلش — راجع بياناته');
    }
  }
  // دالة على السيرفر بتضيف الطلب بس (مايقدرش يعدّل طلب موجود ولا يقرا الطلبات)
  const old = noRetry(client.rpc('saqqa_submit_order', { p_row: row }));
  const r = await (order.id ? withTimeout(old, 20000, 'order') : old); // من غير رقم ثابت، المحاولة التانية كانت هتسجله مرتين
  if (!r.error && r.data?.ok) return r.data.row || row;
  if (r.error && (r.error.code === 'PGRST202' || /Could not find the function/i.test(r.error.message || ''))) {
    const full = { ...row, status: 'جديد', createdAt: new Date().toISOString() };
    const { error } = await client.from('store_orders').upsert({ id: full.id, data: full, updated_at: full.createdAt });
    if (!error) return full;
    if (isMissingTable(error)) throw new Error('استقبال الطلبات لسه مش متفعّل عند المحل — ابعت طلبك واتساب من الزر اللي تحت 👇');
  }
  throw new Error('حصلت مشكلة في الإرسال — ابعت طلبك واتساب من الزر اللي تحت 👇');
}

// هل الخطأ سببه إن الجدول لسه متعملش في السحابة؟ (لازم الأدمن يشغّل كود الجداول)
export function isMissingTable(error) {
  const m = String(error?.message || '') + String(error?.code || '');
  return /schema cache|does not exist|42P01|Could not find the table/i.test(m);
}

// بيرجّع true لو جدول معيّن لسه متعملش في السحابة — عشان نوضّح للأدمن بدل الصمت
export async function cloudTableMissing(table) {
  const client = getSupabase();
  if (!client) return false;
  try {
    const { error } = await client.from(table).select('id').limit(1);
    return !!error && isMissingTable(error);
  } catch {
    return false;
  }
}

// فحص شامل: أنهي جداول ناقصة في السحابة — بيتعرض في لوحة الأدمن
// عشان المستخدم يعرف بالظبط إيه اللي مش بيتزامن بدل ما يخمّن
export const CLOUD_TABLES = [
  { name: 'products', label: 'الأصناف' },
  { name: 'customers', label: 'العملاء' },
  { name: 'invoices', label: 'الفواتير' },
  { name: 'payments', label: 'سندات القبض' },
  { name: 'expenses', label: 'المصاريف' },
  { name: 'suppliers', label: 'الموردين' },
  { name: 'purchases', label: 'المشتريات والطلبات' },
  { name: 'stocktakes', label: 'الجرد' },
  { name: 'daycloses', label: 'إقفال اليومية' },
  { name: 'audit', label: 'سجل العمليات' },
  { name: 'settings', label: 'الإعدادات' },
  { name: 'store_orders', label: 'طلبات الفواتير والتحصيل' },
  { name: 'quotes', label: 'عروض الأسعار' },
  { name: 'extras', label: 'الشيكات والموظفين' },
];

export async function checkCloudTables() {
  const client = getSupabase();
  if (!client) return null;
  // بالتوازي مع مهلة لكل جدول — عشان جدول بطيء مايعلّقش الفحص كله
  return Promise.all(
    CLOUD_TABLES.map(async (t) => {
      try {
        const { error } = await withTimeout(noRetry(client.from(t.name).select('id').limit(1)), 12000, t.name);
        if (!error) return { ...t, ok: true };
        if (isMissingTable(error)) return { ...t, ok: false };
        return { ...t, ok: null }; // السيرفر مارجّعش رد مفهوم — مانقولش "موجود" بالغلط
      } catch {
        // مهلة = مش عارفين. مانقولش "موجود" ولا "ناقص" — الاتنين ممكن يضللوا
        return { ...t, ok: null };
      }
    })
  );
}

// عدد الطلبات الجديدة بس (للبادج) — بدل ما نسحب كل الطلبات بتفاصيلها كل شوية
export async function countNewStoreOrders() {
  const client = getSupabase();
  if (!client || isKnownMissing('store_orders')) return null;
  if (!(await canSync())) return null;
  try {
    await ensureSession(client);
    const { data, error } = await withTimeout(noRetry(client.from('store_orders').select('id')
      .or('data->>status.is.null,data->>status.eq.جديد').limit(500)), 20000, 'orders');
    if (error) { if (isMissingTable(error)) markMissing('store_orders'); return null; }
    return (data || []).length;
  } catch {
    return null;
  }
}

// المحل بيقرا طلبات المتجر من السحابة
export async function fetchStoreOrders() {
  const client = getSupabase();
  if (!client) return [];
  if (!(await canSync())) return [];
  try {
    const { data, error } = await client.from('store_orders').select('id,data').order('updated_at', { ascending: false }).limit(500);
    if (error) return [];
    return (data || []).map((r) => ({ ...r.data, id: r.id }));
  } catch {
    return [];
  }
}

export async function setStoreOrderStatus(id, status) {
  const client = getSupabase();
  if (!client) return;
  await ensureSession(client);
  const { data, error } = await client.from('store_orders').select('data').eq('id', id).single();
  if (error || !data?.data) return false;
  const row = { ...data.data, id, status, updated_at: new Date().toISOString() };
  const result = await client.from('store_orders').update({ data: row, updated_at: row.updated_at }).eq('id', id);
  return !result.error;
}

// الحالة دلوقتي على السحابة (المندوب ممكن يكون لغى الطلب والقايمة لسه مفتوحة) — فاضي لو مفيش وصول
export async function storeOrderStatus(id) {
  const client = getSupabase();
  if (!client) return '';
  try {
    const { data } = await withTimeout(noRetry(client.from('store_orders').select('status:data->>status').eq('id', id).maybeSingle()), 8000, 'st');
    return data?.status || '';
  } catch { return ''; }
}

export async function deleteStoreOrder(id) {
  const client = getSupabase();
  if (!client) return;
  await ensureSession(client);
  await client.from('store_orders').delete().eq('id', id);
}

// فاتورة شراء: بتزود المخزون وبتحدث سعر التكلفة تلقائياً
export function savePurchase(p) {
  const row = { ...p, id: p.id || uid(), updated_at: todayISO() };
  const list = loadLocal(KEYS.purchases, []);
  list.push(row);
  saveLocal(KEYS.purchases, list);
  queuePush('purchases', 'upsert', row);
  // تحديث المخزون والتكلفة
  const products = listProducts();
  for (const it of row.items || []) {
    const i = products.findIndex((x) => String(x.code) === String(it.code));
    if (i >= 0) {
      // متوسط تكلفة متحرّك: التكلفة الجديدة = (مخزون قديم×تكلفة قديمة + كمية×سعر شراء) ÷ المخزون الكلي
      // كده لو اشتريت نفس الصنف بأسعار مختلفة تفضل التكلفة (والأرباح) مضبوطة
      const oldStock = Number(products[i].stock) || 0;
      const oldCost = Number(products[i].cost) || 0;
      const buyQty = Number(it.qty) || 0;
      const buyCost = Number(it.cost) || 0;
      const newStock = oldStock + buyQty;
      let avgCost = buyCost || oldCost;
      if (buyCost > 0 && oldCost > 0 && oldStock > 0 && newStock > 0) {
        avgCost = Math.round(((oldStock * oldCost + buyQty * buyCost) / newStock) * 100) / 100;
      }
      products[i] = {
        ...products[i],
        stock: newStock,
        cost: avgCost,
        updated_at: todayISO(),
      };
      queuePush('products', 'upsert', products[i]);
    } else if (it.name) {
      const np = {
        id: uid(),
        code: it.code,
        name: it.name,
        price: Number(it.cost) || 0,
        cost: Number(it.cost) || 0,
        stock: Number(it.qty) || 0,
        barcode: '',
        category: 'أدوات منزلية',
        updated_at: todayISO(),
      };
      products.push(np);
      queuePush('products', 'upsert', np);
    }
  }
  saveLocal(KEYS.products, products);
  // إضافة المورد تلقائياً لو جديد
  if (row.supplier?.name && !listSuppliers().find((s) => s.name === row.supplier.name)) {
    saveSupplier({ name: row.supplier.name, phone: row.supplier.phone || '' });
  }
  logAudit('فاتورة شراء', `شراء ${row.number} من ${row.supplier?.name} بإجمالي ${row.totals?.net}`);
  return row;
}

// ---------- تاريخ حركة الصنف ----------
// كل حركة على صنف واحد: مين اشتراه وإمتى وبكام، ومنين اشتريناه وبكام
// بيرجع { product, sales, buys, summary } — مرتّبين من الأحدث للأقدم
export function itemHistory(code) {
  const key = String(code || '');
  if (!key) return { product: null, sales: [], buys: [], summary: null };
  const product = listProducts().find((p) => String(p.code) === key) || null;

  const sales = [];
  for (const inv of loadLocal(KEYS.invoices, [])) {
    for (const it of inv.items || []) {
      if (String(it.code) !== key) continue;
      const qty = Number(it.stockQty ?? it.qty) || 0;
      const total = Number(it.total) || 0;
      sales.push({
        id: inv.id,
        date: inv.date,
        number: inv.number,
        customer: inv.customer?.name || 'عميل نقدي',
        phone: inv.customer?.phone || '',
        cashier: inv.cashier || '',
        qty,
        unit: it.unit || '',
        price: Number(it.price) || 0,
        total,
        // سعر القطعة الفعلي بعد الخصم — ده اللي بيتقارن بالتكلفة
        unitNet: qty > 0 ? Math.round((total / qty) * 100) / 100 : 0,
      });
    }
  }

  const buys = [];
  for (const pu of loadLocal(KEYS.purchases, [])) {
    if (!isRealPurchase(pu)) continue; // الطلبات والدفعات مش حركة مخزون (المرتجع بيتعرض في الكشف)
    for (const it of pu.items || []) {
      if (String(it.code) !== key) continue;
      buys.push({
        id: pu.id,
        date: pu.date,
        number: pu.number,
        supplier: pu.supplier?.name || 'مورد',
        qty: Number(it.qty) || 0,
        cost: Number(it.cost) || 0,
      });
    }
  }

  const byDate = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.number || 0) - (a.number || 0);
  sales.sort(byDate);
  buys.sort(byDate);

  const soldQty = sales.reduce((s, x) => s + x.qty, 0);
  const soldValue = sales.reduce((s, x) => s + x.total, 0);
  const boughtQty = buys.reduce((s, x) => s + x.qty, 0);
  const boughtValue = buys.reduce((s, x) => s + x.qty * x.cost, 0);
  const cost = Number(product?.cost) || 0;
  const rnd = (n) => Math.round(n * 100) / 100;

  return {
    product,
    sales,
    buys,
    summary: {
      soldQty,
      soldValue: rnd(soldValue),
      avgSell: soldQty > 0 ? rnd(soldValue / soldQty) : 0,
      minSell: sales.length ? Math.min(...sales.map((x) => x.unitNet)) : 0,
      maxSell: sales.length ? Math.max(...sales.map((x) => x.unitNet)) : 0,
      lastSale: sales[0]?.date || '',
      boughtQty,
      avgBuy: boughtQty > 0 ? rnd(boughtValue / boughtQty) : 0,
      lastBuy: buys[0]?.date || '',
      lastSupplier: buys[0]?.supplier || '',
      cost,
      // الربح المحقق من كل اللي اتباع بالتكلفة الحالية (تقريبي — التكلفة متوسط متحرّك)
      profit: cost > 0 ? rnd(soldValue - soldQty * cost) : null,
      stock: Number(product?.stock) || 0,
      // كام عميل مختلف اشتروه — بيقولك الصنف ده دارج ولا زبون واحد بس بياخده
      customers: new Set(sales.map((x) => x.customer)).size,
    },
  };
}

// ---------- دفع للمورد ومرتجع المشتريات وكشف حساب المورد ----------
function allocateToSupplier(name, amount) {
  // بيخصم المبلغ من فواتير الشراء المفتوحة للمورد، الأقدم الأول
  const list = loadLocal(KEYS.purchases, []);
  const open = list
    .filter((p) => isRealPurchase(p) && p.supplier?.name === name && (Number(p.totals?.remaining) || 0) > 0)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  let left = Number(amount) || 0;
  const applied = [];
  for (const pu of open) {
    if (left <= 0) break;
    const rem = Number(pu.totals.remaining) || 0;
    const take = Math.min(rem, left);
    pu.totals = { ...pu.totals, remaining: Math.round((rem - take) * 100) / 100 };
    pu.updated_at = todayISO();
    applied.push({ purchaseId: pu.id, number: pu.number, amount: take });
    queuePush('purchases', 'upsert', pu);
    left -= take;
  }
  saveLocal(KEYS.purchases, list);
  return { applied, left: Math.round(left * 100) / 100 };
}

function nextKindNumber(kind) {
  return loadLocal(KEYS.purchases, []).filter((p) => p.kind === kind)
    .reduce((m, p) => Math.max(m, Number(p.number) || 0), 0) + 1;
}

export function listSupplierPayments() {
  return loadLocal(KEYS.purchases, []).filter((p) => p.kind === 'دفع')
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

// سند صرف لمورد: بيقلل مديونيتنا ليه — والزيادة بتتسجل رصيد لينا عنده
export function saveSupplierPayment({ supplier, amount, method = 'نقدي', notes = '' }) {
  const amt = Math.round((Number(amount) || 0) * 100) / 100;
  if (!supplier?.name || !(amt > 0)) return null;
  const { applied, left } = allocateToSupplier(supplier.name, amt);
  const row = {
    id: uid(), kind: 'دفع', number: nextKindNumber('دفع'), date: todayISO(),
    supplier: { name: supplier.name, phone: supplier.phone || '' },
    amount: amt, method, notes, applied, advance: left,
    by: getCashierName(), updated_at: todayISO(),
  };
  const list = loadLocal(KEYS.purchases, []);
  list.push(row);
  saveLocal(KEYS.purchases, list);
  queuePush('purchases', 'upsert', row);
  logAudit('دفع لمورد', `سند صرف ${row.number} لـ ${supplier.name} بمبلغ ${amt}`);
  return row;
}

export function listPurchaseReturns() {
  return loadLocal(KEYS.purchases, []).filter((p) => p.kind === 'مرتجع')
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

// مرتجع مشتريات: البضاعة بتخرج من المخزون وقيمتها بتتخصم من حساب المورد،
// ولو مفيش عليه حاجة نخصم منها، الباقي فلوس المورد بيردهالنا كاش
export function savePurchaseReturn({ supplier, items, notes = '', refNumber = null }) {
  const rows = (items || []).filter((it) => it.code && Number(it.qty) > 0);
  if (!supplier?.name || !rows.length) return null;
  const total = Math.round(rows.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.cost) || 0), 0) * 100) / 100;

  const products = listProducts();
  assertSaleStock(rows, products);
  if (rows.some(it => !Number.isFinite(Number(it.cost)) || Number(it.cost) < 0)) throw new Error('راجع تكلفة المرتجع');
  for (const it of rows) {
    const i = products.findIndex((x) => String(x.code) === String(it.code));
    if (i < 0) continue;
    products[i] = { ...products[i], stock: (Number(products[i].stock) || 0) - (Number(it.qty) || 0), updated_at: todayISO() };
    queuePush('products', 'upsert', products[i]);
  }
  saveLocal(KEYS.products, products);

  const { applied, left } = allocateToSupplier(supplier.name, total);
  const row = {
    id: uid(), kind: 'مرتجع', number: nextKindNumber('مرتجع'), date: todayISO(),
    supplier: { name: supplier.name, phone: supplier.phone || '' },
    refNumber, notes,
    items: rows.map((it) => ({
      code: it.code, name: it.name, qty: Number(it.qty) || 0, cost: Number(it.cost) || 0,
      total: Math.round((Number(it.qty) || 0) * (Number(it.cost) || 0) * 100) / 100,
    })),
    total, applied, cashBack: left,
    by: getCashierName(), updated_at: todayISO(),
  };
  const list = loadLocal(KEYS.purchases, []);
  list.push(row);
  saveLocal(KEYS.purchases, list);
  queuePush('purchases', 'upsert', row);
  logAudit('مرتجع مشتريات', `مرتجع ${row.number} لـ ${supplier.name} بقيمة ${total}`);
  return row;
}

// كشف حساب مورد: كل فاتورة شراء ودفعة ومرتجع برصيد تراكمي
// الرصيد الموجب = لسه علينا للمورد
export function supplierStatement(name) {
  const rows = [];
  for (const p of loadLocal(KEYS.purchases, [])) {
    if (p.supplier?.name !== name) continue;
    if (isRealPurchase(p)) {
      const net = Number(p.totals?.net) || 0;
      const paid = Number(p.totals?.paid) || 0;
      rows.push({ date: p.date, desc: `فاتورة شراء ${p.number}`, debit: net, credit: 0 });
      if (paid > 0) rows.push({ date: p.date, desc: `مدفوع مع فاتورة ${p.number}`, debit: 0, credit: paid });
    } else if (p.kind === 'دفع') {
      rows.push({ date: p.date, desc: `سند صرف ${p.number}${p.notes ? ' — ' + p.notes : ''}`, debit: 0, credit: Number(p.amount) || 0 });
    } else if (p.kind === 'مرتجع') {
      rows.push({ date: p.date, desc: `مرتجع مشتريات ${p.number}`, debit: 0, credit: Number(p.total) || 0 });
      if ((Number(p.cashBack) || 0) > 0) rows.push({ date: p.date, desc: `استلمنا كاش من المورد عن مرتجع ${p.number}`, debit: Number(p.cashBack), credit: 0 });
    }
  }
  rows.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  let bal = 0;
  for (const r of rows) { bal = Math.round((bal + r.debit - r.credit) * 100) / 100; r.balance = bal; }
  return { rows, balance: bal };
}

// ---------- كشف حساب الخزينة ----------
// كل فلوس دخلت الدرج أو خرجت منه، برصيد تراكمي — من غير ما حد يحسب بإيده
export function treasuryLedger({ from, to } = {}) {
  const moves = [];
  const add = (date, desc, inAmt, outAmt, kind) => {
    if ((inAmt || 0) <= 0 && (outAmt || 0) <= 0) return;
    moves.push({ date, desc, in: Math.round((inAmt || 0) * 100) / 100, out: Math.round((outAmt || 0) * 100) / 100, kind });
  };
  for (const inv of loadLocal(KEYS.invoices, [])) {
    if (inv.type === 'مرتجع') add(inv.date, `رد كاش عن مرتجع ${inv.number} — ${inv.customer?.name || ''}`, 0, Number(inv.totals?.cashRefund) || 0, 'مرتجع');
    else if (inv.payment === 'فيزا' || inv.payment === 'محفظة إلكترونية') continue; // مابتدخلش الدرج
    else add(inv.date, `فاتورة ${inv.number} — ${inv.customer?.name || 'عميل نقدي'}`, Number(inv.totals?.paid) || 0, 0, 'بيع');
  }
  for (const p of loadLocal(KEYS.payments, [])) {
    if (p.method && p.method !== 'نقدي') continue; // التحويل والفيزا مابيدخلوش الدرج
    add(p.date, `سند قبض ${p.number} — ${p.customerName || ''}`, Number(p.amount) || 0, 0, 'قبض');
  }
  for (const e of loadLocal(KEYS.expenses, [])) if (isCashExpense(e)) add(e.date, `مصروف — ${e.desc || ''}`, 0, Number(e.amount) || 0, 'مصروف');
  for (const p of loadLocal(KEYS.purchases, [])) {
    if (isRealPurchase(p)) add(p.date, `مدفوع مع شراء ${p.number} — ${p.supplier?.name || ''}`, 0, Number(p.totals?.paid) || 0, 'شراء');
    else if (p.kind === 'دفع' && (!p.method || p.method === 'نقدي')) add(p.date, `سند صرف ${p.number} — ${p.supplier?.name || ''}`, 0, Number(p.amount) || 0, 'دفع');
    else if (p.kind === 'مرتجع') add(p.date, `كاش من المورد عن مرتجع ${p.number}`, Number(p.cashBack) || 0, 0, 'مرتجع');
  }
  // إقفال اليومية فيه الفلوس اللي اتعدّت فعلاً في الدرج، وسحب صاحب المحل والإيداع.
  // كل إقفال بيظبط الرصيد على المعدود فعلاً — والفرق بيظهر سطر لوحده بدل ما يضيع.
  const localDay = (iso) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const events = moves.map((m) => ({ ...m, day: localDay(m.date), t: new Date(m.date).getTime() || 0 }));
  for (const c of loadLocal(KEYS.daycloses, [])) {
    if (!c.day) continue;
    const t = new Date(`${c.day}T23:59:59`).getTime();
    const date = c.closedAt || `${c.day}T23:59:59`;
    if ((Number(c.withdraw) || 0) > 0) events.push({ date, day: c.day, t: t - 2, desc: 'سحب من الدرج (إقفال اليومية)', in: 0, out: Number(c.withdraw), kind: 'سحب' });
    if ((Number(c.deposit) || 0) > 0) events.push({ date, day: c.day, t: t - 1, desc: 'إيداع في الدرج (إقفال اليومية)', in: Number(c.deposit), out: 0, kind: 'إيداع' });
    if (c.actual !== undefined && c.actual !== null && c.actual !== '') {
      events.push({ date, day: c.day, t, close: true, actual: Number(c.actual) || 0, kind: 'إقفال' });
    }
  }
  events.sort((a, b) => a.t - b.t);

  let bal = 0;
  let opening = 0;
  let seenClose = false;
  const rows = [];
  for (const e of events) {
    const before = from && e.day < from;
    const after = to && e.day > to;
    if (after) break;
    if (e.close) {
      const adj = Math.round((e.actual - bal) * 100) / 100;
      bal = e.actual;
      if (!before && Math.abs(adj) >= 0.01) {
        // أول إقفال = أول مرة الدرج اتعدّ — ده رصيد البداية مش زيادة ولا عجز
        rows.push({ date: e.date, desc: !seenClose ? 'رصيد الدرج المعدود (أول إقفال يومية)'
          : adj > 0 ? 'زيادة في عدّ الدرج (إقفال اليومية)' : 'عجز في عدّ الدرج (إقفال اليومية)',
          in: adj > 0 ? adj : 0, out: adj < 0 ? -adj : 0, kind: 'إقفال', balance: bal });
      }
      seenClose = true;
      if (before) opening = bal;
      continue;
    }
    bal = Math.round((bal + e.in - e.out) * 100) / 100;
    if (before) { opening = bal; continue; }
    rows.push({ date: e.date, desc: e.desc, in: e.in, out: e.out, kind: e.kind, balance: bal });
  }
  const totIn = rows.reduce((s, r) => s + r.in, 0);
  const totOut = rows.reduce((s, r) => s + r.out, 0);
  const closing = rows.length ? rows[rows.length - 1].balance : opening;
  // آخر مرة الدرج اتعدّ فيها — لو مفيش إقفال، الرصيد محسوب من أول ما البرنامج اشتغل بس
  const lastClose = loadLocal(KEYS.daycloses, []).map((c) => c.day).filter(Boolean).sort().pop() || null;
  return {
    opening: Math.round(opening * 100) / 100, rows,
    totalIn: Math.round(totIn * 100) / 100, totalOut: Math.round(totOut * 100) / 100,
    closing: Math.round(closing * 100) / 100, lastClose,
  };
}

// مديونيتنا للمورد
export function supplierDebt(name) {
  if (!name) return 0;
  return listPurchases()
    .filter((p) => p.supplier?.name === name)
    .reduce((s, p) => s + Math.max(0, p.totals?.remaining || 0), 0);
}

// ---------- جرد المخزون ----------
export function listStocktakes() {
  return loadLocal(KEYS.stocktakes, []).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

export function saveStocktake(st) {
  const row = { ...st, id: st.id || uid(), updated_at: todayISO() };
  const list = loadLocal(KEYS.stocktakes, []);
  list.push(row);
  saveLocal(KEYS.stocktakes, list);
  queuePush('stocktakes', 'upsert', row);
  // اعتماد الأرصدة الفعلية
  const products = listProducts();
  for (const it of row.items || []) {
    const i = products.findIndex((x) => String(x.code) === String(it.code));
    if (i >= 0) {
      products[i] = { ...products[i], stock: Number(it.actual) || 0, updated_at: todayISO() };
      queuePush('products', 'upsert', products[i]);
    }
  }
  saveLocal(KEYS.products, products);
  logAudit('جرد مخزون', `جرد ${row.items?.length || 0} صنف — فرق بقيمة ${row.diffValue}`);
  return row;
}

// ---------- إقفال اليومية ----------
// حركة كاش الدرج في يوم — نفس الحسبة في شاشة إقفال اليومية وفي تقرير آخر اليوم على الواتساب
function _dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function dayCashStats(day, { opening = 0, withdraw = 0, deposit = 0 } = {}) {
  const all = listInvoices().filter((i) => _dayKey(i.date) === day);
  const invs = all.filter((i) => i.type !== 'مرتجع');
  const rets = all.filter((i) => i.type === 'مرتجع');
  // كاش بس: الفيزا والمحفظة والتحويل مابيدخلوش الدرج
  const isCash = (m) => !m || m === 'نقدي';
  const pays = listPayments().filter((p) => _dayKey(p.date) === day && isCash(p.method));
  const exps = listExpenses().filter((x) => _dayKey(x.date) === day && isCashExpense(x));
  const purs = listPurchases().filter((p) => _dayKey(p.date) === day);
  const supPays = listSupplierPayments().filter((p) => _dayKey(p.date) === day && isCash(p.method));
  const purRets = listPurchaseReturns().filter((p) => _dayKey(p.date) === day);
  const cashInvoices = invs
    .filter((i) => i.payment !== 'فيزا' && i.payment !== 'محفظة إلكترونية')
    .reduce((n, i) => n + (Number(i.totals?.paid) || 0), 0);
  // المرتجع: اللي اترد للعميل كاش بيطلع من الدرج (اللي اتخصم من آجله مالوش دعوة بالدرج)
  const refunds = rets.reduce((n, i) => n + (Number(i.totals?.cashRefund) || 0), 0);
  const cashPayments = pays.reduce((n, p) => n + (Number(p.amount) || 0), 0);
  const expensesTotal = exps.reduce((n, x) => n + (Number(x.amount) || 0), 0);
  const supplierCash = purs.reduce((n, p) => n + (Number(p.totals?.paid) || 0), 0)
    + supPays.reduce((n, p) => n + (Number(p.amount) || 0), 0);
  const supplierBack = purRets.reduce((n, p) => n + (Number(p.cashBack) || 0), 0);
  const sales = invs.reduce((n, i) => n + goodsRevenue(i), 0);
  const returnsTotal = rets.reduce((n, i) => n + (Number(i.totals?.net) || 0), 0);
  const openN = Number(opening) || 0, wN = Number(withdraw) || 0, dN = Number(deposit) || 0;
  const movement = cashInvoices + cashPayments + supplierBack - expensesTotal - supplierCash - refunds;
  return {
    invCount: invs.length, retCount: rets.length, payCount: pays.length,
    sales: sales - returnsTotal, grossSales: sales, returnsTotal,
    cashInvoices, refunds, cashPayments, expensesTotal, supplierCash, supplierBack,
    movement,
    expected: openN + movement + dN - wN,
  };
}

export function listDayCloses() {
  return loadLocal(KEYS.daycloses, []).sort((a, b) => (b.day || '').localeCompare(a.day || ''));
}

export function saveDayClose(d) {
  const list = loadLocal(KEYS.daycloses, []);
  const i = list.findIndex((x) => x.day === d.day);
  const row = { ...d, id: i >= 0 ? list[i].id : uid(), updated_at: todayISO() };
  if (i >= 0) list[i] = row;
  else list.push(row);
  saveLocal(KEYS.daycloses, list);
  queuePush('daycloses', 'upsert', row);
  logAudit('إقفال يومية', `يوم ${row.day}: المفروض ${row.expected} — الفعلي ${row.actual} — الفرق ${row.diff}`);
  return row;
}

// مديونية عميل = مجموع المتبقي في فواتيره السابقة (المرتجعات بتقلل المتبقي وقت تسجيلها)
export function customerDebt(name) {
  if (!name) return 0;
  return listInvoices()
    .filter((i) => i.customer?.name === name && i.type !== 'مرتجع')
    .reduce((s, i) => s + Math.max(0, i.totals?.remaining || 0), 0);
}

// المرتجع بيقلل المتبقي على فواتير العميل المفتوحة (الأقدم أولاً) — والباقي بيرجع نقدي
export function applyReturnCredit(customerName, amount, refInvoiceId) {
  const invoices = loadLocal(KEYS.invoices, []);
  const open = invoices
    .filter((i) => i.type !== 'مرتجع' && i.customer?.name === customerName && (Number(i.totals?.remaining) || 0) > 0 && (customerName && customerName !== 'عميل نقدي' && customerName !== 'نقدي' || i.id === refInvoiceId))
    .sort((a, b) => (a.id === refInvoiceId ? -1 : b.id === refInvoiceId ? 1 : (a.date || '').localeCompare(b.date || '')));
  let left = Number(amount) || 0;
  let credited = 0;
  const applied = []; // اتخصم من أنهي فاتورة وقد إيه — عشان لو المرتجع اتحذف نرجّعه بالظبط
  for (const inv of open) {
    if (left <= 0) break;
    const rem = Number(inv.totals.remaining) || 0;
    const take = Math.min(rem, left);
    inv.totals = { ...inv.totals, remaining: rem - take };
    inv.updated_at = todayISO();
    queuePush('invoices', 'upsert', inv);
    applied.push({ invoiceId: inv.id, amount: take });
    left -= take;
    credited += take;
  }
  saveLocal(KEYS.invoices, invoices);
  return { credited, cashRefund: left, applied }; // اللي متخصمش من الآجل بيرجع كاش
}

// حذف مرتجع = كل اللي عمله بيرجع زي ما كان:
//  - البضاعة اللي رجعت المخزن بتخرج تاني
//  - الخصم اللي اتعمل من حساب العميل بيرجع عليه
//  - الكاش اللي اترد للعميل بيختفي من الوردية والخزينة لوحده (لأن المرتجع نفسه اتشال)
function undoReturn(ret) {
  for (const it of ret.items || []) adjustStock(it.code, -(Number(it.stockQty ?? it.qty) || 0));
  const credited = Number(ret.totals?.creditedToDebt) || 0;
  if (credited <= 0) return;
  const invoices = loadLocal(KEYS.invoices, []);
  const byId = new Map(invoices.map((i) => [i.id, i]));
  const restore = (inv, amt) => {
    // ماينفعش الباقي على فاتورة يعدّي (الصافي − المدفوع)
    const room = Math.max(0, (Number(inv.totals?.net) || 0) - (Number(inv.totals?.paid) || 0) - (Number(inv.totals?.remaining) || 0));
    const add = Math.min(room, amt);
    if (add <= 0) return 0;
    inv.totals = { ...inv.totals, remaining: Math.round(((Number(inv.totals.remaining) || 0) + add) * 100) / 100 };
    inv.updated_at = todayISO();
    queuePush('invoices', 'upsert', inv);
    return add;
  };
  let left = credited;
  if (Array.isArray(ret.totals?.creditApplied) && ret.totals.creditApplied.length) {
    for (const a of ret.totals.creditApplied) {
      const inv = byId.get(a.invoiceId);
      if (inv) left -= restore(inv, Number(a.amount) || 0);
    }
  } else {
    // مرتجعات قديمة ماكانتش بتسجّل الخصم اتعمل فين: نرجّعه على الفاتورة الأصلية الأول،
    // وأي باقي على فواتير نفس العميل الأحدث فالأقدم
    const name = ret.customer?.name;
    const ref = invoices.find((i) => i.type !== 'مرتجع' && (i.id === ret.refId || (ret.refNumber && i.number === ret.refNumber && i.customer?.name === name)));
    const others = invoices
      .filter((i) => i.type !== 'مرتجع' && i.customer?.name === name && i !== ref)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    for (const inv of [ref, ...others].filter(Boolean)) {
      if (left <= 0) break;
      left -= restore(inv, left);
    }
  }
  saveLocal(KEYS.invoices, invoices);
}


// تصفية حساب سابق: بعد إضافته لفاتورة جديدة نصفّر المتبقي في الفواتير القديمة
export function settleCustomerDebt(name, intoNumber, excludeId) {
  const list = loadLocal(KEYS.invoices, []);
  for (const inv of list) {
    if (inv.id === excludeId) continue;
    if (inv.customer?.name === name && (inv.totals?.remaining || 0) > 0) {
      inv.totals = { ...inv.totals, remaining: 0 };
      inv.settledInto = intoNumber;
      inv.updated_at = todayISO();
      queuePush('invoices', 'upsert', inv);
    }
  }
  saveLocal(KEYS.invoices, list);
}

// قراءة الأصناف والإعدادات من السحابة (لصفحة الاستعلام من الموبايل)
export async function fetchProductsCloud() {
  const client = getSupabase();
  if (!client) return null;
  try {
    // بصفحات — عشان أكتر من 1000 صنف يوصلوا كلهم
    const all = [];
    for (let from = 0; from < 100000; from += 1000) {
      const { data, error } = await client.from('products').select('id,data').range(from, from + 999);
      if (error) break;
      all.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return dedupByCode(all.map((r) => ({ ...r.data, id: r.id })));
  } catch {
    return null;
  }
}

// الإعدادات اللي تنفع للصفحات العامة بس (من غير الكاشيرين/المندوبين/الواتساب) — دالة على السيرفر
export async function fetchSettingsCloud() {
  const client = getSupabase();
  if (!client) return null;
  try {
    const r = await withTimeout(noRetry(client.rpc('saqqa_pub_settings')), 15000, 'settings');
    return r.error ? null : r.data || null;
  } catch {
    return null;
  }
}

// قراءة فاتورة من السحابة (لصفحة العرض العام على موبايل العميل)
export async function fetchInvoiceCloud(id) {
  const client = getSupabase();
  if (!client) return null;
  try {
    const r = await withTimeout(noRetry(client.rpc('saqqa_pub_invoice', { p_id: String(id || '') })), 15000, 'inv');
    return r.error ? null : r.data || null;
  } catch {
    return null;
  }
}

// ---------- طلبات المراجعة ----------
// المحاسب أو الأدمن بيعلّم على أي مستند فيه شك. العلامة بتتحط على المستند نفسه
// (مش جدول جديد) فبتتزامن مع باقي البيانات على طول.
// مهم: العلامة مابتوقفش أي شغل ولا بتلغي الحركة — دي تنبيه للمراجعة بس.
const REVIEW_STORES = {
  invoice: 'invoices',
  return: 'invoices',   // المرتجع فاتورة من نوع "مرتجع"
  payment: 'payments',
  expense: 'expenses',
};

export function flagForReview(docType, id, { reason = '', by = '' } = {}) {
  const key = REVIEW_STORES[docType];
  if (!key) return null;
  const list = loadLocal(KEYS[key], []);
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return null;
  list[i] = {
    ...list[i],
    review: { open: true, reason: String(reason || '').trim(), by, at: new Date().toISOString() },
    updated_at: todayISO(),
  };
  saveLocal(KEYS[key], list);
  queuePush(key, 'upsert', list[i]);
  logAudit('طلب مراجعة', `${docType} ${list[i].number || id}${reason ? ' — ' + reason : ''}`);
  reviewChanged();
  return list[i];
}

export function resolveReview(docType, id, { note = '', by = '' } = {}) {
  const key = REVIEW_STORES[docType];
  if (!key) return null;
  const list = loadLocal(KEYS[key], []);
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || !list[i].review) return null;
  list[i] = {
    ...list[i],
    review: { ...list[i].review, open: false, note: String(note || '').trim(), resolvedBy: by, resolvedAt: new Date().toISOString() },
    updated_at: todayISO(),
  };
  saveLocal(KEYS[key], list);
  queuePush(key, 'upsert', list[i]);
  logAudit('إقفال مراجعة', `${docType} ${list[i].number || id}${note ? ' — ' + note : ''}`);
  reviewChanged();
  return list[i];
}

// كل المستندات المعلّم عليها — المفتوحة الأول
export function listReviewFlags({ openOnly = true } = {}) {
  const out = [];
  const push = (docType, x, label, amount) => {
    if (!x.review) return;
    if (openOnly && !x.review.open) return;
    out.push({ docType, id: x.id, number: x.number, date: x.date, label, amount, review: x.review });
  };
  for (const inv of loadLocal(KEYS.invoices, [])) {
    const isRet = inv.type === 'مرتجع';
    push(isRet ? 'return' : 'invoice', inv,
      `${isRet ? 'مرتجع' : 'فاتورة'} ${inv.number} — ${inv.customer?.name || 'عميل نقدي'}`,
      Number(inv.totals?.net) || 0);
  }
  for (const p of loadLocal(KEYS.payments, [])) {
    push('payment', p, `سند قبض ${p.number} — ${p.customerName || ''}`, Number(p.amount) || 0);
  }
  for (const e of loadLocal(KEYS.expenses, [])) {
    push('expense', e, `مصروف — ${e.desc || ''}`, Number(e.amount) || 0);
  }
  return out.sort((a, b) => String(b.review.at || '').localeCompare(String(a.review.at || '')));
}

// الشِل بيسمع الحدث ده عشان البادج يتحدّث على طول من غير ما تتنقل لصفحة تانية
function reviewChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('saqqa-review-changed'));
}

export function openReviewCount() {
  try { return listReviewFlags({ openOnly: true }).length; } catch { return 0; }
}

// تحصيل المندوب عايش في السحابة — علامته بتتحط عليه هناك
export async function flagStoreOrderReview(id, { reason = '', by = '' } = {}) {
  const client = getSupabase();
  if (!client) return;
  await ensureSession(client);
  const { data } = await client.from('store_orders').select('data').eq('id', id).single();
  const row = {
    ...(data?.data || {}), id,
    review: { open: true, reason: String(reason || '').trim(), by, at: new Date().toISOString() },
    updated_at: new Date().toISOString(),
  };
  await client.from('store_orders').upsert({ id, data: row, updated_at: row.updated_at });
}

// ---------- بيانات المندوب على موبايله ----------
// موبايل المندوب مابيعملش syncPull الكامل (صفحته bare)، فبنجيب اللي محتاجه بس:
// العملاء عشان يختار منهم، وفواتير عميل واحد لما يطلب كشف حسابه.


// كشف حساب عميل من السحابة — فواتيره وسنداته والرصيد
// (الفلترة بتتم في PostgREST على الحقل جوه الـ jsonb)
export async function fetchCustomerAccountCloud(name) {
  const client = getSupabase();
  if (!client || !name) return null;
  try {
    // موبايل المندوب: دالة على السيرفر بتوكن المندوب (مايقدرش يقرا الفواتير مباشرة)
    if (!(await hasStaffSession())) {
      const r = await withTimeout(noRetry(client.rpc('saqqa_rep_account', { p_token: repTokenLocal(), p_name: name })), 20000, 'acc');
      if (r.error || !r.data) return null;
      return { ...buildAccount(name, r.data.invoices || [], r.data.payments || []), address: r.data.address || '' };
    }
    const [inv, pay] = await Promise.all([
      client.from('invoices').select('id,data').eq('data->customer->>name', name).limit(300),
      client.from('payments').select('id,data').eq('data->>customerName', name).limit(300),
    ]);
    if (inv.error) return null;
    const invoices = (inv.data || []).map((r) => ({ ...r.data, id: r.id }));
    const payments = (pay.error ? [] : (pay.data || [])).map((r) => ({ ...r.data, id: r.id }));
    return buildAccount(name, invoices, payments);
  } catch {
    return null;
  }
}

// نفس الحساب بس من بيانات الجهاز — بيتستخدم لما مفيش نت
export function customerAccountLocal(name) {
  return buildAccount(name, loadLocal(KEYS.invoices, []).filter((i) => i.customer?.name === name),
    loadLocal(KEYS.payments, []).filter((p) => p.customerName === name));
}

function buildAccount(name, invoices, payments) {
  const rows = invoices
    .filter((i) => i.type !== 'مرتجع')
    .map((i) => ({
      id: i.id,
      number: i.number,
      date: i.date,
      net: Number(i.totals?.net) || 0,
      paid: Number(i.totals?.paid) || 0,
      remaining: Number(i.totals?.remaining) || 0,
      items: i.items?.length ?? i.itemsCount ?? 0,
    }))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const debt = rows.reduce((n, r) => n + Math.max(0, r.remaining), 0);
  const totalBought = rows.reduce((n, r) => n + r.net, 0);
  const lastPay = payments
    .slice()
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0] || null;
  return {
    name,
    debt: Math.round(debt * 100) / 100,
    totalBought: Math.round(totalBought * 100) / 100,
    invoices: rows,
    lastPayment: lastPay ? { date: lastPay.date, amount: Number(lastPay.amount) || 0, number: lastPay.number } : null,
  };
}

// ---------- طلبات المندوب: طابور محلي عشان الطلب مايضيعش ----------
// المندوب بياخد الطلب وهو واقف عند التاجر — ممكن النت يكون قاطع خالص.
// الطلب بيتخزن على الجهاز وبيتبعت لوحده أول ما النت يرجع.
const REP_QUEUE_KEY = 'saqqa_rep_pending';

export function listPendingRepOrders() {
  return loadLocal(REP_QUEUE_KEY, []);
}

export function queueRepOrder(order) {
  const row = { ...order, id: order.id || uid(), queuedAt: new Date().toISOString() };
  const q = listPendingRepOrders();
  q.push(row);
  saveLocal(REP_QUEUE_KEY, q);
  return row;
}

export function dropRepOrder(id) {
  saveLocal(REP_QUEUE_KEY, listPendingRepOrders().filter((o) => o.id !== id));
}

// بيحاول يبعت كل الطلبات المستنية — بيرجع عدد اللي اتبعت
// أي طلب بيفشل بيفضل في الطابور للمحاولة الجاية (مش بنمسحه)
let _repFlush = null;
export function flushRepOrders(onSent) {
  if (!_repFlush) _repFlush = flushRepQueue(onSent).finally(() => { _repFlush = null; });
  return _repFlush;
}
async function flushRepQueue(onSent) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const me = repNameLocal();
  let sent = 0;
  const tried = new Set();
  // بنقرا الطابور من جديد كل مرة: ممكن يكون سجّل طلب تاني واحنا بنبعت
  for (let o; (o = listPendingRepOrders().find((x) => !tried.has(x.id))); ) {
    tried.add(o.id);
    if (me && o.rep && o.rep !== me) continue; // طلب مندوب تاني على نفس الموبايل — يستنى صاحبه يدخل
    try {
      const { queuedAt, ...row } = o;
      const saved = await submitStoreOrder({ ...row, takenAt: queuedAt });
      dropRepOrder(o.id);
      onSent?.(saved);
      sent++;
    } catch {
      break; // النت أو الجدول لسه مش تمام — نسيب الباقي للمرة الجاية
    }
  }
  return sent;
}

// تحصيل المندوب: بيتبعت بنفس مسار الطلب (kind: 'تحصيل') عشان مانحتاجش جدول
// جديد، وعشان الكاشير هو اللي يعتمده ويعمل سند القبض — المندوب مايكتبش في الدفاتر
export async function sendRepCollection({ customer, amount, notes, rep, method }) {
  return sendRepOrder({
    kind: 'تحصيل',
    source: 'مندوب',
    rep: rep || '',
    trader: { name: customer?.name || '', phone: customer?.phone || '' },
    notes: notes || '',
    ...(method ? { method } : {}),
    items: [],
    total: Math.round((Number(amount) || 0) * 100) / 100,
  });
}

// بيبعت الطلب على طول، ولو فشل بيحطه في الطابور بدل ما يضيع
// بيرجع { sent: true } أو { sent: false, queued: true, reason }
export async function sendRepOrder(input) {
  // رقم الطلب بيتحدد قبل الإرسال: لو الرد ضاع في السكة وحاولنا تاني، السيرفر مايسجلوش مرتين
  const order = { ...input, id: input.id || uid() };
  try {
    const saved = await submitStoreOrder(order);
    return { sent: true, order: saved };
  } catch (e) {
    const row = queueRepOrder(order);
    return { sent: false, queued: true, order: row, reason: e?.message || '', auth: !!e?.auth };
  }
}

// ---------- نسخة خفيفة للصفحات العامة (المتجر / الكتالوج / تطبيق المندوب) ----------
// قبل كده كل زيارة كانت بتسحب جدول الأصناف كله بالصور وبسعر الشراء (مرتين كمان).
// دلوقتي: الحقول اللي الصفحة بتعرضها بس، واللي اتغير من آخر زيارة بس، والصور عند الطلب.
// وبتتخزن في مفاتيح لوحدها — عشان جهاز موظف فتح الاستعلام مايستبدلش أصنافه الكاملة بنسخة ناقصة.
function repTokenLocal() {
  try { return JSON.parse(localStorage.getItem('saqqa_rep_auth') || 'null')?.token || ''; } catch { return ''; }
}

function repNameLocal() {
  try { return JSON.parse(localStorage.getItem('saqqa_rep_auth') || 'null')?.name || ''; } catch { return ''; }
}

// بصفحات بالترتيب (updated_at, id) عن طريق دالة على السيرفر — الحقول اللي الصفحة محتاجاها بس
async function syncLight(client, { table, listKey, markKey }) {
  const marker = localStorage.getItem(markKey) || '';
  const token = table === 'customers' ? repTokenLocal() : null;
  let since = marker || null;
  let after = (marker && localStorage.getItem(markKey + '_id')) || '';
  const rows = [];
  for (let i = 0; i < 200; i++) {
    const r = await withTimeout(noRetry(client.rpc('saqqa_pub_rows', { p_table: table, p_since: since, p_after: after, p_limit: 1000, p_token: token })), 20000, 'light');
    if (r.error || !Array.isArray(r.data)) return null;
    rows.push(...r.data);
    if (r.data.length < 1000) break;
    const last = r.data[r.data.length - 1];
    since = last.updated_at;
    after = last.id;
  }
  const byId = new Map(loadLocal(listKey, []).map((r) => [r.id, r]));
  let maxU = marker;
  let maxId = after;
  for (const r of rows) {
    byId.set(r.id, r);
    maxU = r.updated_at;
    maxId = r.id;
  }
  let list = [...byId.values()];
  // مرة في اليوم: نشيل اللي اتمسح (بنفس حمايات المسح بتاعة الأجهزة الداخلية)
  const today = new Date().toISOString().slice(0, 10);
  if (marker && localStorage.getItem(listKey + '_pruned') !== today) {
    const r = await withTimeout(noRetry(client.rpc('saqqa_pub_ids', { p_table: table, p_token: token })), 20000, 'ids').catch(() => null);
    if (r && !r.error && Array.isArray(r.data)) {
      const ids = new Set(r.data);
      localStorage.setItem(listKey + '_pruned', today);
      const kept = list.filter((x) => ids.has(x.id));
      if (ids.size && list.length - kept.length <= list.length * 0.3) list = kept;
    }
  }
  saveLocal(listKey, list);
  if (maxU) { localStorage.setItem(markKey, maxU); localStorage.setItem(markKey + '_id', maxId || ''); }
  return list;
}

export function listPublicProducts() { return loadLocal('saqqa_pub_products', []); }
export function listPublicCustomers() { return loadLocal('saqqa_pub_customers', []); }

export async function syncPublicProducts() {
  const client = getSupabase();
  if (!client || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
  try {
    const list = await syncLight(client, { table: 'products', listKey: 'saqqa_pub_products', markKey: 'saqqa_pub_marker' });
    if (list) localStorage.setItem('saqqa_prices_synced_at', new Date().toISOString());
    return list;
  } catch {
    return null;
  }
}

export async function syncPublicCustomers() {
  const client = getSupabase();
  if (!client || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
  try {
    return await syncLight(client, { table: 'customers', listKey: 'saqqa_pub_customers', markKey: 'saqqa_pub_cmarker' });
  } catch {
    return null;
  }
}

// صور الأصناف عند الطلب — للمنتجات اللي ظاهرة على الشاشة بس، دفعة واحدة
const _imgCache = new Map(); // id -> dataURL ('' = مالوش صورة)
const _imgInflight = new Set();
export function cachedProductImage(id) { return _imgCache.get(id); }
export async function fetchProductImages(ids) {
  const client = getSupabase();
  const need = [...new Set(ids)].filter((id) => id && !_imgCache.has(id) && !_imgInflight.has(id));
  if (!client || !need.length || (typeof navigator !== 'undefined' && navigator.onLine === false)) return false;
  need.forEach((id) => _imgInflight.add(id));
  try {
    for (let i = 0; i < need.length; i += 40) {
      const chunk = need.slice(i, i + 40);
      const { data, error } = await withTimeout(noRetry(client.rpc('saqqa_pub_images', { p_ids: chunk })), 20000, 'img');
      if (error) return false;
      const got = new Map((data || []).map((r) => [r.id, r.image || '']));
      chunk.forEach((id) => _imgCache.set(id, got.get(id) || ''));
    }
    return true;
  } catch {
    return false;
  } finally {
    need.forEach((id) => _imgInflight.delete(id));
  }
}

// نفس الصور بتتخزن على الجهاز (Cache Storage) — الزيارة الجاية مابتنزلهاش تاني.
// المفتاح فيه وقت آخر تعديل للصنف، فلو الصورة اتغيرت بتتجاب جديدة لوحدها.
const IMG_STORE = 'saqqa-img-v1';
const imgKey = (p) => `/__img/${encodeURIComponent(p.id)}?u=${encodeURIComponent(p.updated_at || '')}`;
export async function loadProductImages(products) {
  const list = (products || []).filter((p) => p && p.id && !p.image && !_imgCache.has(p.id) && !_imgInflight.has(p.id));
  if (!list.length) return false;
  let store = null;
  try { if (typeof caches !== 'undefined') store = await caches.open(IMG_STORE); } catch {}
  const miss = [];
  for (const p of list) {
    let hit = null;
    if (store) { try { const r = await store.match(imgKey(p)); if (r) hit = await r.text(); } catch {} }
    if (hit !== null) _imgCache.set(p.id, hit); else miss.push(p);
  }
  if (miss.length) {
    await fetchProductImages(miss.map((p) => p.id));
    if (store) {
      for (const p of miss) {
        if (!_imgCache.has(p.id)) continue;
        try { await store.put(imgKey(p), new Response(_imgCache.get(p.id))); } catch {}
      }
    }
  }
  return true;
}

// ---------- أوفلاين: حفظ الأسعار على الجهاز ----------
// صفحة الاستعلام بتجيب أحدث أسعار من السحابة — لازم تتخزن عشان تشتغل من غير نت
const PRICES_SYNC_KEY = 'saqqa_prices_synced_at';


// آخر مرة اتحدّثت فيها الأسعار من السحابة على الجهاز ده
export function pricesSyncedAt() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(PRICES_SYNC_KEY);
}

// ---------- نسخ احتياطي ----------
// الجداول اللي بتترحّل في النسخة الاحتياطية — أي جدول جديد يتضاف هنا وبس
const BACKUP_TABLES = [
  'products', 'customers', 'invoices', 'payments', 'expenses',
  'suppliers', 'purchases', 'quotes', 'stocktakes', 'daycloses', 'audit', 'extras',
];

export function exportBackup() {
  const out = { exported_at: new Date().toISOString(), app: 'saqqa', version: 2 };
  for (const t of BACKUP_TABLES) out[t] = loadLocal(KEYS[t], []);
  out.settings = getSettings();
  return JSON.stringify(out, null, 2);
}

export function importBackup(json) {
  const data = JSON.parse(json);
  if (!data || typeof data !== 'object') throw new Error('ملف مش مفهوم');
  // لازم يكون فيه على الأقل جدول واحد معروف — يمنع إن حد يرفع أي ملف JSON بالغلط
  if (!BACKUP_TABLES.some((t) => Array.isArray(data[t]))) throw new Error('الملف ده مش نسخة احتياطية');
  for (const t of BACKUP_TABLES) if (Array.isArray(data[t])) saveLocal(KEYS[t], data[t]);
  if (data.settings) saveLocal(KEYS.settings, credsOnServer() ? dropLocalSecrets({ ...data.settings }) : data.settings);
  // رفع الكل للسحابة
  const client = getSupabase();
  if (client) {
    for (const p of data.products || []) queuePush('products', 'upsert', p);
    for (const c of data.customers || []) queuePush('customers', 'upsert', c);
    for (const inv of data.invoices || []) queuePush('invoices', 'upsert', inv);
  }
  return countBackup(data);
}

// عدد السجلات جوه نسخة احتياطية — بيتعرض للمستخدم قبل/بعد الاسترجاع
export function countBackup(data) {
  const c = {};
  for (const t of BACKUP_TABLES) if (Array.isArray(data[t])) c[t] = data[t].length;
  return c;
}

// آخر مرة اتنزّلت فيها نسخة احتياطية على الجهاز (مش السحابة)
const LAST_BACKUP_KEY = 'saqqa_last_local_backup';

export function markBackupDone() {
  try { localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString()); } catch {}
}

// بيرجع { at, days } — days = null يعني عمره ما اتعملت نسخة على الجهاز ده
export function backupInfo() {
  if (typeof window === 'undefined') return { at: null, days: null };
  const at = localStorage.getItem(LAST_BACKUP_KEY);
  if (!at) return { at: null, days: null };
  const days = Math.floor((Date.now() - new Date(at).getTime()) / 86400000);
  return { at, days: Number.isFinite(days) ? days : null };
}

// ---------- تحميل قائمة أصناف الشركة الكاملة (3705 صنف من ملف الأصناف الرسمي) ----------
// بتتحمل مرة واحدة على كل جهاز، والأصناف الجديدة بتتضاف من غير ما تلمس أي صنف موجود
const SEED_VERSION = 2;

export async function seedIfEmpty() {
  if (typeof window === 'undefined') return;
  await fixSlashNames();
  migrateCustomerTypes();
  // لو الأدمن حذف كل الأصناف قبل كده — مفيش إعادة تحميل للقائمة المدمجة
  if (getSettings().productsWipedAt) return;
  const v = Number(localStorage.getItem('saqqa_seed_v') || 0);
  if (v >= SEED_VERSION) return;
  try {
    const { SEED_PRODUCTS_ALL } = await import('./seedProducts');
    let list = listProducts();
    // جهاز جديد فاضي: نسحب أصناف السحابة الأول بدل ما نولّد نسخة جديدة بمعرّفات مختلفة (كانت بتعمل تكرار)
    if (!list.length && cloudEnabled()) {
      try {
        const cloud = (await canSync()) ? await fetchProductsCloud() : null;
        if (cloud && cloud.length) {
          saveLocal(KEYS.products, cloud);
          list = cloud;
        }
      } catch {}
    }
    const have = new Set(list.map((p) => String(p.code)));
    // تاريخ قديم عمداً: الصنف من الملف المدمج (مخزون صفر) عمره ما يغلب بيانات حقيقية
    // من جهاز تاني وقت الدمج — الأحدث بيكسب، والحقيقي دايماً أحدث منه
    const now = '2000-01-01T00:00:00.000Z';
    let added = 0;
    for (const [code, name, price, cost, supplier] of SEED_PRODUCTS_ALL) {
      if (have.has(String(code))) continue; // مش بنلمس الأصناف الموجودة
      list.push({
        // معرّف ثابت من الكود — لو جهازين ضافوا نفس الصنف بيتوحدوا على السحابة بدل ما يتكرروا
        id: 'seed-' + String(code),
        code: String(code),
        name,
        price: Number(price) || 0,
        cost: Number(cost) || 0,
        stock: 0,
        barcode: '',
        category: supplier || 'أدوات منزلية',
        updated_at: now,
      });
      added++;
    }
    saveLocal(KEYS.products, list);
    localStorage.setItem('saqqa_seed_v', String(SEED_VERSION));
    // مابنرفعش الملف المدمج للسحابة: الأصناف الحقيقية بتيجي من أجهزة المحل،
    // وأي صنف يتعدّل هنا (بيع/تعديل) بيترفع لوحده من الطابور
    if (added) logAudit('تحميل الأصناف', `تم تحميل ${added} صنف من قائمة أصناف الشركة`);
  } catch {
    // هنحاول تاني في الفتحة الجاية
  }
}

// تصحيح اسم الصنف زي ملف الشركة: الشرطة المايلة بس ("ط / كاس" → "ط/كاس")
// باقي الرموز (* - +) بتفضل بمسافاتها زي الملف الأصلي بالظبط
export function cleanProductName(name) {
  return String(name || '').replace(/\s*\/\s*/g, '/');
}

// مفتاح مقارنة أسماء (للاستيراد): بيتجاهل كل المسافات وفروق صيغ الحروف —
// عشان "6 * 1" و"6*1" يتعرفوا كنفس الصنف وميتكررش
export function nameMatchKey(name) {
  let t = String(name || '');
  try { t = t.normalize('NFKC'); } catch {}
  return t.replace(/\s+/g, '');
}

export async function fixSlashNames() {
  if (typeof window === 'undefined') return 0;
  if (localStorage.getItem('saqqa_slash_fix') === '3') return 0;
  const all = loadLocal(KEYS.products, []);
  // 1) تنظيف التكرار: نسخة واحدة لكل كود (الأحدث) — والباقي بيتشال محلياً ومن السحابة
  const keep = dedupByCode(all);
  const keepIds = new Set(keep.map((p) => p.id));
  const removedIds = all.filter((p) => !keepIds.has(p.id)).map((p) => p.id);
  // 2) رجوع الأسماء زي ملف الشركة بالظبط: النسخة اللي فاتت لزقت النجمة والشرطة
  //    بالغلط ("6 * 1" بقت "6*1") — بنرجّع اسم الملف الأصلي لكل كود من القائمة المدمجة
  const seedNames = new Map();
  try {
    const { SEED_PRODUCTS_ALL } = await import('./seedProducts');
    for (const [code, name] of SEED_PRODUCTS_ALL) seedNames.set(String(code), name);
  } catch {}
  let changed = 0;
  for (const p of keep) {
    let fixed = cleanProductName(p.name);
    const seedName = seedNames.get(String(p.code));
    // لو الاسم الحالي هو نفسه اسم الملف بس بفروق مسافات/رموز — نرجّع نص الملف حرفياً
    if (seedName && nameMatchKey(seedName) === nameMatchKey(fixed)) fixed = seedName;
    if (fixed !== p.name) {
      p.name = fixed;
      p.updated_at = todayISO();
      queuePush('products', 'upsert', p);
      changed++;
    }
  }
  saveLocal(KEYS.products, keep);
  const client = getSupabase();
  if (removedIds.length) {
    if (client) {
      try {
        for (let i = 0; i < removedIds.length; i += 200) {
          await client.from('products').delete().in('id', removedIds.slice(i, i + 200));
        }
      } catch {
        for (const id of removedIds) queuePush('products', 'delete', { id });
      }
    } else {
      for (const id of removedIds) queuePush('products', 'delete', { id });
    }
  }
  if (changed || removedIds.length) {
    logAudit('تصحيح أسماء', `رجوع ${changed} اسم لنص الملف الأصلي وحذف ${removedIds.length} مكرر`);
  }
  localStorage.setItem('saqqa_slash_fix', '3');
  return changed;
}

// ترحيل أنواع العملاء للنموذج الجديد (نوعين بس): قطاعي→نقدي · جملة/موزع→تاجر جملة
// بيشتغل مرة واحدة على كل جهاز، وبيتزامن للسحابة
export function migrateCustomerTypes() {
  if (typeof window === 'undefined') return 0;
  if (localStorage.getItem('saqqa_custtype_v') === '1') return 0;
  const map = { 'قطاعي': 'نقدي', 'عادي': 'نقدي', 'جملة': 'تاجر جملة', 'موزع': 'تاجر جملة' };
  const list = loadLocal(KEYS.customers, []);
  let changed = 0;
  for (const c of list) {
    const nt = map[c.priceType];
    if (nt && nt !== c.priceType) {
      c.priceType = nt;
      c.updated_at = todayISO();
      queuePush('customers', 'upsert', c);
      changed++;
    }
  }
  if (changed) {
    saveLocal(KEYS.customers, list);
    logAudit('ترحيل أنواع العملاء', `تحويل ${changed} عميل للنموذج الجديد (نقدي/تاجر جملة)`);
  }
  localStorage.setItem('saqqa_custtype_v', '1');
  return changed;
}

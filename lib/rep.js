// بيانات تطبيق المندوب: طلب واحد للسيرفر بيجيب كل شغله، ومتخزن على الموبايل عشان يفتح من غير نت
import { getSupabase, fetchCustomerAccountCloud } from './db';
import { repToken, repAuth, repLogout } from './auth';
import { num } from './format';

const HOME = 'saqqa_rep_home';
const SEEN = 'saqqa_rep_seen';
const CART = 'saqqa_rep_cart';
const NEWC = 'saqqa_rep_newc';
const FULL = 'saqqa_rep_full'; // أصناف آخر طلباته — تفاصيلها وتكرارها من غير نت
const ACC = 'saqqa_rep_acc'; // كشوف الحساب اللي اتفتحت
export const DONE = ['اتنفّذ', 'اتحول لفاتورة', 'اتعمل سند قبض'];
export const CANCELLED = 'لغاه المندوب';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

// بيرجع data، أو بيرمي لو مفيش وصول
async function rpc(name, args) {
  const client = getSupabase();
  if (!client || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw new Error('offline');
  const q = client.rpc(name, { p_token: repToken(), ...args });
  if (typeof q.retry === 'function') q.retry(false);
  const r = await Promise.race([q, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))]);
  if (r.error) throw new Error(r.error.message || 'rpc');
  return r.data;
}

// ---------- الشاشة الرئيسية ----------
const EMPTY = { orders: [], held: { sum: 0, count: 0 }, open: { sum: 0, count: 0, rows: [] }, month: { sales: 0, count: 0 }, customers: [] };
export function cachedHome() {
  const c = read(HOME, null);
  return c && c.name === repAuth()?.name ? { ...EMPTY, ...c } : { ...EMPTY, at: null };
}
// { home } | { auth: true } (الكود اتغير أو المدة خلصت) | { offline: true }
export async function loadHome() {
  let d;
  try { d = await rpc('saqqa_rep_home', {}); } catch { return { offline: true }; }
  if (d?.error === 'auth') return { auth: true };
  if (!d?.ok) return { offline: true };
  if (d.role !== 'rep') return { role: d.role };
  const home = { ...EMPTY, ...d, at: new Date().toISOString() };
  write(HOME, home);
  return { home };
}
function keepFull(o) {
  if (!o?.id || !o.items?.length) return;
  write(FULL, [o, ...read(FULL, []).filter((x) => x.id !== o.id)].slice(0, 60));
}
// اللي اتبعت حالاً يبان على طول من غير طلب تاني للسيرفر
export function addSent(home, o) {
  keepFull(o);
  if (home.orders.some((x) => x.id === o.id)) return home;
  const row = {
    id: o.id, kind: o.kind, status: o.status || 'جديد', name: o.trader?.name, phone: o.trader?.phone, total: o.total,
    count: o.items?.length || 0, createdAt: o.createdAt || new Date().toISOString(), notes: o.notes, method: o.method,
  };
  const cash = o.kind === 'تحصيل' && (o.method || 'نقدي') === 'نقدي';
  const next = {
    ...home,
    orders: [row, ...home.orders.filter((x) => x.id !== o.id)],
    held: cash ? { sum: home.held.sum + (Number(o.total) || 0), count: home.held.count + 1 } : home.held,
  };
  write(HOME, next);
  const seen = read(SEEN, {}); seen[row.id] = row.status; write(SEEN, seen);
  return next;
}
export function markCancelled(home, o) {
  const cash = o.kind === 'تحصيل' && (o.method || 'نقدي') === 'نقدي';
  const next = {
    ...home,
    orders: home.orders.map((x) => (x.id === o.id ? { ...x, status: CANCELLED } : x)),
    held: cash ? { sum: Math.max(0, home.held.sum - (Number(o.total) || 0)), count: Math.max(0, home.held.count - 1) } : home.held,
  };
  write(HOME, next);
  const seen = read(SEEN, {}); seen[o.id] = CANCELLED; write(SEEN, seen);
  return next;
}
export async function loadOrder(id) {
  const local = read(FULL, []).find((x) => x.id === id);
  if (local) return local; // الأصناف مابتتغيرش بعد الإرسال — مش محتاجين السيرفر
  try { const o = await rpc('saqqa_rep_order', { p_id: id }); keepFull(o); return o; } catch { return null; }
}
// الكشف المتخزن يبان فوراً، والجديد بييجي وراه لو فيه نت
export const cachedAccount = (name) => read(ACC, []).find((a) => a.name === name) || null;
export async function loadAccount(name) {
  if (navigator.onLine === false) return null;
  const a = await fetchCustomerAccountCloud(name);
  if (!a) return null;
  const row = { ...a, invoices: a.invoices.slice(0, 40), at: new Date().toISOString() };
  write(ACC, [row, ...read(ACC, []).filter((x) => x.name !== name)].slice(0, 80));
  return row;
}
export async function cancelOrder(id) {
  try { const r = await rpc('saqqa_rep_cancel', { p_id: id }); return r?.ok ? 'ok' : r?.error || 'late'; } catch { return 'offline'; }
}

// اسم المحل والعملة وشكل الأرقام من آخر تحديث — عشان من غير نت تفضل زي ما هي
export const savedShop = () => read('saqqa_rep_shop', {});
export const saveShop = (s) => write('saqqa_rep_shop', s);

// ---------- الجديد من آخر مرة ----------
const stateOf = (o) => (o.review ? 'مراجعة:' + o.review : o.status);
export function freshOrders(home) {
  const seen = read(SEEN, null);
  if (!seen) { markSeen(home); return []; } // أول مرة: مفيش حاجة "جديدة"
  return home.orders.filter((o) => (seen[o.id] === undefined ? o.status !== 'جديد' || o.review : seen[o.id] !== stateOf(o)));
}
export function markSeen(home) { write(SEEN, Object.fromEntries(home.orders.map((o) => [o.id, stateOf(o)]))); }

// ---------- الطلب اللي بيتكتب ----------
const EMPTY_CART = { items: {}, cust: null, notes: '' };
export function loadCart(rep) { const { rep: who, ...c } = read(CART, {}); return who === rep ? { ...EMPTY_CART, ...c } : EMPTY_CART; }
export const saveCart = (c, rep) => write(CART, { ...c, rep });

// ---------- عملاء جداد كتبهم المندوب (لحد ما المحل يعمل لهم فاتورة) ----------
export const newCustomers = () => read(NEWC, []);
export function addNewCustomer(c) {
  const row = { ...c, id: 'new:' + c.name, isNew: true };
  write(NEWC, [row, ...newCustomers().filter((x) => x.name !== c.name)].slice(0, 100));
  return row;
}

// خروج: بيانات العملاء والحسابات بتتمسح من الموبايل — واللي لسه ماتبعتش بيفضل
export function repSignOut() {
  repLogout();
  for (const k of [HOME, SEEN, CART, NEWC, FULL, ACC, 'saqqa_pub_customers', 'saqqa_pub_cmarker', 'saqqa_pub_cmarker_id', 'saqqa_pub_customers_pruned']) localStorage.removeItem(k);
  sessionStorage.removeItem('saqqa_inquiry');
  sessionStorage.removeItem('saqqa_rep_name');
}

// ---------- رسايل الواتساب ----------
export function orderText(o, s) {
  return [
    `*${s.companyName}*`, `طلب: ${o.trader?.name || ''}`, '',
    ...(o.items || []).map((i) => `• ${i.name}\n   ${num(i.qty)} × ${num(i.price)} = ${num(i.total)}`), '',
    `*الإجمالي: ${num(o.total)} ${s.currency}*`,
    ...(o.notes ? [`ملاحظات: ${o.notes}`] : []),
    ...(o.rep ? [`المندوب: ${o.rep}`] : []),
  ].join('\n');
}
export function receiptText(o, s) {
  return [`*${s.companyName}*`, `استلمت من ${o.trader?.name || ''} مبلغ *${num(o.total)} ${s.currency}* (${o.method || 'نقدي'})`, `المندوب: ${o.rep || ''}`, 'سند القبض بيتعمل من المحل بعد المراجعة.'].join('\n');
}
export function accountText(a, s) {
  const open = a.invoices.filter((i) => i.remaining > 0);
  return [`*${s.companyName}*`, `كشف حساب: ${a.name}`, '',
    ...open.slice(0, 30).map((i) => `• فاتورة ${i.number} — باقي ${num(i.remaining)}`), ...(open.length ? [''] : []),
    `*الإجمالي المطلوب: ${num(a.debt)} ${s.currency}*`].join('\n');
}

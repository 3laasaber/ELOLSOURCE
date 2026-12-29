// إرسال رسائل واتساب: عبر بوابة الواتساب (Baileys) أو رابط wa.me الآمن 100%
import { normalizePhone, fmtMoney } from './format';
import { cloudLinkHash } from './db';

export function buildMessage(template, ctx) {
  return (template || '')
    .replaceAll('{name}', ctx.name || 'عميلنا العزيز')
    .replaceAll('{number}', String(ctx.number ?? ''))
    .replaceAll('{total}', fmtMoney(ctx.total ?? 0))
    .replaceAll('{currency}', ctx.currency || 'ج.م')
    .replaceAll('{link}', ctx.link || '')
    .replaceAll('{company}', ctx.company || 'السقا للأدوات المنزلية')
    .trim();
}

export function invoiceLink(settings, invoiceId) {
  const base =
    settings.publicBaseUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  if (!base) return '';
  // لو السحابة متظبطة من جوه البرنامج، بنضمّن الإعداد في الرابط
  // عشان الفاتورة تفتح من موبايل العميل مباشرة
  return `${base}/inv/${invoiceId}${cloudLinkHash()}`;
}

// نص طلب البضاعة اللي بيتبعت للمورد واتساب — أصناف وكميات بس، من غير أي أسعار
export function buildOrderText(order, settings) {
  const lines = [
    `📋 *طلب بضاعة رقم ${order.number}* — ${settings.companyName}`,
    `التاريخ: ${new Date(order.date || Date.now()).toLocaleDateString('ar-EG')}`,
    '',
  ];
  (order.items || []).forEach((it, i) => {
    lines.push(`${i + 1}) ${it.name} — الكمية: ${it.qty}${it.note ? ` (${it.note})` : ''}`);
  });
  lines.push('', `إجمالي الأصناف: ${(order.items || []).length}`);
  if (order.notes) lines.push(`ملاحظات: ${order.notes}`);
  lines.push('', 'وشكراً لتعاونكم 🙏');
  return lines.join('\n');
}

// رابط wa.me — بيفتح واتساب العادي على الجهاز، مفيش أي خطر حظر
export function waMeLink(phone, message) {
  const p = normalizePhone(phone);
  if (!p) return '';
  return `https://wa.me/${p}?text=${encodeURIComponent(message || '')}`;
}

// ============ بوابة الواتساب ============
// أسباب الفشل اللي البوابة بترجعها → رسالة مفهومة للكاشير
const REASONS = {
  not_on_whatsapp: 'الرقم ده مش عليه واتساب',
  bad_request: 'واتساب رفض الطلب (bad-request) — راجع رقم العميل أو حدّث البوابة',
  account_restricted: 'واتساب مانع رقم المحل يبدأ محادثات جديدة دلوقتي (463) — خلّي العميل يبعتلك رسالة الأول أو استخدم زر wa.me',
  rejected_by_server: 'سيرفر واتساب رفض الرسالة (479)',
  rejected: 'واتساب رفض الرسالة',
  expired: 'ماتبعتتش خلال 24 ساعة (البوابة كانت مفصولة)',
  timeout: 'واتساب مارَدّش في الوقت — هنحاول تاني تلقائي',
  connection: 'الاتصال بواتساب اتقطع — هنحاول تاني تلقائي',
  server: 'مشكلة مؤقتة في سيرفر واتساب — هنحاول تاني تلقائي',
  rate_limited: 'واتساب طلب نهدّى الإرسال — هنحاول تاني',
  invalid_phone: 'رقم الموبايل غير صحيح',
  invalid_message: 'نص الرسالة فاضي أو طويل جداً',
  not_paired: 'الواتساب مش مربوط — امسح الـ QR من صفحة الواتساب',
  queue_full: 'طابور الواتساب مليان، استنى شوية',
  unauthorized: 'رمز الحماية (Token) غلط — راجعه في صفحة الواتساب',
  unreachable: 'البوابة مش بترد (ممكن تكون نايمة وبتصحى — استنى دقيقة) أو الرابط غلط',
  starting: 'البوابة لسه بتشتغل، جرّب كمان شوية',
};
export function waReasonText(reason, code) {
  const t = REASONS[reason] || 'خطأ في الإرسال';
  return code && !t.includes(`(${code})`) ? `${t} [${code}]` : t;
}

export const WA_STATUS_TEXT = {
  queued: '⏳ في الطابور',
  sending: '📤 بيتبعت',
  sent: '✔️ اتبعت لواتساب (لسه ماوصلش)',
  delivered: '✔️✔️ وصلت للعميل',
  read: '👁️ العميل قرأها',
  failed: '❌ ماتبعتتش',
  unknown: '❔ مش معروفة',
};

async function gatewayFetch(cfg, path, options = {}) {
  const url = (cfg.gatewayUrl || '').replace(/\/$/, '') + path;
  let res;
  try {
    res = await fetch(url, {
      ...options,
      // Render المجاني بياخد لحد دقيقة يصحى من النوم
      signal: AbortSignal.timeout(options.timeoutMs || 75000),
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    const e = new Error(REASONS.unreachable);
    e.reason = 'unreachable';
    throw e;
  }
  let body = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) {
    const reason = res.status === 401 ? 'unauthorized' : body?.error || `http_${res.status}`;
    const e = new Error(REASONS[reason] || body?.message || `خطأ من البوابة ${res.status}`);
    e.reason = reason;
    e.status = res.status;
    throw e;
  }
  return body;
}

// available=false + reason بيفرّق بين: البوابة مش بترد / التوكن غلط
export async function gatewayStatus(cfg) {
  if (!cfg?.gatewayUrl) return { available: false, reason: 'not_configured' };
  try {
    const data = await gatewayFetch(cfg, '/status', { timeoutMs: 70000 });
    // البوابة القديمة مابترجّعش paired — المتصل أكيد مربوط
    return { available: true, ...data, paired: data.paired ?? !!data.connected };
  } catch (e) {
    return { available: false, reason: e.reason || 'unreachable', error: e.message };
  }
}

export async function gatewayQr(cfg) {
  return gatewayFetch(cfg, '/qr');
}

// الإرسال بيتحط في طابور على البوابة — الرد فيه id نتابع بيه الحالة الحقيقية
// (في الطابور ≠ اتبعت ≠ وصل). key بيمنع تكرار نفس الرسالة (مثلاً حفظ الفاتورة مرتين)
export async function gatewaySend(cfg, phone, message, { key, kind } = {}) {
  const p = normalizePhone(phone);
  if (!p) throw Object.assign(new Error(REASONS.invalid_phone), { reason: 'invalid_phone' });
  const m = await gatewayFetch(cfg, '/send', {
    method: 'POST',
    body: JSON.stringify({ phone: p, message, ...(key ? { key: String(key).slice(0, 120) } : {}), ...(kind ? { kind } : {}) }),
  });
  // البوابة القديمة بترجّع { queued, position } من غير حالة: الرسالة في الطابور ومش مؤكد وصلت
  return m && !m.status && m.queued ? { ...m, status: 'queued' } : m;
}

export async function gatewayMessage(cfg, id) {
  return gatewayFetch(cfg, `/messages/${encodeURIComponent(id)}`, { timeoutMs: 20000 });
}

// متابعة رسالة لحد ما توصل أو تفشل (أو الوقت يخلص) — onUpdate بتتنادى مع كل تغيير
export async function trackMessage(cfg, id, onUpdate, { timeoutMs = 180000, everyMs = 4000 } = {}) {
  if (!id) return null; // بوابة قديمة مابترجّعش رقم للرسالة — مفيش حاجة نتابعها
  const until = Date.now() + timeoutMs;
  let last = '';
  let m = null;
  while (Date.now() < until) {
    try {
      m = await gatewayMessage(cfg, id);
      if (m.status !== last) { last = m.status; onUpdate?.(m); }
      if (m.status === 'delivered' || m.status === 'read' || m.status === 'failed') return m;
    } catch { /* البوابة بتصحى — نكمّل */ }
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return m;
}

// نص مختصر لحالة رسالة (للتوست)
export function messageStatusText(m) {
  if (!m) return WA_STATUS_TEXT.unknown;
  const base = WA_STATUS_TEXT[m.status] || m.status;
  if (m.status === 'failed' && m.error) return `${base}: ${waReasonText(m.error.reason, m.error.code)}`;
  if (m.status === 'queued' && m.position > 1) return `${base} (رقم ${m.position})`;
  return base;
}

export async function gatewayLogout(cfg) {
  return gatewayFetch(cfg, '/logout', { method: 'POST' });
}

// ============ إشعارات وتقارير الأدمن التلقائية ============
import {
  getSettings,
  listInvoices,
  listCustomers,
  customerDebt,
  dayCashStats,
  listDayCloses,
} from './db';

function dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// إشعار فوري للأدمن على واتسابه (فاتورة كبيرة، حذف فاتورة، عجز يومية...)
export async function notifyAdmin(text) {
  try {
    const s = getSettings();
    if (!s.alerts?.enabled || !s.alerts?.adminPhone || !s.wa?.gatewayUrl) return;
    await gatewaySend(s.wa, s.alerts.adminPhone, `🔔 ${s.companyName}\n${text}`, { kind: 'admin' });
  } catch (e) {
    // مش هنوقف الشغل عشان إشعار — بس نسيب أثر للتشخيص
    console.warn('notifyAdmin:', e.reason || e.message);
  }
}

export function buildDailyReportText(s) {
  const today = dayKey(new Date().toISOString());
  const st = dayCashStats(today);
  const outWithReps = listInvoices()
    .filter((i) => i.rep && (i.totals?.remaining || 0) > 0)
    .reduce((x, i) => x + i.totals.remaining, 0);
  const totalDebt = listInvoices()
    .filter((i) => i.type !== 'مرتجع')
    .reduce((x, i) => x + Math.max(0, i.totals?.remaining || 0), 0);
  const close = listDayCloses().find((d) => d.day === today);
  const c = s.currency;
  const m = (n) => `${fmtMoney(n)} ${c}`;
  const line = (cond, txt) => (cond ? txt + '\n' : '');
  let drawer;
  if (close && close.actual != null) {
    const diff = Number(close.diff) || 0;
    drawer =
      `🔒 اتقفلت اليومية: المفروض ${m(close.expected)} — الفعلي ${m(close.actual)}\n` +
      (diff === 0 ? '✅ الدرج مظبوط\n' : diff < 0 ? `⚠️ عجز ${m(Math.abs(diff))}\n` : `💰 زيادة ${m(diff)}\n`);
  } else {
    drawer = `🧮 حركة كاش الدرج النهاردة: ${m(st.movement)}\n⏳ لسه ماتعملش إقفال يومية\n`;
  }
  return (
    `📊 تقرير يوم ${today} — ${s.companyName}\n` +
    `━━━━━━━━━━━━━━\n` +
    `🧾 المبيعات: ${m(st.grossSales)} (${st.invCount} فاتورة)\n` +
    line(st.returnsTotal, `↩️ المرتجعات: ${m(st.returnsTotal)} (${st.retCount})`) +
    line(st.returnsTotal, `📈 صافي المبيعات: ${m(st.sales)}`) +
    `💵 كاش من الفواتير: ${m(st.cashInvoices)}\n` +
    line(st.cashPayments, `💵 تحصيل سندات: ${m(st.cashPayments)}`) +
    line(st.refunds, `↩️ اترد للعملاء كاش: ${m(st.refunds)}`) +
    line(st.expensesTotal, `💸 المصاريف: ${m(st.expensesTotal)}`) +
    line(st.supplierCash, `🚚 مدفوع للموردين: ${m(st.supplierCash)}`) +
    line(st.supplierBack, `🚚 راجع من موردين: ${m(st.supplierBack)}`) +
    `━━━━━━━━━━━━━━\n` +
    drawer +
    line(outWithReps, `🛵 فلوس برة مع المندوبين: ${m(outWithReps)}`) +
    `📕 إجمالي مديونيات العملاء: ${m(totalDebt)}`
  );
}

// بيتنادوا كل دقيقة من الشاشة الرئيسية — بيبعتوا مرة واحدة بس في معادهم
export async function maybeSendDailyReport() {
  try {
    const s = getSettings();
    const cfg = s.dailyReport || {};
    if (!cfg.enabled || !s.alerts?.adminPhone || !s.wa?.gatewayUrl) return;
    if (cfg.server) return; // السيرفر هو اللي بيبعته (حتى لو البرنامج مقفول) — مانكررهوش
    const now = new Date();
    if (now.getHours() < (Number(cfg.hour) || 21)) return;
    const marker = 'saqqa_daily_report_sent';
    if (localStorage.getItem(marker) === now.toDateString()) return;
    const st = await gatewayStatus(s.wa);
    if (!st.available || !st.connected) return;
    await gatewaySend(s.wa, s.alerts.adminPhone, buildDailyReportText(s), { kind: 'report', key: `daily:${dayKey(now.toISOString())}` });
    localStorage.setItem(marker, now.toDateString());
  } catch {}
}

export async function maybeSendDebtReminders() {
  try {
    const s = getSettings();
    const cfg = s.debtReminder || {};
    if (!cfg.enabled || !s.wa?.gatewayUrl) return;
    const now = new Date();
    if (now.getDay() !== Number(cfg.weekday)) return;
    if (now.getHours() < 11) return; // مش بدري الصبح
    const marker = 'saqqa_debt_reminder_sent';
    if (localStorage.getItem(marker) === now.toDateString()) return;
    const st = await gatewayStatus(s.wa);
    if (!st.available || !st.connected) return;
    localStorage.setItem(marker, now.toDateString()); // قبل الإرسال عشان مايتكررش
    for (const c of listCustomers()) {
      if (!c.phone) continue;
      const debt = customerDebt(c.name);
      if (debt <= 0) continue;
      const msg = buildMessage(cfg.template, {
        name: c.name,
        total: debt,
        currency: s.currency,
        company: s.companyName,
      }).replaceAll('{debt}', fmtMoney(debt));
      // بتدخل طابور البوابة بالتأخير الآمن — والمفتاح بيمنع التكرار لو اتنادت مرتين
      await gatewaySend(s.wa, c.phone, msg, { key: `debt:${dayKey(now.toISOString())}:${c.id || c.name}` }).catch(() => {});
    }
  } catch {}
}

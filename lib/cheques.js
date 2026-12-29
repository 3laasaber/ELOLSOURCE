// الشيكات والأقساط: ميعاد فلوس جاية من عميل (in) أو رايحة لمورد (out).
// طول ما السجل «معلّق» مابيغيّرش أي حساب — لما يتحصّل بس بيتعمل سند قبض أو سند صرف عادي.
import {
  listExtras, getExtra, saveExtras, deleteExtra, savePayment, getPayment, deletePayment, nextPaymentNumber,
  saveSupplierPayment, customerDebt, logAudit,
} from './db';
import { uid, todayISO } from './format';
import { localDay } from './salePricing';

export const PENDING = 'معلّق';
export const DONE = 'اتحصل';
export const BOUNCED = 'ارتد';

const cents = (n) => Math.round((Number(n) || 0) * 100);

// بنزوّد شهور من غير ما نعدّي آخر الشهر: ٣١ يناير + شهر = آخر فبراير
export function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  return localDay(new Date(y, m - 1 + n, Math.min(d, last)));
}

export function daysUntil(day, today = localDay()) {
  const t = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(day) - t(today)) / 86400000);
}

export function listCheques() {
  return listExtras('cheque').sort((a, b) => String(a.due).localeCompare(String(b.due)));
}

// ملخص المستحق — للرئيسية ولصفحة الشيكات
export function dueSummary(rows = listCheques(), within = 7) {
  const s = { late: 0, soon: 0, inSoon: 0, outSoon: 0, inAll: 0, outAll: 0 };
  for (const c of rows) {
    if (c.status !== PENDING) continue;
    const amt = Number(c.amount) || 0;
    const left = daysUntil(c.due);
    s[c.dir === 'out' ? 'outAll' : 'inAll'] += amt;
    if (left < 0) s.late++;
    if (left <= within) { s.soon++; s[c.dir === 'out' ? 'outSoon' : 'inSoon'] += amt; }
  }
  return s;
}

function check({ party, amount, due }) {
  if (!String(party || '').trim()) throw new Error('اكتب الاسم');
  if (!(cents(amount) > 0)) throw new Error('اكتب مبلغ صحيح');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due || '')) throw new Error('اختار ميعاد الاستحقاق');
}

export function addCheque(c) {
  check(c);
  const [row] = saveExtras([{
    ...c, kind: 'cheque', party: c.party.trim(), amount: cents(c.amount) / 100,
    status: PENDING, createdAt: todayISO(),
  }]);
  logAudit('شيك/قسط جديد', `${row.type} ${row.dir === 'out' ? 'لـ' : 'من'} ${row.party} بمبلغ ${row.amount} يوم ${row.due}`);
  return row;
}

// تقسيط: المبلغ بيتقسم بالقرش، والكسر بيروح على آخر قسط عشان المجموع يطلع مظبوط
export function splitInstallments(total, count) {
  const all = cents(total);
  const n = Math.floor(Number(count) || 0);
  if (!(all > 0) || n < 2 || n > 60) return [];
  const each = Math.floor(all / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? all - each * (n - 1) : each) / 100);
}

export function addInstallments({ party, phone, total, count, first, dir = 'in', notes = '' }) {
  check({ party, amount: total, due: first });
  const parts = splitInstallments(total, count);
  if (!parts.length) throw new Error('عدد الأقساط من ٢ لـ ٦٠');
  const plan = uid();
  const now = todayISO();
  const rows = saveExtras(parts.map((amount, i) => ({
    kind: 'cheque', type: 'قسط', dir, party: party.trim(), phone: phone || '', amount,
    due: addMonths(first, i), number: `${i + 1}/${parts.length}`, plan, notes, status: PENDING, createdAt: now,
  })));
  logAudit('تقسيط', `${party.trim()}: ${cents(total) / 100} على ${parts.length} قسط من ${first}`);
  return rows;
}

// اتحصّل/اتصرف: بيعمل السند ويربطه بالسجل. معرّف سند القبض ثابت فالضغط مرتين مايسجلش مرتين
export function settleCheque(id, method) {
  const c = getExtra(id);
  if (!c || c.status !== PENDING) throw new Error('السجل ده اتقفل قبل كده');
  const how = method || (c.type === 'شيك' ? 'شيك' : 'نقدي');
  const label = `${c.type}${c.number ? ' ' + c.number : ''}${c.bank ? ' — ' + c.bank : ''}`;
  let voucherId = '';
  let posted = 0;
  if (c.dir === 'out') {
    const v = saveSupplierPayment({ supplier: { name: c.party, phone: c.phone }, amount: c.amount, method: how, notes: label });
    if (!v) throw new Error('مقدرناش نسجّل سند الصرف');
    voucherId = v.id;
    posted = v.amount;
  } else {
    voucherId = `chq_${c.id}`;
    const old = getPayment(voucherId);
    // سند القبض مابياخدش أكتر من اللي على العميل
    posted = old ? old.amount : Math.min(cents(c.amount), cents(customerDebt(c.party))) / 100;
    if (!old && posted > 0) {
      savePayment({
        id: voucherId, number: nextPaymentNumber(), date: todayISO(), customerName: c.party,
        phone: c.phone || '', amount: posted, method: how, notes: label,
      });
    }
    if (!(posted > 0)) voucherId = '';
  }
  const [row] = saveExtras([{ ...c, status: DONE, doneAt: todayISO(), method: how, voucherId, posted }]);
  logAudit(c.dir === 'out' ? 'صرف شيك/قسط' : 'تحصيل شيك/قسط', `${label} ${c.party} — ${c.amount}`);
  return row;
}

// ارتد: لو كان اتسجل محصّل بنلغي سند القبض فالمديونية ترجع زي ما كانت
export function bounceCheque(id) {
  const c = getExtra(id);
  if (!c || c.status === BOUNCED) return c;
  if (c.status === DONE && c.dir === 'out') throw new Error('سند الصرف اتسجل للمورد — صحّحه من حساب المورد');
  if (c.status === DONE && c.voucherId && getPayment(c.voucherId)) deletePayment(c.voucherId);
  const [row] = saveExtras([{ ...c, status: BOUNCED, bouncedAt: todayISO(), voucherId: '', posted: 0 }]);
  logAudit('شيك مرتد', `${c.type} ${c.number || ''} ${c.party} — ${c.amount}`);
  return row;
}

export function reopenCheque(id, due) {
  const c = getExtra(id);
  if (!c || c.status !== BOUNCED) return c;
  return saveExtras([{ ...c, status: PENDING, due: due || c.due }])[0];
}

export function removeCheque(id) {
  const c = getExtra(id);
  if (!c) return;
  if (c.status === DONE) throw new Error('السجل ده اتعمل بيه سند — مايتمسحش');
  deleteExtra(id);
  logAudit('حذف شيك/قسط', `${c.type} ${c.party} — ${c.amount}`);
}

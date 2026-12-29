// الموظفين: بنسجّل الغياب بس (الباقي حضور)، والسلف والمرتبات بتتسجل مصروفات عادية
// فبتظهر في الدرج وفي الأرباح والخسائر من غير ما حد يكتبها مرتين.
import { listExtras, getExtra, saveExtras, deleteExtra, saveExpense, listExpenses, listInvoices, logAudit, getCashierName } from './db';
import { goodsRevenue } from './accounting';
import { todayISO } from './format';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const monthOf = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export const daysInMonth = (month) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };

// حالات اليوم: فاضي = حضر
export const DAY_STATES = ['', 'غ', 'ن', 'إ']; // حضر ← غياب ← نص يوم ← إجازة مدفوعة
export const DAY_LABEL = { '': 'حضر', غ: 'غياب', ن: 'نص يوم', إ: 'إجازة' };

export function listEmployees({ all = false } = {}) {
  return listExtras('employee').filter((e) => all || e.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
export function saveEmployee(e) {
  if (!String(e.name || '').trim()) throw new Error('اكتب اسم الموظف');
  const salary = Number(e.salary) || 0;
  const commission = Number(e.commission) || 0;
  if (salary < 0 || commission < 0 || commission > 100) throw new Error('راجع المرتب والعمولة');
  const [row] = saveExtras([{
    ...e, kind: 'employee', name: e.name.trim(), refName: String(e.refName || '').trim(), salary, commission,
    active: e.active !== false,
  }]);
  logAudit(e.id ? 'تعديل موظف' : 'موظف جديد', row.name);
  return row;
}
// اللي ليه شغل متسجل بيتوقف بس (تاريخه يفضل)، واللي اتضاف بالغلط بيتمسح
export function removeEmployee(emp) {
  const used = listExtras('month').some((m) => m.empId === emp.id) || listExpenses().some((x) => x.staffId === emp.id);
  if (used) saveExtras([{ ...emp, active: false }]);
  else deleteExtra(emp.id);
  logAudit(used ? 'إيقاف موظف' : 'حذف موظف', emp.name);
}

const monthId = (empId, month) => `m_${empId}_${month}`;
const salaryId = (empId, month) => `sal_${empId}_${month}`;
export function getMonth(empId, month) {
  return getExtra(monthId(empId, month)) || { id: monthId(empId, month), kind: 'month', empId, month, days: {}, bonus: 0, deduct: 0, note: '' };
}
export function saveMonth(row) { return saveExtras([row])[0]; }

export function addAdvance(emp, amount, { cash = true, notes = '' } = {}) {
  const amt = r2(amount);
  if (!(amt > 0)) throw new Error('اكتب مبلغ صحيح');
  // مرتب الشهر اتصرف أو اترحّل؟ السلفة تتخصم من اللي بعده بدل ما تضيع
  const now = monthOf(todayISO());
  const slip = payslip(emp, now);
  return saveExpense({
    date: todayISO(), desc: 'سلفة موظف', name: emp.name, amount: amt, notes, by: getCashierName(),
    staffId: emp.id, staffKind: 'advance', month: slip.paid || slip.closed ? shiftMonth(now, 1) : now, method: cash ? 'نقدي' : 'خارج الدرج',
  });
}

// مبيعات الموظف في الشهر (مندوب أو كاشير) من غير الأرصدة المرحّلة وبعد خصم المرتجع
export function staffSales(refName, month, invoices = listInvoices()) {
  if (!refName) return 0;
  const mine = (i) => i && (i.rep === refName || i.cashier === refName);
  const byId = new Map(invoices.map((i) => [i.id, i]));
  let sum = 0;
  for (const i of invoices) {
    if (monthOf(i.date) !== month) continue;
    if (i.type === 'مرتجع') { if (mine(byId.get(i.refId) || i)) sum -= goodsRevenue(i); }
    else if (mine(i)) sum += goodsRevenue(i);
  }
  return r2(sum);
}

// قسيمة الشهر — اليوم = المرتب ÷ ٣٠
export function payslip(emp, month, { expenses = listExpenses(), invoices = listInvoices() } = {}) {
  const paidRow = expenses.find((x) => x.id === salaryId(emp.id, month));
  if (paidRow?.slip) return { ...paidRow.slip, paid: true, paidAt: paidRow.date, method: paidRow.method };
  const m = getMonth(emp.id, month);
  const marks = Object.values(m.days || {});
  const absent = marks.filter((x) => x === 'غ').length;
  const half = marks.filter((x) => x === 'ن').length;
  const salary = Number(emp.salary) || 0;
  const absence = r2(Math.min(salary, (salary / 30) * (absent + half / 2)));
  const sales = emp.commission > 0 ? staffSales(emp.refName, month, invoices) : 0;
  const commission = r2(Math.max(0, sales) * (Number(emp.commission) || 0) / 100);
  const advances = r2(expenses.filter((x) => x.staffId === emp.id && x.staffKind === 'advance' && (x.month || monthOf(x.date)) === month)
    .reduce((s, x) => s + (Number(x.amount) || 0), 0));
  const carried = r2(getMonth(emp.id, shiftMonth(month, -1)).carryOut);
  const bonus = r2(m.bonus);
  const deduct = r2(m.deduct);
  const net = r2(salary + commission + bonus - absence - deduct - advances - carried);
  return { salary, absent, half, absence, sales, commission, bonus, deduct, advances, carried, net, closed: Number(m.carryOut) > 0, carryOut: r2(m.carryOut), paid: false };
}

export function paySalary(emp, month, { cash = true } = {}) {
  const slip = payslip(emp, month);
  if (slip.paid) throw new Error('المرتب ده اتصرف قبل كده');
  if (slip.closed) throw new Error('الشهر ده اترحّل');
  if (!(slip.net > 0)) throw new Error('مفيش صافي يتصرف');
  return saveExpense({
    id: salaryId(emp.id, month), date: todayISO(), desc: 'مرتبات', name: emp.name, amount: slip.net,
    notes: `مرتب ${month}`, by: getCashierName(), staffId: emp.id, staffKind: 'salary', month,
    method: cash ? 'نقدي' : 'خارج الدرج', slip,
  });
}

// السلف أكتر من المستحق؟ الزيادة بتتخصم من الشهر الجاي
export function carryMonth(emp, month) {
  const slip = payslip(emp, month);
  if (slip.paid || slip.closed || !(slip.net < 0)) throw new Error('مفيش زيادة تترحّل');
  saveMonth({ ...getMonth(emp.id, month), carryOut: -slip.net });
  logAudit('ترحيل سلفة', `${emp.name}: ${-slip.net} من ${month}`);
}
export function undoCarry(emp, month) {
  if (payslip(emp, shiftMonth(month, 1)).paid) throw new Error('الشهر اللي بعده اتصرف خلاص');
  saveMonth({ ...getMonth(emp.id, month), carryOut: 0 });
}
export const newEmployee = () => ({ id: '', name: '', phone: '', job: '', salary: '', commission: '', refName: '' });

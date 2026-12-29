'use client';
// الموظفين: غياب وسلف وعمولة ومرتب الشهر — في شاشة واحدة
import { useEffect, useMemo, useState } from 'react';
import { getSettings, listExpenses, listInvoices, listReps, isAdmin } from '@/lib/db';
import {
  listEmployees, saveEmployee, removeEmployee, newEmployee, getMonth, saveMonth, payslip, paySalary, addAdvance,
  carryMonth, undoCarry, monthOf, shiftMonth, daysInMonth, DAY_STATES, DAY_LABEL,
} from '@/lib/staff';
import { num, fmtDate, todayISO } from '@/lib/format';
import { confirmBox, dangerBox, promptBox } from '@/lib/ui';
import { waMeLink } from '@/lib/wa';
import { exportExcel } from '@/lib/excel';
import LocalOnly from '@/components/LocalOnly';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const monthName = (k) => { const [y, m] = k.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };
const DAY_STYLE = { '': {}, غ: { background: '#fde3e3', color: 'var(--red)' }, ن: { background: '#fdeadd', color: 'var(--accent-dark)' }, إ: { background: '#dfeaf8', color: '#1f3f66' } };

export default function StaffPage() {
  const [settings, setSettings] = useState(null);
  const [month, setMonth] = useState(monthOf(todayISO()));
  const [tick, setTick] = useState(0);
  const [form, setForm] = useState(null);
  const [openId, setOpenId] = useState('');
  const [cash, setCash] = useState(true); // السلف والمرتبات طالعة من الدرج ولا من بره
  const [toast, setToast] = useState('');
  useEffect(() => { setSettings(getSettings()); }, []);
  const reload = () => setTick((t) => t + 1);

  const rows = useMemo(() => {
    if (!settings) return [];
    const data = { expenses: listExpenses(), invoices: listInvoices() };
    return listEmployees().map((emp) => ({ emp, slip: payslip(emp, month, data) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, month, tick]);
  const sellers = useMemo(() => {
    if (!settings || !form) return [];
    return [...new Set([...listReps(), ...(settings.repUsers || []).map((r) => r.name), ...(settings.cashiers || []).map((c) => c.name)].filter(Boolean))];
  }, [settings, form]);

  if (!settings) return null;
  const ar = settings.arabicDigits;
  const cur = settings.currency;
  const money = (v) => `${num(v, ar)} ${cur}`;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 3500); };
  const run = (fn, ok) => { try { fn(); if (ok) say(ok); } catch (e) { say('⛔ ' + e.message); } reload(); };
  const total = rows.reduce((s, r) => s + Math.max(0, r.slip.net), 0);
  const left = rows.filter((r) => !r.slip.paid && !r.slip.closed).reduce((s, r) => s + Math.max(0, r.slip.net), 0);
  const thisMonth = monthOf(todayISO());

  function submit(e) {
    e.preventDefault();
    run(() => { saveEmployee(form); setForm(null); }, '✅ اتحفظ');
  }
  const from = cash ? 'من فلوس الدرج' : 'من بره الدرج';

  async function advance(emp) {
    const v = await promptBox({ title: `سلفة لـ ${emp.name}`, icon: '💸', message: 'المبلغ كام؟', placeholder: '0' });
    if (v === null) return;
    if (!(Number(v) > 0)) { say('⚠️ اكتب مبلغ صحيح'); return; }
    if (!(await confirmBox({ title: 'تأكيد السلفة', icon: '💸', message: `${emp.name} هياخد ${money(Number(v))} ${from}\nوهتتخصم من مرتبه.`, confirmText: 'سجّل السلفة' }))) return;
    run(() => addAdvance(emp, v, { cash }), '✅ اتسجلت السلفة');
  }
  async function pay(emp, slip) {
    const early = month === thisMonth ? '\n\n⚠️ الشهر لسه مخلصش — أي غياب أو عمولة بعد كده مش هيتحسبوا.' : '';
    if (!(await confirmBox({ title: `صرف مرتب ${monthName(month)}`, icon: '👷', message: `${emp.name}\nالصافي: ${money(slip.net)} ${from}${early}`, confirmText: 'أيوة، اصرف' }))) return;
    run(() => paySalary(emp, month, { cash }), '✅ اتصرف المرتب واتسجل في المصروفات');
  }
  function slipText(emp, s) {
    const line = (l, v, sign = '') => (v ? `${l}: ${sign}${num(v)} ${cur}\n` : '');
    return `قسيمة مرتب ${monthName(month)}\n${emp.name}\n──────────\n` + line('المرتب', s.salary) + line('عمولة', s.commission, '+') + line('مكافأة', s.bonus, '+')
      + line(`غياب (${s.absent + s.half / 2} يوم)`, s.absence, '-') + line('خصم', s.deduct, '-') + line('سلف', s.advances, '-') + line('مرحّل من شهر فات', s.carried, '-')
      + `──────────\nالصافي: ${num(s.net)} ${cur}\n${settings.companyName}`;
  }

  return (
    <div>
      <LocalOnly />
      <div className="card">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn-sm" onClick={() => setMonth(shiftMonth(month, -1))}>◀ اللي قبله</button>
          <b style={{ fontSize: 18 }}>{monthName(month)}</b>
          <button className="btn-sm" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}>اللي بعده ▶</button>
          <span className="badge blue">مرتبات الشهر {money(total)}</span>
          {left > 0 && <span className="badge orange">لسه ماتصرفش {money(left)}</span>}
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span className="muted">الصرف من</span>
            <select style={{ width: 'auto' }} value={cash ? '1' : ''} onChange={(e) => setCash(!!e.target.value)}><option value="1">الدرج</option><option value="">بره الدرج</option></select></label>
          <div style={{ marginRight: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn-accent" onClick={() => setForm(newEmployee())}>➕ موظف جديد</button>
            {rows.length > 0 && <button onClick={() => exportExcel([['الموظف', 'المرتب', 'أيام غياب', 'خصم الغياب', 'مبيعاته', 'عمولة', 'مكافأة', 'خصم', 'سلف', 'مرحّل', 'الصافي', 'الحالة'],
              ...rows.map(({ emp, slip: s }) => [emp.name, s.salary, s.absent + s.half / 2, s.absence, s.sales, s.commission, s.bonus, s.deduct, s.advances, s.carried, s.net, s.paid ? 'اتصرف' : s.closed ? 'اترحّل' : 'لسه'])], `مرتبات-${month}`)}>📊 Excel</button>}
          </div>
        </div>
      </div>

      {form && (
        <div className="card">
          <h3>{form.id ? '✏️ تعديل موظف' : '➕ موظف جديد'}</h3>
          <form onSubmit={submit} className="grid cols-4" style={{ alignItems: 'end' }}>
            <label className="field"><span>الاسم</span><input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field"><span>الشغلانة</span><input value={form.job || ''} onChange={(e) => setForm({ ...form, job: e.target.value })} placeholder="كاشير / مندوب / مخزن" /></label>
            <label className="field"><span>الهاتف</span><input dir="ltr" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="field"><span>المرتب الشهري</span><input type="number" min="0" step="any" value={form.salary} onChange={(e) => setForm({ ...form, salary: e.target.value })} /></label>
            <label className="field"><span>عمولة من مبيعاته ٪ (اختياري)</span><input type="number" min="0" max="100" step="any" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} /></label>
            <label className="field"><span>اسمه في الفواتير (للعمولة)</span>
              <input list="staff-sellers" value={form.refName || ''} onChange={(e) => setForm({ ...form, refName: e.target.value })} placeholder="مندوب أو كاشير" />
              <datalist id="staff-sellers">{sellers.map((s) => <option key={s} value={s} />)}</datalist></label>
            <div style={{ display: 'flex', gap: 8 }}><button className="btn-green">💾 حفظ</button><button type="button" onClick={() => setForm(null)}>إلغاء</button></div>
          </form>
        </div>
      )}

      {rows.map(({ emp, slip: s }) => {
        const m = getMonth(emp.id, month);
        const locked = s.paid || s.closed;
        const open = openId === emp.id;
        const put = (patch) => run(() => saveMonth({ ...m, ...patch }));
        return (
          <div className="card" key={emp.id}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <div><b style={{ fontSize: 16 }}>{emp.name}</b>{emp.job ? <span className="muted"> — {emp.job}</span> : ''}</div>
              {s.paid && <span className="badge green">✅ اتصرف {fmtDate(s.paidAt, ar)}</span>}
              {s.closed && <span className="badge orange">اترحّل {money(s.carryOut)} للشهر الجاي</span>}
              <b style={{ marginRight: 'auto', fontSize: 18 }} className={s.net < 0 ? 'red-text' : 'green-text'}>{money(s.net)}</b>
            </div>
            <div className="muted" style={{ margin: '8px 0', fontSize: 13 }}>
              مرتب {num(s.salary, ar)}
              {s.commission > 0 && ` + عمولة ${num(s.commission, ar)} (مبيعات ${num(s.sales, ar)})`}
              {s.bonus > 0 && ` + مكافأة ${num(s.bonus, ar)}`}
              {s.absence > 0 && ` − غياب ${num(s.absent + s.half / 2, ar)} يوم ${num(s.absence, ar)}`}
              {s.deduct > 0 && ` − خصم ${num(s.deduct, ar)}`}
              {s.advances > 0 && ` − سلف ${num(s.advances, ar)}`}
              {s.carried > 0 && ` − مرحّل ${num(s.carried, ar)}`}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn-sm" onClick={() => setOpenId(open ? '' : emp.id)}>📅 الغياب والمكافآت {open ? '▲' : '▼'}</button>
              <button className="btn-sm btn-accent" onClick={() => advance(emp)}>💸 سلفة</button>
              {!locked && s.net > 0 && <button className="btn-sm btn-green" onClick={() => pay(emp, s)}>💵 اصرف المرتب</button>}
              {!locked && s.net < 0 && <button className="btn-sm" onClick={async () => { if (await confirmBox({ title: 'ترحيل', message: `السلف أكتر من المستحق بـ ${money(-s.net)} — تتخصم من الشهر الجاي؟`, confirmText: 'رحّلها' })) run(() => carryMonth(emp, month), '✅ اترحّلت'); }}>➡️ رحّل للشهر الجاي</button>}
              {s.closed && <button className="btn-sm" onClick={() => run(() => undoCarry(emp, month))}>↩️ إلغاء الترحيل</button>}
              {emp.phone && <a className="btn btn-sm" target="_blank" rel="noreferrer" href={waMeLink(emp.phone, slipText(emp, s))}>💬 ابعت القسيمة</a>}
              <button className="btn-sm" onClick={() => setForm({ ...emp })}>✏️ تعديل</button>
              {isAdmin() && <button className="btn-sm btn-red" onClick={async () => { if (await dangerBox({ title: 'شيل الموظف؟', message: `${emp.name}\nلو ليه شغل متسجل هيختفي من القايمة بس وتاريخه هيفضل محفوظ.`, confirmText: 'شيله' })) run(() => removeEmployee(emp)); }}>🗑️</button>}
            </div>
            {open && (
              <div style={{ marginTop: 12 }}>
                {locked && <p className="muted">الشهر ده اتقفل — {s.paid ? 'عشان تعدّله امسح المرتب من صفحة المصروفات الأول' : 'الغي الترحيل الأول'}.</p>}
                <p className="muted" style={{ fontSize: 12 }}>دوس على اليوم: حضر ← غياب ← نص يوم ← إجازة (مابتتخصمش)</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(62px, 1fr))', gap: 6 }}>
                  {Array.from({ length: daysInMonth(month) }, (_, i) => {
                    const k = String(i + 1).padStart(2, '0');
                    const st = m.days?.[k] || '';
                    return (
                      <button key={k} type="button" disabled={locked} style={{ padding: '6px 4px', ...DAY_STYLE[st] }}
                        onClick={() => {
                          const next = DAY_STATES[(DAY_STATES.indexOf(st) + 1) % DAY_STATES.length];
                          const days = { ...m.days };
                          if (next) days[k] = next; else delete days[k];
                          put({ days });
                        }}>
                        <b>{num(i + 1, ar)}</b><div style={{ fontSize: 11 }}>{DAY_LABEL[st]}</div>
                      </button>
                    );
                  })}
                </div>
                <div className="grid cols-3" style={{ marginTop: 10 }} key={month}>
                  <label className="field"><span>مكافأة</span><input type="number" min="0" step="any" disabled={locked} defaultValue={m.bonus || ''} onBlur={(e) => Number(e.target.value) !== Number(m.bonus) && put({ bonus: Math.max(0, Number(e.target.value) || 0) })} /></label>
                  <label className="field"><span>خصم</span><input type="number" min="0" step="any" disabled={locked} defaultValue={m.deduct || ''} onBlur={(e) => Number(e.target.value) !== Number(m.deduct) && put({ deduct: Math.max(0, Number(e.target.value) || 0) })} /></label>
                  <label className="field"><span>ملاحظة</span><input disabled={locked} defaultValue={m.note || ''} onBlur={(e) => e.target.value !== (m.note || '') && put({ note: e.target.value })} /></label>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {!rows.length && !form && <div className="card muted">لسه مفيش موظفين — دوس «➕ موظف جديد».</div>}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

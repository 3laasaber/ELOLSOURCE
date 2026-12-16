'use client';
// حساب المورد: كشف حساب برصيد تراكمي + دفع (سند صرف) من نفس الشاشة
import { useEffect, useMemo, useState } from 'react';
import {
  listAllSuppliers, supplierStatement, saveSupplierPayment, listSupplierPayments, getSettings,
} from '@/lib/db';
import { num, fmtDate } from '@/lib/format';
import { confirmBox } from '@/lib/ui';
import { exportExcel } from '@/lib/excel';

export default function SupplierAccountPage() {
  const [settings, setSettings] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('نقدي');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState('');
  const [tick, setTick] = useState(0); // بيعيد حساب الكشف بعد الدفع

  useEffect(() => {
    setSettings(getSettings());
    setSuppliers(listAllSuppliers());
    const n = new URLSearchParams(window.location.search).get('name');
    if (n) setName(n);
  }, []);

  const st = useMemo(() => (name ? supplierStatement(name) : null), [name, tick]);
  // الموردين اللي ليهم حركة فعلاً الأول
  const withBalance = useMemo(() => suppliers
    .map((s) => ({ ...s, bal: supplierStatement(s.name).balance }))
    .filter((s) => s.bal !== 0)
    .sort((a, b) => b.bal - a.bal), [suppliers, tick]);

  if (!settings) return null;
  const ar = settings.arabicDigits;
  const cur = settings.currency;

  async function pay() {
    const amt = Number(amount);
    if (!name || !(amt > 0)) return;
    const ok = await confirmBox({
      title: '💸 سند صرف لمورد', icon: '💸',
      message: `تدفع ${num(amt)} ${cur} لـ ${name} (${method})؟`
        + (st && amt > st.balance && st.balance > 0 ? `\n\nالمبلغ أكبر من المستحق (${num(st.balance)}) — الزيادة هتتسجل رصيد لينا عنده.` : ''),
      confirmText: 'ادفع',
    });
    if (!ok) return;
    const sp = listAllSuppliers().find((s) => s.name === name);
    const row = saveSupplierPayment({ supplier: { name, phone: sp?.phone }, amount: amt, method, notes });
    setAmount(''); setNotes('');
    setTick((t) => t + 1);
    setMsg(`✅ اتسجل سند صرف رقم ${row.number} بـ ${num(amt)} ${cur}`);
    setTimeout(() => setMsg(''), 4000);
  }

  const lastPays = listSupplierPayments().filter((p) => !name || p.supplier?.name === name).slice(0, 8);

  return (
    <div>
      {msg && <p className="save-flash-inline">{msg}</p>}

      <div className="card">
        <div className="grid cols-3" style={{ alignItems: 'end' }}>
          <label className="field" style={{ gridColumn: 'span 2' }}>
            <span>المورد</span>
            <input list="sup-list" value={name} onChange={(e) => setName(e.target.value)} placeholder="اختار المورد..." />
            <datalist id="sup-list">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          </label>
          {st && (
            <div className={`stat sm ${st.balance > 0 ? 'red' : 'green'}`}>
              <div className="label">{st.balance >= 0 ? 'علينا ليه' : 'لينا عنده'}</div>
              <div className="value">{num(Math.abs(st.balance), ar)} {cur}</div>
            </div>
          )}
        </div>

        {name && (
          <div className="grid cols-4" style={{ marginTop: 14, alignItems: 'end' }}>
            <label className="field"><span>المبلغ</span>
              <input type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label className="field"><span>طريقة الدفع</span>
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option>نقدي</option><option>تحويل بنكي</option><option>شيك</option><option>محفظة إلكترونية</option>
              </select></label>
            <label className="field"><span>ملاحظات</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            <button className="btn-accent" disabled={!(Number(amount) > 0)} onClick={pay}>💸 ادفع للمورد</button>
          </div>
        )}
      </div>

      {st && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>📄 كشف حساب {name}</h3>
            {st.rows.length > 0 && (
              <button className="btn-sm" onClick={() => exportExcel(
                [['التاريخ', 'البيان', 'علينا', 'دفعنا/رجّعنا', 'الرصيد'], ...st.rows.map((r) => [fmtDate(r.date), r.desc, r.debit, r.credit, r.balance])],
                `كشف-${name}`)}>📊 Excel</button>
            )}
          </div>
          {!st.rows.length ? <p className="muted" style={{ marginTop: 10 }}>مفيش حركة مع المورد ده.</p> : (
            <div style={{ overflowX: 'auto', marginTop: 10 }}>
              <table className="tbl">
                <thead><tr><th>التاريخ</th><th>البيان</th><th>علينا</th><th>دفعنا / رجّعنا</th><th>الرصيد</th></tr></thead>
                <tbody>
                  {st.rows.map((r, i) => (
                    <tr key={i}>
                      <td>{fmtDate(r.date, ar)}</td>
                      <td>{r.desc}</td>
                      <td className="red-text">{r.debit ? num(r.debit, ar) : ''}</td>
                      <td className="green-text">{r.credit ? num(r.credit, ar) : ''}</td>
                      <td><b>{num(r.balance, ar)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {!name && (
        <div className="card">
          <h3>🏭 أرصدة الموردين</h3>
          {!withBalance.length ? <p className="muted">مفيش أرصدة مفتوحة مع أي مورد.</p> : (
            <table className="tbl">
              <thead><tr><th>المورد</th><th>الرصيد</th><th></th></tr></thead>
              <tbody>
                {withBalance.map((s) => (
                  <tr key={s.id}>
                    <td><b>{s.name}</b></td>
                    <td className={s.bal > 0 ? 'red-text' : 'green-text'}>
                      {s.bal > 0 ? `علينا ${num(s.bal, ar)}` : `لينا ${num(-s.bal, ar)}`}
                    </td>
                    <td><button className="btn-sm btn-primary" onClick={() => setName(s.name)}>فتح الحساب</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {lastPays.length > 0 && (
        <div className="card">
          <h3>💸 آخر سندات الصرف</h3>
          <table className="tbl">
            <thead><tr><th>رقم</th><th>التاريخ</th><th>المورد</th><th>المبلغ</th><th>الطريقة</th></tr></thead>
            <tbody>
              {lastPays.map((p) => (
                <tr key={p.id}>
                  <td>{num(p.number, ar)}</td><td>{fmtDate(p.date, ar)}</td><td>{p.supplier?.name}</td>
                  <td><b>{num(p.amount, ar)}</b></td><td>{p.method}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

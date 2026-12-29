'use client';
// الهدف الشهري للمبيعات والربح
import { useEffect, useMemo, useState } from 'react';
import { listInvoices, listProducts, getSettings } from '@/lib/db';
import { getTarget, saveTarget, monthProgress } from '@/lib/targets';
import { monthOf, shiftMonth } from '@/lib/staff';
import { num, todayISO } from '@/lib/format';
import { BarsChart } from '@/components/Charts';
import LocalOnly from '@/components/LocalOnly';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const monthName = (k) => { const [y, m] = k.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };

export default function TargetsPage() {
  const [data, setData] = useState(null);
  const [month, setMonth] = useState(monthOf(todayISO()));
  const [form, setForm] = useState({ sales: '', profit: '' });
  const [toast, setToast] = useState('');
  useEffect(() => { setData({ settings: getSettings(), invoices: listInvoices(), products: listProducts() }); }, []);
  const [target, setTarget] = useState(null);
  useEffect(() => { const t = getTarget(month); setTarget(t); setForm({ sales: t.sales || '', profit: t.profit || '' }); }, [month]);
  const now = useMemo(() => (data ? monthProgress(month, data) : null), [data, month]);
  const prev = useMemo(() => (data ? monthProgress(shiftMonth(month, -1), data) : null), [data, month]);
  if (!data || !target) return null;
  const ar = data.settings.arabicDigits;
  const cur = data.settings.currency;
  const r0 = (v) => num(Math.round(v), ar);

  function save(e) {
    e.preventDefault();
    try { setTarget(saveTarget(month, form)); setToast('✅ الهدف اتحفظ'); } catch (err) { setToast('⛔ ' + err.message); }
    setTimeout(() => setToast(''), 3000);
  }
  const card = (label, goal, done, forecast, color) => {
    const pct = goal > 0 ? Math.round((done / goal) * 100) : 0;
    const need = Math.max(0, goal - done);
    // النهارده محسوب ضمن الأيام الباقية لأن اليوم لسه ماخلصش
    const daysLeft = now.passed && month === monthOf(todayISO()) ? now.left + 1 : now.left;
    return (
      <div className="card" style={{ marginBottom: 0 }}>
        <h3>{label}</h3>
        <div style={{ fontSize: 26, fontWeight: 900 }}>{r0(done)} <small className="muted" style={{ fontSize: 14 }}>{goal > 0 ? `من ${r0(goal)} ` : ''}{cur}</small></div>
        {goal > 0 ? (
          <>
            <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 14, borderRadius: 7, background: 'var(--line)', overflow: 'hidden', margin: '10px 0' }}>
              <div style={{ width: `${Math.max(0, Math.min(100, pct))}%`, height: '100%', background: color }} />
            </div>
            <b>{num(pct, ar)}٪</b>
            {need === 0 ? <p className="green-text">🎉 الهدف اتحقق</p> : daysLeft > 0 ? <p className="muted">محتاج {r0(need / daysLeft)} {cur} في اليوم على {num(daysLeft, ar)} يوم</p> : <p className="red-text">الشهر خلص وناقص {r0(need)} {cur}</p>}
          </>
        ) : <p className="muted">اكتب الهدف تحت</p>}
        {now.left > 0 && now.passed > 0 && <p className="muted">لو كملنا كده الشهر هيقفل على {r0(forecast)} {cur}</p>}
      </div>
    );
  };

  return (
    <div>
      <LocalOnly />
      <div className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn-sm" onClick={() => setMonth(shiftMonth(month, -1))}>◀ اللي قبله</button>
        <b style={{ fontSize: 18 }}>{monthName(month)}</b>
        <button className="btn-sm" onClick={() => setMonth(shiftMonth(month, 1))}>اللي بعده ▶</button>
        <span className="muted">الشهر اللي قبله: مبيعات {r0(prev.sales)} · ربح {r0(prev.profit)} {cur}</span>
      </div>
      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        {card('💰 المبيعات', target.sales, now.sales, now.salesForecast, 'var(--accent)')}
        {card('📈 الربح قبل المصروفات', target.profit, now.profit, now.profitForecast, 'var(--green)')}
      </div>
      <form className="card" onSubmit={save}>
        <div className="grid cols-3" style={{ alignItems: 'end' }}>
          <label className="field"><span>هدف المبيعات</span><input type="number" min="0" step="any" value={form.sales} onChange={(e) => setForm({ ...form, sales: e.target.value })} placeholder={prev.sales > 0 ? String(Math.round(prev.sales * 1.1)) : ''} /></label>
          <label className="field"><span>هدف الربح</span><input type="number" min="0" step="any" value={form.profit} onChange={(e) => setForm({ ...form, profit: e.target.value })} placeholder={prev.profit > 0 ? String(Math.round(prev.profit * 1.1)) : ''} /></label>
          <button className="btn-green">💾 حفظ الهدف</button>
        </div>
      </form>
      <div className="card days-chart"><h3>📊 مبيعات كل يوم</h3><BarsChart data={now.days.slice(0, now.passed || now.total).map((v, i) => ({ label: num(i + 1, ar), value: v, color: v < 0 ? 'var(--red)' : undefined }))} unit={cur} height={150} /></div>
      {now.sellers.length > 0 && (
        <div className="card"><h3>🧑‍💼 مين باع كام</h3>
          <table className="tbl" style={{ maxWidth: 520 }}>
            <thead><tr><th>الاسم</th><th>المبيعات</th><th>النسبة</th></tr></thead>
            <tbody>{now.sellers.map((x) => <tr key={x.name}><td><b>{x.name}</b></td><td>{r0(x.sales)}</td><td>{num(now.sales > 0 ? Math.round((x.sales / now.sales) * 100) : 0, ar)}٪</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

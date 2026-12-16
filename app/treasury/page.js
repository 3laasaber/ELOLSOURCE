'use client';
// كشف حساب الخزينة: كل فلوس دخلت الدرج أو خرجت منه في الفترة، برصيد تراكمي
import { useEffect, useMemo, useState } from 'react';
import { treasuryLedger, getSettings } from '@/lib/db';
import { num, fmtDate, fmtTime } from '@/lib/format';
import { exportExcel } from '@/lib/excel';

const today = () => new Date().toISOString().slice(0, 10);
const KIND_ICON = { بيع: '🧾', قبض: '💵', مصروف: '💸', شراء: '📥', دفع: '🏭', مرتجع: '↩️', سحب: '👜', إيداع: '➕', إقفال: '🧮' };

export default function TreasuryPage() {
  const [settings, setSettings] = useState(null);
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());

  useEffect(() => { setSettings(getSettings()); }, []);
  const led = useMemo(() => (settings ? treasuryLedger({ from, to }) : null), [settings, from, to]);

  if (!settings || !led) return null;
  const ar = settings.arabicDigits;
  const cur = settings.currency;

  function preset(days) {
    const d = new Date(); d.setDate(d.getDate() - days);
    setFrom(d.toISOString().slice(0, 10)); setTo(today());
  }

  return (
    <div>
      <div className="card">
        <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
          <label className="field"><span>من</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span>إلى</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <button className="btn-sm" onClick={() => preset(0)}>النهارده</button>
          <button className="btn-sm" onClick={() => preset(6)}>آخر ٧ أيام</button>
          <button className="btn-sm" onClick={() => preset(29)}>آخر ٣٠ يوم</button>
          {led.rows.length > 0 && (
            <button className="btn-sm" style={{ marginRight: 'auto' }} onClick={() => exportExcel(
              [['التاريخ', 'البيان', 'داخل', 'خارج', 'الرصيد'], ['', 'رصيد أول المدة', '', '', led.opening],
                ...led.rows.map((r) => [fmtDate(r.date), r.desc, r.in || '', r.out || '', r.balance])],
              `الخزينة-${from}-${to}`)}>📊 Excel</button>
          )}
        </div>
      </div>

      {!led.lastClose && (
        <p className="save-flash-inline" style={{ background: '#fff8f2', borderColor: 'var(--accent)', color: '#7c2d12' }}>
          ⚠️ لسه مفيش إقفال يومية — الرصيد محسوب من أول ما البرنامج اشتغل، مش فلوس الدرج الفعلية.
          اعمل إقفال يومية وسجّل اللي في الدرج، والكشف هيتظبط من بعدها.
        </p>
      )}

      <div className="grid stats-row" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="label">رصيد أول المدة</div><div className="value">{num(led.opening, ar)}</div></div>
        <div className="stat green"><div className="label">داخل الدرج</div><div className="value green-text">{num(led.totalIn, ar)}</div></div>
        <div className="stat red"><div className="label">خارج من الدرج</div><div className="value red-text">{num(led.totalOut, ar)}</div></div>
        <div className="stat orange"><div className="label">المفروض في الدرج دلوقتي</div><div className="value">{num(led.closing, ar)} <small style={{ fontSize: 14 }}>{cur}</small></div></div>
      </div>

      <div className="card">
        {!led.rows.length ? <p className="muted">مفيش حركة فلوس في الفترة دي.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr><th>التاريخ</th><th>البيان</th><th>داخل</th><th>خارج</th><th>الرصيد</th></tr></thead>
              <tbody>
                <tr><td></td><td className="muted">رصيد أول المدة</td><td></td><td></td><td><b>{num(led.opening, ar)}</b></td></tr>
                {led.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{fmtDate(r.date, ar)} <small className="muted">{fmtTime(r.date, ar)}</small></td>
                    <td>{KIND_ICON[r.kind] || ''} {r.desc}</td>
                    <td className="green-text">{r.in ? num(r.in, ar) : ''}</td>
                    <td className="red-text">{r.out ? num(r.out, ar) : ''}</td>
                    <td><b>{num(r.balance, ar)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

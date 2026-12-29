'use client';
// راس المال: المحل يساوي كام دلوقتي، وزاد ولا قل عن المرة اللي فاتت
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getSettings } from '@/lib/db';
import { MANUAL, autoCapital, capitalTotal, listSnapshots, saveSnapshot } from '@/lib/capital';
import { localDay } from '@/lib/salePricing';
import { num, fmtDate } from '@/lib/format';
import LocalOnly from '@/components/LocalOnly';

export default function CapitalPage() {
  const [data, setData] = useState(null);
  const [manual, setManual] = useState({});
  const [toast, setToast] = useState('');
  function reload() {
    const snaps = listSnapshots();
    setData({ settings: getSettings(), auto: autoCapital(), snaps });
    return snaps;
  }
  useEffect(() => { setManual(reload()[0]?.manual || {}); }, []);
  if (!data) return null;
  const { auto, snaps } = data;
  const ar = data.settings.arabicDigits;
  const cur = data.settings.currency;
  const money = (v) => `${num(Math.round(v), ar)} ${cur}`;
  const total = capitalTotal(auto, manual);
  const last = snaps.find((s) => s.day !== localDay());
  const diff = last ? total - last.total : 0;
  const line = (label, v, minus) => <tr key={label}><td>{label}</td><td className={`pnl-num ${minus ? 'red-text' : ''}`}>{minus && v > 0 ? '-' : ''}{money(v)}</td></tr>;

  return (
    <div>
      <LocalOnly />
      <div className="card">
        <div style={{ textAlign: 'center' }}>
          <div className="muted">راس المال دلوقتي</div>
          <div style={{ fontSize: 34, fontWeight: 900 }}>{money(total)}</div>
          {last && <span className={`badge ${diff >= 0 ? 'green' : 'red'}`}>{diff >= 0 ? '▲ زاد' : '▼ قل'} {money(Math.abs(diff))} عن {fmtDate(last.day, ar)}</span>}
        </div>
        {(auto.noCost > 0 || auto.drawer === null) && (
          <p className="muted" style={{ textAlign: 'center', marginTop: 10 }}>
            الرقم ناقص: {auto.noCost > 0 && <><Link href="/complete">{num(auto.noCost, ar)} صنف ليه رصيد من غير سعر شراء</Link>{auto.drawer === null ? '، و' : ''}</>}
            {auto.drawer === null && <Link href="/dayclose">الدرج مش محسوب لحد ما تعمل إقفال يومية</Link>}
          </p>
        )}
        <table className="tbl pnl-table wrap" style={{ maxWidth: 620, margin: '14px auto' }}>
          <tbody>
            {line(`📦 بضاعة بسعر الشراء (${num(auto.counted, ar)} صنف ليه رصيد)`, auto.stock)}
            {line('📕 آجل لينا على العملاء', auto.debts)}
            {auto.drawer !== null && line('💵 في الدرج', auto.drawer)}
            {auto.credit > 0 && line('🏭 رصيد لينا عند موردين', auto.credit)}
            {line('🏭 علينا للموردين', auto.owed, true)}
            {MANUAL.map((m) => (
              <tr key={m.k}><td>{m.label}</td><td className="pnl-num"><input type="number" step="any" min="0" aria-label={m.label} style={{ width: '100%', maxWidth: 130, marginRight: 'auto' }} value={manual[m.k] || ''} placeholder="0" onChange={(e) => setManual({ ...manual, [m.k]: e.target.value })} /></td></tr>
            ))}
          </tbody>
        </table>
        <div style={{ textAlign: 'center' }}><button className="btn-green" onClick={() => { try { saveSnapshot(auto, manual); setToast('✅ اتسجل بتاريخ النهارده'); } catch (e) { setToast('⛔ ' + e.message); } reload(); setTimeout(() => setToast(''), 3000); }}>💾 سجّل رقم النهارده</button></div>
      </div>
      {snaps.length > 0 && (
        <div className="card"><h3>📈 اللي اتسجل قبل كده</h3>
          <table className="tbl" style={{ maxWidth: 620 }}>
            <thead><tr><th>اليوم</th><th>راس المال</th><th>الفرق</th></tr></thead>
            <tbody>{snaps.slice(0, 60).map((s, i) => { const d = snaps[i + 1] ? s.total - snaps[i + 1].total : null; return <tr key={s.id}><td>{fmtDate(s.day, ar)}</td><td><b>{money(s.total)}</b></td><td>{d === null ? '—' : <span className={d >= 0 ? 'green-text' : 'red-text'}>{d >= 0 ? '+' : '-'}{money(Math.abs(d))}</span>}</td></tr>; })}</tbody>
          </table>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

'use client';
// الهالك والكسر: بيخصم من المخزون ويحسب الخسارة بسعر الشراء
import { useEffect, useMemo, useState } from 'react';
import { listProducts, getSettings } from '@/lib/db';
import { REASONS, listWaste, addWaste, undoWaste } from '@/lib/waste';
import { monthOf } from '@/lib/staff';
import { num, fmtDate, todayISO } from '@/lib/format';
import { dangerBox } from '@/lib/ui';
import { exportExcel } from '@/lib/excel';
import ItemLines from '@/components/ItemLines';
import LocalOnly from '@/components/LocalOnly';

export default function WastePage() {
  const [data, setData] = useState(null);
  const [items, setItems] = useState([]);
  const [reason, setReason] = useState(REASONS[0]);
  const [notes, setNotes] = useState('');
  const [month, setMonth] = useState(monthOf(todayISO()));
  const [toast, setToast] = useState('');
  const reload = () => setData({ settings: getSettings(), products: listProducts(), rows: listWaste() });
  useEffect(reload, []);
  const byCode = useMemo(() => new Map((data?.products || []).map((p) => [String(p.code), p])), [data]);
  if (!data) return null;
  const ar = data.settings.arabicDigits;
  const cur = data.settings.currency;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 3500); };
  const costOf = (it) => Number(byCode.get(String(it.code))?.cost) || 0;
  const value = items.reduce((s, it) => s + (Number(it.qty) || 0) * costOf(it), 0);
  const rows = data.rows.filter((w) => !month || monthOf(w.date) === month);
  const total = rows.reduce((s, w) => s + w.value, 0);
  const byReason = REASONS.map((r) => [r, rows.filter((w) => w.reason === r).reduce((s, w) => s + w.value, 0)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);

  function save(e) {
    e.preventDefault();
    try { addWaste({ items, reason, notes }); setItems([]); setNotes(''); say('✅ اتسجل واتخصم من المخزون'); } catch (err) { say('⛔ ' + err.message); }
    reload();
  }
  async function undo(w) {
    if (!(await dangerBox({ title: 'إلغاء الهالك؟', message: `${w.items.map((x) => `${x.name} × ${num(x.qty, ar)}`).join('\n')}\n\nالكميات هترجع للمخزون.`, confirmText: 'أيوة، رجّعهم' }))) return;
    try { undoWaste(w.id); say('↩️ رجعوا للمخزون'); } catch (err) { say('⛔ ' + err.message); }
    reload();
  }

  return (
    <div>
      <LocalOnly />
      <form className="card" onSubmit={save}>
        <h3>🥡 تسجيل هالك أو كسر</h3>
        <ItemLines items={items} onChange={setItems} products={data.products} ar={ar} head="الخسارة" cell={(it) => (costOf(it) ? `${num((Number(it.qty) || 0) * costOf(it), ar)} ${cur}` : <span className="muted">من غير سعر شراء</span>)} />
        <div className="grid cols-3" style={{ alignItems: 'end' }}>
          <label className="field"><span>السبب</span><select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select></label>
          <label className="field"><span>ملاحظة</span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="وقع أثناء النقل..." /></label>
          <button className="btn-red" disabled={!items.length}>💾 سجّل واخصم{value > 0 ? ` (خسارة ${num(value, ar)} ${cur})` : ''}</button>
        </div>
      </form>
      <div className="card">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <input type="month" aria-label="الشهر" style={{ width: 'auto' }} value={month} onChange={(e) => setMonth(e.target.value)} />
          <b className="red-text">الخسارة {num(total, ar)} {cur}</b>
          {byReason.map(([r, v]) => <span key={r} className="badge orange">{r} {num(v, ar)}</span>)}
          {rows.length > 0 && <button style={{ marginRight: 'auto' }} onClick={() => exportExcel([['التاريخ', 'السبب', 'الكود', 'الصنف', 'الكمية', 'التكلفة', 'الخسارة', 'ملاحظة'], ...rows.flatMap((w) => w.items.map((x) => [fmtDate(w.date), w.reason, x.code, x.name, x.qty, x.cost, x.qty * x.cost, w.notes]))], `هالك-${month || 'الكل'}`)}>📊 Excel</button>}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>التاريخ</th><th>السبب</th><th>الأصناف</th><th>الخسارة</th><th>ملاحظة</th><th></th></tr></thead>
            <tbody>
              {rows.slice(0, 300).map((w) => (
                <tr key={w.id}>
                  <td>{fmtDate(w.date, ar)}</td><td><span className="badge">{w.reason}</span></td>
                  <td>{w.items.map((x) => `${x.name} × ${num(x.qty, ar)}`).join('، ')}</td>
                  <td><b className="red-text">{num(w.value, ar)}</b></td><td>{w.notes || '—'}</td>
                  <td><button className="btn-sm" onClick={() => undo(w)}>↩️ إلغاء</button></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={6} className="muted">مفيش هالك متسجل في الشهر ده</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

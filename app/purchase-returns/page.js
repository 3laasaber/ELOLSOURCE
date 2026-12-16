'use client';
// مرتجع مشتريات: بضاعة بنرجّعها للمورد — بتخرج من المخزون وبتتخصم من حسابه
import { useEffect, useMemo, useState } from 'react';
import {
  listAllSuppliers, listProducts, savePurchaseReturn, listPurchaseReturns, getSettings,
} from '@/lib/db';
import { num, fmtDate } from '@/lib/format';
import { confirmBox } from '@/lib/ui';
import ProductPicker from '@/components/ProductPicker';

const emptyRow = () => ({ code: '', name: '', qty: 1, cost: '' });

export default function PurchaseReturnsPage() {
  const [settings, setSettings] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [supplier, setSupplier] = useState('');
  const [rows, setRows] = useState([emptyRow()]);
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState('');
  const [history, setHistory] = useState([]);

  function reload() {
    setSettings(getSettings());
    setSuppliers(listAllSuppliers());
    setProducts(listProducts());
    setHistory(listPurchaseReturns().slice(0, 15));
  }
  useEffect(reload, []);

  const total = useMemo(() => rows.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.cost) || 0), 0), [rows]);

  if (!settings) return null;
  const ar = settings.arabicDigits;
  const cur = settings.currency;

  function update(i, patch) {
    setRows((prev) => {
      const next = prev.map((r, j) => (j === i ? { ...r, ...patch } : r));
      const last = next[next.length - 1];
      if (last.code || last.name) next.push(emptyRow());
      return next;
    });
  }

  async function save() {
    const items = rows.filter((r) => r.code && Number(r.qty) > 0);
    if (!supplier || !items.length) return;
    const short = items.filter((r) => {
      const p = products.find((x) => String(x.code) === String(r.code));
      return p && Number(r.qty) > (Number(p.stock) || 0);
    });
    const ok = await confirmBox({
      title: '↩️ مرتجع مشتريات', icon: '↩️', danger: short.length > 0,
      message: `ترجّع ${items.length} صنف لـ ${supplier} بقيمة ${num(total)} ${cur}؟\nالكمية هتخرج من المخزون وتتخصم من حساب المورد.`
        + (short.length ? `\n\n⚠️ فيه ${short.length} صنف الكمية فيه أكبر من الموجود — المخزون هينزل بالسالب.` : ''),
      confirmText: 'سجّل المرتجع',
    });
    if (!ok) return;
    const sp = suppliers.find((s) => s.name === supplier);
    const row = savePurchaseReturn({ supplier: { name: supplier, phone: sp?.phone }, items, notes });
    setRows([emptyRow()]); setNotes('');
    reload();
    setMsg(`✅ مرتجع رقم ${row.number} بـ ${num(row.total)} ${cur}`
      + (row.cashBack > 0 ? ` — المورد هيرد ${num(row.cashBack)} ${cur} كاش` : ' — اتخصم من حسابه'));
    setTimeout(() => setMsg(''), 6000);
  }

  return (
    <div>
      {msg && <p className="save-flash-inline">{msg}</p>}
      <div className="card">
        <div className="grid cols-2" style={{ marginBottom: 12 }}>
          <label className="field"><span>المورد</span>
            <input list="pr-sup" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="اختار المورد..." />
            <datalist id="pr-sup">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          </label>
          <label className="field"><span>السبب (اختياري)</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="كسر / عيب صناعة / زيادة عن الطلب..." /></label>
        </div>

        <table className="pos-grid">
          <thead><tr><th style={{ width: 90 }}>الكود</th><th>الصنف</th><th style={{ width: 90 }}>الكمية</th><th style={{ width: 110 }}>سعر الشراء</th><th style={{ width: 110 }}>الإجمالي</th><th style={{ width: 40 }}></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="num" style={{ textAlign: 'center' }}>{r.code}</td>
                <td>
                  <ProductPicker
                    value={r.name} products={products} arabicDigits={ar}
                    onType={(v) => update(i, { name: v })}
                    onSelect={(p, q) => update(i, { code: p.code, name: p.name, cost: Number(p.cost) || '', ...(q ? { qty: q } : {}) })}
                  />
                </td>
                <td><input className="num" type="number" min="0" step="any" value={r.qty} onChange={(e) => update(i, { qty: e.target.value })} /></td>
                <td><input className="num" type="number" min="0" step="any" value={r.cost} onChange={(e) => update(i, { cost: e.target.value })} /></td>
                <td className="total-cell">{num((Number(r.qty) || 0) * (Number(r.cost) || 0), ar)}</td>
                <td style={{ textAlign: 'center' }}>
                  {(r.code || r.name) && <button className="btn-sm btn-red" onClick={() => setRows((p) => (p.length > 1 ? p.filter((_, j) => j !== i) : [emptyRow()]))}>✕</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end', marginTop: 12 }}>
          <b style={{ fontSize: 18 }}>الإجمالي: {num(total, ar)} {cur}</b>
          <button className="btn-accent" disabled={!supplier || !(total > 0)} onClick={save}>↩️ سجّل المرتجع</button>
        </div>
      </div>

      {history.length > 0 && (
        <div className="card">
          <h3>📜 آخر مرتجعات المشتريات</h3>
          <table className="tbl">
            <thead><tr><th>رقم</th><th>التاريخ</th><th>المورد</th><th>الأصناف</th><th>القيمة</th><th>كاش من المورد</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{num(h.number, ar)}</td><td>{fmtDate(h.date, ar)}</td><td>{h.supplier?.name}</td>
                  <td>{num(h.items?.length || 0, ar)}</td><td><b>{num(h.total, ar)}</b></td>
                  <td>{h.cashBack > 0 ? num(h.cashBack, ar) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

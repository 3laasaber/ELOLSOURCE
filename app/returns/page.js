'use client';
// مرتجع بيع: اختار الفاتورة الأصلية وحدد الكميات — المخزون بيرجع والحساب بيتخصم تلقائياً
import { useEffect, useRef, useState } from 'react';
import { returnRows, roundMoney } from '@/lib/accounting';
import { useRouter } from 'next/navigation';
import {
  listInvoices,
  getInvoice,
  saveInvoice,
  nextInvoiceNumber,
  applyReturnCredit,
  getSettings,
} from '@/lib/db';
import { num, fmtDate, todayISO } from '@/lib/format';

export default function ReturnsPage() {
  const router = useRouter();
  const [settings, setSettings] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [q, setQ] = useState('');
  const [source, setSource] = useState(null); // الفاتورة الأصلية
  const [retQty, setRetQty] = useState({}); // كميات المرتجع
  const [reason, setReason] = useState('');
  const [toast, setToast] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    setSettings(getSettings());
    setInvoices(listInvoices().filter((i) => i.type !== 'مرتجع'));
    const invId = new URLSearchParams(window.location.search).get('inv');
    if (invId) pick(getInvoice(invId));
  }, []);

  function pick(inv) {
    if (!inv || inv.type === 'مرتجع') return;
    saving.current = false;
    setSource(inv);
    setRetQty({});
    setQ('');
  }

  if (!settings) return null;
  const ar = settings.arabicDigits;

  const found = q
    ? invoices.filter((i) => String(i.number).includes(q) || (i.customer?.name || '').includes(q)).slice(0, 8)
    : [];

  const retItems = source ? returnRows(source, listInvoices(), retQty) : [];
  const retTotal = roundMoney(retItems.reduce((s,it)=>s+it.retTotal,0));

  function save() {
    if (saving.current || !source) return;
    const latest = getInvoice(source.id);
    if (!latest || latest.type === 'مرتجع' || latest.updated_at !== source.updated_at) {
      setToast('⚠️ الفاتورة اتغيرت — اختارها من جديد'); return;
    }
    const electronic = ['فيزا','محفظة إلكترونية'].includes(latest.payment);
    if (electronic && Number(latest.totals?.remaining)>0) { setToast('⚠️ الفاتورة الإلكترونية عليها متبقي قديم — راجع المحاسب أولًا'); return; }
    if (electronic && !window.confirm('تأكيد أنك رددت المبلغ فعليًا بنفس وسيلة الدفع الإلكترونية؟ البرنامج يسجل العملية ولا ينفذ التحويل البنكي.')) return;
    const fresh = returnRows(latest, listInvoices(), retQty);
    if (fresh.some((it,i)=>it.retQty !== retItems[i]?.retQty || it.retTotal !== retItems[i]?.retTotal)) {
      setToast('⚠️ الكمية المتاحة للمرتجع اتغيرت — راجع الفاتورة'); return;
    }
    const items = fresh.filter(it=>it.retQty>0).map(it=>({
      code:it.code,name:it.name,qty:it.retQty,stockQty:it.returnStockQty,
      price:it.refundUnit,total:it.retTotal,notes:'',sourceLine:it.sourceLine,
      ...(it.costAtSale != null ? {costAtSale:it.costAtSale}:{}),
    }));
    if (!items.length) { setToast('⚠️ حدد كمية مرتجعة'); return; }
    saving.current = true;
    const { credited, cashRefund, applied } = electronic ? {credited:0,cashRefund:0,applied:[]} : applyReturnCredit(source.customer?.name, retTotal, source.id);
    const inv = saveInvoice({
      number: nextInvoiceNumber(),
      date: todayISO(),
      type: 'مرتجع',
      refNumber: source.number,
      refId: source.id,
      payment: source.payment,
      customer: source.customer,
      notes: reason ? `سبب المرتجع: ${reason}` : `مرتجع من فاتورة ${source.number}`,
      items,
      totals: { subtotal: retTotal, discount: 0, net: retTotal, paid: 0, remaining: 0, creditedToDebt: credited, cashRefund, ...(electronic?{electronicRefund:retTotal,refundMethod:latest.payment}:{}), creditApplied: applied },
    });
    setToast(electronic?`✅ تم تسجيل رد ${num(retTotal)} عبر ${latest.payment} دون خصم من الدرج`:`✅ تم تسجيل المرتجع — اتخصم ${num(credited)} من الآجل${cashRefund > 0 ? ` ويُرد ${num(cashRefund)} نقدي للعميل` : ''}`);
    setTimeout(() => router.push(`/print/${inv.id}?auto=1`), 1200);
  }

  return (
    <div>
      {!source ? (
        <div className="card">
          <h3>↩️ مرتجع بيع — دور على الفاتورة الأصلية</h3>
          <div style={{ position: 'relative', maxWidth: 420 }}>
            <input autoFocus placeholder="🔍 رقم الفاتورة أو اسم العميل..." value={q} onChange={(e) => setQ(e.target.value)} />
            {found.length > 0 && (
              <ul className="picker-list">
                {found.map((i) => (
                  <li key={i.id} onMouseDown={() => pick(i)}>
                    <span className="p-name">فاتورة {num(i.number, ar)} — {i.customer?.name}</span>
                    <span className="p-meta">{fmtDate(i.date, ar)} — {num(i.totals?.net || 0, ar)} ج</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div className="card">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>↩️ مرتجع من فاتورة {num(source.number, ar)} — {source.customer?.name}</h3>
            <button className="btn-sm" style={{ marginRight: 'auto' }} onClick={() => setSource(null)}>تغيير الفاتورة</button>
          </div>
          <table className="pos-grid">
            <thead>
              <tr>
                <th>الكود</th><th>الصنف</th><th>الكمية المباعة</th><th>اترجع قبل كده</th>
                <th style={{ width: 100 }}>كمية المرتجع</th><th>السعر</th><th>قيمة المرتجع</th>
              </tr>
            </thead>
            <tbody>
              {retItems.map((it) => (
                <tr key={it.sourceLine}>
                  <td className="num" style={{ textAlign: 'center' }}>{it.code}</td>
                  <td style={{ padding: '6px 8px' }}>{it.name}</td>
                  <td style={{ textAlign: 'center' }}>{num(it.qty, ar)}</td>
                  <td style={{ textAlign: 'center' }} className="muted">{num(it.qty - it.max, ar)}</td>
                  <td>
                    <input className="num" type="number" min="0" max={it.max} step="any"
                      value={retQty[it.sourceLine] || ''}
                      onChange={(e) => setRetQty({ ...retQty, [it.sourceLine]: Math.max(0, Math.min(Number(e.target.value) || 0, it.max)) })}
                      disabled={it.max <= 0} placeholder={it.max <= 0 ? 'اترجع كله' : `حتى ${it.max}`} />
                  </td>
                  <td style={{ textAlign: 'center' }}>{num(it.refundUnit, ar)}</td>
                  <td className="total-cell">{num(it.retTotal, ar)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid cols-2" style={{ marginTop: 12, alignItems: 'end' }}>
            <label className="field">
              <span>سبب المرتجع (اختياري)</span>
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="عيب صناعة / تغيير رأي..." />
            </label>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'flex-end' }}>
              <b style={{ fontSize: 18 }} className="red-text">قيمة المرتجع: {num(retTotal, ar)} {settings.currency}</b>
              <button className="btn-accent" onClick={save} disabled={!retItems.some(it=>it.retQty>0)}>↩️ تسجيل وطباعة المرتجع</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

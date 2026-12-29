'use client';
// الأطقم والطلبات الجاهزة: مجموعة أصناف تنزل في الفاتورة بضغطة
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { listProducts, listInvoices, getSettings, isAdmin } from '@/lib/db';
import { listKits, kitLines, saveKit, removeKit } from '@/lib/kits';
import { resolveSaleMode } from '@/lib/salePricing';
import { num } from '@/lib/format';
import { confirmBox, dangerBox } from '@/lib/ui';
import ItemLines from '@/components/ItemLines';
import LocalOnly from '@/components/LocalOnly';

const BLANK = { id: '', name: '', price: '', items: [] };

export default function KitsPage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [invNo, setInvNo] = useState('');
  const [q, setQ] = useState('');
  const [toast, setToast] = useState('');
  const reload = () => setData({ settings: getSettings(), products: listProducts(), kits: listKits(), admin: isAdmin(),
    // نفس السعر اللي فاتورة البيع بتبدأ بيه من غير عميل
    mode: resolveSaleMode('auto', null, !isAdmin() && localStorage.getItem('saqqa_cash_only_device') === '1', getSettings().pos.tier) });
  useEffect(reload, []);
  if (!data) return null;
  const { products, admin, mode } = data;
  const ar = data.settings.arabicDigits;
  const cur = data.settings.currency;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 3500); };
  const calc = form ? kitLines(form, products, mode) : null;

  function fromInvoice() {
    const inv = listInvoices().find((i) => i.type !== 'مرتجع' && String(i.number) === invNo.trim());
    if (!inv) { say('⚠️ مفيش فاتورة بيع بالرقم ده'); return; }
    // العبوة بتتحوّل لعدد قطعها، والصنف المكرر بيتجمع
    const by = new Map();
    for (const it of inv.items || []) {
      const p = products.find((x) => String(x.code) === String(it.code));
      if (!p) continue;
      const row = by.get(String(p.code)) || { code: p.code, name: p.name, qty: 0 };
      row.qty += Number(it.stockQty ?? it.qty) || 0;
      by.set(String(p.code), row);
    }
    if (!by.size) { say('⚠️ أصناف الفاتورة دي مش موجودة في البرنامج'); return; }
    setForm({ ...BLANK, name: `طلب ${inv.customer?.name || inv.number}`, items: [...by.values()] });
    setInvNo('');
  }
  async function submit(e) {
    e.preventDefault();
    const price = Number(form.price) || 0;
    if (price > 0 && calc.base > 0 && price >= calc.base) { say(`⚠️ سعر الطقم لازم يبقى أقل من مجموع الأصناف (${num(calc.base, ar)})`); return; }
    if (price > 0 && calc.cost > price && !(await confirmBox({ title: 'الطقم ده بخسارة', icon: '📉', danger: true, message: `تكلفته ${num(calc.cost, ar)} ${cur} وسعره ${num(price, ar)} ${cur}.\nتكمّل؟`, confirmText: 'كمّل' }))) return;
    try { saveKit(form); setForm(null); say('✅ اتحفظ'); } catch (err) { say('⛔ ' + err.message); }
    reload();
  }

  return (
    <div>
      <LocalOnly />
      {admin && (
        <div className="card">
          {!form ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button className="btn-accent" onClick={() => setForm(BLANK)}>➕ طقم جديد</button>
              <span className="muted">أو اعمله من فاتورة رقم</span>
              <input style={{ width: 110 }} inputMode="numeric" aria-label="رقم الفاتورة" value={invNo} onChange={(e) => setInvNo(e.target.value)} />
              <button disabled={!invNo.trim()} onClick={fromInvoice}>📄 هات أصنافها</button>
            </div>
          ) : (
            <form onSubmit={submit}>
              <h3>🧺 {form.id ? 'تعديل الطقم' : 'طقم جديد'}</h3>
              <div className="grid cols-3" style={{ marginBottom: 10 }}>
                <label className="field"><span>اسم الطقم</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="طقم جهاز عروسة" /></label>
                <label className="field"><span>سعر الطقم كله</span><input type="number" min="0" step="any" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="فاضي = بأسعار الأصناف" /></label>
              </div>
              <ItemLines items={form.items} onChange={(items) => setForm({ ...form, items })} products={products} ar={ar} head="السعر" cell={(it) => { const r = calc.rows.find((x) => String(x.code) === String(it.code)); return r ? num(r.qty * r.price, ar) : <span className="red-text">الصنف اتمسح</span>; }} />
              {form.items.length > 0 && <p className="muted" style={{ marginBottom: 10 }}>مجموع الأصناف {num(calc.base, ar)} {cur} · التكلفة {num(calc.cost, ar)}{calc.noCost ? ' (فيه أصناف من غير سعر شراء)' : ''}{calc.discount > 0 ? ` · توفير العميل ${num(calc.discount, ar)}` : ''}</p>}
              <div style={{ display: 'flex', gap: 8 }}><button className="btn-green">💾 حفظ</button><button type="button" onClick={() => setForm(null)}>إلغاء</button></div>
            </form>
          )}
        </div>
      )}
      <div className="card">
        {data.kits.length > 5 && <input style={{ maxWidth: 300, marginBottom: 12 }} placeholder="🔍 اسم الطقم" value={q} onChange={(e) => setQ(e.target.value)} />}
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>الطقم</th><th>الأصناف</th><th>السعر</th><th>المتاح</th><th></th></tr></thead>
            <tbody>
              {data.kits.filter((k) => !q || k.name.includes(q)).map((k) => {
                const c = kitLines(k, products, mode);
                return (
                  <tr key={k.id}>
                    <td><b>{k.name}</b></td>
                    <td>{k.items.map((x) => `${x.name} × ${num(x.qty, ar)}`).join('، ')}{c.missing.length > 0 && <div className="red-text">⚠️ اتمسح: {c.missing.join('، ')}</div>}</td>
                    <td>{c.discount > 0 ? <><b className="green-text">{num(k.price, ar)}</b> <s className="muted">{num(c.base, ar)}</s></> : <b>{num(c.base, ar)}</b>}</td>
                    <td><span className={`badge ${c.can > 0 ? 'green' : 'red'}`}>{num(c.can, ar)}</span></td>
                    <td><div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn-sm btn-accent" disabled={!c.rows.length} onClick={() => router.push(`/pos?kit=${encodeURIComponent(k.id)}`)}>🧾 بيع</button>
                      {admin && <button className="btn-sm" aria-label="تعديل" onClick={() => { setForm({ ...k, price: k.price || '' }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>✏️</button>}
                      {admin && <button className="btn-sm btn-red" aria-label="حذف" onClick={async () => { if (await dangerBox({ title: 'حذف الطقم؟', message: `${k.name}\nالأصناف نفسها مش هتتمسح.`, confirmText: 'احذف' })) { removeKit(k); reload(); } }}>🗑️</button>}
                    </div></td>
                  </tr>
                );
              })}
              {!data.kits.length && <tr><td colSpan={5} className="muted">لسه مفيش أطقم</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

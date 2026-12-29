'use client';
// العروض: سعر مخفّض لفترة، أو سعر أقل لما الكمية تكبر — فاتورة البيع بتطبّقهم لوحدها
import { useEffect, useMemo, useState } from 'react';
import { listProducts, bulkPatchProducts, getSettings } from '@/lib/db';
import { activeOffer, localDay } from '@/lib/salePricing';
import { num, fmtDate } from '@/lib/format';
import { confirmBox, dangerBox } from '@/lib/ui';
import ProductPicker from '@/components/ProductPicker';

const BLANK = { offerPrice: '', from: '', to: '', tiers: [{ qty: '', price: '' }, { qty: '', price: '' }, { qty: '', price: '' }] };

export default function OffersPage() {
  const [settings, setSettings] = useState(null);
  const [products, setProducts] = useState([]);
  const [typed, setTyped] = useState('');
  const [product, setProduct] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [group, setGroup] = useState(null); // خصم على كل أصناف مورد
  const [toast, setToast] = useState('');
  const reload = () => setProducts(listProducts());
  useEffect(() => { setSettings(getSettings()); reload(); }, []);

  const list = useMemo(() => products.filter((p) => p.offer?.price > 0 || p.tiers?.length), [products]);
  const suppliers = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar')), [products]);
  const groupRows = useMemo(() => {
    const pct = Number(group?.pct);
    if (!group?.supplier || !(pct > 0 && pct < 100)) return [];
    return products.filter((p) => p.category === group.supplier && Number(p.price) > 0)
      .map((p) => ({ p, price: Math.round(Number(p.price) * (100 - pct)) / 100 }));
  }, [group, products]);

  if (!settings) return null;
  const ar = settings.arabicDigits;
  const cur = settings.currency;
  const today = localDay();
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 3500); };

  function pick(p) {
    setProduct(p);
    setTyped(p.name);
    setGroup(null);
    setForm({
      offerPrice: p.offer?.price || '', from: p.offer?.from || '', to: p.offer?.to || '',
      tiers: BLANK.tiers.map((b, i) => ({ ...b, ...(p.tiers?.[i] || {}) })),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function clear() { setProduct(null); setTyped(''); setForm(BLANK); }

  async function save(e) {
    e.preventDefault();
    const price = Number(form.offerPrice) || 0;
    const tiers = form.tiers.filter((t) => t.qty !== '' || t.price !== '').map((t) => ({ qty: Number(t.qty), price: Number(t.price) }));
    if (tiers.some((t) => !(t.qty > 1) || !(t.price > 0))) { say('⚠️ كل سطر كمية محتاج كمية أكبر من ١ وسعر'); return; }
    tiers.sort((a, b) => a.qty - b.qty);
    if (tiers.some((t, i) => i && (t.qty === tiers[i - 1].qty || t.price >= tiers[i - 1].price))) { say('⚠️ كل ما الكمية تزيد السعر لازم يقل'); return; }
    if (!price && !tiers.length) { say('⚠️ اكتب سعر العرض أو سعر كمية'); return; }
    if (form.from && form.to && form.from > form.to) { say('⚠️ تاريخ النهاية قبل البداية'); return; }
    // أعلى من السعر العادي؟ الفاتورة هتتجاهله، فبنقول بدل ما نسيبه ساكت
    const base = Number(product.price) || 0;
    const prices = [price, ...tiers.map((t) => t.price)].filter((n) => n > 0);
    if (base > 0 && prices.some((n) => n >= base)) { say(`⚠️ السعر لازم يبقى أقل من سعر البيع (${num(base, ar)})`); return; }
    const cost = Number(product.cost) || 0;
    if (cost > 0 && Math.min(...prices) < cost && !(await confirmBox({ title: 'العرض ده بخسارة', icon: '📉', danger: true, message: `سعر الشراء ${num(cost, ar)} ${cur} والعرض واصل ${num(Math.min(...prices), ar)} ${cur}.\nتكمّل؟`, confirmText: 'كمّل' }))) return;
    bulkPatchProducts(new Map([[product.id, { offer: price ? { price, from: form.from, to: form.to } : null, tiers }]]), 'عرض على صنف', product.name);
    say('✅ العرض اتحفظ والفاتورة هتطبّقه لوحدها');
    clear();
    reload();
  }

  async function saveGroup() {
    const losing = groupRows.filter((r) => Number(r.p.cost) > 0 && r.price < Number(r.p.cost)).length;
    if (group.from && group.to && group.from > group.to) { say('⚠️ تاريخ النهاية قبل البداية'); return; }
    if (!(await confirmBox({ title: `خصم ${group.pct}٪ على ${group.supplier}`, icon: '🎁', danger: losing > 0, message: `هيتطبق على ${num(groupRows.length, ar)} صنف${group.to ? ` لحد ${fmtDate(group.to, ar)}` : ' من غير تاريخ نهاية'}.${losing ? `\n\n⚠️ ${num(losing, ar)} صنف منهم هيتباعوا تحت سعر الشراء.` : ''}`, confirmText: 'طبّق العرض' }))) return;
    const n = bulkPatchProducts(new Map(groupRows.map((r) => [r.p.id, { offer: { price: r.price, from: group.from || '', to: group.to || '' } }])), 'عرض على مورد', `${group.supplier}: خصم ${group.pct}% على ${groupRows.length} صنف`);
    say(`✅ اتطبق على ${num(n, ar)} صنف`);
    setGroup(null);
    reload();
  }
  async function stop(rows, label) {
    if (!(await dangerBox({ title: 'وقف العرض؟', message: label, confirmText: 'وقّفه' }))) return;
    bulkPatchProducts(new Map(rows.map((p) => [p.id, { offer: null, tiers: [] }])), 'وقف عرض', label);
    reload();
  }

  const status = (p) => {
    if (!(p.offer?.price > 0)) return null;
    if (activeOffer(p, today)) return <span className="badge green">شغال{p.offer.to ? ` لحد ${fmtDate(p.offer.to, ar)}` : ''}</span>;
    if (p.offer.from && today < p.offer.from) return <span className="badge blue">يبدأ {fmtDate(p.offer.from, ar)}</span>;
    return <span className="badge red">خلص {fmtDate(p.offer.to, ar)}</span>;
  };
  const expired = list.filter((p) => p.offer?.to && today > p.offer.to && !p.tiers?.length);
  const live = list.filter((p) => activeOffer(p, today) || p.tiers?.length);
  const shareText = () => `🎁 عروض ${settings.companyName}\n\n` + live.slice(0, 40).map((p) => {
    const bits = [];
    if (activeOffer(p, today)) bits.push(`${num(p.offer.price)} ${cur} بدل ${num(p.price)}`);
    for (const t of p.tiers || []) bits.push(`${num(t.qty)} قطعة أو أكتر: ${num(t.price)} ${cur}`);
    return `• ${p.name}\n  ${bits.join(' — ')}`;
  }).join('\n');

  return (
    <div>
      <div className="card">
        <h3>🎁 {product ? `عرض على: ${product.name}` : 'عرض جديد'}</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ flex: '1 1 280px', maxWidth: 460 }}>
            <ProductPicker value={typed} products={products} arabicDigits={ar} dataR={0} dataC="name" onType={(v) => { setTyped(v); setProduct(null); }} onSelect={pick} onNavKey={() => {}} />
          </div>
          <button onClick={() => { clear(); setGroup(group ? null : { supplier: '', pct: 10, from: '', to: '' }); }}>🏭 خصم على كل أصناف مورد</button>
        </div>

        {product && (
          <form onSubmit={save}>
            <p className="muted" style={{ marginBottom: 10 }}>سعر البيع {num(product.price, ar)}{Number(product.priceRetail) > 0 ? ` · النقدي ${num(product.priceRetail, ar)}` : ''}{Number(product.cost) > 0 ? ` · الشراء ${num(product.cost, ar)}` : ''} {cur}</p>
            <div className="grid cols-3" style={{ marginBottom: 10 }}>
              <label className="field"><span>سعر العرض</span><input type="number" min="0" step="any" value={form.offerPrice} onChange={(e) => setForm({ ...form, offerPrice: e.target.value })} placeholder="سيبه فاضي لو كميات بس" /></label>
              <label className="field"><span>من (فاضي = دلوقتي)</span><input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
              <label className="field"><span>لحد (فاضي = مفتوح)</span><input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
            </div>
            <b className="muted" style={{ fontSize: 13 }}>سعر الكميات</b>
            <div className="grid cols-3" style={{ margin: '6px 0 12px' }}>
              {form.tiers.map((t, i) => (
                <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className="muted">من</span>
                  <input type="number" min="2" step="any" aria-label={`كمية ${i + 1}`} placeholder="كمية" value={t.qty} onChange={(e) => setForm({ ...form, tiers: form.tiers.map((x, xi) => (xi === i ? { ...x, qty: e.target.value } : x)) })} />
                  <span className="muted">بـ</span>
                  <input type="number" min="0" step="any" aria-label={`سعر ${i + 1}`} placeholder="سعر" value={t.price} onChange={(e) => setForm({ ...form, tiers: form.tiers.map((x, xi) => (xi === i ? { ...x, price: e.target.value } : x)) })} />
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}><button className="btn-green">💾 حفظ العرض</button><button type="button" onClick={clear}>إلغاء</button></div>
          </form>
        )}

        {group && (
          <div>
            <div className="grid cols-4" style={{ alignItems: 'end' }}>
              <label className="field"><span>المورد</span><select value={group.supplier} onChange={(e) => setGroup({ ...group, supplier: e.target.value })}><option value="">اختار</option>{suppliers.map((s) => <option key={s}>{s}</option>)}</select></label>
              <label className="field"><span>خصم ٪ من سعر البيع</span><input type="number" min="1" max="99" step="any" value={group.pct} onChange={(e) => setGroup({ ...group, pct: e.target.value })} /></label>
              <label className="field"><span>من</span><input type="date" value={group.from} onChange={(e) => setGroup({ ...group, from: e.target.value })} /></label>
              <label className="field"><span>لحد</span><input type="date" value={group.to} onChange={(e) => setGroup({ ...group, to: e.target.value })} /></label>
            </div>
            <button className="btn-green" style={{ marginTop: 10 }} disabled={!groupRows.length} onClick={saveGroup}>🎁 طبّق على {num(groupRows.length, ar)} صنف</button>
          </div>
        )}
      </div>

      <div className="card">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <b>{num(list.length, ar)} صنف عليه عرض</b>
          <div style={{ marginRight: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {live.length > 0 && <a className="btn btn-green" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(shareText())}`}>💬 ابعت العروض واتساب</a>}
            {expired.length > 0 && <button onClick={() => stop(expired, `${expired.length} عرض خلص ميعادهم`)}>🧹 نضّف اللي خلص ({num(expired.length, ar)})</button>}
          </div>
        </div>
        <table className="tbl">
          <thead><tr><th>الكود</th><th>الصنف</th><th>السعر العادي</th><th>سعر العرض</th><th>سعر الكميات</th><th></th></tr></thead>
          <tbody>
            {list.slice(0, 300).map((p) => (
              <tr key={p.id}>
                <td>{p.code}</td><td><b>{p.name}</b></td><td>{num(p.price, ar)}</td>
                <td>{p.offer?.price > 0 ? <><b className="green-text">{num(p.offer.price, ar)}</b> {status(p)}</> : '—'}</td>
                <td>{(p.tiers || []).map((t) => `من ${num(t.qty, ar)} بـ ${num(t.price, ar)}`).join(' · ') || '—'}</td>
                <td><div style={{ display: 'flex', gap: 6 }}><button className="btn-sm" onClick={() => pick(p)}>✏️</button><button className="btn-sm btn-red" onClick={() => stop([p], p.name)}>⏹️ وقّف</button></div></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={6} className="muted">مفيش عروض — اختار صنف من فوق</td></tr>}
          </tbody>
        </table>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

'use client';
// طباعة استيكرات باركود للأصناف
import { useEffect, useState } from 'react';
import { listProducts, getSettings } from '@/lib/db';
import { num } from '@/lib/format';

const SIZES = {
  '38x25': { w: 38, h: 25 },
  '40x30': { w: 40, h: 30 },
  '50x25': { w: 50, h: 25 },
  '50x30': { w: 50, h: 30 },
};

// بدل ما الكلام الطويل يتقص ويختفي: الخط بيصغر لحد ما الكلام كله يدخل
function fitTexts() {
  document.querySelectorAll('.sticker .fit-1, .sticker .fit-2').forEach((el) => {
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    const min = 5; // px — أصغر حاجة لسه بتتقري على الحرارية
    // سطر واحد: نقيس العرض بس — سطرين: نقيس الطول (الخط العربي ليه زيادة بسيطة فوق وتحت)
    const two = el.classList.contains('fit-2');
    const over = () => two ? el.scrollHeight > el.clientHeight + 2 : el.scrollWidth > el.clientWidth + 1;
    while (over() && size > min) {
      size -= 0.5;
      el.style.fontSize = size + 'px';
    }
  });
}

export default function BarcodesPage() {
  const [products, setProducts] = useState([]);
  const [settings, setSettings] = useState(null);
  const [q, setQ] = useState('');
  const [labels, setLabels] = useState([]); // {product, count}
  const [showPrice, setShowPrice] = useState(true);
  const [showCo, setShowCo] = useState(true);
  // مقاس الورق: A4 (شيت استيكرات) أو رول استيكر (استيكر لكل ورقة) — بيتفتكر على الجهاز
  const [paper, setPaper] = useState('a4');
  const [custom, setCustom] = useState({ w: 40, h: 30 });

  useEffect(() => {
    setProducts(listProducts());
    setSettings(getSettings());
    try {
      const saved = JSON.parse(localStorage.getItem('saqqa_label') || 'null');
      if (saved) {
        if (saved.paper) setPaper(saved.paper);
        if (saved.custom) setCustom(saved.custom);
        if (typeof saved.showCo === 'boolean') setShowCo(saved.showCo);
        if (typeof saved.showPrice === 'boolean') setShowPrice(saved.showPrice);
      }
    } catch {}
  }, []);

  function remember(patch) {
    try {
      const cur = JSON.parse(localStorage.getItem('saqqa_label') || '{}');
      localStorage.setItem('saqqa_label', JSON.stringify({ ...cur, ...patch }));
    } catch {}
  }

  // رسم الباركود بعد كل تعديل في القائمة
  useEffect(() => {
    if (!labels.length) return;
    (async () => {
      const JsBarcode = (await import('jsbarcode')).default;
      document.querySelectorAll('.bc-svg').forEach((el) => {
        try {
          JsBarcode(el, el.dataset.code, {
            format: 'CODE128',
            width: 2,
            height: 40,
            margin: 0,
            displayValue: false,
          });
          // الباركود بيتمط على مساحة الاستيكر بالظبط
          el.setAttribute('preserveAspectRatio', 'none');
          el.removeAttribute('width');
          el.removeAttribute('height');
        } catch { /* كود غير صالح */ }
      });
      fitTexts();
    })();
  }, [labels, showPrice, showCo, paper, custom.w, custom.h]);

  if (!settings) return null;
  const size = paper === 'a4' ? null : paper === 'custom' ? custom : SIZES[paper];

  const ar = settings.arabicDigits;

  const filtered = q
    ? products.filter((p) => p.name.includes(q) || String(p.code).includes(q)).slice(0, 10)
    : [];

  function addLabel(p) {
    setLabels((prev) => {
      const i = prev.findIndex((l) => l.product.id === p.id);
      if (i >= 0) return prev.map((l, li) => (li === i ? { ...l, count: l.count + 1 } : l));
      return [...prev, { product: p, count: 12 }];
    });
    setQ('');
  }

  const allStickers = labels.flatMap((l) => Array.from({ length: l.count }, () => l.product));

  return (
    <div>
      <div className="card no-print">
        <h3>🏷️ طباعة استيكر باركود</h3>
        <div style={{ position: 'relative', maxWidth: 400 }}>
          <input placeholder="🔍 ابحث عن صنف لإضافته..." value={q} onChange={(e) => setQ(e.target.value)} />
          {filtered.length > 0 && (
            <ul className="picker-list">
              {filtered.map((p) => (
                <li key={p.id} onMouseDown={() => addLabel(p)}>
                  <span className="p-name">{p.name}</span>
                  <span className="p-meta">كود {p.code}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {labels.length > 0 && (
          <>
            <table className="tbl" style={{ marginTop: 12, maxWidth: 600 }}>
              <thead><tr><th>الصنف</th><th>عدد الاستيكرات</th><th></th></tr></thead>
              <tbody>
                {labels.map((l, i) => (
                  <tr key={l.product.id}>
                    <td>{l.product.name}</td>
                    <td>
                      <input type="number" min="1" style={{ width: 80 }} value={l.count}
                        onChange={(e) => setLabels(labels.map((x, xi) => xi === i ? { ...x, count: Math.max(1, Number(e.target.value) || 1) } : x))} />
                    </td>
                    <td><button className="btn-sm btn-red" onClick={() => setLabels(labels.filter((_, xi) => xi !== i))}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: 'flex', gap: 10, marginTop: 12, alignItems: 'center' }}>
              <button className="btn-accent" onClick={() => window.print()}>🖨️ طباعة ({allStickers.length} استيكر)</button>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={showPrice} onChange={(e) => { setShowPrice(e.target.checked); remember({ showPrice: e.target.checked }); }} />
                السعر
              </label>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={showCo} onChange={(e) => { setShowCo(e.target.checked); remember({ showCo: e.target.checked }); }} />
                اسم الشركة
              </label>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <b>مقاس الورق:</b>
              <select style={{ width: 'auto' }} value={paper} onChange={(e) => { setPaper(e.target.value); remember({ paper: e.target.value }); }}>
                <option value="a4">ورقة A4 (شيت استيكرات)</option>
                {Object.keys(SIZES).map((k) => <option key={k} value={k}>رول استيكر {SIZES[k].w}×{SIZES[k].h} مم</option>)}
                <option value="custom">رول استيكر — مقاس تاني</option>
              </select>
              {paper === 'custom' && (
                <>
                  <input type="number" min="20" max="120" style={{ width: 70 }} value={custom.w}
                    onChange={(e) => { const c = { ...custom, w: Number(e.target.value) || 40 }; setCustom(c); remember({ custom: c }); }} />
                  <span>عرض ×</span>
                  <input type="number" min="15" max="120" style={{ width: 70 }} value={custom.h}
                    onChange={(e) => { const c = { ...custom, h: Number(e.target.value) || 30 }; setCustom(c); remember({ custom: c }); }} />
                  <span>طول (مم)</span>
                </>
              )}
            </div>
            {size && (
              <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
                كل استيكر هيطلع في ورقة لوحده بمقاس {size.w}×{size.h} مم. في شاشة الطباعة اختار طابعة الاستيكر وخلي الهوامش «بدون» والمقياس ١٠٠٪.
              </p>
            )}
          </>
        )}
      </div>

      {size && (
        <style>{`@media print { @page { size: ${size.w}mm ${size.h}mm; margin: 0; } .shell, .main { display: block !important; } }`}</style>
      )}
      <div className={size ? 'sticker-sheet roll' : 'sticker-sheet'}>
        {allStickers.map((p, i) => {
          const code = String(p.barcode || p.code);
          return (
            <div className="sticker" key={i} style={size ? { width: `${size.w}mm`, height: `${size.h}mm` } : undefined}>
              {showCo && <div className="s-co fit-1">{settings.companyName}</div>}
              <div className="s-name fit-2">{p.name}</div>
              <svg className="bc-svg" data-code={code}></svg>
              <div className="s-code">{code}</div>
              {showPrice && <div className="s-price fit-1">{num(p.price, ar)} {settings.currency}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

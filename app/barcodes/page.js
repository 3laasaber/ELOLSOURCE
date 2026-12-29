'use client';
// طباعة استيكرات باركود للأصناف
import { useEffect, useRef, useState } from 'react';
import { listProducts, getSettings } from '@/lib/db';
import { num } from '@/lib/format';

const SIZES = {
  '38x25': { w: 38, h: 25 },
  '40x30': { w: 40, h: 30 },
  '50x25': { w: 50, h: 25 },
  '50x30': { w: 50, h: 30 },
};

// طابعات الاستيكر ٢٠٣ نقطة/بوصة = ٨ نقط في المللي. لازم سُمك كل خط يبقى عدد صحيح من النقط،
// وإلا الطابعة بتقرّب كل خط لوحده والقارئ مابيعرفش يقرا الباركود.
const DOT = 0.125; // مم
const PAD = 3; // حواف الاستيكر يمين وشمال (مم)
function barWidth(modules, labelW) {
  const dots = Math.floor((labelW - PAD) / DOT / modules);
  if (dots < 1) return '100%'; // كود طويل جداً على المقاس ده
  return `${Math.min(4, dots) * DOT * modules}mm`;
}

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

// اتجاه الطباعة على الرول: الطابعات بتختلف في ناحية دخول الورق، فالاستيكر ممكن يطلع مقلوب
// مع إن الملف نفسه معدول. بنلف الاستيكر هنا، والورقة بتتلف معاه في ٩٠ و٢٧٠.
const ROTATIONS = [
  { v: 0, label: 'معدول' },
  { v: 180, label: 'مقلوب ١٨٠°' },
  { v: 90, label: 'على الجنب ٩٠°' },
  { v: 270, label: 'على الجنب التاني ٢٧٠°' },
];

// اللف من الركن مش من النص: لازم الاستيكر قبل اللف يبقى جوه حدود الورقة،
// وإلا المتصفح بيقسمه على ورقتين وقت الطباعة ونصه بيختفي
function turn({ w, h }, rot, mirror) {
  const move = { 0: '', 180: `translate(${w}mm, ${h}mm) rotate(180deg)`, 90: `translate(${h}mm, 0) rotate(90deg)`, 270: `translate(0, ${w}mm) rotate(270deg)` }[rot];
  return `${move}${mirror ? ` translate(${w}mm, 0) scaleX(-1)` : ''}`.trim() || 'none';
}

// سعر النقدي لو مش مكتوب للصنف بنرجع لسعر البيع (زي شاشة باركود العملاء)
const labelPrice = (p, retail) => (retail && Number(p.priceRetail) > 0 ? p.priceRetail : p.price);

function Sticker({ p, size, rot, mirror, settings, showCo, showPrice, retail }) {
  const code = String(p.barcode || p.code);
  const body = (
    <>
      {showCo && <div className="s-co fit-1">{settings.companyName}</div>}
      <div className="s-name fit-2">{p.name}</div>
      <svg className="bc-svg" data-code={code}></svg>
      <div className="s-code">{code}</div>
      {showPrice && <div className="s-price fit-1">{num(labelPrice(p, retail), settings.arabicDigits)} {settings.currency}</div>}
    </>
  );
  if (!size) return <div className="sticker">{body}</div>;
  const side = rot === 90 || rot === 270;
  return (
    <div className="sticker-page" style={{ width: `${side ? size.h : size.w}mm`, height: `${side ? size.w : size.h}mm` }}>
      <div className="sticker" style={{
        width: `${size.w}mm`, height: `${size.h}mm`,
        transform: turn(size, rot, mirror),
      }}>{body}</div>
    </div>
  );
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
  const [rot, setRot] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [retail, setRetail] = useState(false); // السعر على الاستيكر: جملة ولا نقدي
  const [preview, setPreview] = useState(false);
  const [testOne, setTestOne] = useState(false); // استيكر واحد تجربة
  const printing = useRef(false);

  useEffect(() => {
    const all = listProducts();
    setProducts(all);
    // جاي من شاشة الأصناف: الصنف والعدد جاهزين والمعاينة مفتوحة
    const qs = new URLSearchParams(window.location.search);
    const picked = qs.get('id') && all.find((p) => p.id === qs.get('id'));
    if (picked) {
      setLabels([{ product: picked, count: Math.min(2000, Math.max(1, Math.floor(Number(qs.get('n')) || 1))) }]);
      setPreview(true);
    }
    setSettings(getSettings());
    try {
      const saved = JSON.parse(localStorage.getItem('saqqa_label') || 'null');
      if (saved) {
        if (saved.paper) setPaper(saved.paper);
        if (saved.custom) setCustom(saved.custom);
        if (ROTATIONS.some((r) => r.v === saved.rot)) setRot(saved.rot);
        if (typeof saved.mirror === 'boolean') setMirror(saved.mirror);
        if (typeof saved.retail === 'boolean') setRetail(saved.retail);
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
    const labelW = paper === 'a4' ? 38 : paper === 'custom' ? custom.w : SIZES[paper].w;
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
          // الطول بيتمط على المساحة الفاضية، والعرض على قد نقط الطابعة
          el.style.width = barWidth(parseFloat(el.getAttribute('width')) / 2, labelW);
          el.setAttribute('preserveAspectRatio', 'none');
          el.removeAttribute('width');
          el.removeAttribute('height');
        } catch { /* كود غير صالح */ }
      });
      fitTexts();
    })();
  }, [labels, showPrice, showCo, retail, paper, custom.w, custom.h, rot, preview]);

  // Esc بيقفل المعاينة
  useEffect(() => {
    if (!preview) { setTestOne(false); return; }
    const onKey = (e) => { if (e.key === 'Escape') setPreview(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  // الطباعة: كلها أو استيكر واحد تجربة (الباقي بيتخفي في الطباعة بس)
  async function doPrint(one) {
    if (printing.current) return;
    printing.current = true;
    setTestOne(one);
    try {
      await document.fonts?.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.print();
    } finally {
      // testOne مش بيتصفّر هنا: في الموبايل والديسكتوب print() ممكن ترجع قبل ما الورق يتجهّز
      printing.current = false;
    }
  }

  if (!settings) return null;
  const size = paper === 'a4' ? null : paper === 'custom' ? custom : SIZES[paper];
  const side = rot === 90 || rot === 270;
  const pageW = size && (side ? size.h : size.w);
  const pageH = size && (side ? size.w : size.h);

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
            <div style={{ display: 'flex', gap: 10, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="btn-accent" onClick={() => setPreview(true)}>👁️ معاينة وطباعة ({allStickers.length} استيكر)</button>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={showPrice} onChange={(e) => { setShowPrice(e.target.checked); remember({ showPrice: e.target.checked }); }} />
                السعر
              </label>
              {showPrice && (
                <select style={{ width: 'auto' }} aria-label="سعر الاستيكر" value={retail ? 'retail' : 'price'}
                  onChange={(e) => { const r = e.target.value === 'retail'; setRetail(r); remember({ retail: r }); }}>
                  <option value="price">سعر البيع (جملة)</option>
                  <option value="retail">سعر النقدي</option>
                </select>
              )}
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

      {preview && allStickers.length > 0 && (
        <div className="dlg-overlay no-print" onClick={() => setPreview(false)}>
          <div className="dlg-box label-preview" role="dialog" aria-label="معاينة قبل الطباعة" onClick={(e) => e.stopPropagation()}>
            <h3>👁️ معاينة قبل الطباعة</h3>
            <div className="lp-stage">
              <div className="lp-paper" style={{ zoom: size ? Math.min(2.4, 95 / Math.max(size.w, size.h)) : 1.6 }}>
                <Sticker p={allStickers[0]} size={size} rot={rot} mirror={mirror} settings={settings} showCo={showCo} showPrice={showPrice} retail={retail} />
              </div>
            </div>
            <p className="muted lp-note">
              {size
                ? `${allStickers.length} استيكر، مقاس ${size.w}×${size.h} مم. الشكل اللي فوق هو اللي رايح للطابعة.`
                : `${allStickers.length} استيكر على ورق A4.`}
            </p>
            {size && (
              <>
                <b>اتجاه الطباعة</b>
                <div className="lp-rots">
                  {ROTATIONS.map((r) => (
                    <button key={r.v} type="button" aria-pressed={rot === r.v} className={rot === r.v ? 'btn-primary' : ''}
                      onClick={() => { setRot(r.v); remember({ rot: r.v }); }}>{r.label}</button>
                  ))}
                </div>
                <label className="lp-mirror">
                  <input type="checkbox" checked={mirror} onChange={(e) => { setMirror(e.target.checked); remember({ mirror: e.target.checked }); }} />
                  الكلام بيطلع معكوس زي المراية
                </label>
                <p className="muted lp-note">
                  اطبع استيكر واحد تجربة. لو طلع مقلوب غيّر الاتجاه وجرّب تاني، والاختيار هيتحفظ على الجهاز ده.
                </p>
              </>
            )}
            <div className="lp-actions">
              <button className="btn-accent" onClick={() => doPrint(false)}>🖨️ اطبع الكل ({allStickers.length})</button>
              {size && <button className="btn-primary" onClick={() => doPrint(true)}>🧪 استيكر واحد تجربة</button>}
              <button onClick={() => setPreview(false)}>رجوع</button>
            </div>
          </div>
        </div>
      )}

      {size && (
        <style>{`@media print { @page { size: ${pageW}mm ${pageH}mm; margin: 0; } .shell, .main { display: block !important; } }`}</style>
      )}
      <div className={`sticker-sheet${size ? ' roll' : ''}${testOne ? ' test-one' : ''}`}>
        {allStickers.map((p, i) => (
          <Sticker key={i} p={p} size={size} rot={rot} mirror={mirror} settings={settings} showCo={showCo} showPrice={showPrice} retail={retail} />
        ))}
      </div>
    </div>
  );
}

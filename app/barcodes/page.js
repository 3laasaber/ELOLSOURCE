'use client';
// طباعة استيكرات باركود للأصناف
import { useEffect, useRef, useState } from 'react';
import { listProducts, getSettings } from '@/lib/db';
import { num } from '@/lib/format';
import { LANGS, DEFAULT_RAW, canRaw, guessLang, renderLabel, buildJob, calibrateJob } from '@/lib/labelRaw';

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
function barWidth(modules, labelW, max) {
  const dots = Math.floor((labelW - PAD) / DOT / modules);
  if (dots < 1) return '100%'; // كود طويل جداً على المقاس ده
  return `${Math.min(max, dots) * DOT * modules}mm`;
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
  // الخط المكبّر ممكن يزق آخر سطر بره الاستيكر: بنصغّر الأكبر فالأكبر لحد ما كله يدخل
  document.querySelectorAll('.sticker').forEach((box) => {
    const texts = [...box.querySelectorAll('.s-co, .s-name, .s-price')];
    for (let i = 0; i < 80 && box.scrollHeight > box.clientHeight + 1; i++) {
      const px = (el) => parseFloat(getComputedStyle(el).fontSize);
      const big = texts.sort((a, b) => px(b) - px(a))[0];
      if (!big || px(big) <= 6) break;
      big.style.fontSize = px(big) - 0.5 + 'px';
    }
  });
}

// تفصيل الاستيكر: بيتحفظ على الجهاز. dx/dy = تحريك الطباعة على الورقة بالمللي
const FINE = { dx: 0, dy: 0, co: '', coPt: 7.5, namePt: 7.5, pricePt: 9, bar: 4, showCode: true, showName: true };
// اسم الشركة الطويل بمسافات كتير بيصغر لحد ما مايتقريش، فبناخد الجزء الأول منه
const shortName = (n) => String(n || '').trim().split(/\s{2,}/)[0];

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

function Sticker({ p, size, rot, mirror, settings, showCo, showPrice, retail, fine }) {
  const code = String(p.barcode || p.code);
  const body = (
    <>
      {showCo && <div className="s-co fit-1">{fine.co.trim() || shortName(settings.companyName)}</div>}
      {fine.showName && <div className="s-name fit-2">{p.name}</div>}
      <svg className="bc-svg" data-code={code}></svg>
      {fine.showCode && <div className="s-code">{code}</div>}
      {showPrice && <div className="s-price fit-1">{num(labelPrice(p, retail), settings.arabicDigits)} {settings.currency}</div>}
    </>
  );
  const vars = { '--s-co': `${fine.coPt}pt`, '--s-name': `${fine.namePt}pt`, '--s-price': `${fine.pricePt}pt` };
  if (!size) return <div className="sticker" style={vars}>{body}</div>;
  const side = rot === 90 || rot === 270;
  return (
    <div className="sticker-page" style={{ width: `${side ? size.h : size.w}mm`, height: `${side ? size.w : size.h}mm` }}>
      <div className="sticker" style={{ ...vars,
        width: `${size.w}mm`, height: `${size.h}mm`,
        transform: `translate(${fine.dx}mm, ${fine.dy}mm) ${turn(size, rot, mirror)}`.replace(' none', ''),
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
  const [fine, setFine] = useState(FINE);
  const [raw, setRaw] = useState(DEFAULT_RAW); // الطباعة المباشرة
  const [hasRaw, setHasRaw] = useState(false);
  const [printers, setPrinters] = useState([]);
  const [note, setNote] = useState('');
  const canvasRef = useRef(null);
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
        if (saved.fine) setFine({ ...FINE, ...saved.fine });
        if (saved.paper) setPaper(saved.paper);
        if (saved.custom) setCustom(saved.custom);
        if (ROTATIONS.some((r) => r.v === saved.rot)) setRot(saved.rot);
        if (typeof saved.mirror === 'boolean') setMirror(saved.mirror);
        if (saved.raw?.v === 2) setRaw({ ...DEFAULT_RAW, ...saved.raw });
        else if (canRaw()) {
          // أول مرة بعد دعم Phomemo: اللف والتحريك القدام كانوا عشان إعدادات الويندوز، ونوع الطابعة كان غلط
          const name = saved.raw?.printer || '';
          const next = { ...DEFAULT_RAW, on: saved.raw?.on ?? true, printer: name, lang: guessLang(name) };
          const f = { ...FINE, ...saved.fine, dx: 0, dy: 0 };
          setRaw(next); setRot(0); setMirror(false); setFine(f);
          remember({ raw: next, rot: 0, mirror: false, fine: f });
        }
        if (typeof saved.retail === 'boolean') setRetail(saved.retail);
        if (typeof saved.showCo === 'boolean') setShowCo(saved.showCo);
        if (typeof saved.showPrice === 'boolean') setShowPrice(saved.showPrice);
      }
    } catch {}
    if (canRaw()) { setHasRaw(true); window.electronAPI.getPrinters().then(setPrinters).catch(() => {}); }
  }, []);

  function remember(patch) {
    try {
      const cur = JSON.parse(localStorage.getItem('saqqa_label') || '{}');
      localStorage.setItem('saqqa_label', JSON.stringify({ ...cur, ...patch }));
    } catch {}
  }

  function tune(patch) { const next = { ...fine, ...patch }; setFine(next); remember({ fine: next }); }

  function tuneRaw(patch) { const next = { ...raw, ...patch }; setRaw(next); remember({ raw: next }); }

  const direct = hasRaw && raw.on && paper !== 'a4'; // هنتخطى إعدادات الويندوز؟
  const sizeNow = paper === 'a4' ? null : paper === 'custom' ? custom : SIZES[paper];
  function labelJob(product) {
    return renderLabel({
      product, size: sizeNow, rot, mirror, fine, dpi: raw.dpi,
      co: showCo ? fine.co.trim() || shortName(settings.companyName) : '',
      price: showPrice ? `${num(labelPrice(product, retail), settings.arabicDigits)} ${settings.currency}` : '',
    });
  }
  // المعاينة في الطباعة المباشرة = نفس النقط اللي رايحة للطابعة
  useEffect(() => {
    if (!preview || !direct || !labels.length) return;
    let old = false;
    labelJob(labels[0].product).then(({ canvas, problem }) => {
      const el = canvasRef.current;
      if (old || !el) return;
      el.width = canvas.width; el.height = canvas.height;
      const ctx = el.getContext('2d');
      const mm = raw.dpi / 25.4;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, el.width, el.height);
      ctx.drawImage(canvas, Math.round(fine.dx * mm), Math.round(fine.dy * mm));
      setNote(problem ? '⛔ ' + problem : '');
    }).catch(() => { if (!old) setNote('⛔ الكود ده ماينفعش باركود'); });
    return () => { old = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, direct, labels, paper, custom.w, custom.h, rot, mirror, fine, raw, showCo, showPrice, retail, settings]);

  async function sendRaw(make, okText) {
    if (printing.current) return;
    if (!raw.printer) { setNote('⚠️ اختار طابعة الاستيكر الأول'); return; }
    printing.current = true;
    setNote('⏳ بنبعت للطابعة...');
    try {
      const r = await window.electronAPI.printRaw(raw.printer, await make());
      setNote(r?.ok ? okText : '⛔ ' + (r?.error || 'الطباعة ماتمتش'));
    } catch (e) { setNote('⛔ ' + (e.message || 'الطباعة ماتمتش')); } finally { printing.current = false; }
  }
  const pageMm = () => (rot === 90 || rot === 270 ? { w: sizeNow.h, h: sizeNow.w } : sizeNow);
  const directPrint = (one) => sendRaw(async () => {
    if (raw.lang === 'phomemo' && pageMm().w > 50) throw new Error('الاستيكر أعرض من الطابعة دي (آخرها ٥٠ مم)');
    const jobs = [];
    for (const l of one ? [{ ...labels[0], count: 1 }] : labels) {
      const r = await labelJob(l.product);
      if (r.problem) throw new Error(`${l.product.name}: ${r.problem}`);
      jobs.push({ img: r.img, count: Math.max(1, Math.floor(l.count)) });
    }
    return buildJob(jobs, { ...raw, page: pageMm(), dx: fine.dx, dy: fine.dy });
  }, one ? '✅ اتبعت استيكر تجربة للطابعة' : '✅ اتبعت للطابعة');
  const calibrate = () => sendRaw(async () => calibrateJob({ ...raw, page: pageMm() }), '✅ الطابعة هتمشّي كام استيكر وتقيس المسافة');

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
          el.style.width = barWidth(parseFloat(el.getAttribute('width')) / 2, labelW, fine.bar);
          el.setAttribute('preserveAspectRatio', 'none');
          el.removeAttribute('width');
          el.removeAttribute('height');
        } catch { /* كود غير صالح */ }
      });
      fitTexts();
    })();
  }, [labels, showPrice, showCo, retail, paper, custom.w, custom.h, rot, preview, fine]);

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
              {direct ? <canvas ref={canvasRef} className="lp-canvas" aria-label="الاستيكر زي ما هيتطبع" style={{ width: `min(100%, ${(side ? size.h : size.w) * 9}px)` }} /> : <div className="lp-paper" style={{ zoom: Math.min(size ? Math.min(2.4, 95 / Math.max(size.w, size.h)) : 1.6, (Math.min(460, window.innerWidth * 0.94) - 80) / ((size ? (side ? size.h : size.w) : 38) * 3.78)) }}>
                <Sticker p={allStickers[0]} size={size} rot={rot} mirror={mirror} settings={settings} showCo={showCo} showPrice={showPrice} retail={retail} fine={fine} />
              </div>}
            </div>
            {note && <p role="status" className="lp-note"><b>{note}</b></p>}
            {size && (hasRaw ? (
              <div className="lp-direct">
                <label className="opt-check"><input type="checkbox" checked={raw.on} onChange={(e) => tuneRaw({ on: e.target.checked })} /><span>⚡ طباعة مباشرة<small className="muted">البرنامج بيتحكم في الطابعة بنفسه، من غير إعدادات الويندوز</small></span></label>
                {raw.on && (
                  <>
                    <label className="field"><span>طابعة الاستيكر</span><select value={raw.printer} onChange={(e) => tuneRaw({ printer: e.target.value, lang: guessLang(e.target.value) })}><option value="">اختار...</option>{printers.map((p) => <option key={p}>{p}</option>)}</select></label>
                    <label className="field"><span>نوعها (لو غلط بيطلع ورق فاضي أو رموز)</span><select value={raw.lang} onChange={(e) => tuneRaw({ lang: e.target.value, ...(e.target.value === 'phomemo' ? { dpi: 203 } : {}) })}>{Object.entries(LANGS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
                    <details>
                      <summary>ضبط الورق والسواد</summary>
                      {raw.lang !== 'phomemo' && <label className="opt-row"><span>دقة الطابعة</span><select style={{ width: 'auto' }} value={raw.dpi} onChange={(e) => tuneRaw({ dpi: Number(e.target.value) })}><option value={203}>203 (أغلب الطابعات)</option><option value={300}>300</option></select></label>}
                      <label className="opt-row"><span>المسافة بين الاستيكرات (مم)</span><input type="number" min="0" max="10" step="0.5" style={{ width: 80 }} value={raw.gap} onChange={(e) => tuneRaw({ gap: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })} /></label>
                      <label className="opt-row"><span>درجة السواد {raw.density}</span><input type="range" min="1" max="15" value={raw.density} onChange={(e) => tuneRaw({ density: Number(e.target.value) })} /></label>
                      {raw.lang !== 'phomemo' && <button type="button" onClick={calibrate}>📏 خلّي الطابعة تقيس الورق</button>}
                    </details>
                  </>
                )}
              </div>
            ) : <p className="muted lp-note">⚡ الطباعة المباشرة اللي بتتخطى إعدادات الويندوز شغالة من برنامج الكمبيوتر، النسخة الجديدة.</p>)}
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
            <details className="lp-fine">
              <summary>🎛️ تفصيل الاستيكر</summary>
              {size && (
                <div className="lp-move">
                  <span>الكلام طالع بره الاستيكر؟ حرّكه</span>
                  <div className="lp-pad">
                    <button type="button" aria-label="فوق" onClick={() => tune({ dy: fine.dy - 0.5 })}>▲</button>
                    <button type="button" aria-label="يمين" onClick={() => tune({ dx: fine.dx + 0.5 })}>▶</button>
                    <b>{Math.abs(fine.dx)} مم {fine.dx > 0 ? 'يمين' : fine.dx < 0 ? 'شمال' : ''} · {Math.abs(fine.dy)} مم {fine.dy > 0 ? 'تحت' : fine.dy < 0 ? 'فوق' : ''}</b>
                    <button type="button" aria-label="شمال" onClick={() => tune({ dx: fine.dx - 0.5 })}>◀</button>
                    <button type="button" aria-label="تحت" onClick={() => tune({ dy: fine.dy + 0.5 })}>▼</button>
                  </div>
                </div>
              )}
              {showCo && <label className="field"><span>اسم المحل على الاستيكر</span><input value={fine.co} placeholder={shortName(settings.companyName)} onChange={(e) => tune({ co: e.target.value })} /></label>}
              {[['namePt', 'خط اسم الصنف', 5, 14, fine.showName], ['pricePt', 'خط السعر', 6, 20, showPrice], ['coPt', 'خط اسم المحل', 5, 14, showCo]].map(([k, t, min, max, on]) => on && (
                <label key={k} className="opt-row"><span>{t} {fine[k]}</span><input type="range" min={min} max={max} step="0.5" value={fine[k]} onChange={(e) => tune({ [k]: Number(e.target.value) })} /></label>
              ))}
              <label className="opt-row"><span>سُمك خطوط الباركود</span><select style={{ width: 'auto' }} value={fine.bar} onChange={(e) => tune({ bar: Number(e.target.value) })}><option value={4}>أكبر حاجة تنفع</option><option value={3}>وسط</option><option value={2}>رفيع</option></select></label>
              <label className="opt-check"><input type="checkbox" checked={fine.showName} onChange={(e) => tune({ showName: e.target.checked })} /><span>اسم الصنف</span></label>
              <label className="opt-check"><input type="checkbox" checked={fine.showCode} onChange={(e) => tune({ showCode: e.target.checked })} /><span>رقم الباركود تحت الخطوط</span></label>
              <button type="button" className="btn-sm" onClick={() => tune(FINE)}>↩️ رجّع الأصلي</button>
            </details>
            <div className="lp-actions">
              <button className="btn-accent" onClick={() => (direct ? directPrint(false) : doPrint(false))}>🖨️ اطبع الكل ({allStickers.length})</button>
              {size && <button className="btn-primary" onClick={() => (direct ? directPrint(true) : doPrint(true))}>🧪 استيكر واحد تجربة</button>}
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
          <Sticker key={i} p={p} size={size} rot={rot} mirror={mirror} settings={settings} showCo={showCo} showPrice={showPrice} retail={retail} fine={fine} />
        ))}
      </div>
    </div>
  );
}

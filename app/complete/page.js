'use client';
// كمّل البيانات: كل الأصناف الناقصة في جدول واحد بتكتب فيه على طول وتحفظ مرة واحدة
import { useEffect, useMemo, useRef, useState } from 'react';
import { listProducts, bulkPatchProducts, getSettings } from '@/lib/db';
import { num } from '@/lib/format';
import { normAr } from '@/lib/search';
import { promptBox, confirmBox } from '@/lib/ui';

const n = (v) => Number(v) || 0;
const noSupplier = (p) => !String(p.category || '').trim() || p.category === 'أدوات منزلية';
const CHECKS = [
  { key: 'price', label: 'من غير سعر بيع', test: (p) => n(p.price) <= 0 },
  { key: 'cost', label: 'من غير سعر شراء', test: (p) => n(p.cost) <= 0 },
  { key: 'loss', label: 'بيتباع بخسارة', test: (p) => n(p.cost) > 0 && n(p.price) > 0 && n(p.price) < n(p.cost) },
  { key: 'stock', label: 'من غير رصيد', test: (p) => n(p.stock) <= 0 },
  { key: 'retail', label: 'من غير سعر نقدي', test: (p) => n(p.priceRetail) <= 0 },
  { key: 'barcode', label: 'من غير باركود', test: (p) => !String(p.barcode || '').trim() },
  { key: 'supplier', label: 'من غير مورد', test: noSupplier },
];
const FIELDS = [
  { f: 'cost', label: 'الشراء', w: 90 }, { f: 'price', label: 'البيع', w: 90 }, { f: 'priceRetail', label: 'النقدي', w: 90 },
  { f: 'stock', label: 'الرصيد', w: 80 }, { f: 'barcode', label: 'الباركود', w: 150, text: true }, { f: 'category', label: 'المورد', w: 150, text: true },
];
const PAGE = 50;

export default function CompletePage() {
  const [settings, setSettings] = useState(null);
  const [products, setProducts] = useState([]);
  const [check, setCheck] = useState('price');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [edits, setEdits] = useState({}); // id → { خانة: نص }
  const [toast, setToast] = useState('');
  const table = useRef(null);

  const reload = () => setProducts(listProducts());
  useEffect(() => { setSettings(getSettings()); reload(); }, []);
  const dirty = Object.keys(edits).length;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const counts = useMemo(() => Object.fromEntries(CHECKS.map((c) => [c.key, products.filter(c.test).length])), [products]);
  const rows = useMemo(() => {
    const test = CHECKS.find((c) => c.key === check).test;
    const words = normAr(q).split(' ').filter(Boolean);
    return products.filter((p) => test(p) && (!words.length || words.every((w) => normAr(`${p.name} ${p.code} ${p.category || ''}`).includes(w))));
  }, [products, check, q]);
  const suppliers = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean))], [products]);

  if (!settings) return null;
  const ar = settings.arabicDigits;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 4000); };
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, (at + 1) * PAGE);
  const ready = products.length ? Math.round((products.filter((p) => n(p.price) > 0 && n(p.cost) > 0 && n(p.stock) > 0).length / products.length) * 100) : 0;

  function edit(p, f, v) {
    setEdits((all) => {
      const row = { ...all[p.id], [f]: v };
      if (v === String(p[f] ?? '')) delete row[f]; // رجع زي ما كان
      const next = { ...all };
      if (Object.keys(row).length) next[p.id] = row; else delete next[p.id];
      return next;
    });
  }
  // Enter = نفس الخانة في الصنف اللي تحته (سكانر الباركود بيبعت Enter لوحده)
  function onKey(e, r, f) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const el = table.current?.querySelector(`[data-r="${r + 1}"][data-f="${f}"]`);
    if (el) { el.focus(); el.select(); }
  }

  function save() {
    const patches = new Map();
    const fresh = listProducts();
    const owner = new Map(); // باركود/كود ← الصنف صاحبه
    for (const p of fresh) {
      const code = String(edits[p.id]?.barcode ?? p.barcode ?? '').trim();
      if (!code) continue;
      if (owner.has(code) && (edits[p.id]?.barcode !== undefined || edits[owner.get(code).id]?.barcode !== undefined)) {
        say(`⛔ الباركود ${code} متكرر: «${p.name}» و«${owner.get(code).name}»`); return;
      }
      owner.set(code, p);
    }
    for (const p of fresh) {
      const clash = edits[p.id]?.barcode === undefined && owner.get(String(p.code));
      if (clash && clash.id !== p.id && edits[clash.id]?.barcode !== undefined) {
        say(`⛔ باركود «${clash.name}» هو نفسه كود «${p.name}»`); return;
      }
    }
    for (const [id, row] of Object.entries(edits)) {
      const out = {};
      for (const { f, text } of FIELDS) {
        if (row[f] === undefined) continue;
        const v = row[f].trim();
        if (text) { out[f] = v; continue; }
        const x = Number(v || 0);
        if (!Number.isFinite(x) || (x < 0 && f !== 'stock')) { say(`⚠️ راجع الرقم في «${fresh.find((p) => p.id === id)?.name || ''}»`); return; }
        out[f] = x;
      }
      patches.set(id, out);
    }
    try {
      const done = bulkPatchProducts(patches, 'استكمال بيانات');
      setEdits({});
      reload();
      say(`✅ اتحفظ ${num(done, ar)} صنف`);
    } catch (e) { say('⛔ ' + e.message); }
  }

  // تسعير جماعي للي ظاهر في الفلتر: البيع = الشراء + نسبة
  async function priceFromCost() {
    const can = rows.filter((p) => n(p.cost) > 0);
    if (!can.length) { say('⚠️ مفيش هنا أصناف ليها سعر شراء'); return; }
    const v = await promptBox({ title: 'سعر البيع = الشراء + كام ٪؟', icon: '🏷️', message: `على ${num(can.length, ar)} صنف ليهم سعر شراء من المعروضين`, default: '15' });
    if (v === null) return;
    const pct = Number(v);
    if (!(pct > 0 && pct <= 500)) { say('⚠️ اكتب نسبة صحيحة'); return; }
    if (!(await confirmBox({ title: 'تأكيد التسعير', icon: '🏷️', message: `سعر البيع لـ ${num(can.length, ar)} صنف هيبقى الشراء + ${num(pct, ar)}٪.`, confirmText: 'سعّر' }))) return;
    const done = bulkPatchProducts(new Map(can.map((p) => [p.id, { price: Math.round(n(p.cost) * (100 + pct)) / 100 }])), 'تسعير جماعي', `${can.length} صنف: الشراء + ${pct}%`);
    reload();
    say(`✅ اتسعّر ${num(done, ar)} صنف`);
  }

  return (
    <div>
      <div className="card">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <b>الأصناف الكاملة (سعر + شراء + رصيد): {num(ready, ar)}٪</b>
          <div style={{ flex: '1 1 180px', height: 10, borderRadius: 6, background: 'var(--line)', overflow: 'hidden' }}><div style={{ width: `${ready}%`, height: '100%', background: 'var(--green)' }} /></div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {CHECKS.map((c) => (
            <button key={c.key} className={`btn-sm ${check === c.key ? 'btn-primary' : ''}`} onClick={() => { setCheck(c.key); setPage(0); }}>
              {c.label} ({num(counts[c.key], ar)})
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <input style={{ maxWidth: 260 }} placeholder="🔍 اسم أو كود أو مورد" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
          {(check === 'price' || check === 'loss') && <button onClick={priceFromCost}>🏷️ سعّرهم من سعر الشراء</button>}
          <div style={{ marginRight: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            {dirty > 0 && <button className="btn-sm" onClick={() => setEdits({})}>تراجع</button>}
            <button className="btn-green" disabled={!dirty} onClick={save}>💾 حفظ{dirty ? ` (${num(dirty, ar)})` : ''}</button>
          </div>
        </div>
        <datalist id="cmp-sup">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
        <table className="tbl" ref={table}>
          <thead><tr><th>الكود</th><th>الصنف</th>{FIELDS.map((x) => <th key={x.f}>{x.label}</th>)}</tr></thead>
          <tbody>
            {shown.map((p, r) => (
              <tr key={p.id}>
                <td>{p.code}</td><td><b>{p.name}</b></td>
                {FIELDS.map(({ f, w, text }) => {
                  const v = edits[p.id]?.[f];
                  return (
                    <td key={f}>
                      <input className={text ? undefined : 'num'} type={text ? 'text' : 'number'} step={text ? undefined : 'any'} list={f === 'category' ? 'cmp-sup' : undefined}
                        dir={f === 'barcode' ? 'ltr' : undefined} data-r={r} data-f={f} aria-label={`${FIELDS.find((x) => x.f === f).label} ${p.name}`}
                        style={{ width: w, ...(v !== undefined ? { background: '#fff3c4', color: '#000' } : {}) }}
                        value={v ?? (text ? p[f] || '' : n(p[f]) || '')}
                        onChange={(e) => edit(p, f, e.target.value)} onKeyDown={(e) => onKey(e, r, f)} />
                    </td>
                  );
                })}
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={2 + FIELDS.length} className="muted">✅ مفيش أصناف هنا</td></tr>}
          </tbody>
        </table>
        {pages > 1 && (
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', alignItems: 'center', marginTop: 12 }}>
            <button className="btn-sm" disabled={!at} onClick={() => setPage(at - 1)}>السابق</button>
            <span className="muted">{num(at + 1, ar)} من {num(pages, ar)}</span>
            <button className="btn-sm" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>التالي</button>
          </div>
        )}
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

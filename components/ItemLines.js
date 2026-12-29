'use client';
// اختيار أصناف بكميات: خانة بحث فوق وجدول تحت — للهالك والأطقم
import { useState } from 'react';
import ProductPicker from '@/components/ProductPicker';

export default function ItemLines({ items, onChange, products, ar, head, cell }) {
  const [typed, setTyped] = useState('');
  function add(p, typedQty) {
    const qty = Number(typedQty) > 0 ? Number(typedQty) : 1;
    const has = items.some((x) => String(x.code) === String(p.code));
    onChange(has
      ? items.map((x) => (String(x.code) === String(p.code) ? { ...x, qty: (Number(x.qty) || 0) + qty } : x))
      : [...items, { code: p.code, name: p.name, qty }]);
    setTyped('');
  }
  return (
    <div>
      <div style={{ maxWidth: 460, marginBottom: 10 }}>
        <ProductPicker value={typed} products={products} arabicDigits={ar} dataR={0} dataC="name" onType={setTyped} onSelect={add} onNavKey={() => {}} />
      </div>
      {items.length > 0 && (
        <div style={{ overflowX: 'auto', marginBottom: 12 }}>
          <table className="tbl">
            <thead><tr><th>الكود</th><th>الصنف</th><th style={{ width: 100 }}>الكمية</th><th>{head}</th><th></th></tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={it.code}>
                  <td>{it.code}</td><td><b>{it.name}</b></td>
                  <td><input type="number" min="0" step="any" aria-label={`كمية ${it.name}`} value={it.qty} onChange={(e) => onChange(items.map((x, xi) => (xi === i ? { ...x, qty: e.target.value } : x)))} /></td>
                  <td>{cell(it)}</td>
                  <td><button type="button" className="btn-sm btn-red" aria-label={`شيل ${it.name}`} onClick={() => onChange(items.filter((_, xi) => xi !== i))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

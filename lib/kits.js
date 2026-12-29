// الأطقم والطلبات الجاهزة: مجموعة أصناف بتنزل في فاتورة البيع بضغطة، بسعر طقم أو بأسعارها العادية.
// الطقم مالوش رصيد لوحده — كل صنف جواه بيتخصم من رصيده عادي وقت البيع.
import { listExtras, saveExtras, deleteExtra, logAudit } from './db';
import { saleUnitPrice } from './salePricing';
import { roundMoney } from './accounting';

export function listKits() {
  return listExtras('kit').sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
}

// الأصناف بأسعارها دلوقتي + اللي اتمسح من البرنامج + الخصم اللي يوصّل لسعر الطقم
export function kitLines(kit, products, mode) {
  const byCode = new Map(products.map((p) => [String(p.code), p]));
  const rows = [];
  const missing = [];
  for (const it of kit.items || []) {
    const p = byCode.get(String(it.code));
    if (!p) { missing.push(it.name); continue; }
    rows.push({ code: p.code, name: p.name, qty: Number(it.qty) || 1, price: saleUnitPrice(p, mode, '', Number(it.qty) || 1), disc: 0, notes: '', unit: '' });
  }
  const base = roundMoney(rows.reduce((s, r) => s + r.qty * r.price, 0));
  const price = Number(kit.price) || 0;
  const cost = roundMoney(rows.reduce((s, r) => s + r.qty * (Number(byCode.get(String(r.code)).cost) || 0), 0));
  const noCost = rows.some((r) => !(Number(byCode.get(String(r.code)).cost) > 0));
  // أقل عدد أطقم يطلع من الرصيد الموجود
  const can = rows.length && !missing.length ? Math.max(0, Math.floor(Math.min(...rows.map((r) => (Number(byCode.get(String(r.code)).stock) || 0) / r.qty)))) : 0;
  return { rows, missing, base, cost, noCost, can, discount: price > 0 && !missing.length ? Math.max(0, roundMoney(base - price)) : 0 };
}

export function saveKit({ id, name, items, price }) {
  const clean = items.filter((it) => it.code !== '' && Number(it.qty) > 0).map((it) => ({ code: it.code, name: it.name, qty: Number(it.qty) }));
  if (!String(name || '').trim()) throw new Error('اكتب اسم الطقم');
  if (!clean.length) throw new Error('ضيف صنف واحد على الأقل');
  const [row] = saveExtras([{ id, kind: 'kit', name: name.trim(), items: clean, price: Number(price) > 0 ? Number(price) : 0 }]);
  logAudit('حفظ طقم', `${row.name} — ${clean.length} صنف`);
  return row;
}

export function removeKit(kit) {
  deleteExtra(kit.id);
  logAudit('حذف طقم', kit.name);
}

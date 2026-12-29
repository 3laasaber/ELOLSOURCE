// الهالك والكسر: بضاعة خرجت من المخزون من غير بيع. بتتخصم من الرصيد وتتحسب خسارة في الأرباح.
import { listExtras, getExtra, saveExtras, deleteExtra, listProducts, bulkPatchProducts, getCashierName } from './db';
import { todayISO } from './format';
import { roundMoney } from './accounting';

export const REASONS = ['كسر', 'تلف', 'عيب مصنع', 'فقد', 'استعمال المحل', 'هدية / عينة'];

export function listWaste() {
  return listExtras('waste').sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// تحريك الرصيد: sign = -1 خصم، 1 رجوع. الصنف الممسوح بيتساب
function moveStock(items, sign, action, details) {
  const by = new Map();
  for (const it of items) by.set(String(it.code), (by.get(String(it.code)) || 0) + Number(it.qty));
  const patches = new Map();
  for (const p of listProducts()) {
    const q = by.get(String(p.code));
    if (q) patches.set(p.id, { stock: roundMoney((Number(p.stock) || 0) + sign * q) });
  }
  bulkPatchProducts(patches, action, details);
}

export function addWaste({ items, reason, notes = '' }) {
  const products = new Map(listProducts().map((p) => [String(p.code), p]));
  const rows = items.filter((it) => Number(it.qty) > 0).map((it) => {
    const p = products.get(String(it.code));
    if (!p) throw new Error(`الصنف ${it.name} مش موجود`);
    // التكلفة بتتثبّت وقت التسجيل عشان الخسارة ماتتغيرش لو السعر اتغير بعدين
    return { code: p.code, name: p.name, qty: Number(it.qty), cost: Number(p.cost) || 0 };
  });
  if (!rows.length) throw new Error('اختار صنف واكتب الكمية');
  const value = roundMoney(rows.reduce((s, r) => s + r.qty * r.cost, 0));
  const [row] = saveExtras([{ kind: 'waste', date: todayISO(), items: rows, reason, notes: notes.trim(), value, by: getCashierName() || '' }]);
  try {
    moveStock(rows, -1, 'هالك', `${reason}: ${rows.map((r) => `${r.name} × ${r.qty}`).join('، ')}`);
  } catch (e) { deleteExtra(row.id); throw e; }
  return row;
}

export function undoWaste(id) {
  const w = getExtra(id);
  if (!w) return;
  moveStock(w.items, 1, 'إلغاء هالك', w.items.map((r) => `${r.name} × ${r.qty}`).join('، '));
  deleteExtra(id);
}

import { goodsRevenue, itemCost, roundMoney } from './accounting';

const ANON = new Set(['', 'عميل نقدي', 'نقدي']);

// أرقام كل عميل مسجّل في آخر days يوم، مقارنة بنفس المدة اللي قبلها — المرتجع بيتخصم
export function customerStats({ invoices, products, customers, days, now = Date.now() }) {
  const start = now - days * 86400000;
  const before = start - days * 86400000;
  const cost = Object.fromEntries(products.map((p) => [String(p.code), Number(p.cost) || 0]));
  const phone = new Map(customers.map((c) => [c.name, c.phone]));
  const by = new Map();
  let cash = 0;
  for (const inv of invoices) {
    const t = new Date(inv.date).getTime();
    if (!(t <= now)) continue;
    const back = inv.type === 'مرتجع';
    const value = (back ? -1 : 1) * goodsRevenue(inv);
    const name = String(inv.customer?.name || '').trim();
    if (ANON.has(name)) { if (t > start) cash += value; continue; }
    let r = by.get(name);
    if (!r) by.set(name, r = { name, sales: 0, prev: 0, count: 0, sold: 0, cogs: 0, debt: 0, last: '', known: false, partial: false });
    if (!back) {
      r.debt += Math.max(0, Number(inv.totals?.remaining) || 0);
      if (inv.date > r.last) r.last = inv.date;
    }
    if (t > start) {
      r.sales += value;
      if (!back) { r.count++; r.sold += value; }
      for (const it of inv.items || []) {
        const c = itemCost(it, cost);
        if (c > 0) r.known = true; else if (Number(it.qty) > 0) r.partial = true;
        r.cogs += (back ? -1 : 1) * c;
      }
    } else if (t > before) r.prev += value;
  }
  const rows = [...by.values()].map(({ sold, cogs, ...r }) => ({
    ...r, phone: phone.get(r.name) || '', sales: roundMoney(r.sales), prev: roundMoney(r.prev), debt: roundMoney(r.debt),
    profit: roundMoney(r.sales - cogs), avg: r.count ? roundMoney(sold / r.count) : 0, diff: roundMoney(r.sales - r.prev),
    partial: r.known && r.partial,
  }));
  return { rows, cash: roundMoney(cash), named: roundMoney(rows.reduce((s, r) => s + r.sales, 0)) };
}

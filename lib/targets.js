// الهدف الشهري: وصلنا لفين، ومحتاجين كام في اليوم، والشهر هيقفل على كام لو كملنا كده
import { getExtra, saveExtras } from './db';
import { goodsRevenue, merchandiseProfit, roundMoney } from './accounting';
import { monthOf, daysInMonth } from './staff';

export const getTarget = (month) => getExtra(`tg_${month}`) || { id: `tg_${month}`, kind: 'target', month, sales: 0, profit: 0 };
export function saveTarget(month, { sales, profit }) {
  return saveExtras([{ ...getTarget(month), sales: Math.max(0, Number(sales) || 0), profit: Math.max(0, Number(profit) || 0) }])[0];
}

export function monthProgress(month, { invoices, products, now = new Date() }) {
  const costByCode = Object.fromEntries(products.map((p) => [String(p.code), Number(p.cost) || 0]));
  const total = daysInMonth(month);
  const cur = monthOf(now.toISOString());
  const passed = month < cur ? total : month > cur ? 0 : now.getDate();
  const days = Array.from({ length: total }, () => 0);
  const sellers = new Map();
  let sales = 0;
  let profit = 0;
  let count = 0;
  for (const inv of invoices) {
    if (monthOf(inv.date) !== month) continue;
    const sign = inv.type === 'مرتجع' ? -1 : 1;
    const v = sign * goodsRevenue(inv);
    sales += v;
    profit += sign * merchandiseProfit(inv, costByCode);
    days[new Date(inv.date).getDate() - 1] += v;
    if (sign > 0) count++;
    const who = inv.rep || inv.cashier || 'غير محدد';
    sellers.set(who, (sellers.get(who) || 0) + v);
  }
  const forecast = (v) => (passed ? roundMoney((v / passed) * total) : 0);
  return {
    total, passed, left: total - passed, days: days.map(roundMoney), count,
    sales: roundMoney(sales), profit: roundMoney(profit),
    salesForecast: forecast(sales), profitForecast: forecast(profit),
    sellers: [...sellers].map(([name, v]) => ({ name, sales: roundMoney(v) })).sort((a, b) => b.sales - a.sales),
  };
}

// راس المال: كل اللي للمحل ناقص كل اللي عليه في اللحظة دي
import { listExtras, saveExtras, listProducts, listInvoices, listPurchases, supplierStatement, treasuryLedger, logAudit } from './db';
import { roundMoney } from './accounting';
import { localDay } from './salePricing';

// حاجات البرنامج مايعرفهاش وبتتكتب بالإيد
export const MANUAL = [
  { k: 'bank', label: '🏦 في البنك والمحافظ', sign: 1 },
  { k: 'safe', label: '🔐 خزنة أو كاش بره الدرج', sign: 1 },
  { k: 'assets', label: '🚚 أصول (عربية، رفوف، أجهزة)', sign: 1 },
  { k: 'loans', label: '📉 سلف وديون تانية علينا', sign: -1 },
];

export function autoCapital() {
  let stock = 0;
  let noCost = 0;
  let counted = 0;
  for (const p of listProducts()) {
    const q = Number(p.stock) || 0;
    if (!(q > 0)) continue;
    counted++;
    if (Number(p.cost) > 0) stock += q * Number(p.cost); else noCost++;
  }
  const debts = listInvoices().reduce((s, i) => s + (i.type === 'مرتجع' ? 0 : Math.max(0, Number(i.totals?.remaining) || 0)), 0);
  // الموجب علينا للمورد، والسالب رصيد لينا عنده
  let owed = 0;
  let credit = 0;
  for (const name of new Set(listPurchases().map((p) => p.supplier?.name).filter(Boolean))) {
    const b = supplierStatement(name).balance;
    if (b > 0) owed += b; else credit -= b;
  }
  const led = treasuryLedger();
  return {
    stock: roundMoney(stock), noCost, counted, debts: roundMoney(debts), owed: roundMoney(owed), credit: roundMoney(credit),
    // من غير إقفال يومية رقم الدرج مش حقيقي
    drawer: led.lastClose ? led.closing : null,
  };
}

export function capitalTotal(auto, manual) {
  const own = auto.stock + auto.debts + auto.credit + (auto.drawer || 0);
  return roundMoney(MANUAL.reduce((s, m) => s + m.sign * (Number(manual[m.k]) || 0), own - auto.owed));
}

export const listSnapshots = () => listExtras('capital').sort((a, b) => String(b.day).localeCompare(String(a.day)));

export function saveSnapshot(auto, manual) {
  const day = localDay();
  const clean = Object.fromEntries(MANUAL.map((m) => [m.k, Number(manual[m.k]) || 0]));
  const total = capitalTotal(auto, clean);
  logAudit('تسجيل راس المال', `${day}: ${total}`);
  return saveExtras([{ id: `cap_${day}`, kind: 'capital', day, auto, manual: clean, total }])[0];
}

// Shared stock validation for POS drafts and the data layer.
const codeOf = value => String(value ?? '').trim();
const positive = value => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0; };
const cents = value => Math.round((value + Number.EPSILON) * 100) / 100;
const qtyRound = value => Math.round(value * 1e8) / 1e8;
function soldByCode(invoice) {
  const map = new Map();
  if (invoice?.type === 'مرتجع') return map;
  for (const it of invoice?.items || []) {
    const code = codeOf(it.code);
    if (code) map.set(code, (map.get(code) || 0) + positive(it.stockQty ?? it.qty));
  }
  return map;
}
function availableStock(products, previous) {
  const old = soldByCode(previous);
  return new Map(products.map(p => {
    const code = codeOf(p.code);
    const stock = Number(p.stock);
    return [code, Math.max(0, (Number.isFinite(stock) ? stock : 0) + (old.get(code) || 0))];
  }));
}
// Allocate stock in row order, combining repeated codes and pack quantities.
export function planSaleRows(rows, products, previous = null, allowShortage = false) {
  const byCode = new Map(products.map(p => [codeOf(p.code), p]));
  const available = availableStock(products, previous);
  const issues = [];
  const effective = rows.map((r, index) => {
    const code = codeOf(r.code);
    const requested = positive(r.qty);
    if (!requested || (!code && !String(r.name || '').trim())) return { ...r, qty: 0, price: 0, disc: 0 };
    const p = byCode.get(code);
    const pack = r.unit === 'pack';
    const factor = pack ? positive(p?.packQty) : 1;
    const have = available.get(code) || 0;
    const qty = p && factor ? Math.min(requested, pack ? Math.floor((have + 1e-8) / factor) : have) : 0;
    const accepted = qtyRound(qty);
    if (accepted + 1e-8 < requested) issues.push({ index, code, name: p?.name || r.name || code, requested, accepted, need: requested * (factor || 1), have, missing: !p || !factor });
    if (p && factor) available.set(code, Math.max(0, qtyRound(have - accepted * factor)));
    const price = positive(r.price);
    const disc = Math.min(cents(accepted * price), cents(positive(r.disc) * accepted / requested));
    const billedQty = allowShortage && p && factor ? requested : accepted;
    return { ...r, qty: billedQty, price, disc: allowShortage && p && factor ? Math.min(cents(billedQty * price), cents(positive(r.disc))) : disc };
  });
  return { effective, issues };
}
// Validate again at the persistence boundary, using current inventory and the old invoice's reserved quantities.
export function assertSaleStock(items, products, previous = null, allowShortage = false) {
  const available = availableStock(products, previous);
  const byCode = new Map(products.map(p=>[codeOf(p.code),p]));
  for (const it of items || []) {
    const code = codeOf(it.code);
    const qty = positive(it.qty);
    const need = positive(it.stockQty ?? it.qty);
    const have = available.get(code);
    const factor = it.unit === 'pack' ? positive(byCode.get(code)?.packQty) : 1;
    if (!code || have === undefined || !qty || !need || !factor || (allowShortage && Math.abs(need-qty*factor)>1e-7) || (!allowShortage && need > have + 1e-8)) {
      throw new Error('المخزون غير كافٍ أو الصنف غير متوفر: ' + (it.name || code || 'صنف غير معروف'));
    }
    available.set(code, Math.max(0, qtyRound(have - need)));
  }
}
export function saleLineTotal(r) {
  return cents(Math.max(0, positive(r.qty) * positive(r.price) - positive(r.disc)));
}
export function saleTotals(rows, extraDiscount) {
  const subtotal = cents(rows.reduce((sum, r) => sum + cents(positive(r.qty) * positive(r.price)), 0));
  const lineDiscs = cents(rows.reduce((sum, r) => sum + Math.min(cents(positive(r.qty) * positive(r.price)), positive(r.disc)), 0));
  const extra = Math.min(Math.max(0, cents(subtotal - lineDiscs)), positive(extraDiscount));
  return { subtotal, lineDiscs, extra: cents(extra), goodsNet: cents(Math.max(0, subtotal - lineDiscs - extra)) };
}

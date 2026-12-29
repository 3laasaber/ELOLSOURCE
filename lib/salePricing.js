// Price tier is independent from payment type. Pack prices are configured separately.
export function resolveSaleMode(mode, customer, cashOnly=false, base='wholesale') {
  if(mode==='retail'||mode==='wholesale') return mode;
  if(customer) return customer.priceType==='تاجر جملة'?'wholesale':'retail';
  return cashOnly?'retail':base;
}

// اليوم بتوقيت الجهاز (مش UTC) — العرض بيبدأ ويخلص مع يوم المحل
export function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// عرض بسعر مخفّض لفترة: product.offer = { price, from, to }
export function activeOffer(product, day = localDay()) {
  const o = product?.offer;
  if (!o || !(Number(o.price) > 0)) return null;
  if (o.from && day < o.from) return null;
  if (o.to && day > o.to) return null;
  return o;
}

// سعر الكميات: product.tiers = [{ qty, price }] — أكبر كمية وصلنالها هي اللي بتتحسب
export function tierFor(product, qty) {
  let best = null;
  for (const t of product?.tiers || []) {
    if (!(Number(t.qty) > 0) || !(Number(t.price) > 0) || Number(qty) < Number(t.qty)) continue;
    if (!best || Number(t.qty) > Number(best.qty)) best = t;
  }
  return best;
}

// سعر القطعة: السعر العادي، ولو فيه عرض ساري أو سعر كمية أقل منه ياخد الأقل
export function saleUnitPrice(product,mode,unit='',qty=1,day=localDay()) {
  if(unit==='pack') return Number(product.packPrice)||0;
  const wholesale=Number(product.price)||0;
  const base=mode==='retail'&&Number(product.priceRetail)>0?Number(product.priceRetail):wholesale;
  const lower=[activeOffer(product,day)?.price,tierFor(product,qty)?.price].map(Number).filter(n=>n>0);
  return lower.length?Math.min(...(base>0?[base]:[]),...lower):base;
}

// سطر قصير يوضّح للكاشير العرض أو سعر الكمية على الصنف
export function offerNote(product, fmt = String) {
  if (!product) return '';
  const parts = [];
  const o = activeOffer(product);
  if (o) parts.push(`عرض ${fmt(o.price)}`);
  const tiers = [...(product.tiers || [])].filter((t) => Number(t.qty) > 0 && Number(t.price) > 0).sort((a, b) => a.qty - b.qty);
  for (const t of tiers) parts.push(`من ${fmt(t.qty)} قطعة بـ ${fmt(t.price)}`);
  return parts.join(' · ');
}

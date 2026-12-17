// Price tier is independent from payment type. Pack prices are configured separately.
export function resolveSaleMode(mode, customer, cashOnly=false) {
  if(mode==='retail'||mode==='wholesale') return mode;
  if(customer) return customer.priceType==='تاجر جملة'?'wholesale':'retail';
  return cashOnly?'retail':'wholesale';
}
export function saleUnitPrice(product,mode,unit='') {
  if(unit==='pack') return Number(product.packPrice)||0;
  const wholesale=Number(product.price)||0;
  return mode==='retail'&&Number(product.priceRetail)>0?Number(product.priceRetail):wholesale;
}

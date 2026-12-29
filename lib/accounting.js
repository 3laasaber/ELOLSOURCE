// Merchandise revenue excludes carried-forward balances, which are not new sales.
export const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export function goodsRevenue(inv) {
  const t=inv?.totals||{};
  return Math.max(0,roundMoney((Number(t.net)||0)-(inv?.type==='مرتجع'?0:Math.max(0,Number(t.prevBalance)||0))));
}
export function allocatedRevenue(inv) {
  const values=(inv?.items||[]).map(it=>Math.max(0,Number(it.total??(Number(it.price)*Number(it.qty)-(Number(it.disc)||0)))||0));
  const sum=values.reduce((a,b)=>a+b,0), target=Math.round(goodsRevenue(inv)*100);
  let cumulative=0, assigned=0;
  return values.map(v=>{cumulative+=v;const next=sum?Math.round(target*cumulative/sum):0;const result=(next-assigned)/100;assigned=next;return result;});
}
export function itemCost(it,costByCode) {
  const cost=Number(it.costAtSale??costByCode[String(it.code)]??0);
  return Math.max(0,Number.isFinite(cost)?cost:0)*Math.max(0,Number(it.stockQty??it.qty)||0);
}
export function merchandiseProfit(inv,costByCode) {
  return goodsRevenue(inv)-(inv.items||[]).reduce((s,it)=>s+itemCost(it,costByCode),0);
}
export function returnRows(source,invoices,requested={}) {
  const items=source.items||[], values=allocatedRevenue(source);
  const prior=invoices.filter(r=>r.type==='مرتجع'&&(r.refId?r.refId===source.id:r.refNumber===source.number&&r.customer?.name===source.customer?.name));
  const used=items.map(()=>0), refunded=items.map(()=>0);
  for(const r of prior)for(const it of r.items||[]){
    let left=Math.max(0,Number(it.stockQty??it.qty)||0), amount=Math.max(0,Number(it.total)||0);
    const idx=it.sourceLine;
    const indices=Number.isInteger(idx)&&items[idx]&&String(items[idx].code)===String(it.code)?[idx]:items.map((x,i)=>String(x.code)===String(it.code)?i:-1).filter(i=>i>=0);
    for(const i of indices){
      const capacity=Math.max(0,(Number(items[i].stockQty??items[i].qty)||0)-used[i]);
      const take=Math.min(left,capacity), part=left>0?roundMoney(amount*take/left):0;
      used[i]+=take;refunded[i]+=part;left-=take;amount-=part;
    }
  }
  let budget=Math.max(0,roundMoney(goodsRevenue(source)-prior.reduce((s,r)=>s+goodsRevenue(r),0)));
  return items.map((it,i)=>{
    const sold=Math.max(0,Number(it.qty)||0), factor=sold>0?(Number(it.stockQty??it.qty)||0)/sold:0;
    const max=factor>0?Math.max(0,Math.round((sold-used[i]/factor)*1e8)/1e8):0;
    const retQty=Math.min(max,Math.max(0,Number(requested[i])||0)), unit=sold?values[i]/sold:0;
    const remainingValue=Math.max(0,roundMoney(values[i]-refunded[i]));
    const retTotal=retQty>0?Math.min(budget,remainingValue,retQty>=max&&max>0?remainingValue:roundMoney(retQty*unit)):0;
    budget=roundMoney(budget-retTotal);
    return {...it,sourceLine:i,max,retQty,retTotal,refundUnit:unit,returnStockQty:retQty*factor};
  });
}

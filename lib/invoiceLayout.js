// Shared, bounded print layout settings. Legacy small/medium/large options remain supported.
export const COLUMN_OPTIONS = [
  ['index','م',5],['code','رقم الصنف',11],['name','اسم الصنف',42],['qty','الكمية',8],['price','السعر',11],['total','الإجمالي',12],['notes','ملاحظات',11],
];
export const COLUMN_ORDER = COLUMN_OPTIONS.map(x=>x[0]);
export const LAYOUT_PRESETS = {
  compact:{rowPadding:1,rowLineHeight:1.2,tableFont:12,headerFont:18,logoPixels:60,footerFont:11,marginMm:8,borderWidth:0.7,qrPixels:52,headerGap:4},
  classic:{rowPadding:1,rowLineHeight:1.2,tableFont:14,headerFont:19,logoPixels:74,footerFont:11,marginMm:8,borderWidth:1,qrPixels:58,headerGap:5},
  readable:{rowPadding:3,rowLineHeight:1.35,tableFont:16,headerFont:23,logoPixels:90,footerFont:13,marginMm:10,borderWidth:1,qrPixels:70,headerGap:8},
};
const clamp=(v,min,max,fallback)=>v!==''&&v!=null&&Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):fallback;
export function invoiceLayout(opt={}){
  const classic=LAYOUT_PRESETS.classic;
  const order=Array.isArray(opt.columnOrder)?[...new Set(opt.columnOrder.filter(k=>COLUMN_ORDER.includes(k)))]:[];
  const columnOrder=[...order,...COLUMN_ORDER.filter(k=>!order.includes(k))];
  const columnWidths=Object.fromEntries(COLUMN_OPTIONS.map(([k,,w])=>[k,clamp(opt.columnWidths?.[k],3,80,w)]));
  return {
    rowPadding:clamp(opt.rowPadding,0,5,classic.rowPadding),rowLineHeight:clamp(opt.rowLineHeight,1.1,1.6,classic.rowLineHeight),
    tableFont:clamp(opt.tableFont,10,18,({'صغير':12,'وسط':14,'كبير':16})[opt.fontSize]||14),
    headerFont:clamp(opt.headerFont,15,28,classic.headerFont),logoPixels:clamp(opt.logoPixels,32,110,({'صغير':56,'وسط':74,'كبير':105})[opt.logoSize]||74),
    footerFont:clamp(opt.footerFont,9,15,classic.footerFont),marginMm:clamp(opt.marginMm,6,15,classic.marginMm),
    borderWidth:clamp(opt.borderWidth,0.5,2,classic.borderWidth),qrPixels:clamp(opt.qrPixels,42,90,classic.qrPixels),headerGap:clamp(opt.headerGap,2,12,classic.headerGap),
    columnOrder,columnWidths,logoSide:opt.logoSide==='right'?'right':'left',
    headerShade:['#e8e8e8','#ffffff','#f0f0f0','#d9d9d9'].includes(opt.headerShade)?opt.headerShade:'#e8e8e8',
    paperMode:['auto','a4','a5','thermal'].includes(opt.paperMode)?opt.paperMode:'auto',
    shortLimit:clamp(opt.shortLimit,1,18,8),
    footerPosition:opt.footerPosition==='after'?'after':'bottom',
    footerAlign:opt.footerAlign==='right'?'right':opt.footerAlign==='left'?'left':'center',
  };
}
export function visibleColumns(opt,items){
  const l=invoiceLayout(opt);
  const names=Object.fromEntries(COLUMN_OPTIONS.map(([k,n])=>[k,n]));
  const keys=l.columnOrder.filter(k=>k==='index'?opt.colIndex!==false:k==='code'?opt.colCode!==false:k==='notes'?opt.colNotes!==false&&(opt.hideEmptyNotes===false||items.some(it=>String(it.notes||'').trim())):true);
  const sum=keys.reduce((s,k)=>s+l.columnWidths[k],0);
  return keys.map(k=>({key:k,label:String(opt.columnLabels?.[k]||names[k]),width:l.columnWidths[k]/sum*100}));
}

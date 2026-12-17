'use client';
import { COLUMN_OPTIONS, invoiceLayout, LAYOUT_PRESETS } from '@/lib/invoiceLayout';
export default function InvoiceDesignControls({settings,onChange}){
  const o=settings.invoice||{}, l=invoiceLayout(o);
  const patch=v=>onChange({...settings,invoice:{...o,...v}});
  const range=(key,label,min,max,step=1)=><label className="invoice-design-range" key={key}><span>{label}: <b>{l[key]}</b></span><input type="range" min={min} max={max} step={step} value={l[key]} onChange={e=>patch({[key]:Number(e.target.value)})}/></label>;
  const toggle=(key,label,def=true)=><label key={key} style={{display:'flex',gap:8,alignItems:'center',margin:'6px 0'}}><input type="checkbox" style={{width:'auto'}} checked={def?o[key]!==false:o[key]===true} onChange={e=>patch({[key]:e.target.checked})}/>{label}</label>;
  const select=(key,label,options)=><label className="field"><span>{label}</span><select value={l[key]} onChange={e=>patch({[key]:e.target.value})}>{options.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>;
  const move=(i,delta)=>{const order=[...l.columnOrder];const j=i+delta;if(j<0||j>=order.length)return;[order[i],order[j]]=[order[j],order[i]];patch({columnOrder:order});};
  const presets=[['compact','توفير الورق'],['classic','كلاسيك'],['readable','خط كبير']];
  return <div>
    <div style={{display:'flex',gap:5,flexWrap:'wrap'}}>{presets.map(([k,n])=><button type="button" key={k} className="btn-sm" onClick={()=>patch(LAYOUT_PRESETS[k])}>{n}</button>)}</div>
    <details className="invoice-design-section" open><summary>مقاس الورق وكثافة الطباعة</summary>
      {select('paperMode','الوضع الافتراضي',[['auto','تلقائي'],['a4','A4 كامل'],['a5','نصف A4'],['thermal','حراري 80mm']])}
      {range('shortLimit','أقصى أصناف للنصف تلقائيًا',1,18)}
      {range('marginMm','هامش الورقة (مم)',6,15)}
      {range('tableFont','حجم خط الجدول',10,18)}
      {range('rowPadding','المسافة بين الصفوف',0,5)}
      {range('rowLineHeight','ارتفاع السطر',1.1,1.6,.05)}
      {range('borderWidth','سمك الخطوط',.5,2,.1)}
    </details>
    <details className="invoice-design-section"><summary>رأس الفاتورة واللوجو</summary>
      {range('headerFont','خط اسم الشركة',15,28)}
      {range('logoPixels','حجم اللوجو',32,110)}
      {range('headerGap','المسافات في الرأس',2,12)}
      {select('logoSide','مكان اللوجو',[['left','شمال'],['right','يمين']])}
      {toggle('showPayment','إظهار نوع الدفع')}
      {toggle('showCustomerPhone','إظهار هاتف العميل',false)}
      {toggle('showCashier','إظهار الكاشير',false)}
    </details>
    <details className="invoice-design-section"><summary>ترتيب وعرض أعمدة الجدول</summary>
      <p className="muted" style={{fontSize:12}}>رتّب الأعمدة من اليمين للشمال بالأسهم، وحدد عرضًا نسبيًا لكل عمود. الأعمدة المالية الأساسية تظل موجودة.</p>
      {toggle('colIndex','إظهار رقم السطر')}
      {toggle('hideEmptyNotes','إخفاء عمود الملاحظات الفارغ')}
      {l.columnOrder.map((key,i)=>{const name=COLUMN_OPTIONS.find(x=>x[0]===key)[1];return <div key={key} className="invoice-design-column">
        <input aria-label={'اسم '+name} placeholder={name} value={o.columnLabels?.[key]??name} onChange={e=>patch({columnLabels:{...o.columnLabels,[key]:e.target.value}})}/>
        <input aria-label={'عرض '+name} type="number" min="3" max="80" value={l.columnWidths[key]} onChange={e=>patch({columnWidths:{...o.columnWidths,[key]:Math.max(3,Math.min(80,Number(e.target.value)||3))}})}/>
        <button type="button" disabled={i===0} onClick={()=>move(i,-1)} title="يمين">→</button><button type="button" disabled={i===l.columnOrder.length-1} onClick={()=>move(i,1)} title="شمال">←</button>
      </div>;})}
      {select('headerShade','خلفية عناوين الجدول',[['#e8e8e8','رمادي'],['#ffffff','أبيض'],['#f0f0f0','رمادي فاتح'],['#d9d9d9','رمادي غامق']])}
      <button type="button" onClick={()=>patch({columnOrder:undefined,columnWidths:undefined,columnLabels:undefined})}>رجّع ترتيب الأعمدة</button>
    </details>
    <details className="invoice-design-section"><summary>الإجمالي والتذييل والـ QR</summary>
      <label className="field"><span>اسم خانة الإجمالي</span><input value={o.totalLabel??'الإجمالي'} onChange={e=>patch({totalLabel:e.target.value})}/></label>
      {toggle('showItemCount','عدد الأصناف')}{toggle('showPieceCount','عدد القطع')}{toggle('showDiscount','إظهار الخصم')}{toggle('showPaid','إظهار المدفوع',false)}
      {toggle('showPhones','تليفونات الشركة')}{toggle('showFooterDate','التاريخ أسفل الصفحة')}
      {select('footerPosition','مكان التذييل',[['bottom','آخر كل ورقة'],['after','بعد البيانات مباشرة']])}
      {select('footerAlign','محاذاة التليفونات',[['center','وسط'],['right','يمين'],['left','شمال']])}
      {range('footerFont','خط التذييل',9,15)}
      {range('qrPixels','حجم QR',42,90)}
      <label style={{display:'flex',gap:8,alignItems:'center'}}><input type="checkbox" style={{width:'auto'}} checked={settings.store?.showOnInvoice!==false} onChange={e=>onChange({...settings,store:{...settings.store,showOnInvoice:e.target.checked}})}/> إظهار المتجر على الفاتورة</label>
    </details>
  </div>;
}

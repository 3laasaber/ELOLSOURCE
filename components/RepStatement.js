import { num, fmtDate } from '@/lib/format';

export default function RepStatement({ account, ar, currency }) {
  if (account.error) return <p role="alert" style={{padding:16}}>{account.error === 'ambiguous'
    ? 'اسم العميل مكرر أو عام. راجع الإدارة قبل التحصيل.'
    : 'تعذّر تأكيد الرصيد. راجع الإنترنت وتخصيص العميل وسجّل الدخول تاني.'}</p>;
  const money = n => num(n, ar) + ' ' + currency;
  const sales = account.invoices.filter(r => r.type !== 'مرتجع');
  const debt = sales.reduce((s,r)=>s+Math.max(0,Math.round(Number(r.remaining||0)*100)),0)/100;
  const oldest = sales.filter(r=>r.remaining>0 && r.date).at(-1);
  return <>
    <div className="acc-top">
      <div><small>المتبقي على العميل</small><b className={debt>0?'red-text':'green-text'}>{money(debt)}</b></div>
      <div><small>أقدم فاتورة مفتوحة</small><b>{oldest ? fmtDate(oldest.date,ar) : '—'}</b></div>
    </div>
    <div className="sheet-list">
      <details>
        <summary>سندات القبض ({account.payments.length})</summary>
        {account.payments.map((p,i)=><p key={i}>سند {p.number} · {fmtDate(p.date,ar)} · {money(p.amount)} {p.debtAfter!=null && ' · الباقي وقتها '+money(p.debtAfter)}</p>)}
      </details>
      <p>آخر تحصيل: {account.payments.length ? money(account.payments[0].amount)+' يوم '+fmtDate(account.payments[0].date,ar) : 'لا يوجد سند قبض'}</p>
      <h4>الفواتير والمرتجعات ({account.invoices.length})</h4>
      {account.invoices.map((r,i)=><details key={i} style={{paddingBlock:10,borderBottom:'1px solid #ccc'}}>
        <summary style={{cursor:'pointer'}}>
          <b>{r.type==='مرتجع'?'مرتجع':'فاتورة'} {r.number}</b> · {fmtDate(r.date,ar)} · {money(r.net)}
          {r.type!=='مرتجع' && <div>
            مدفوع وقت البيع {money(r.paid)} · {r.settledInto ? 'الرصيد اترحّل لفاتورة '+r.settledInto :
              r.remaining>0 ? <strong className="red-text">متبقي {money(r.remaining)}</strong> : 'لا يوجد متبقٍ'}
            {r.remaining>0 && <div>الاستحقاق: {r.dueDate ? fmtDate(r.dueDate,ar) : 'غير محدد'}</div>}
          </div>}
        </summary>
        {r.previous>0 && <p>يشمل رصيد سابق {money(r.previous)}</p>}
        {r.items.map((it,j)=><p key={j}>{it.name} · {it.qty} {it.unit==='pack'?'عبوة':'قطعة'} × {money(it.price)} {it.total!=null && ' • '+money(it.total)}</p>)}
        {!r.items.length && <p>تفاصيل الأصناف غير متاحة</p>}
      </details>)}
      {!account.invoices.length && <p>لا توجد فواتير.</p>}
    </div>
  </>;
}

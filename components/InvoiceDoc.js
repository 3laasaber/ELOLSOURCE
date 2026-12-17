'use client';
// نموذج طباعة "بيان أسعار" — مطابق لفاتورة السقا للأدوات المنزلية الورقية
// الترتيب من اليمين: اسم الشركة ← اسم العميل/نقدي ← جدول البيان ← اللوجو
// الفواتير الطويلة بتتقسم صفحات تلقائياً — وكل التفاصيل بتتخصص من لوحة الأدمن
import { useLayoutEffect, useRef, useState } from 'react';
import { num, fmtDate, fmtDateLong, fmtTime, toArabicDigits } from '@/lib/format';
import { invoiceLayout, visibleColumns } from '@/lib/invoiceLayout';

const LOGO_SIZES = { 'صغير': 56, 'وسط': 84, 'كبير': 112 };
const FONT_SIZES = { 'صغير': 12, 'وسط': 14, 'كبير': 16 };


// All dimensions use CSS pixels at 96dpi. Allow a few mm for printer tolerances.
function paginate(items, rowHeights, overhead, summaryHeight, budget, limit) {
  if (!items.length) return [{ pageItems: [], start: 0 }];
  const pages = [];
  let start = 0;
  while (start < items.length) {
    const remaining = items.length - start;
    const fits = rowHeights.slice(start).reduce((sum, height) => sum + height, 0);
    if (remaining <= limit && overhead + fits + summaryHeight <= budget) {
      pages.push({ pageItems: items.slice(start), start });
      break;
    }
    let end = start;
    let height = overhead;
    while (end < items.length && end - start < limit &&
      (end === start || height + rowHeights[end] <= budget)) {
      height += rowHeights[end++];
    }
    // Never leave a separate totals-only page or loop on an unusually tall row.
    if (end === items.length && remaining > 1) end--;
    pages.push({ pageItems: items.slice(start, end), start });
    start = end;
  }
  return pages;
}

export default function InvoiceDoc({ invoice, settings, qrDataUrl, storeInfo, paper = 'a4' }) {
  const ar = settings.arabicDigits;
  const opt = settings.invoice || {};
  const items = invoice.items || [];
  const itemCount = new Set(items.map((it, i) => String(it.code || '').trim() || String(it.name || '').trim() || String(i))).size;
  const pieceCount = items.reduce((sum, it) => sum + (Number(it.stockQty ?? it.qty) || 0), 0);
  const layout = invoiceLayout(opt);
  const columns = visibleColumns(opt, items);
  const hasNotes = Boolean(String(invoice.notes || '').trim());
  const t = invoice.totals || {};
  const fontPx = layout.tableFont;
  const logoPx = layout.logoPixels;
  const contentWidth = 210 - 2 * layout.marginMm;
  const fullHeight = 297 - 2 * layout.marginMm - 5;
  const halfHeight = Math.min(128, (297 - 2 * layout.marginMm) / 2 - 5);
  const vars = { '--inv-width': contentWidth+'mm', '--inv-height': fullHeight+'mm', '--inv-half': halfHeight+'mm', '--inv-row-pad': layout.rowPadding+'px', '--inv-line': layout.rowLineHeight, '--inv-title': layout.headerFont+'px', '--inv-footer': layout.footerFont+'px', '--inv-border': layout.borderWidth+'px', '--inv-shade': layout.headerShade, '--inv-gap': layout.headerGap+'px', '--inv-logo-order': layout.logoSide==='right'?-1:4, '--inv-footer-align':layout.footerAlign };
  const limit = opt.autoPaginate === false ? Math.max(1, Math.min(60, Number(opt.rowsPerPage) || 40)) : 60;
  // Reserve 4mm of safety inside each physical sheet for printer rounding and the footer.
  const budget = ((paper === 'a5' ? halfHeight : fullHeight) - 4) * 96 / 25.4;
  const probe = useRef(null);
  const [metrics, setMetrics] = useState(null);
  const rowHeights = metrics?.rows?.length === items.length
    ? metrics.rows : items.map(it => Math.ceil(fontPx * 1.2 + 3) * (String(it.name || '').length > 65 ? 2 : 1));
  const pages = paginate(items, rowHeights, metrics?.overhead || 145, metrics?.summary || (storeInfo ? 180 : 95), budget, limit);

  useLayoutEffect(() => {
    const root = probe.current;
    if (!root) return;
    let active = true;
    const measure = () => {
      if (!active) return;
      const height = selector => root.querySelector(selector)?.offsetHeight || 0;
      const rows = Array.from(root.querySelectorAll('.inv-items tbody tr'), row => Math.ceil(row.offsetHeight));
      const header = height('.inv-head');
      if (!header || rows.some(n => n === 0)) return;
      const next = { rows, overhead: Math.ceil(header + height('.inv-items thead') + height('.inv-foot') + 8), summary: Math.ceil(height('.inv-summary')) };
      setMetrics(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
    };
    measure();
    document.fonts?.ready.then(measure);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    return () => { active = false; observer?.disconnect(); };
  }, [invoice, settings, paper, qrDataUrl, storeInfo?.qr, storeInfo?.link]);
  const pg = (n) => (ar ? toArabicDigits(String(n)) : String(n));

  const Header = () => (
    <div className="inv-head">
      <div className="co">
        <div className="name">{settings.companyName}</div>
        <div className="doc">
          {invoice.type === 'مرتجع'
            ? `فاتورة مرتجع${invoice.refNumber ? ` — من فاتورة ${num(invoice.refNumber, ar)}` : ''}`
            : settings.docTitle}
        </div>
        {opt.showTime !== false && <div className="tm">{fmtTime(invoice.date, ar)}</div>}
      </div>
      <div className="mid">
        <div className="inv-box">{invoice.customer?.name || 'عميل نقدي'}</div>
        {opt.showPayment !== false && <div className="inv-box">{invoice.payment || 'نقدي'}</div>}
      </div>
      <div className="meta">
        <table className="inv-meta-table">
          <tbody>
            <tr>
              <td className="k">رقم البيان</td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>{num(invoice.number, ar)}</td>
            </tr>
            <tr>
              <td className="k">تاريخ</td>
              <td style={{ textAlign: 'center' }}>{fmtDate(invoice.date, ar)}</td>
            </tr>
            {opt.showCustomerNo !== false && (
              <tr>
                <td className="k">رقم العميل</td>
                <td style={{ textAlign: 'center' }}>{num(invoice.customer?.number || 1, ar)}</td>
              </tr>
            )}
            {opt.showCustomerPhone === true && invoice.customer?.phone && <tr><td className="k">تليفون العميل</td><td>{invoice.customer.phone}</td></tr>}
            {opt.showCashier === true && invoice.cashier && <tr><td className="k">الكاشير</td><td>{invoice.cashier}</td></tr>}
            {opt.showAddressRow !== false && (
              <tr>
                <td className="k">العنوان</td>
                <td style={{ textAlign: 'center' }}>{invoice.customer?.address || ''}</td>
              </tr>
            )}
            {(opt.customFields || [])
              .filter((f) => f && f.label)
              .map((f, i) => (
                <tr key={`cf${i}`}>
                  <td className="k">{f.label}</td>
                  <td style={{ textAlign: 'center' }}>{f.value || ''}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {opt.showLogo !== false && (
        <div className="logo-print">
          <img src={settings.logoImage || '/logo.jpg'} alt="لوجو" style={{ width: logoPx, height: logoPx }} />
        </div>
      )}
    </div>
  );

  const Footer = ({ pageIndex }) => (
    <footer className="inv-foot">
      <span className="inv-foot-date">{opt.showFooterDate !== false ? fmtDateLong(invoice.date, ar) : ""}</span>
      <span className="inv-foot-phones">{opt.showPhones !== false ? settings.phones || '' : ''}</span>
      <span className="inv-foot-page">{opt.showPageNo !== false ? `صفحة ${pg(pageIndex + 1)} من ${pg(pages.length)}` : ''}</span>
    </footer>
  );

  const renderItems = (pageItems, start) => (
    <table className="inv-items" style={{ fontSize: fontPx }}>
      <colgroup>{columns.map(c=><col key={c.key} style={{width:c.width+'%'}} />)}</colgroup>
      <thead><tr>{columns.map(c=><th key={c.key} style={{fontSize:fontPx}}>{c.label}</th>)}</tr></thead>
      <tbody>{pageItems.map((it,i)=>{
        const cells={index:num(start+i+1,ar),code:ar?toArabicDigits(it.code??''):it.code,name:it.name,qty:num(it.qty,ar),price:num(it.price,ar),total:num(it.total,ar),notes:it.notes||''};
        return <tr key={i}>{columns.map(c=><td key={c.key} className={c.key==='name'?'':'c'} style={c.key==='total'?{fontWeight:700}:undefined}>{cells[c.key]}</td>)}</tr>;
      })}</tbody>
    </table>
  );

  const renderSummary = () => (
    <div className="inv-summary">
                  {(opt.showItemCount !== false || opt.showPieceCount !== false) && <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", padding: "4px 8px", fontSize: 12, fontWeight: 700 }}>
                    {opt.showItemCount !== false && <span>عدد الأصناف: {num(itemCount, ar)}</span>}{opt.showPieceCount !== false && <span>عدد القطع: {num(pieceCount, ar)}</span>}
                  </div>}
                  <div className="inv-totals">
                    {opt.showDiscount !== false && (t.discount || 0) > 0 && <div className="tbox">الخصم: {num(t.discount, ar)}</div>}
                    {(t.prevBalance || 0) > 0 && <div className="tbox">حساب سابق: {num(t.prevBalance, ar)}</div>}
                    <div className="tbox shaded">{opt.totalLabel || "الإجمالي"}: {num(t.net ?? 0, ar)} {settings.currency}</div>
                    {opt.showPaid === true && <div className="tbox">المدفوع: {num(t.paid ?? 0, ar)}</div>}
                    {(t.remaining || 0) > 0 && <div className="tbox">المتبقي: {num(t.remaining, ar)}</div>}
                    {t.electronicRefund > 0 && <div className="tbox">رد إلكتروني ({t.refundMethod}): {num(t.electronicRefund, ar)}</div>}
                    {opt.showQr !== false && qrDataUrl && (
                      <img src={qrDataUrl} alt="QR" width={layout.qrPixels} height={layout.qrPixels}
                        style={{ marginRight: 'auto', border: '1px solid #000' }} />
                    )}
                  </div>
                  {(hasNotes || opt.footerText) && <div className="inv-notes" style={{ minHeight: 0 }}>
                    {hasNotes && <div>ملاحظة: {invoice.notes}</div>}
                    {opt.footerText && (
                      <div style={{ marginTop: 4, fontWeight: 700, textAlign: 'center' }}>{opt.footerText}</div>
                    )}
                  </div>}
                  {storeInfo && (storeInfo.qr || storeInfo.link) && (
                    <div className="inv-store">
                      {storeInfo.qr && <img src={storeInfo.qr} alt="متجر" width={72} height={72} />}
                      <div className="inv-store-txt">
                        <b>🛒 اطلب أونلاين من المتجر</b>
                        {storeInfo.link && <div dir="ltr" className="inv-store-link">{storeInfo.link}</div>}
                      </div>
                    </div>
                  )}
    </div>
  );

  return (
    <>
      <style>{`@media print { @page saqqa-invoice { size: A4 portrait; margin: ${layout.marginMm}mm; } }`}</style>
      <div className="invoice-measure" style={vars} aria-hidden="true" ref={probe}>
        <div className="a4 invoice-compact">
          <div className="inv-outer">
            <Header />
            {renderItems(items, 0)}
            {renderSummary()}
            <Footer pageIndex={0} />
          </div>
        </div>
      </div>
      {pages.map(({ pageItems, start }, pi) => {
        const last = pi === pages.length - 1;
        return (
          <div className={`a4 invoice-compact ${layout.footerPosition === 'after' ? 'inv-footer-after' : ''} ${paper === 'a5' ? 'half' : ''} ${last ? '' : 'a4-break'}`} style={vars} key={pi}>
            <div className="inv-outer" style={{ position: "relative" }}>
              <Header />
              {renderItems(pageItems, start)}

              {last && (
                <>
                  {renderSummary()}
                </>
              )}

              <Footer pageIndex={pi} />
            </div>
          </div>
        );
      })}
    </>
  );
}

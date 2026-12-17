'use client';
// نموذج طباعة "بيان أسعار" — مطابق لفاتورة السقا للأدوات المنزلية الورقية
// الترتيب من اليمين: اسم الشركة ← اسم العميل/نقدي ← جدول البيان ← اللوجو
// الفواتير الطويلة بتتقسم صفحات تلقائياً — وكل التفاصيل بتتخصص من لوحة الأدمن
import { useLayoutEffect, useRef, useState } from 'react';
import { num, fmtDate, fmtDateLong, fmtTime, toArabicDigits } from '@/lib/format';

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

export default function InvoiceDoc({ invoice, settings, qrDataUrl, storeInfo, paper = 'a4', customerCopy = false }) {
  const ar = settings.arabicDigits;
  const opt = settings.invoice || {};
  const items = invoice.items || [];
  const itemCount = new Set(items.map((it, i) => String(it.code || '').trim() || String(it.name || '').trim() || String(i))).size;
  const pieceCount = items.reduce((sum, it) => sum + (Number(it.stockQty ?? it.qty) || 0), 0);
  const showLineNotes = opt.colNotes !== false && items.some(it => String(it.notes || '').trim());
  const hasNotes = Boolean(String(invoice.notes || '').trim());
  const t = invoice.totals || {};
  const fontPx = FONT_SIZES[opt.fontSize] || 14;
  const logoPx = LOGO_SIZES[opt.logoSize] || 84;
  const limit = opt.autoPaginate === false ? Math.max(1, Math.min(60, Number(opt.rowsPerPage) || 40)) : 60;
  // Reserve 4mm of safety inside each physical sheet for printer rounding and the footer.
  const budget = (paper === 'a5' ? 124 : 272) * 96 / 25.4;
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
      const height = selector => root.querySelector(selector)?.getBoundingClientRect().height || 0;
      const rows = Array.from(root.querySelectorAll('.inv-items tbody tr'), row => Math.ceil(row.getBoundingClientRect().height));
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
        <div className="inv-box">{invoice.payment || 'نقدي'}</div>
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
      <span className="inv-foot-date">{fmtDateLong(invoice.date, ar)}</span>
      <span className="inv-foot-phones">{settings.phones || ''}</span>
      <span className="inv-foot-page">{opt.showPageNo !== false ? `صفحة ${pg(pageIndex + 1)} من ${pg(pages.length)}` : ''}</span>
    </footer>
  );

  const renderItems = (pageItems, start) => (
              <table className="inv-items" style={{ fontSize: fontPx }}>
                <thead>
                  <tr>
                    <th style={{ width: '5%', fontSize: fontPx }}>م</th>
                    {opt.colCode !== false && <th style={{ width: '11%', fontSize: fontPx }}>رقم الصنف</th>}
                    <th style={{ fontSize: fontPx }}>اسم الصنف</th>
                    <th style={{ width: '8%', fontSize: fontPx }}>الكمية</th>
                    <th style={{ width: '11%', fontSize: fontPx }}>السعر</th>
                    <th style={{ width: '12%', fontSize: fontPx }}>الإجمالي</th>
                    {showLineNotes && <th style={{ width: '11%', fontSize: fontPx }}>ملاحظات</th>}
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((it, i) => (
                    <tr key={i}>
                      <td className="c">{num(start + i + 1, ar)}</td>
                      {opt.colCode !== false && <td className="c">{ar ? toArabicDigits(it.code) : it.code}</td>}
                      <td>{it.name}</td>
                      <td className="c">{num(it.qty, ar)}</td>
                      <td className="c">{num(it.price, ar)}</td>
                      <td className="c" style={{ fontWeight: 700 }}>{num(it.total, ar)}</td>
                      {showLineNotes && <td className="c">{it.notes || ''}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
  );

  const renderSummary = () => (
    <div className="inv-summary">
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", padding: "4px 8px", fontSize: 12, fontWeight: 700 }}>
                    <span>عدد الأصناف: {num(itemCount, ar)}</span><span>عدد القطع: {num(pieceCount, ar)}</span>
                  </div>
                  <div className="inv-totals">
                    {(t.discount || 0) > 0 && <div className="tbox">الخصم: {num(t.discount, ar)}</div>}
                    {(t.prevBalance || 0) > 0 && <div className="tbox">حساب سابق: {num(t.prevBalance, ar)}</div>}
                    <div className="tbox shaded">الإجمالي: {num(t.net ?? 0, ar)} {settings.currency}</div>
                    {(t.remaining || 0) > 0 && <div className="tbox">المتبقي: {num(t.remaining, ar)}</div>}
                    {opt.showQr !== false && qrDataUrl && (
                      <img src={qrDataUrl} alt="QR" width={58} height={58}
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
      <div className="invoice-measure" aria-hidden="true" ref={probe}>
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
          <div className={`a4 invoice-compact ${paper === 'a5' ? 'half' : ''} ${last ? '' : 'a4-break'}`} key={pi}>
            <div className="inv-outer" style={{ position: "relative" }}>
              {customerCopy && <div aria-label="نسخة العميل" style={{ position: "absolute", top: "48%", left: "50%", transform: "translate(-50%, -50%) rotate(-25deg)", fontSize: paper === "a5" ? 38 : 52, fontWeight: 700, opacity: 0.15, color: "#000", pointerEvents: "none", whiteSpace: "nowrap", zIndex: 1 }}>نسخة العميل</div>}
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

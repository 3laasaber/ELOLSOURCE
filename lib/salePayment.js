// Credit is an explicit payment choice, never an implicit cash shortfall.
const money = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export function paymentAmounts(net, payment, input) {
  const total = Math.max(0, money(net));
  const raw = input === '' || input == null ? (payment === 'آجل' ? 0 : total) : Number(input);
  const valid = Number.isFinite(raw) && raw >= 0;
  const tendered = valid ? money(raw) : 0;
  const paid = Math.min(total, tendered);
  const difference = money(total - paid);
  return { valid, tendered, paid, remaining: payment === 'آجل' ? difference : 0, shortage: payment !== 'آجل' ? difference : 0, change: money(Math.max(0, tendered - total)) };
}
export function isNamedCustomer(name) {
  const s = String(name || '').trim().replace(/\s+/g, ' ');
  return Boolean(s && s !== 'عميل نقدي' && s !== 'نقدي');
}
export function assertInvoicePayment(invoice) {
  if (invoice.type === 'مرتجع') return;
  const t = invoice.totals || {};
  const net = Number(t.net), paid = Number(t.paid), remaining = Number(t.remaining);
  if (![net, paid, remaining].every(Number.isFinite) || net < 0 || paid < 0 || remaining < 0 || money(paid + remaining) !== money(net)) {
    throw new Error('راجع الإجمالي والمدفوع والمتبقي قبل حفظ الفاتورة');
  }
  if (invoice.payment !== 'آجل' && remaining > 0) throw new Error('لا يمكن تسجيل مديونية إلا باختيار الدفع الآجل صراحة');
  if (invoice.payment === 'آجل' && remaining > 0 && !isNamedCustomer(invoice.customer?.name)) throw new Error('اختر عميلًا بالاسم قبل تسجيل البيع الآجل');
}

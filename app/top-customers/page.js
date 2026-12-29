'use client';
// تحليل العملاء: مين بيجيب فلوس وربح، ومين زاد ومين قل عن الفترة اللي قبلها
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { listInvoices, listProducts, listCustomers, getSettings } from '@/lib/db';
import { customerStats } from '@/lib/customerStats';
import { num, fmtDate } from '@/lib/format';
import { exportExcel } from '@/lib/excel';
import { waMeLink } from '@/lib/wa';

const SORTS = [['sales', 'الأكتر شراء'], ['profit', 'الأكتر ربح'], ['up', 'اللي بيزيد'], ['down', 'اللي بيقل'], ['debt', 'الأكتر آجل']];

export default function TopCustomersPage() {
  const [data, setData] = useState(null);
  const [days, setDays] = useState(90);
  const [sort, setSort] = useState('sales');
  const [q, setQ] = useState('');
  useEffect(() => { setData({ settings: getSettings(), invoices: listInvoices(), products: listProducts(), customers: listCustomers() }); }, []);
  const stats = useMemo(() => (data ? customerStats({ ...data, days }) : null), [data, days]);
  const rows = useMemo(() => {
    if (!stats) return [];
    const list = stats.rows.filter((r) => !q || r.name.includes(q));
    if (sort === 'up') return list.filter((r) => r.diff > 0).sort((a, b) => b.diff - a.diff);
    if (sort === 'down') return list.filter((r) => r.diff < 0).sort((a, b) => a.diff - b.diff);
    if (sort === 'debt') return list.filter((r) => r.debt > 0).sort((a, b) => b.debt - a.debt);
    return list.filter((r) => r.count > 0).sort((a, b) => b[sort] - a[sort]);
  }, [stats, sort, q]);

  if (!stats) return null;
  const ar = data.settings.arabicDigits;
  const cur = data.settings.currency;
  const top = stats.rows.filter((r) => r.count > 0).sort((a, b) => b.sales - a.sales);
  const topShare = stats.named > 0 ? Math.round((top.slice(0, 5).reduce((s, r) => s + r.sales, 0) / stats.named) * 100) : 0;

  return (
    <div>
      <div className="grid cols-4" style={{ marginBottom: 12 }}>
        <div className="stat green"><div className="label">👥 عملاء اشتروا</div><div className="value">{num(top.length, ar)}</div><div className="sub">آخر {num(days, ar)} يوم</div></div>
        <div className="stat"><div className="label">💰 مبيعاتهم</div><div className="value">{num(Math.round(stats.named), ar)}</div><div className="sub">{cur} — غير المسجلين {num(Math.round(stats.cash), ar)}</div></div>
        <div className="stat orange"><div className="label">🏅 أكبر ٥ عملاء</div><div className="value">{num(topShare, ar)}٪</div><div className="sub">من مبيعات العملاء المسجلين</div></div>
        <div className="stat red"><div className="label">📉 قللوا الشراء</div><div className="value">{num(stats.rows.filter((r) => r.diff < 0).length, ar)}</div><div className="sub">عن الفترة اللي قبلها</div></div>
      </div>
      <div className="card">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          <select style={{ width: 'auto' }} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[30, 90, 180, 365].map((d) => <option key={d} value={d}>آخر {num(d, ar)} يوم</option>)}
          </select>
          {SORTS.map(([k, l]) => <button key={k} className={`btn-sm ${sort === k ? 'btn-primary' : ''}`} onClick={() => setSort(k)}>{l}</button>)}
          <input style={{ maxWidth: 220 }} placeholder="🔍 اسم العميل" value={q} onChange={(e) => setQ(e.target.value)} />
          {rows.length > 0 && <button style={{ marginRight: 'auto' }} onClick={() => exportExcel([['العميل', 'المبيعات', 'الفواتير', 'متوسط الفاتورة', 'الربح', 'الفترة السابقة', 'الفرق', 'آجل', 'آخر شراء'],
            ...rows.map((r) => [r.name, r.sales, r.count, r.avg, r.profit, r.prev, r.diff, r.debt, r.last ? fmtDate(r.last) : ''])], 'تحليل-العملاء')}>📊 Excel</button>}
        </div>
        <table className="tbl">
          <thead><tr><th>#</th><th>العميل</th><th>المبيعات</th><th>الفواتير</th><th>متوسط الفاتورة</th><th>الربح</th><th>عن الفترة اللي قبلها</th><th>آجل</th><th>آخر شراء</th><th></th></tr></thead>
          <tbody>
            {rows.slice(0, 200).map((r, i) => (
              <tr key={r.name}>
                <td>{num(i + 1, ar)}</td><td><b>{r.name}</b></td><td>{num(r.sales, ar)}</td><td>{num(r.count, ar)}</td><td>{num(r.avg, ar)}</td>
                <td>{r.known ? <span className={r.profit < 0 ? 'red-text' : 'green-text'}>{num(r.profit, ar)}{r.partial ? ' *' : ''}</span> : <span className="muted">—</span>}</td>
                <td>{r.prev > 0 ? <span className={`badge ${r.diff < 0 ? 'red' : 'green'}`}>{r.diff < 0 ? '▼' : '▲'} {num(Math.abs(Math.round((r.diff / r.prev) * 100)), ar)}٪</span> : r.sales > 0 ? <span className="badge blue">مكنش بيشتري</span> : '—'}</td>
                <td>{r.debt > 0 ? <span className="red-text">{num(r.debt, ar)}</span> : '—'}</td>
                <td>{r.last ? fmtDate(r.last, ar) : '—'}</td>
                <td><div style={{ display: 'flex', gap: 6 }}>
                  <Link className="btn btn-sm" href={`/statement?name=${encodeURIComponent(r.name)}`}>📄 كشف</Link>
                  {r.phone && r.diff < 0 && <a className="btn btn-sm btn-green" target="_blank" rel="noreferrer" href={waMeLink(r.phone, `أهلاً ${r.name} 🌹\nوحشتنا! تحب نجهزلك طلبية؟\n${data.settings.companyName}`)}>💬 كلّمه</a>}
                </div></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={10} className="muted">مفيش بيانات في الفترة دي</td></tr>}
          </tbody>
        </table>
        {rows.some((r) => r.partial) && <p className="muted" style={{ fontSize: 12 }}>* فيه أصناف من غير سعر شراء، فالربح الحقيقي أقل من المكتوب.</p>}
      </div>
    </div>
  );
}

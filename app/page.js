'use client';
import { goodsRevenue, allocatedRevenue, itemCost, merchandiseProfit } from '@/lib/accounting';
// الرئيسية: مربعات كبيرة لكل شاشات البرنامج (زي البرامج المكتبية) + أرقام اليوم فوق
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  listInvoices, listProducts, listCustomers, listPayments, listExpenses, getSettings, getRole,
  treasuryLedger, openReviewCount,
} from '@/lib/db';
import { num } from '@/lib/format';
import { menuFor, orderedGroups } from '@/lib/nav';
import { dueSummary } from '@/lib/cheques';
import { dueTasks } from '@/lib/tasks';

export default function Home() {
  const [data, setData] = useState(null);

  useEffect(() => {
    const s = getSettings();
    const role = getRole() || 'cashier';
    const invoices = listInvoices();
    const products = listProducts();
    const payments = listPayments();
    const today = new Date().toDateString();

    const todayInv = invoices.filter((i) => new Date(i.date).toDateString() === today);
    const todaySales = todayInv.reduce((sum, i) => sum + (i.type === 'مرتجع' ? -1 : 1) * goodsRevenue(i), 0);
    const todayCash = todayInv.reduce((sum, i) => sum + (i.totals?.paid || 0), 0);
    // محصّل النهارده = سندات القبض النهارده (تحصيل آجل قديم)
    const collectedToday = payments
      .filter((p) => new Date(p.date).toDateString() === today)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const debt = invoices.reduce((sum, i) => sum + Math.max(0, i.totals?.remaining || 0), 0);
    // فلوس مع المندوبين = فواتير طلعت مع مندوب ولسه متبقّي عليها
    const repMoney = invoices
      .filter((i) => i.rep && (i.totals?.remaining || 0) > 0)
      .reduce((sum, i) => sum + (i.totals.remaining || 0), 0);

    const lowStock = products.filter((p) => (Number(p.stock) || 0) <= (Number(s.lowStock) || 5));

    // ربح النهارده (تقريبي حسب سعر الشراء)
    const costByCode = Object.fromEntries(products.map((p) => [String(p.code), Number(p.cost) || 0]));
    let todayProfit = 0;
    // الأكتر مبيعاً النهارده (بالكمية)
    const byItem = {};
    for (const inv of todayInv) {
      const sign = inv.type === 'مرتجع' ? -1 : 1;
      todayProfit += sign * merchandiseProfit(inv, costByCode);
      for (const it of inv.items || []) {
        if (sign < 0) continue;
        const k = it.name || it.code;
        byItem[k] = byItem[k] || { name: it.name, qty: 0, total: 0 };
        byItem[k].qty += Number(it.qty) || 0;
        byItem[k].total += Number(it.total) || 0;
      }
    }
    const topItems = Object.values(byItem).sort((a, b) => b.qty - a.qty).slice(0, 6);
    const todayExpenses = listExpenses()
      .filter((x) => new Date(x.date).toDateString() === today)
      .reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
    const newDebtToday = todayInv.reduce((sum, i) => sum + (i.type === 'مرتجع' ? 0 : Math.max(0, i.totals?.remaining || 0)), 0);

    const led = treasuryLedger();
    // من غير إقفال يومية الرقم محسوب من صفر — مش فلوس الدرج الحقيقية، فمانعرضوش
    const drawer = led.lastClose ? led.closing : null;
    // حاجات محتاجة متابعة — من البيانات اللي اتقرت فوق، من غير أي طلب للسيرفر
    const due = dueSummary();
    const oldDebt = Date.now() - 30 * 86400000;
    const lateCustomers = new Set(invoices.filter((i) => i.type !== 'مرتجع' && (i.totals?.remaining || 0) > 0 && new Date(i.date).getTime() < oldDebt).map((i) => i.customer?.name)).size;
    const noPrice = products.filter((p) => !(Number(p.price) > 0)).length;
    setData({ tasks: dueTasks(), due, lateCustomers, noPrice, role, drawer, reviews: openReviewCount(), s, invoices, todayInv, todaySales, todayCash, collectedToday, debt, repMoney, lowStock, topItems, todayProfit, todayExpenses, newDebtToday, customers: listCustomers().length });
  }, []);

  if (!data) return null;
  const { tasks, due, lateCustomers, noPrice, role, drawer, reviews, s, invoices, todayInv, todaySales, todayCash, collectedToday, debt, repMoney, lowStock, topItems, todayProfit, todayExpenses, newDebtToday } = data;
  const ar = s.arabicDigits;
  const money = (v) => `${num(v, ar)} ${s.currency}`;

  // ملخص اليوم لصاحب المحل — نص جاهز للواتساب
  function dailySummaryText() {
    const d = new Date().toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const cur = s.currency;
    const lines = [
      `📊 ملخص يوم ${d}`,
      `— ${s.companyName || 'المحل'} —`,
      ``,
      `🧾 المبيعات: ${num(todaySales)} ${cur} (${num(todayInv.length)} فاتورة)`,
      `💵 نقدي محصّل: ${num(todayCash)} ${cur}`,
      `💰 تحصيل آجل (سندات): ${num(collectedToday)} ${cur}`,
      `📈 الربح التقريبي: ${num(Math.round(todayProfit))} ${cur}`,
      `💸 المصروفات: ${num(todayExpenses)} ${cur}`,
      `📕 آجل جديد النهارده: ${num(newDebtToday)} ${cur}`,
      `📉 أصناف قاربت تخلص: ${num(lowStock.length)}`,
    ];
    if (topItems.length) lines.push(``, `🏆 الأكتر مبيعاً: ${topItems.slice(0, 3).map((t) => t.name).join('، ')}`);
    return lines.join('\n');
  }

  const showMoney = role === 'admin' || role === 'accountant';
  const items = menuFor(role, s);
  const show = (k) => !s.ui.homeHide.includes(k);
  const favs = show('fav') ? s.ui.fav.map((h) => items.find((n) => n.href === h)).filter(Boolean) : [];
  // من غير عناوين أقسام: كل المربعات ورا بعض
  const sections = [
    ...(favs.length ? [['⭐ المفضلة', favs]] : []),
    ...(show('groups') ? orderedGroups(s.ui).map((g) => [g, items.filter((n) => n.group === g)])
      : [['', orderedGroups(s.ui).flatMap((g) => items.filter((n) => n.group === g))]]),
  ];
  const badgeOf = (href) =>
    href === '/lowstock' ? lowStock.length : href === '/review' ? reviews : href === '/cheques' ? due.soon : href === '/complete' ? noPrice : href === '/tasks' ? tasks : 0;
  const todo = [
    tasks > 0 && ['/tasks', `📌 ${num(tasks, ar)} ميعاد مستني`],
    due.late > 0 && ['/cheques', `⏰ ${num(due.late, ar)} شيك/قسط عدّى ميعاده`],
    due.inSoon > 0 && ['/cheques', `⬇️ جاي خلال أسبوع ${money(due.inSoon)}`],
    due.outSoon > 0 && ['/cheques', `⬆️ لازم تدفع خلال أسبوع ${money(due.outSoon)}`],
    lateCustomers > 0 && ['/debts', `📕 ${num(lateCustomers, ar)} عميل عليه آجل من أكتر من شهر`],
    noPrice > 0 && role === 'admin' && ['/complete', `🏷️ ${num(noPrice, ar)} صنف من غير سعر`],
  ].filter(Boolean);

  return (
    <div className="home">
      {showMoney && (
        <div className="home-stats">
          {show('sales') && <div className="hs"><span>مبيعات النهارده</span><b>{money(todaySales)}</b><small>{num(todayInv.length, ar)} فاتورة</small></div>}
          {role === 'admin' && show('profit') && <div className="hs"><span>ربح النهارده</span><b className="green-text">{money(Math.round(todayProfit))}</b><small>مصروفات {money(todayExpenses)}</small></div>}
          {show('drawer') && (drawer !== null ? (
            <Link href="/treasury" className="hs"><span>في الدرج</span><b>{money(drawer)}</b><small>محصّل النهارده {money(collectedToday)}</small></Link>
          ) : (
            <Link href="/dayclose" className="hs"><span>في الدرج</span><b style={{ fontSize: 14 }}>اعمل إقفال يومية</b><small>عشان البرنامج يعرف فلوس الدرج</small></Link>
          ))}
          {show('debt') && <div className="hs"><span>آجل على العملاء</span><b className="red-text">{money(debt)}</b><small>مع المندوبين {money(repMoney)}</small></div>}
          {show('wa') && <a className="hs hs-wa" target="_blank" rel="noreferrer"
             href={`https://wa.me/?text=${encodeURIComponent(dailySummaryText())}`}>
            <span>📤</span><b>ملخص اليوم</b><small>واتساب</small>
          </a>}
        </div>
      )}

      {showMoney && show('todo') && todo.length > 0 && (
        <div className="todo-row">
          <b>محتاج متابعة</b>
          {todo.map(([href, text]) => <Link key={text} href={href}>{text}</Link>)}
        </div>
      )}

      {sections.map(([g, list]) => {
        if (!list.length) return null;
        return (
          <section key={g} className="tile-group">
            {g && <h4>{g}</h4>}
            <div className="tiles">
              {list.map((n) => (
                <Link key={n.href} href={n.href} className="tile" title={n.title}>
                  <span className="tile-ico">{n.icon}</span>
                  <span className="tile-lbl">{n.label}</span>
                  {badgeOf(n.href) > 0 && <span className="tile-badge">{num(badgeOf(n.href), ar)}</span>}
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

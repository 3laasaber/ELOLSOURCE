'use client';
// تطبيق المندوب: طلبات وتحصيل وحسابات عملاء من الموبايل — شغّال من غير نت، وكل مندوب بيشوف شغله بس
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSettings, fetchSettingsCloud, cloudConfigFromHash, listPublicProducts, listPublicCustomers,
  syncPublicProducts, syncPublicCustomers, queueRepOrder, dropRepOrder, flushRepOrders,
  listPendingRepOrders, pricesSyncedAt,
} from '@/lib/db';
import { num, fmtDate, fmtTime, uid } from '@/lib/format';
import { saleUnitPrice, offerNote, activeOffer, localDay } from '@/lib/salePricing';
import { searchProducts, normAr } from '@/lib/search';
import { repAuth, repLogin } from '@/lib/auth';
import {
  cachedHome, loadHome, addSent, markCancelled, loadOrder, cancelOrder, freshOrders, markSeen, loadCart, saveCart,
  newCustomers, addNewCustomer, repSignOut, cachedAccount, loadAccount, savedShop, saveShop, orderText, receiptText, accountText, CANCELLED,
} from '@/lib/rep';
import { waMeLink } from '@/lib/wa';
import { confirmBox } from '@/lib/ui';
import { useLazyImages } from '@/lib/useLazyImages';
import BarcodeScanner from '@/components/BarcodeScanner';
import ImageZoom from '@/components/ImageZoom';
import { Icon, Sheet, Stepper, OrderRow, statusOf } from './parts';

const TABS = [['home', 'الرئيسية'], ['items', 'الأصناف'], ['cart', 'الطلب'], ['people', 'العملاء'], ['list', 'شغلي']];
const METHODS = ['نقدي', 'محفظة إلكترونية', 'تحويل بنكي'];
const THEMES = { auto: 'زي الموبايل', light: 'نهاري', dark: 'ليلي' };
const GENERIC = 'أدوات منزلية';
const MIN = 60000;
const isPay = (o) => o.kind === 'تحصيل';
const wa = (phone, text) => window.open(waMeLink(phone, text) || `https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');

export default function RepApp() {
  const [me, setMe] = useState(undefined); // undefined = لسه بنشوف، null = محتاج يدخل
  const [settings, setSettings] = useState(null);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [home, setHome] = useState(null);
  const [queue, setQueue] = useState([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncedAt, setSyncedAt] = useState(null);
  const [expired, setExpired] = useState(false); // الكود اتغير — لازم يدخل تاني قبل ما حاجة تتبعت
  const [view, setView] = useState({ tab: 'home', sheet: null });
  const [cart, setCart] = useState({ items: {}, cust: null, notes: '' });
  const [fav, setFav] = useState([]);
  const [fresh, setFresh] = useState([]);
  const [toast, setToast] = useState('');
  const [theme, setTheme] = useState('auto');
  const viewRef = useRef(view);
  viewRef.current = view;
  const last = useRef({ home: 0, goods: 0 });
  const toastT = useRef(null);

  const say = useCallback((t) => { setToast(t); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(''), 3200); }, []);

  // ---------- التنقّل: زرار الرجوع بتاع الموبايل بيقفل الشاشة المفتوحة بدل ما يقفل التطبيق ----------
  const go = useCallback((next) => {
    const cur = viewRef.current;
    const v = { tab: cur.tab, sheet: null, ...next };
    const replace = !!cur.sheet || (!v.sheet && cur.tab !== 'home');
    window.history[replace ? 'replaceState' : 'pushState']({ rep: { ...v, item: undefined } }, '');
    viewRef.current = v;
    setView(v);
    if (!v.sheet && v.tab !== cur.tab) window.scrollTo(0, 0);
  }, []);
  const close = useCallback(() => { if (viewRef.current.sheet) window.history.back(); }, []);
  useEffect(() => {
    const pop = (e) => {
      const v = e.state?.rep;
      setView({ tab: v?.tab || 'home', sheet: null }); // الرجوع بيقفل الشيت، مابيفتحش واحد قديم
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);

  // ---------- البيانات ----------
  const pullHome = useCallback(async () => {
    last.current.home = Date.now();
    const r = await loadHome();
    if (r.auth) { setExpired(true); return; }
    if (r.home) {
      setExpired(false);
      setHome(r.home);
      setFresh(freshOrders(r.home));
    }
  }, []);
  const pullGoods = useCallback(async () => {
    last.current.goods = Date.now();
    const [st, list, cl] = await Promise.all([fetchSettingsCloud(), syncPublicProducts(), syncPublicCustomers()]);
    if (st) { saveShop(st); setSettings((prev) => ({ ...prev, ...st })); }
    if (list?.length) setProducts(list);
    if (cl?.length) setCustomers(cl);
    setSyncedAt(pricesSyncedAt());
  }, []);
  const flush = useCallback(async () => {
    if (!listPendingRepOrders().length) return 0;
    const n = await flushRepOrders((o) => setHome((h) => addSent(h || cachedHome(), o)));
    setQueue(listPendingRepOrders());
    return n;
  }, []);
  const refresh = useCallback(async (all) => {
    if (navigator.onLine === false) return;
    setBusy(true);
    try {
      const n = await flush();
      if (n) say(`اتبعت ${n} كانوا مستنيين النت`);
      await Promise.all([
        all || Date.now() - last.current.home > 3 * MIN ? pullHome() : null,
        all || Date.now() - last.current.goods > 20 * MIN ? pullGoods() : null,
      ]);
    } finally { setBusy(false); }
  }, [flush, pullHome, pullGoods, say]);

  const enter = useCallback((who) => {
    setMe(who);
    setHome(cachedHome());
    setCustomers(listPublicCustomers());
    setCart(loadCart(who.name));
    setQueue(listPendingRepOrders());
    setExpired(!repAuth()?.token);
    last.current = { home: 0, goods: 0 };
    refresh(true);
    navigator.storage?.persist?.().catch?.(() => {}); // الموبايل مايمسحش شغله لو المساحة قلّت
  }, [refresh]);

  useEffect(() => {
    cloudConfigFromHash();
    setSettings({ ...getSettings(), ...savedShop() });
    setProducts(listPublicProducts());
    setSyncedAt(pricesSyncedAt());
    setOnline(navigator.onLine !== false);
    try { setFav(JSON.parse(localStorage.getItem('saqqa_rep_fav') || '[]')); } catch {}
    setTheme(localStorage.getItem('saqqa_rep_theme') || 'auto');
    const a = repAuth();
    if (a?.role === 'rep' && a.name) enter(a); else setMe(null);
  }, [enter]);

  useEffect(() => {
    const net = () => { const on = navigator.onLine !== false; setOnline(on); if (on && repAuth()?.name) refresh(); };
    const show = () => { if (document.visibilityState === 'visible' && repAuth()?.name) refresh(); };
    window.addEventListener('online', net);
    window.addEventListener('offline', net);
    document.addEventListener('visibilitychange', show);
    return () => { window.removeEventListener('online', net); window.removeEventListener('offline', net); document.removeEventListener('visibilitychange', show); };
  }, [refresh]);

  // النت ضعيف (الموبايل فاكر إنه متصل والإرسال بيفشل): نحاول كل شوية طول ما فيه حاجة مستنية
  useEffect(() => {
    if (!me || !queue.length || !online) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') flush(); }, 45000);
    return () => clearInterval(t);
  }, [me, queue.length, online, flush]);

  // الملفات تتخزن على الموبايل عشان يفتح من غير نت
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const t = setTimeout(() => {
      navigator.serviceWorker.ready.then((reg) => {
        const urls = [...[...document.querySelectorAll('script[src]')].map((e) => e.src), ...[...document.querySelectorAll('link[rel="stylesheet"]')].map((e) => e.href)];
        reg.active?.postMessage({ type: 'warm', urls: [...new Set(urls.filter((u) => u.startsWith(location.origin)))] });
      }).catch(() => {});
      if (navigator.onLine !== false) import('html5-qrcode').catch(() => {}); // قارئ الباركود يبقى جاهز من غير نت
    }, 2500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => { if (me) saveCart(cart, me.name); }, [cart, me]);

  // ---------- حسابات ----------
  const ar = !!settings?.arabicDigits;
  const n = useCallback((v) => num(v, ar), [ar]);
  const money = (v) => <>{n(v)} <i>{settings?.currency}</i></>;
  const when = useCallback((iso) => (localDay(new Date(iso)) === localDay() ? fmtTime(iso, ar) : fmtDate(iso, ar)), [ar]);

  const byCode = useMemo(() => new Map(products.map((p) => [String(p.code), p])), [products]);
  const allCustomers = useMemo(() => {
    const debts = new Map((home?.customers || []).map((c) => [c.name, c]));
    const seen = new Set();
    const out = [];
    for (const c of [...customers, ...newCustomers(), ...(home?.customers || []).map((c) => ({ id: 'my:' + c.name, name: c.name }))]) {
      if (!c.name || seen.has(c.name)) continue;
      seen.add(c.name);
      const d = debts.get(c.name);
      out.push({ ...c, mine: !!d, debt: d?.debt || 0, last: d?.last || null, k: normAr(c.name) });
    }
    return out;
    // view: عميل جديد بيتضاف وهو بيقفل الشيت
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, home, view]);

  const priceOf = (p, qty = 1, c = cart.cust) => saleUnitPrice(p, c?.priceType === 'تاجر جملة' ? 'wholesale' : 'retail', '', qty);
  const lines = Object.entries(cart.items).filter(([, q]) => q > 0).map(([code, qty]) => {
    const p = byCode.get(code);
    return p && { p, qty, price: priceOf(p, qty), total: Math.round(qty * priceOf(p, qty) * 100) / 100 };
  }).filter(Boolean);
  const cartTotal = Math.round(lines.reduce((s, r) => s + r.total, 0) * 100) / 100;
  const setQty = (code, q) => setCart((c) => {
    const items = { ...c.items };
    if (q > 0) items[String(code)] = q; else delete items[String(code)];
    return { ...c, items };
  });
  const toggleFav = (code) => setFav((f) => {
    const next = f.includes(String(code)) ? f.filter((x) => x !== String(code)) : [...f, String(code)];
    try { localStorage.setItem('saqqa_rep_fav', JSON.stringify(next)); } catch {}
    return next;
  });

  const waiting = queue.filter((o) => !o.rep || o.rep === me?.name);
  const queued = waiting.map((o) => ({ id: o.id, kind: o.kind, queued: true, name: o.trader?.name, phone: o.trader?.phone, total: o.total, count: o.items?.length || 0, createdAt: o.queuedAt, method: o.method, notes: o.notes, full: o }));
  const work = [...queued, ...(home?.orders || [])];
  const today = work.filter((o) => o.status !== CANCELLED && o.createdAt && localDay(new Date(o.createdAt)) === localDay());
  const sum = (l) => l.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const heldNow = (home?.held.sum || 0) + sum(queued.filter((o) => isPay(o) && (o.method || 'نقدي') === 'نقدي'));

  // ---------- إرسال ----------
  // بيتحفظ على الموبايل الأول (فوراً، بنت أو من غير)، والإرسال ورا الكواليس
  function keep(order) {
    queueRepOrder({ ...order, id: uid(), source: 'مندوب', rep: me.name });
    const all = listPendingRepOrders();
    const row = all[all.length - 1];
    setQueue(all);
    go({ sheet: 'done', order: row });
    flush();
  }
  function sendOrder() {
    if (!lines.length) return;
    if (!cart.cust) { go({ sheet: 'pick' }); return; }
    const c = cart.cust;
    keep({
      notes: cart.notes.trim(), total: cartTotal,
      trader: { name: c.name, phone: c.phone || '', ...(c.isNew ? { isNew: true } : {}) },
      items: lines.map((r) => ({ code: r.p.code, name: r.p.name, qty: r.qty, price: r.price, total: r.total })),
    });
    setCart({ items: {}, cust: null, notes: '' });
  }
  const sendPay = ({ customer, amount, method, notes }) => keep({
    kind: 'تحصيل', method, notes, total: amount, items: [], trader: { name: customer.name, phone: customer.phone || '' },
  });
  async function repeat(o) {
    const full = o.full || (await loadOrder(o.id));
    if (!full) { say('محتاج نت عشان أجيب أصناف الطلب'); return; }
    const items = {};
    let gone = 0;
    for (const it of full.items || []) { if (byCode.has(String(it.code))) items[String(it.code)] = Number(it.qty) || 1; else gone++; }
    setCart({ items, notes: '', cust: allCustomers.find((c) => c.name === full.trader?.name) || { name: full.trader?.name, phone: full.trader?.phone || '', priceType: 'نقدي' } });
    go({ tab: 'cart' });
    say(gone ? `${n(gone)} صنف مابقاش موجود — الباقي اتحط بسعر النهارده` : 'الطلب اتكرر بأسعار النهارده — راجعه وابعته');
  }
  async function cancel(o) {
    if (!(await confirmBox({ title: isPay(o) ? 'إلغاء التحصيل' : 'إلغاء الطلب', message: `تلغي ${isPay(o) ? 'تحصيل' : 'طلب'} ${o.name} بمبلغ ${n(o.total)}؟`, confirmText: 'الغيه', cancelText: 'سيبه', danger: true }))) return;
    // لسه على الموبايل ماخرجش: بيتشال من هنا على طول
    if (o.queued && listPendingRepOrders().some((x) => x.id === o.id)) { dropRepOrder(o.id); setQueue(listPendingRepOrders()); close(); say('اتلغى'); return; }
    const r = await cancelOrder(o.id);
    if (r === 'ok') { setHome((h) => markCancelled(h, o)); close(); say('اتلغى'); return; }
    say(r === 'offline' ? 'محتاج نت عشان يتلغي' : 'الكاشير خلّصه خلاص — كلّمه');
    if (r === 'late') pullHome();
  }

  const openPay = (customer) => go(customer ? { sheet: 'pay', customer } : { sheet: 'pick', next: 'pay' });
  const openCustomer = (c) => go({ sheet: 'customer', customer: c });
  const startOrder = (c) => { setCart((x) => ({ ...x, cust: c })); go({ tab: 'items' }); };
  function pickTheme(t) { setTheme(t); localStorage.setItem('saqqa_rep_theme', t); }

  async function signOut() {
    const msg = waiting.length ? `فيه ${n(waiting.length)} لسه ماتبعتش — هيفضلوا محفوظين ويتبعتوا لما تدخل بكودك تاني.` : 'هتحتاج الكود عشان تدخل تاني.';
    if (!(await confirmBox({ title: 'خروج', message: msg, confirmText: 'اخرج', cancelText: 'لأ' }))) return;
    repSignOut();
    setMe(null); setHome(null); setCustomers([]); setCart({ items: {}, cust: null, notes: '' });
    go({ tab: 'home' });
  }

  if (me === undefined || !settings) return <div className="rp" data-look={theme}><p className="r-wait">ثانية واحدة...</p></div>;
  if (me === null) {
    return (
      <Login theme={theme} settings={settings} onIn={(r) => {
        if (r.role === 'rep' && r.name) { enter({ name: r.name, role: r.role }); return; }
        sessionStorage.setItem('saqqa_inquiry', '1');
        window.location.replace('/inquiry');
      }} />
    );
  }

  const { tab, sheet } = view;
  const doneOk = sheet === 'done' && !queue.some((o) => o.id === view.order.id);
  const alerts = fresh.length;
  return (
    <div className="rp" data-look={theme}>
      <header className="r-top">
        <div className="r-grow">
          <h1>{tab === 'home' ? `أهلاً ${me.name}` : TABS.find((t) => t[0] === tab)[1]}</h1>
          <small className={online ? '' : 'off'}>
            <span className="r-led" />
            {!online ? 'من غير نت — شغّال بالمتخزن' : busy ? 'بيحدّث...' : home?.at ? `اتحدّث ${when(home.at)}` : 'متصل'}
          </small>
        </div>
        <button className="r-ib" onClick={() => refresh(true)} disabled={busy || !online} aria-label="حدّث"><span className={busy ? 'r-spin' : 'r-still'}><Icon n="sync" /></span></button>
        <button className="r-ib" onClick={() => go({ sheet: 'more' })} aria-label="الإعدادات"><Icon n="gear" /></button>
      </header>

      <main className="r-main">
        {expired && online && (
          <button className="r-banner bad" onClick={() => { repSignOutSoft(); setMe(null); }}>
            <b>كودك محتاج يتأكد تاني</b><span>دوس هنا وادخل بيه عشان شغلك يتبعت ويتحدّث</span>
          </button>
        )}
        {waiting.length > 0 && (
          <div className="r-banner"><b>{n(waiting.length)} مستنيين النت</b><span>محفوظين على الموبايل وهيتبعتوا لوحدهم</span></div>
        )}

        {tab === 'home' && (
          <HomeTab {...{ n, money, when, home, heldNow, today, sum, fresh, products, openPay, go, openCustomer, allCustomers }} />
        )}
        {tab === 'items' && (
          <ItemsTab {...{ n, money, settings, products, cart, setQty, priceOf, fav, go, syncedAt, when, busy, online }} />
        )}
        {tab === 'cart' && (
          <CartTab {...{ n, money, settings, lines, cart, setCart, setQty, cartTotal, sendOrder, online, go }} />
        )}
        {tab === 'people' && <PeopleTab {...{ n, when, list: allCustomers, openCustomer, go }} />}
        {tab === 'list' && <WorkTab {...{ n, when, work, fresh, go, done: () => { if (home) { markSeen(home); setFresh([]); } } }} />}
      </main>

      {tab === 'items' && lines.length > 0 && (
        <button className="r-cartbar" onClick={() => go({ tab: 'cart' })}>
          <span>{n(lines.length)} صنف{cart.cust ? ` · ${cart.cust.name}` : ''}</span><b>{money(cartTotal)}</b>
        </button>
      )}
      <nav className="r-tabs">
        {TABS.map(([id, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => tab !== id && go({ tab: id })}>
            <span className="r-tabi"><Icon n={id} />
              {id === 'cart' && lines.length > 0 && <em>{n(lines.length)}</em>}
              {id === 'list' && alerts > 0 && <em className="bad">{n(alerts)}</em>}
            </span>
            {label}
          </button>
        ))}
      </nav>

      {sheet === 'pick' && (
        <PickSheet {...{ n, list: allCustomers, onClose: close, title: view.next === 'pay' ? 'هتحصّل من مين؟' : 'مين العميل؟' }}
          onNew={(name) => go({ sheet: 'new', name, next: view.next })}
          onPick={(c) => { if (view.next === 'pay') openPay(c); else { setCart((x) => ({ ...x, cust: c })); close(); } }} />
      )}
      {sheet === 'new' && (
        <NewSheet name={view.name} onClose={close} onSave={(c) => {
          const row = addNewCustomer(c);
          if (view.next === 'pay') openPay(row); else { setCart((x) => ({ ...x, cust: row })); go({ tab: view.tab === 'people' ? 'items' : view.tab }); }
        }} />
      )}
      {sheet === 'pay' && <PaySheet key={view.customer.name} {...{ n, money, online, customer: view.customer, onClose: close, onSend: sendPay, debt: allCustomers.find((c) => c.name === view.customer.name)?.debt || 0 }} />}
      {sheet === 'customer' && (
        <CustomerSheet key={view.customer.name} {...{ n, money, when, settings, c: view.customer, onClose: close, onOrder: startOrder, onPay: openPay, work, me }} />
      )}
      {sheet === 'order' && <OrderSheet key={view.order.id} {...{ n, money, when, settings, o: view.order, me, onClose: close, onRepeat: repeat, onCancel: cancel }} />}
      {sheet === 'done' && (
        <Sheet title={doneOk ? 'وصل للكاشير' : 'اتسجّل على الموبايل'} onClose={close}>
          <div className={`r-done ${doneOk ? '' : 'wait'}`}>
            <b>{money(view.order.total)}</b>
            <span>{isPay(view.order) ? 'تحصيل من' : 'طلب'} {view.order.trader?.name}</span>
            {!doneOk && <small>{expired && online ? 'محتاج تدخل بكودك تاني عشان يتبعت' : online ? 'بيتبعت للكاشير...' : 'محفوظ، وهيتبعت لوحده أول ما النت يرجع'}</small>}
          </div>
          <button className="r-btn ok" onClick={() => wa(view.order.trader?.phone, isPay(view.order) ? receiptText({ ...view.order, rep: me.name }, settings) : orderText({ ...view.order, rep: me.name }, settings))}>
            <Icon n="chat" /> ابعت للعميل على واتساب
          </button>
          <button className="r-btn" onClick={() => go({ tab: isPay(view.order) ? 'home' : 'items' })}>{isPay(view.order) ? 'تمام' : 'طلب جديد'}</button>
        </Sheet>
      )}
      {sheet === 'debts' && (
        <Sheet title={`فواتير لسه بره — ${n(home.open.sum)}`} onClose={close}>
          {home.open.rows.map((r) => <OpenRow key={r.id} {...{ r, n, money }} onClick={() => openCustomer(allCustomers.find((c) => c.name === r.customer) || { name: r.customer })} />)}
          {home.open.count > home.open.rows.length && <p className="r-hint">دول أقدم {n(home.open.rows.length)} من {n(home.open.count)}</p>}
        </Sheet>
      )}
      {sheet === 'more' && (
        <Sheet title={me.name} onClose={close}>
          <div className="r-field"><span>الشكل</span>
            <div className="r-seg">{Object.entries(THEMES).map(([k, v]) => <button key={k} className={theme === k ? 'on' : ''} onClick={() => pickTheme(k)}>{v}</button>)}</div>
          </div>
          <dl className="r-facts">
            <dt>الأصناف على الموبايل</dt><dd>{n(products.length)}</dd>
            <dt>العملاء</dt><dd>{n(allCustomers.length)}</dd>
            <dt>آخر تحديث للأسعار</dt><dd>{syncedAt ? `${fmtDate(syncedAt, ar)} ${fmtTime(syncedAt, ar)}` : 'لسه'}</dd>
          </dl>
          <button className="r-btn" disabled={busy || !online} onClick={() => refresh(true)}><Icon n="sync" /> {busy ? 'بيحدّث...' : 'حدّث كل حاجة'}</button>
          <button className="r-btn bad" onClick={signOut}>خروج من التطبيق</button>
        </Sheet>
      )}
      {sheet === 'scan' && (
        <BarcodeScanner onClose={close} onScan={(code) => {
          const p = products.find((x) => String(x.barcode || '') === code || String(x.code) === code);
          if (p) go({ sheet: 'item', item: p }); else say(`الباركود ${code} مش متسجل`);
        }} />
      )}
      {sheet === 'item' && view.item && (
        <ItemZoom {...{ n, money, settings, p: view.item, priceOf, cart, setQty, fav, toggleFav, onClose: close, cust: cart.cust }} />
      )}
      {toast && <div className="r-toast" role="status">{toast}</div>}
    </div>
  );
}

// الكود اتغير: نسيب الشغل اللي على الموبايل زي ما هو ونطلب الكود بس
function repSignOutSoft() { try { const a = repAuth(); localStorage.setItem('saqqa_rep_auth', JSON.stringify({ ...a, token: '', name: '', role: '' })); } catch {} }

function Login({ settings, theme, onIn }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    const r = await repLogin(code);
    setBusy(false);
    if (r.ok) onIn(r); else { setErr(r.error || 'الكود غلط'); setCode(''); }
  }
  return (
    <div className="rp r-login" data-look={theme}>
      <form onSubmit={submit}>
        <img src="/logo.jpg" alt="" width="84" height="84" />
        <h1>{settings.companyName}</h1>
        <p>تطبيق المندوب</p>
        <input className="r-in" type="password" inputMode="numeric" autoComplete="current-password" autoFocus dir="ltr" aria-label="الكود" placeholder="الكود" value={code} onChange={(e) => setCode(e.target.value)} />
        {err && <p className="r-err" role="alert">{err}</p>}
        <button className="r-btn go" disabled={busy || !code.trim()}>{busy ? 'بيتأكد...' : 'دخول'}</button>
      </form>
    </div>
  );
}

const ageDays = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5));
function OpenRow({ r, n, money, onClick }) {
  const d = ageDays(r.date);
  return (
    <button className="r-row" onClick={onClick}>
      <span className="r-grow"><b>{r.customer || 'من غير اسم'}</b><small>فاتورة {n(r.number)} · {d ? `من ${n(d)} يوم` : 'النهارده'}</small></span>
      <span className="r-end"><b className={d > 30 ? 'r-red' : ''}>{money(r.remaining)}</b></span>
    </button>
  );
}

function HomeTab({ n, money, when, home, heldNow, today, sum, fresh, products, openPay, go, openCustomer, allCustomers }) {
  const orders = today.filter((o) => !isPay(o));
  const pays = today.filter(isPay);
  return (
    <>
      <section className={`r-held ${heldNow > 0 ? 'on' : ''}`}>
        <span>فلوس معاك دلوقتي</span>
        <strong>{money(heldNow)}</strong>
        <small>{heldNow > 0 ? 'كاش حصّلته والكاشير لسه ماستلموش' : 'مفيش كاش معاك — كله متسلّم'}</small>
      </section>
      <div className="r-acts">
        <button className="r-btn go" onClick={() => go({ tab: 'items' })}><Icon n="plus" /> طلب جديد</button>
        <button className="r-btn ok" onClick={() => openPay()}><Icon n="cash" /> سجّل تحصيل</button>
      </div>
      <div className="r-nums">
        <div><span>طلبات النهارده</span><b>{n(orders.length)}</b><small>{n(sum(orders))}</small></div>
        <div><span>تحصيل النهارده</span><b>{n(sum(pays))}</b><small>{n(pays.length)} مرة</small></div>
        <div><span>مبيعات الشهر</span><b>{n(home?.month.sales || 0)}</b><small>{n(home?.month.count || 0)} فاتورة</small></div>
      </div>
      {!products.length && <p className="r-hint">بننزّل الأصناف أول مرة — سيب التطبيق مفتوح شوية.</p>}
      {fresh.length > 0 && (
        <section><h2>جديد على طلباتك</h2>
          {fresh.slice(0, 4).map((o) => <OrderRow key={o.id} o={o} n={n} fmt={when} onClick={() => go({ sheet: 'order', order: o })} />)}
        </section>
      )}
      {home?.open.count > 0 && (
        <section>
          <h2>محتاج تحصيل <button className="r-link" onClick={() => go({ sheet: 'debts' })}>الكل {n(home.open.sum)}</button></h2>
          {home.open.rows.slice(0, 4).map((r) => <OpenRow key={r.id} {...{ r, n, money }} onClick={() => openCustomer(allCustomers.find((c) => c.name === r.customer) || { name: r.customer })} />)}
        </section>
      )}
    </>
  );
}

function ItemsTab({ n, money, settings, products, cart, setQty, priceOf, fav, go, syncedAt, when, busy, online }) {
  const [q, setQ] = useState('');
  const [mode, setMode] = useState('all'); // all | fav | offer | اسم القسم
  const [grid, setGrid] = useState(false);
  const [max, setMax] = useState(30);
  useEffect(() => { setGrid(localStorage.getItem('saqqa_rep_grid') === '1'); }, []);
  const cats = useMemo(() => {
    const m = new Map();
    for (const p of products) if (p.category && p.category !== GENERIC) m.set(p.category, (m.get(p.category) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [products]);
  const offers = useMemo(() => products.filter((p) => activeOffer(p) || p.tiers?.length), [products]);
  const found = useMemo(() => {
    const base = mode === 'all' ? products : mode === 'fav' ? products.filter((p) => fav.includes(String(p.code))) : mode === 'offer' ? offers : products.filter((p) => p.category === mode);
    const t = q.trim();
    if (!t) return base;
    const bar = products.find((p) => p.barcode && String(p.barcode) === t);
    return bar ? [bar] : searchProducts(base, t, { limit: 400 });
  }, [products, offers, mode, q, fav]);
  const shown = found.slice(0, max);
  const imgOf = useLazyImages(shown);
  const pick = (m) => { setMode(m); setMax(30); };
  const stock = settings.perms?.showStockInquiry;
  return (
    <>
      <div className="r-stick">
        <button className={`r-who ${cart.cust ? 'on' : ''}`} onClick={() => go({ sheet: 'pick' })}>
          <Icon n="people" size={19} /><b>{cart.cust ? cart.cust.name : 'اختار العميل'}</b>
          <small>{cart.cust ? (cart.cust.priceType === 'تاجر جملة' ? 'سعر جملة' : 'سعر نقدي') : 'عشان السعر يتظبط'}</small>
        </button>
        <div className="r-find">
          <input className="r-in" type="search" enterKeyHint="search" placeholder="اسم الصنف أو الكود" aria-label="بحث في الأصناف" value={q} onChange={(e) => { setQ(e.target.value); setMax(30); }} />
          <button className="r-ib box" onClick={() => go({ sheet: 'scan' })} aria-label="امسح باركود"><Icon n="scan" /></button>
        </div>
        <div className="r-chips">
          <button className={mode === 'all' ? 'on' : ''} onClick={() => pick('all')}>الكل</button>
          {offers.length > 0 && <button className={mode === 'offer' ? 'on' : ''} onClick={() => pick('offer')}>عروض {n(offers.length)}</button>}
          {fav.length > 0 && <button className={mode === 'fav' ? 'on' : ''} onClick={() => pick('fav')}>مفضّلة {n(fav.length)}</button>}
          {cats.slice(0, 40).map((c) => <button key={c} className={mode === c ? 'on' : ''} onClick={() => pick(c)}>{c}</button>)}
        </div>
      </div>
      <p className="r-hint r-between">
        <span>{n(found.length)} صنف{syncedAt ? ` · أسعار ${when(syncedAt)}` : ''}</span>
        {(grid || shown.some((p) => imgOf(p))) && <button className="r-link" onClick={() => { setGrid(!grid); localStorage.setItem('saqqa_rep_grid', grid ? '0' : '1'); }}>{grid ? 'عرض قايمة' : 'عرض صور كبيرة'}</button>}
      </p>
      <div className={grid ? 'r-grid' : ''}>
        {shown.map((p) => {
          const qty = cart.items[String(p.code)] || 0;
          const w = priceOf(p, qty || 1, { priceType: 'تاجر جملة' });
          const note = offerNote(p, n);
          const img = imgOf(p);
          const price = priceOf(p, qty || 1);
          return (
            <div key={p.id} className={`r-item ${qty ? 'on' : ''}`}>
              {(img || grid) && <button className="r-pic" onClick={() => go({ sheet: 'item', item: p })} aria-label={`صورة ${p.name}`}>{img ? <img src={img} alt="" loading="lazy" /> : <Icon n="items" />}</button>}
              <button className="r-grow r-name" onClick={() => go({ sheet: 'item', item: p })}>
                <b>{p.name}</b>
                <small>كود {n(p.code)}{stock ? ((Number(p.stock) || 0) > 0 ? ` · متوفر ${n(p.stock)}` : ' · نافد') : ''}</small>
                {note && <small className="r-offer">{note}</small>}
              </button>
              <div className="r-buy">
                <span className="r-price">{price > 0 ? money(price) : 'من غير سعر'}</span>
                {!cart.cust && w > 0 && w !== price && <small>جملة {n(w)}</small>}
                {qty ? <Stepper value={qty} label={p.name} onChange={(v) => setQty(p.code, v)} />
                  : <button className="r-add" onClick={() => setQty(p.code, 1)} aria-label={`ضيف ${p.name}`}><Icon n="plus" size={20} /></button>}
              </div>
            </div>
          );
        })}
      </div>
      {!found.length && <p className="r-empty">{products.length ? 'مفيش صنف بالكلام ده — جرّب كلمة أقصر.' : busy ? 'بننزّل الأصناف أول مرة...' : online ? 'الأصناف لسه ماوصلتش — دوس تحديث فوق.' : 'محتاج نت أول مرة عشان الأصناف تنزل.'}</p>}
      {found.length > shown.length && <button className="r-btn" onClick={() => setMax(max + 60)}>هات كمان ({n(found.length - shown.length)})</button>}
    </>
  );
}

function CartTab({ n, money, settings, lines, cart, setCart, setQty, cartTotal, sendOrder, online, go }) {
  if (!lines.length) {
    return <div className="r-empty"><p>الطلب فاضي.</p><button className="r-btn go" onClick={() => go({ tab: 'items' })}><Icon n="plus" /> ضيف أصناف</button></div>;
  }
  const short = settings.perms?.showStockInquiry ? lines.filter((r) => r.qty > (Number(r.p.stock) || 0)) : [];
  const free = lines.filter((r) => !(r.price > 0));
  return (
    <>
      <button className={`r-who ${cart.cust ? 'on' : ''}`} onClick={() => go({ sheet: 'pick' })}>
        <Icon n="people" size={19} /><b>{cart.cust ? cart.cust.name : 'اختار العميل'}</b>
        <small>{cart.cust ? 'غيّر' : 'مطلوب'}</small>
      </button>
      {lines.map((r) => (
        <div key={r.p.code} className="r-line">
          <div className="r-grow"><b>{r.p.name}</b><small>{n(r.price)} × {n(r.qty)} = <strong>{n(r.total)}</strong></small>
            {Number(r.p.packQty) > 1 && <button className="r-link" onClick={() => setQty(r.p.code, r.qty + Number(r.p.packQty))}>+ {r.p.packName || 'عبوة'} ({n(r.p.packQty)})</button>}
          </div>
          <Stepper value={r.qty} label={r.p.name} onChange={(v) => setQty(r.p.code, v)} />
          <button className="r-ib" onClick={() => setQty(r.p.code, 0)} aria-label={`شيل ${r.p.name}`}><Icon n="trash" size={19} /></button>
        </div>
      ))}
      <textarea className="r-in" rows="2" placeholder="ملاحظات للكاشير" aria-label="ملاحظات للكاشير" value={cart.notes} onChange={(e) => setCart((c) => ({ ...c, notes: e.target.value }))} />
      {free.length > 0 && <p className="r-err">{n(free.length)} صنف من غير سعر — الكاشير هيحدد سعره.</p>}
      {short.length > 0 && <p className="r-err">الكمية أكبر من المخزون: {short.map((r) => r.p.name).join('، ')}</p>}
      <div className="r-total"><span>الإجمالي</span><b>{money(cartTotal)}</b></div>
      <button className="r-btn go big" onClick={sendOrder}>{!cart.cust ? 'اختار العميل وابعت' : online ? 'ابعت الطلب للكاشير' : 'سجّل الطلب (من غير نت)'}</button>
      <button className="r-link center" onClick={async () => { if (await confirmBox({ title: 'تفضية الطلب', message: 'كل الأصناف اللي فيه هتتشال.', confirmText: 'فضّيه', cancelText: 'لأ', danger: true })) setCart({ items: {}, cust: null, notes: '' }); }}>فضّي الطلب</button>
    </>
  );
}

const match = (c, t, k) => !t || (k && c.k.includes(k)) || String(c.phone || '').includes(t);
function PersonRow({ c, n, when, onClick }) {
  return (
    <button className="r-row" onClick={onClick}>
      <span className="r-dot">{c.name.trim()[0]}</span>
      <span className="r-grow"><b>{c.name}</b><small>{c.isNew ? 'عميل جديد' : c.phone ? <bdi dir="ltr">{c.phone}</bdi> : 'من غير تليفون'}{c.last && when ? ` · آخر فاتورة ${when(c.last)}` : ''}</small></span>
      {c.debt > 0 && <span className="r-end"><b className="r-red">{n(c.debt)}</b><small>عليه</small></span>}
    </button>
  );
}
function PeopleTab({ n, when, list, openCustomer, go }) {
  const mine = list.filter((c) => c.mine || c.isNew);
  const [seg, setSeg] = useState(null);
  const [q, setQ] = useState('');
  const [max, setMax] = useState(40);
  const cur = seg || (mine.length ? 'mine' : 'all');
  const t = q.trim();
  const k = normAr(t);
  const debts = mine.filter((c) => c.debt > 0);
  const base = t ? list : cur === 'mine' ? mine : cur === 'debt' ? debts : list;
  const found = base.filter((c) => match(c, t, k)).sort((a, b) => b.debt - a.debt || a.name.localeCompare(b.name, 'ar'));
  return (
    <>
      <div className="r-stick">
        <input className="r-in" type="search" placeholder="اسم العميل أو تليفونه" aria-label="بحث في العملاء" value={q} onChange={(e) => { setQ(e.target.value); setMax(40); }} />
        <div className="r-seg">
          {[['mine', `عملائي ${n(mine.length)}`], ['debt', `عليهم فلوس ${n(debts.length)}`], ['all', 'الكل']].map(([id, l]) => <button key={id} className={!t && cur === id ? 'on' : ''} onClick={() => { setSeg(id); setQ(''); setMax(40); }}>{l}</button>)}
        </div>
      </div>
      {found.slice(0, max).map((c) => <PersonRow key={c.id} {...{ c, n, when }} onClick={() => openCustomer(c)} />)}
      {!found.length && <p className="r-empty">{t ? 'مفيش عميل بالاسم ده.' : cur === 'debt' ? 'مفيش حد عليه فلوس من عملائك.' : 'العملاء لسه ماوصلوش.'}</p>}
      {found.length > max && <button className="r-btn" onClick={() => setMax(max + 80)}>هات كمان ({n(found.length - max)})</button>}
      <button className="r-btn" onClick={() => go({ sheet: 'new', name: t })}><Icon n="plus" /> عميل جديد{t ? ` «${t}»` : ''}</button>
    </>
  );
}

function WorkTab({ n, when, work, fresh, go, done }) {
  const [seg, setSeg] = useState('all');
  const [marked] = useState(() => new Set(fresh.map((o) => o.id)));
  const doneRef = useRef(done); doneRef.current = done;
  // شافهم خلاص — العلامة بتتشال لما يسيب الصفحة
  useEffect(() => () => doneRef.current(), []);
  const open = work.filter((o) => ['wait', 'bad'].includes(statusOf(o).c));
  const list = seg === 'open' ? open : seg === 'pay' ? work.filter(isPay) : seg === 'order' ? work.filter((o) => !isPay(o)) : work;
  return (
    <>
      <div className="r-seg">
        {[['all', 'الكل'], ['open', `لسه ${n(open.length)}`], ['order', 'طلبات'], ['pay', 'تحصيل']].map(([id, l]) => <button key={id} className={seg === id ? 'on' : ''} onClick={() => setSeg(id)}>{l}</button>)}
      </div>
      {list.map((o) => <div key={o.id} className={marked.has(o.id) ? 'r-new' : ''}><OrderRow o={o} n={n} fmt={when} onClick={() => go({ sheet: 'order', order: o })} /></div>)}
      {!list.length && <p className="r-empty">مفيش حاجة هنا لسه.</p>}
    </>
  );
}

function PickSheet({ n, list, title, onPick, onNew, onClose }) {
  const [q, setQ] = useState('');
  const t = q.trim();
  const k = normAr(t);
  const found = list.filter((c) => match(c, t, k)).sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0)).slice(0, 40);
  return (
    <Sheet title={title} onClose={onClose} foot={<button className="r-btn" onClick={() => onNew(t)}><Icon n="plus" /> عميل جديد{t ? ` «${t}»` : ''}</button>}>
      <input className="r-in" type="search" autoFocus placeholder="اسم العميل أو تليفونه" aria-label="بحث في العملاء" value={q} onChange={(e) => setQ(e.target.value)} />
      {found.map((c) => <PersonRow key={c.id} {...{ c, n }} onClick={() => onPick(c)} />)}
      {!found.length && <p className="r-empty">مفيش عميل بالاسم ده.</p>}
    </Sheet>
  );
}

function NewSheet({ name, onSave, onClose }) {
  const [f, setF] = useState({ name: /\d{5}/.test(name || '') ? '' : name || '', phone: /\d{5}/.test(name || '') ? name : '', priceType: 'نقدي' });
  return (
    <Sheet title="عميل جديد" onClose={onClose}>
      <form className="r-form" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) onSave({ ...f, name: f.name.trim(), phone: f.phone.trim() }); }}>
        <label className="r-field"><span>الاسم</span><input className="r-in" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="r-field"><span>التليفون</span><input className="r-in" type="tel" dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <div className="r-field"><span>السعر</span><div className="r-seg">{[['نقدي', 'نقدي'], ['تاجر جملة', 'جملة']].map(([v, l]) => <button type="button" key={v} className={f.priceType === v ? 'on' : ''} onClick={() => setF({ ...f, priceType: v })}>{l}</button>)}</div></div>
        <button className="r-btn go" disabled={!f.name.trim()}>كمّل</button>
      </form>
    </Sheet>
  );
}

function PaySheet({ n, money, online, customer, debt, onSend, onClose }) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState(METHODS[0]);
  const [notes, setNotes] = useState('');
  const v = Math.round((Number(amount) || 0) * 100) / 100;
  return (
    <Sheet title={`تحصيل من ${customer.name}`} onClose={onClose}>
      <form className="r-form" onSubmit={(e) => { e.preventDefault(); if (v > 0) onSend({ customer, amount: v, method, notes: notes.trim() }); }}>
        <label className="r-field"><span>المبلغ اللي استلمته</span><input className="r-in amount" type="number" inputMode="decimal" min="0" step="any" autoFocus placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        {debt > 0 && <button type="button" className="r-link" onClick={() => setAmount(String(debt))}>عليه {n(debt)} — خده كله</button>}
        <div className="r-seg">{METHODS.map((m) => <button type="button" key={m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{m}</button>)}</div>
        <input className="r-in" placeholder="ملاحظات (اختياري)" aria-label="ملاحظات" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {debt > 0 && v > debt && <p className="r-err">المبلغ أكبر من اللي عليه بـ {money(v - debt)}</p>}
        <button className="r-btn ok big" disabled={!(v > 0)}>{`سجّل ${v > 0 ? n(v) : ''}${online ? '' : ' (من غير نت)'}`}</button>
        <p className="r-hint">الكاشير بيعمل سند القبض لما يستلم منك.</p>
      </form>
    </Sheet>
  );
}

function CustomerSheet({ n, money, when, settings, c, work, onOrder, onPay, onClose }) {
  const [acc, setAcc] = useState(() => cachedAccount(c.name));
  const [state, setState] = useState('load'); // load | live | saved
  useEffect(() => { let on = true; loadAccount(c.name).then((a) => { if (!on) return; if (a) setAcc(a); setState(a ? 'live' : 'saved'); }); return () => { on = false; }; }, [c.name]);
  const mine = work.filter((o) => o.name === c.name).slice(0, 5);
  const debt = acc ? acc.debt : c.debt;
  return (
    <Sheet title={c.name} onClose={onClose} foot={(
      <div className="r-acts">
        <button className="r-btn go" onClick={() => onOrder(c)}><Icon n="plus" /> طلب</button>
        <button className="r-btn ok" onClick={() => onPay(c)}><Icon n="cash" /> تحصيل</button>
      </div>
    )}>
      <div className={`r-held ${debt > 0 ? 'on' : ''}`}><span>عليه دلوقتي</span><strong>{money(debt || 0)}</strong>
        <small>{state === 'load' && !acc ? 'بنجيب الحساب...' : state === 'saved' ? (acc ? `من غير نت — الكشف من ${when(acc.at)}` : 'من غير نت — آخر رقم متخزن') : acc?.lastPayment ? `آخر دفعة ${n(acc.lastPayment.amount)} يوم ${when(acc.lastPayment.date)}` : 'مفيش دفعات متسجلة'}</small></div>
      <div className="r-quick">
        {c.phone && <a href={`tel:${c.phone}`}><Icon n="phone" /> اتصل</a>}
        {c.phone && <button onClick={() => wa(c.phone, '')}><Icon n="chat" /> واتساب</button>}
        {acc && acc.address && <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(acc.address)}`}><Icon n="pin" /> العنوان</a>}
        {acc && acc.debt > 0 && <button onClick={() => wa(c.phone, accountText(acc, settings))}><Icon n="list" /> ابعت الكشف</button>}
      </div>
      {acc && acc.address && <p className="r-hint">{acc.address}</p>}
      {mine.length > 0 && <section><h2>آخر شغلك معاه</h2>{mine.map((o) => <div key={o.id} className="r-mini"><span>{isPay(o) ? 'تحصيل' : 'طلب'} · {when(o.createdAt)}</span><b>{n(o.total)}</b><em className={`r-tag ${statusOf(o).c}`}>{statusOf(o).text}</em></div>)}</section>}
      {acc && acc.invoices.length > 0 && (
        <section><h2>فواتيره</h2>
          {acc.invoices.slice(0, 30).map((r) => <div key={r.id} className="r-mini"><span>فاتورة {n(r.number)} · {when(r.date)}</span><b>{n(r.net)}</b><em className={`r-tag ${r.remaining > 0 ? 'bad' : 'ok'}`}>{r.remaining > 0 ? `باقي ${n(r.remaining)}` : 'مدفوعة'}</em></div>)}
        </section>
      )}
    </Sheet>
  );
}

function OrderSheet({ n, money, when, settings, o, me, onClose, onRepeat, onCancel }) {
  const [full, setFull] = useState(o.full || (isPay(o) ? {} : null));
  useEffect(() => {
    if (full) return undefined;
    let on = true;
    loadOrder(o.id).then((r) => on && setFull(r || false));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.id]);
  const st = statusOf(o);
  const msg = { ...o, trader: { name: o.name }, items: full?.items || [], rep: me.name };
  return (
    <Sheet title={`${isPay(o) ? 'تحصيل من' : 'طلب'} ${o.name || ''}`} onClose={onClose}>
      <div className="r-total"><span>{when(o.createdAt)} <em className={`r-tag ${st.c}`}>{st.text}</em></span><b>{money(o.total)}</b></div>
      {o.review && <p className="r-err">المحل طالب مراجعة: {o.review}</p>}
      {o.notes && <p className="r-hint">{o.notes}</p>}
      {!isPay(o) && full === null && <p className="r-hint">بنجيب الأصناف...</p>}
      {!isPay(o) && full === false && <p className="r-hint">الأصناف مش متخزنة على الموبايل — هتظهر مع النت.</p>}
      {(full?.items || []).map((it, i) => <div key={i} className="r-mini"><span>{it.name}</span><small>{n(it.qty)} × {n(it.price)}</small><b>{n(it.total)}</b></div>)}
      {(isPay(o) || full?.items) && <button className="r-btn ok" onClick={() => wa(o.phone, isPay(o) ? receiptText(msg, settings) : orderText(msg, settings))}><Icon n="chat" /> ابعته للعميل</button>}
      {!isPay(o) && <button className="r-btn" onClick={() => onRepeat(o)}><Icon n="sync" /> كرّر الطلب ده</button>}
      {(o.queued || o.status === 'جديد') && <button className="r-btn bad" onClick={() => onCancel(o)}>الغيه</button>}
    </Sheet>
  );
}

function ItemZoom({ n, money, settings, p, priceOf, cart, setQty, fav, toggleFav, onClose, cust }) {
  const imgOf = useLazyImages([p]);
  const qty = cart.items[String(p.code)] || 0;
  const on = fav.includes(String(p.code));
  async function share() {
    const text = `${p.name}\nكود ${p.code}\nالسعر: ${num(priceOf(p))} ${settings.currency}\n${settings.companyName}`;
    try {
      const src = imgOf(p);
      if (src && navigator.canShare) {
        const blob = await (await fetch(src)).blob();
        const file = new File([blob], `${p.code}.${(blob.type.split('/')[1] || 'png')}`, { type: blob.type || 'image/png' });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); return; }
      }
      if (navigator.share) { await navigator.share({ text }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    wa(cust?.phone, text);
  }
  const note = offerNote(p, n);
  return (
    <ImageZoom src={imgOf(p)} alt={p.name} onClose={onClose}>
      <div className="r-zoom">
        <b>{p.name}</b>
        <div><span>كود {n(p.code)}</span><strong>{money(priceOf(p, qty || 1))}</strong></div>
        {note && <small className="r-offer">{note}</small>}
        <div>
          <Stepper value={qty} label={p.name} onChange={(v) => setQty(p.code, v)} />
          {Number(p.packQty) > 1 && <button className="r-pill" onClick={() => setQty(p.code, qty + Number(p.packQty))}>+ {p.packName || 'عبوة'} {n(p.packQty)}</button>}
          <button className="r-pill" onClick={() => toggleFav(p.code)} aria-pressed={on} aria-label="مفضّلة"><Icon n="star" size={19} fill={on} /></button>
          <button className="r-pill" onClick={share}><Icon n="chat" size={19} /> ابعته</button>
        </div>
      </div>
    </ImageZoom>
  );
}

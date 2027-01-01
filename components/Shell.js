'use client';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  getSettings,
  seedIfEmpty,
  syncPull,
  cloudEnabled,
  flushPending,
  getRole,
  listInvoices,
  listProducts,
  openReviewCount,
  getSupabase,
  runDailyBackup,
  ensureFullPush,
  countNewStoreOrders,
  compactPending,
  cloudHealth,
  needsRelogin,
  migrateProductImages,
} from '@/lib/db';
import { checkPassword } from '@/lib/auth';
import { fmtDate, fmtTime } from '@/lib/format';
import { maybeSendDailyReport, maybeSendDebtReminders } from '@/lib/wa';
import GlobalSearch from '@/components/GlobalSearch';
import { NAV, HOME, canSee, menuFor, orderedGroups, navLabel } from '@/lib/nav';
import { getLook, saveDeviceLook, applyLook, isDark } from '@/lib/look';
import { getPrinter, setPrinter } from '@/lib/printer';
import LookControls from '@/components/LookControls';

// الكل بيبدأ من الرئيسية (مربعات) — فاتورة البيع أول مربع
// حالة التشغيل بتفضل طول ما التاب مفتوح (مش بتتصفّر مع التنقل بين الصفحات)
const _boot = { done: false, lastPull: 0 };

// خط سير الصفحات جوه البرنامج لزر الرجوع. مش بنستخدم router.back() لأنه ممكن يرجّع
// لصفحة طباعة فيها auto=1 فتطبع تاني لوحدها، أو لصفحة الدخول.
const TRAIL_KEY = 'saqqa_trail';
let _popped = false; // آخر تنقل كان بزر رجوع المتصفح؟
const readTrail = () => { try { return JSON.parse(sessionStorage.getItem(TRAIL_KEY) || '[]'); } catch { return []; } };
const writeTrail = (t) => { try { sessionStorage.setItem(TRAIL_KEY, JSON.stringify(t.slice(-30))); } catch {} };
const trailPath = (u) => String(u || '').split('?')[0];
function visit(url) {
  const t = readTrail();
  const popped = _popped;
  _popped = false;
  if (trailPath(t[t.length - 1]) === trailPath(url)) t[t.length - 1] = url;
  else if (popped && trailPath(t[t.length - 2]) === trailPath(url)) t.pop();
  else t.push(url);
  writeTrail(t);
}

const ROLE_HOME = { admin: '/', cashier: '/', accountant: '/' };
const ROLE_LABEL = { admin: '👑 أدمن — نظام الكاشير', cashier: '💼 كاشير — نظام الكاشير', accountant: '🧮 برنامج المحاسب' };


export default function Shell({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [cloud, setCloud] = useState(false);
  const [role, setRole] = useState('');
  const [locked, setLocked] = useState(false);
  const [lockPass, setLockPass] = useState('');
  const [lockBusy, setLockBusy] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const [lockErr, setLockErr] = useState('');
  const [printers, setPrinters] = useState([]);
  const [printerName, setPrinterName] = useState('');
  const [invQ, setInvQ] = useState(''); // بحث سريع برقم الفاتورة
  const [lowCount, setLowCount] = useState(0); // عدد الأصناف الناقصة (بادج القايمة)
  const [reviewCount, setReviewCount] = useState(0); // مستندات محتاجة مراجعة
  const [openGroups, setOpenGroups] = useState([]); // أقسام القايمة اللي المستخدم فتحها
  const [menuOpen, setMenuOpen] = useState(false); // درج القايمة على الموبايل
  const [look, setLook] = useState(null); // شكل البرنامج على الجهاز ده
  const [lookOpen, setLookOpen] = useState(false);
  const [storeNew, setStoreNew] = useState(0); // عدد طلبات المتجر الجديدة (بادج + صوت)
  const prevStoreNew = useRef(-1);
  const realtimeOk = useRef(false); // الـRealtime شغال؟ لو آه نقلل السحب الاحتياطي
  const [health, setHealth] = useState({ failing: false, lastOk: null, pending: 0 });
  const lastBeat = useRef(Date.now());

  const bare =
    pathname.startsWith('/inv/') ||
    pathname.startsWith('/print/') ||
    pathname.startsWith('/order/print/') ||
    pathname === '/login' ||
    pathname === '/inquiry' ||
    pathname === '/rep' ||
    pathname === '/price-kiosk' ||
    pathname === '/catalog' ||
    pathname === '/store';

  useEffect(() => {
    const on = () => { _popped = true; };
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);

  // فحص الصلاحيات فقط — خفيف، بيتنفذ مع كل تنقل
  useEffect(() => {
    setCloud(cloudEnabled());
    if (!bare) {
      const authed = sessionStorage.getItem('saqqa_authed') === '1';
      if (!authed) {
        router.replace('/login');
        return;
      }
      const r = getRole();
      setRole(r);
      if (r !== 'admin' && localStorage.getItem('saqqa_cash_only_device') === '1' && !['/pos','/login'].includes(pathname)) { router.replace('/pos'); return; }
      const item = NAV.find((n) => n.href === pathname);
      if (item && !canSee(item, r, getSettings().perms)) {
        router.replace(ROLE_HOME[r] || '/pos');
        return;
      }
      if (!pathname.startsWith('/payments/print/')) visit(pathname + window.location.search);
      // عدد النواقص للبادج (خفيف — بيتحسب مع كل تنقل عشان يفضل محدّث)
      try {
        const st = getSettings();
        const limit = Number(st.lowStock) || 5;
        setLowCount(listProducts().filter((p) => (Number(p.stock) || 0) <= limit).length);
        setReviewCount(openReviewCount());
      } catch {}
    }
    setReady(true);
  }, [pathname, bare, router]);

  // حالة السحابة الحقيقية تحت القايمة — بتتحدّث كل ٢٠ ثانية (قراية من الجهاز بس)
  useEffect(() => {
    const tick = () => setHealth(cloudHealth());
    tick();
    const t = setInterval(tick, 20000);
    return () => clearInterval(t);
  }, []);

  // الأقسام المفتوحة بتتفتكر على الجهاز
  useEffect(() => {
    try { setOpenGroups(JSON.parse(localStorage.getItem('saqqa_nav_open') || '[]')); } catch {}
  }, []);
  function toggleGroup(g) {
    setOpenGroups((prev) => {
      const next = prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g];
      try { localStorage.setItem('saqqa_nav_open', JSON.stringify(next)); } catch {}
      return next;
    });
  }

  // بادج المراجعة بيتحدّث فوراً لما علامة تتفتح أو تتقفل
  useEffect(() => {
    const on = () => setReviewCount(openReviewCount());
    window.addEventListener('saqqa-review-changed', on);
    return () => window.removeEventListener('saqqa-review-changed', on);
  }, []);

  // شكل البرنامج: بيتطبق جوه البرنامج وصفحة الدخول بس. مع كل تنقل عشان لو الشكل العام اتغير من جهاز تاني
  useEffect(() => {
    const on = () => {
      const l = getLook(getSettings());
      setLook(l);
      applyLook(bare && pathname !== '/login' ? null : l);
    };
    on();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    window.addEventListener('saqqa-ui', on);
    mq.addEventListener('change', on);
    return () => { window.removeEventListener('saqqa-ui', on); mq.removeEventListener('change', on); };
  }, [pathname, bare]);
  useEffect(() => {
    if (!lookOpen) return;
    const on = (e) => { if (e.key === 'Escape') setLookOpen(false); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [lookOpen]);

  // صوت تنبيه قصير لطلب متجر جديد
  function orderBeep() {
    if (!getSettings().pos.sound) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      [880, 1180].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.type = 'sine';
        o.connect(g); g.connect(ctx.destination);
        const t0 = ctx.currentTime + i * 0.18;
        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
        o.start(t0); o.stop(t0 + 0.17);
      });
    } catch {}
  }

  // متابعة طلبات المتجر الجديدة: بادج + صوت لما يجي طلب جديد
  async function refreshStoreOrders() {
    if (!cloudEnabled()) return;
    const nw = await countNewStoreOrders();
    if (nw === null) return;
    setStoreNew(nw);
    if (prevStoreNew.current >= 0 && nw > prevStoreNew.current) orderBeep(); // طلب جديد وصل
    prevStoreNew.current = nw;
  }

  // الـ service worker لازم يتسجّل على كل الصفحات — بما فيها صفحة استعلام
  // المندوب (bare) — لأنه هو اللي بيخلي التطبيق يفتح من غير نت
  useEffect(() => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);

  // التهيئة الثقيلة (تحميل الأصناف + المزامنة) — بتشتغل أول ما المستخدم يبقى جوه البرنامج.
  // قبل كده كانت بتشتغل بس لو البرنامج اتفتح على صفحة جوه مباشرة: الطريق العادي
  // (صفحة الدخول ← دخول) كان بيعدّيها، فالجهاز ماكانش بيسحب ولا بيرفع في الخلفية خالص.
  useEffect(() => {
    if (bare) return;
    if (!_boot.done) {
      _boot.done = true;
      compactPending();
      (async () => {
        await seedIfEmpty();
        ensureFullPush();
      })();
      runDailyBackup();
      // صور الأصناف القديمة (جوه البيانات) بتتنقل ملفات على Storage — شوية كل مرة
      setTimeout(() => migrateProductImages(20), 30000);
    }
    // رجوع من صفحة طباعة بعد كل بيعة مايعملش سحب كامل — مرة كل دقيقتين بالكتير
    if (Date.now() - _boot.lastPull > 2 * 60000) { _boot.lastPull = Date.now(); syncPull(); }
    refreshStoreOrders();
    // المزامنة الأساسية هي Realtime. ده احتياطي بس — وكان بيسحب ١٢ جدول كل دقيقة ونص
    // من كل جهاز حتى لو مفيش أي تغيير، وده من أكتر الحاجات اللي كانت بتضغط السيرفر.
    const t = setInterval(() => {
      flushPending(); // بيرجع على طول لو مفيش حاجة مستنية
      maybeSendDailyReport();
      maybeSendDebtReminders();
      if (document.visibilityState !== 'visible') return; // الشاشة مقفولة؟ مفيش طلبات
      const every = realtimeOk.current ? 15 * 60000 : 5 * 60000;
      if (Date.now() - _boot.lastPull > every) { _boot.lastPull = Date.now(); syncPull(); }
      // طلبات المتجر: بتوصل لحظياً بالـRealtime، ولو واقع السحب الدوري بيقول لو فيه جديد (saqqa-orders-changed)
    }, 60000);
    const onOrders = () => refreshStoreOrders();
    window.addEventListener('saqqa-orders-changed', onOrders);
    // رجعت للبرنامج بعد غياب؟ نسحب مرة واحدة
    const onVis = () => {
      if (document.visibilityState === 'visible' && Date.now() - _boot.lastPull > 2 * 60000) {
        _boot.lastPull = Date.now(); syncPull();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('saqqa-orders-changed', onOrders); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare]);

  // تحديث تلقائي: كل ما ننزل نسخة جديدة البرنامج بياخدها لوحده من غير ريفريش يدوي
  // (بيتأجل لو المستخدم في نص فاتورة عشان شغله ميتقطعش)
  useEffect(() => {
    if (bare) return;
    let current = '';
    let pendingReload = false;
    const getV = () => fetch('/version.txt', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    getV().then((v) => { current = v; });
    const safeToReload = () => {
      try {
        const d = JSON.parse(localStorage.getItem('saqqa_pos_draft') || 'null');
        const busy = d && d.rows && d.rows.some((r) => r.code || r.name);
        return !busy || pathname !== '/pos';
      } catch { return true; }
    };
    const t = setInterval(async () => {
      const v = await getV();
      if (v && current && v !== current) {
        if (safeToReload()) window.location.reload();
        else pendingReload = true;
      }
    }, 10 * 60 * 1000);
    const onVis = () => {
      if (pendingReload && document.visibilityState === 'visible' && safeToReload()) window.location.reload();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare]);

  // الداتابيز مقفولة والجهاز ده من غير جلسة موظفين → المزامنة واقفة لحد ما يدخل تاني وهو أونلاين
  useEffect(() => {
    const on = () => setNeedLogin(needsRelogin());
    on();
    window.addEventListener('saqqa-need-login', on);
    return () => window.removeEventListener('saqqa-need-login', on);
  }, []);

  // مزامنة لحظية Realtime من Supabase — أي تعديل من جهاز تاني بيوصل فوراً
  // بتأخير بسيط (debounce) عشان لو جالنا كذا تعديل ورا بعض منعملش سحب متكرر يتقّل الجهاز
  useEffect(() => {
    const sb = getSupabase();
    if (!sb || bare) return;
    let timer = null;
    const changed = new Set();
    const ch = sb
      .channel('saqqa-realtime')
      .on('postgres_changes', { event: '*', schema: 'public' }, (payload) => {
        const t = payload?.table;
        if (!t || t === 'audit') return; // سجل العمليات مش محتاج يتسحب لحظياً
        if (t === 'store_orders') { refreshStoreOrders(); return; } // طلب جديد → بادج + صوت فوراً
        // بنسحب الجدول اللي اتغير بس (كان بيسحب الـ١٢ جدول مع كل تغيير)
        changed.add(t);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const list = [...changed];
          changed.clear();
          syncPull(list);
        }, 3000);
      })
      .subscribe((status) => { realtimeOk.current = status === 'SUBSCRIBED'; });
    return () => {
      clearTimeout(timer);
      realtimeOk.current = false;
      sb.removeChannel(ch);
    };
  }, [bare]);

  // قفل البرنامج عند السكون (Sleep) أو ترك الجهاز — بيطلب كلمة السر تاني
  useEffect(() => {
    if (bare) return;
    lastBeat.current = Date.now();
    const beat = setInterval(() => {
      if (Date.now() - lastBeat.current > 90000) setLocked(true); // الجهاز كان نايم
      lastBeat.current = Date.now();
    }, 15000);
    const onVis = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastBeat.current > 60000) {
        setLocked(true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(beat);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [bare]);

  // قائمة الطابعات (متاحة في نسخة الديسكتوب EXE — في المتصفح بيظهر خيار النافذة الافتراضية)
  useEffect(() => {
    setPrinterName(getPrinter(getSettings()));
    if (typeof window !== 'undefined' && window.electronAPI?.getPrinters) {
      window.electronAPI.getPrinters().then(setPrinters).catch(() => {});
    }
  }, []);

  function goBack() {
    const t = readTrail();
    // على صفحة طباعة السند: آخر حاجة في الخط هي الصفحة اللي قبلها
    if (trailPath(t[t.length - 1]) === pathname) t.pop();
    writeTrail(t);
    router.push(t[t.length - 1] || '/');
  }

  if (bare) return <>{children}</>;
  if (!ready || !look) return null;
  const dark = isDark(look);

  const current = pathname === '/' ? HOME : NAV.find((n) => n.href === pathname);
  const s = getSettings();
  // جهاز البيع بس: مالوش صفحات تانية يرجعلها
  const cashOnly = role !== 'admin' && localStorage.getItem('saqqa_cash_only_device') === '1';
  const visibleNav = menuFor(role, s);
  const favs = s.ui.fav.map((h) => visibleNav.find((n) => n.href === h)).filter(Boolean);

  async function unlock(e) {
    e.preventDefault();
    if (lockBusy) return;
    setLockBusy(true);
    const r = await checkPassword(lockPass, role === 'admin' ? ['admin'] : ['admin', role]);
    setLockBusy(false);
    if (r.ok) {
      setLocked(false);
      setLockPass('');
      setLockErr('');
    } else {
      setLockErr(r.error || 'كلمة السر غير صحيحة');
      setLockPass('');
    }
  }

  return (
    <div className="shell">
      {locked && (
        <div className="lock-overlay">
          <div className="pinbox card">
            <img src="/logo.jpg" alt="ALSAKA" className="login-logo" />
            <h2 style={{ color: 'var(--brand-text)', marginBottom: 4 }}>{s.companyName}</h2>
            <p className="muted" style={{ marginBottom: 16 }}>🔒 البرنامج مقفول — أدخل كلمة السر للمتابعة</p>
            <form onSubmit={unlock}>
              <input type="password" autoFocus value={lockPass} onChange={(e) => setLockPass(e.target.value)} placeholder="••••" dir="ltr" />
              {lockErr && <p className="red-text" style={{ marginTop: 8 }}>{lockErr}</p>}
              <button className="btn-accent" disabled={lockBusy} style={{ marginTop: 14, width: '100%', justifyContent: 'center' }}>{lockBusy ? '⏳' : 'فتح'}</button>
            </form>
          </div>
        </div>
      )}

      {/* خلفية سودا لما القايمة تكون مفتوحة على الموبايل — الضغط عليها بيقفلها */}
      {menuOpen && <div className="menu-backdrop no-print" onClick={() => setMenuOpen(false)} />}

      <aside className={`sidebar no-print${menuOpen ? ' open' : ''}`}>
        <div className="logo">
          <img src="/logo.jpg" alt="ALSAKA" className="logo-img" />
          <div>
            <h1>{s.companyName}</h1>
            <small>{ROLE_LABEL[role] || ''}</small>
            {typeof window !== 'undefined' && sessionStorage.getItem('saqqa_cashier_name') && (
              <small style={{ display: 'block', color: 'var(--accent)', fontWeight: 700 }}>
                👤 {sessionStorage.getItem('saqqa_cashier_name')}
              </small>
            )}
          </div>
        </div>
        <nav>
          <Link href="/" className={`nav-home ${pathname === '/' ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>
            <span>🏠 الرئيسية</span>
          </Link>
          {favs.length > 0 && (
            <div className="nav-favs">
              {favs.map((n) => <Link key={n.href} href={n.href} className={pathname === n.href ? 'active' : ''} onClick={() => setMenuOpen(false)}><span>⭐ {n.label}</span></Link>)}
            </div>
          )}
          {orderedGroups(s.ui).map((g) => {
            const items = visibleNav.filter((n) => n.group === g);
            if (!items.length) return null;
            // القسم اللي فيه الصفحة الحالية بيفضل مفتوح — والباقي مقفول زي البرامج المكتبية
            const here = items.some((n) => n.href === pathname);
            const isOpen = look.nav === 'open' || here || openGroups.includes(g);
            const badge = items.reduce((n, it) =>
              n + (it.href === '/review' ? reviewCount : 0) + (it.href === '/lowstock' ? lowCount : 0)
                + (it.href === '/store-orders' ? storeNew : 0), 0);
            return (
              <div key={g}>
                <button type="button" className={`nav-group ${isOpen ? 'open' : ''}`} onClick={() => toggleGroup(g)}>
                  <span>{g}</span>
                  {!isOpen && badge > 0 && <span className="nav-badge">{badge}</span>}
                  <span className="nav-caret">{isOpen ? '▾' : '◂'}</span>
                </button>
                {isOpen && items.map((n) => (
                  <Link key={n.href} href={n.href} className={pathname === n.href ? 'active' : ''} onClick={() => setMenuOpen(false)}>
                    <span>{n.icon} {n.label}</span>
                    {n.href === '/review' && reviewCount > 0 && (
                      <span className="nav-badge">{reviewCount}</span>
                    )}
                    {n.href === '/lowstock' && lowCount > 0 && (
                      <span className="nav-badge">{lowCount}</span>
                    )}
                    {n.href === '/store-orders' && storeNew > 0 && (
                      <span className="nav-badge">{storeNew}</span>
                    )}
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="foot">
          {!cloud ? '💾 تخزين محلي (فعّل السحابة من الإعدادات)'
            : health.failing ? (
              <span style={{ color: '#fca5a5' }}>
                ⚠️ السحابة مش بترد — الشغل محفوظ على الجهاز
                {health.pending > 0 ? ` · ${health.pending} مستني يترفع` : ''}
              </span>
            ) : health.lastOk ? `☁️ متزامن · آخر مزامنة ${fmtTime(health.lastOk)}`
            : '☁️ بيتصل بالسحابة...'}
        </div>
      </aside>
      {lookOpen && (
        <div className="dlg-overlay no-print" onMouseDown={(e) => { if (e.target === e.currentTarget) setLookOpen(false); }}>
          <div className="dlg-box look-box" role="dialog" aria-label="شكل البرنامج">
            <h3>🎨 شكل البرنامج على الجهاز ده</h3>
            <LookControls />
            <button className="btn-accent" style={{ marginTop: 12 }} onClick={() => setLookOpen(false)}>تمام</button>
          </div>
        </div>
      )}
      <div className="main">
        <header className="topbar no-print">
          <button className="menu-btn" title="القايمة" onClick={() => setMenuOpen(true)}>☰</button>
          {pathname !== '/' && !cashOnly && (
            <button className="back-btn" title="رجوع للصفحة اللي قبلها" onClick={goBack}>↩ رجوع</button>
          )}
          <div className="title">{current ? (navLabel(current, s.ui) !== current.label ? navLabel(current, s.ui) : current.title) : s.companyName}</div>
          <div className="meta">
            <GlobalSearch />
            <select
              className="printer-select"
              title="اختيار الطابعة"
              value={printerName}
              onChange={(e) => {
                setPrinterName(e.target.value);
                setPrinter(e.target.value);
              }}
            >
              <option value="">🖨️ الطابعة الافتراضية</option>
              {printers.map((p) => <option key={p} value={p}>🖨️ {p}</option>)}
            </select>
            <span>📅 {fmtDate(new Date().toISOString(), s.arabicDigits)}</span>
            <button className="btn-sm" title={dark ? 'الوضع النهاري' : 'الوضع الليلي'} onClick={() => saveDeviceLook({ ...look, theme: dark ? 'light' : 'dark' })}>
              {dark ? '☀️' : '🌙'}
            </button>
            <button className="btn-sm" title="شكل البرنامج على الجهاز ده" aria-label="شكل البرنامج" onClick={() => setLookOpen(true)}>🎨</button>
            <button
              className="btn-sm"
              onClick={() => {
                sessionStorage.removeItem('saqqa_authed');
                sessionStorage.removeItem('saqqa_role');
                sessionStorage.removeItem('saqqa_cashier_name');
                sessionStorage.removeItem(TRAIL_KEY);
                router.replace('/login');
              }}
            >
              🔒 خروج
            </button>
          </div>
        </header>
        {cloud && needLogin && (
          <div className="sync-alert no-print">
            <span>🔐 الجهاز ده محتاج يدخل تاني وهو متصل بالنت عشان يكمّل مزامنة — شغلك محفوظ على الجهاز ومش هيضيع.</span>
            <button className="btn-sm" onClick={() => {
              sessionStorage.removeItem('saqqa_authed');
              sessionStorage.removeItem('saqqa_role');
              sessionStorage.removeItem('saqqa_cashier_name');
                sessionStorage.removeItem(TRAIL_KEY);
              router.replace('/login');
            }}>🔑 دخول تاني</button>
          </div>
        )}
        {cloud && !needLogin && (() => {
          // تنبيه واضح لو الجهاز ده بقاله كتير مارفعش شغله — بدل ما المشكلة تتكشف متأخر
          const now = Date.now();
          const oldAge = health.oldestPending ? now - new Date(health.oldestPending).getTime() : 0;
          const okAge = health.lastOk ? now - new Date(health.lastOk).getTime() : 0;
          const stuck = health.pending > 0 && oldAge > 30 * 60000;
          const stale = !stuck && health.lastOk && okAge > 3 * 3600000;
          if (!stuck && !stale) return null;
          const ago = (ms) => (ms >= 86400000 ? `${Math.floor(ms / 86400000)} يوم` : ms >= 3600000 ? `${Math.floor(ms / 3600000)} ساعة` : `${Math.floor(ms / 60000)} دقيقة`);
          return (
            <div className="sync-alert no-print">
              <span>
                ⚠️ {stuck
                  ? `الجهاز ده عليه ${health.pending} عملية مارفعتش للسحابة من ${ago(oldAge)} — الأجهزة التانية مش شايفاها.`
                  : `الجهاز ده ماتزامنش مع السحابة من ${ago(okAge)} — ممكن يكون مش شايف شغل الأجهزة التانية.`}
                {' '}اتأكد من النت. (الشغل محفوظ على الجهاز)
              </span>
              <button className="btn-sm" onClick={async () => {
                await flushPending({ force: true });
                await syncPull();
                setHealth(cloudHealth());
              }}>🔄 جرّب دلوقتي</button>
            </div>
          );
        })()}
        <div className="content">{children}</div>
      </div>
    </div>
  );
}

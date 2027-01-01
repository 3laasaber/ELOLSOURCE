// Service Worker لنظام كاشير السقا — شغل كامل بدون إنترنت
// استراتيجية: الملفات الثابتة (chunks/صور/خطوط) من الكاش أولاً (أسرع + مضمونة أوف لاين)
// الصفحات: الشبكة أولاً وحفظ نسخة، ولو النت قاطع نرجع للنسخة المحفوظة
const CACHE = 'saqqa-pos-v7'; // v7: الكاش القديم كان ممكن يكون فيه بيانات تنقّل (RSC) مكان صفحة الاستعلام

// كل صفحات البرنامج بتتخزّن مقدماً أول تشغيل أونلاين — عشان تشتغل أوف لاين حتى لو معدّتش عليها
const ROUTES = [
  '/', '/pos', '/login', '/invoices', '/products', '/customers', '/payments',
  '/reps', '/expenses', '/returns', '/purchases', '/order', '/statement',
  '/stocktake', '/dayclose', '/audit', '/barcodes', '/reports', '/whatsapp',
  '/settings', '/admin', '/accountant', '/inquiry', '/rep', '/item', '/quotes',
  '/cheques', '/staff', '/offers', '/complete', '/top-customers',
  '/kits', '/waste', '/targets', '/capital', '/tasks',
  '/logo.jpg', '/icon-192.png', '/icon-512.png', '/manifest.json', '/rep-manifest.json',
];

// صفحة المندوب: بتتفتح من الكاش على طول (أسرع + شغالة من غير نت)
// والتحديث بيتسحب ورا الكواليس ويستنى لفتحة الشعب الجاية
const REP_ROUTES = ['/inquiry', '/rep'];

// الصفحة من غير ملفاتها مابتفتحش أوف لاين: بننزّل ملفاتها كلها الأول، وبعدها بس نبدّل النسخة المحفوظة.
// (بعد أي تحديث للموقع، لو النت قطع في النص المندوب بيفضل على النسخة القديمة الكاملة)
async function savePage(cache, path, res) {
  const html = await res.clone().text();
  const files = new Set((html.match(/static\/(?:chunks|css|media)\/[^"'\\\s<>?]+?\.(?:js|css|woff2?)/g) || []).map((f) => '/_next/' + f));
  await Promise.all([...files].map(async (f) => { if (!(await cache.match(f))) await cache.add(f); }));
  await cache.put(path, res);
}

// موبايل المندوب اللي كان عليه النسخة القديمة: صفحتها بتفتح من الكاش، فبنبدّلها وهي مفتوحة أول ما الجديدة تجهز
const MOVED = '/__rep-app';
let upgrade = false;

self.addEventListener('install', (e) => {
  upgrade = !!self.registration.active;
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      // نخزّن كل صفحة لوحدها — لو صفحة فشلت منوقفش الباقي
      Promise.all(ROUTES.map((u) => (REP_ROUTES.includes(u)
        ? fetch(u, { cache: 'no-cache' }).then((res) => (res.ok && isHtml(res) ? savePage(cache, u, res) : null))
        : cache.add(u)).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

async function dropOldCaches() {
  const old = (await caches.keys()).filter((k) => k.startsWith('saqqa-pos-') && k !== CACHE);
  await Promise.all(old.map((k) => caches.delete(k)));
  await self.clients.claim();
  const cache = await caches.open(CACHE);
  const first = !(await cache.match(MOVED));
  if (first) await cache.put(MOVED, new Response('1'));
  return old.length > 0 || (first && upgrade);
}

self.addEventListener('activate', (e) => {
  const done = dropOldCaches();
  e.waitUntil(done);
  // إعادة فتح الصفحة لازم تحصل برّه waitUntil: طلبات الصفحة بتستنى التفعيل يخلص، ولو التفعيل مستنيها الاتنين بيقفوا والشاشة تفضل بيضا
  done.then(async (reopen) => {
    if (!reopen) return;
    for (const w of await self.clients.matchAll({ type: 'window' })) {
      if (new URL(w.url).pathname === '/inquiry') w.navigate(w.url).catch(() => {});
    }
  }).catch(() => {});
});

const isStatic = (url) =>
  url.pathname.startsWith('/_next/static/') ||
  url.host === 'fonts.googleapis.com' ||
  url.host === 'fonts.gstatic.com' ||
  /\.(js|css|png|jpg|jpeg|webp|svg|woff2?|ico)$/.test(url.pathname);

// طلبات التنقّل الداخلي في Next.js (RSC) — دي بيانات مش صفحة، مانخزّنهاش أبداً
// (لو اتخزنت مكان الصفحة، الصفحة بتفتح كلام غريب بدل الشاشة)
const isRsc = (req, url) =>
  url.searchParams.has('_rsc') || req.headers.get('RSC') === '1' || req.headers.has('Next-Router-Prefetch') ||
  req.headers.has('Next-Router-State-Tree');
const isHtml = (res) => (res.headers.get('Content-Type') || '').includes('text/html');

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin === location.origin && isRsc(e.request, url)) return; // الشبكة مباشرة

  // الملفات الثابتة (بأسماء فيها hash فمبتتغيّرش): من الكاش أولاً — أسرع ومضمونة أوف لاين
  if (isStatic(url)) {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(e.request);
        if (hit) return hit;
        try {
          const res = await fetch(e.request);
          if (res.ok || res.type === 'opaque') cache.put(e.request, res.clone());
          return res;
        } catch {
          return hit || Response.error();
        }
      })
    );
    return;
  }

  if (url.origin !== location.origin) return; // مانتدخلش في Supabase أو بوابة الواتساب

  // صفحة المندوب: الكاش الأول عشان تفتح فوراً حتى والنت ضعيف، والتحديث ورا الكواليس
  if (REP_ROUTES.includes(url.pathname) && e.request.mode === 'navigate') {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        let hit = await cache.match(url.pathname);
        if (hit && !isHtml(hit)) { await cache.delete(url.pathname); hit = null; } // نسخة بايظة
        const net = fetch(e.request)
          .then((res) => {
            if (res.ok && isHtml(res)) e.waitUntil(savePage(cache, url.pathname, res.clone()).catch(() => {}));
            return res;
          })
          .catch(() => null);
        e.waitUntil(net);
        return hit || (await net) || new Response('غير متصل بالإنترنت', {
          status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
    );
    return;
  }

  // الصفحات: الشبكة أولاً (عشان أحدث نسخة) ولو النت قاطع نرجع للمخزّن
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      try {
        const res = await fetch(e.request);
        if (res.ok && isHtml(res)) cache.put(e.request, res.clone());
        return res;
      } catch {
        const hit = await cache.match(e.request) || await cache.match(url.pathname);
        if (hit && (e.request.mode !== 'navigate' || isHtml(hit))) return hit;
        if (e.request.mode === 'navigate') {
          // أي صفحة اتفتحت أوف لاين ومش متخزّنة → نرجّع أقرب صفحة مخزّنة
          const shell = (await cache.match('/pos')) || (await cache.match('/')) || (await cache.match('/login'))
            || (await cache.match('/inquiry'));
          if (shell) return shell;
        }
        return new Response('غير متصل بالإنترنت', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })
  );
});

// الصفحة بتبعت لنا لستة الملفات اللي حمّلتها فعلاً (chunks وخطوط) عشان نخزّنها
// — من غير كده أول فتحة أوف لاين بتلاقي الصفحة متخزنة بس ملفاتها لأ
self.addEventListener('message', (e) => {
  if (e.data?.type !== 'warm' || !Array.isArray(e.data.urls)) return;
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(e.data.urls.map((u) => cache.match(u).then((hit) => (hit ? null : cache.add(u).catch(() => {})))))
    )
  );
});

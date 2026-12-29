// شكل البرنامج: ألوان وخط وحجم وليل/نهار. كل جهاز ليه شكله، ولو ماتظبطش بياخد الشكل العام من الإعدادات.
export const LOOK_KEY = 'saqqa_look';
export const COLORS = [
  { name: 'البرتقالي الأصلي', brand: '#1e3a5f', accent: '#f26a1b' },
  { name: 'أزرق', brand: '#12355b', accent: '#1d6fd1' },
  { name: 'أخضر', brand: '#143d2b', accent: '#1a8a4e' },
  { name: 'نبيتي', brand: '#4a1524', accent: '#b8324f' },
  { name: 'بنفسجي', brand: '#2f2354', accent: '#7747c9' },
  { name: 'تركواز', brand: '#0f3d45', accent: '#0d8a96' },
  { name: 'بني ودهبي', brand: '#3d2b1a', accent: '#b07a16' },
  { name: 'رمادي هادي', brand: '#2b333d', accent: '#5a6b7f' },
];
export const FONTS = {
  Cairo: 'القاهرة', Tajawal: 'تجوّل', Almarai: 'المراعي', system: 'خط الجهاز',
};
export const DEFAULT_LOOK = { brand: COLORS[0].brand, accent: COLORS[0].accent, zoom: 100, font: 'Cairo', theme: 'light', density: 'normal', tiles: 'normal', nav: 'groups' };

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const lighten = (h, by) => hex(rgb(h).map((v) => v + (255 - v) * by));
const darken = (h, by) => hex(rgb(h).map((v) => v * (1 - by)));
function onWhite(h) {
  const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
// الكلام اللي فوق اللون أبيض، فاللون الفاتح بيتغمّق لحد ما يتقري
export function readable(h, min) {
  let c = /^#[0-9a-f]{6}$/i.test(h || '') ? h : '#1e3a5f';
  for (let i = 0; i < 40 && onWhite(c) < min; i++) c = darken(c, 0.06);
  return c;
}

export function deviceLook() {
  try { return JSON.parse(localStorage.getItem(LOOK_KEY) || 'null'); } catch { return null; }
}
export function getLook(settings) {
  const own = deviceLook();
  const look = { ...DEFAULT_LOOK, ...(own || settings?.ui?.look || {}) };
  // زرار القمر القديم كان بيحفظ لوحده
  if (!own?.theme) { const old = localStorage.getItem('saqqa_theme'); if (old) look.theme = old; }
  return look;
}
export function saveDeviceLook(look) {
  localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  localStorage.setItem('saqqa_theme', look.theme);
  window.dispatchEvent(new Event('saqqa-ui'));
}
export function clearDeviceLook() {
  localStorage.removeItem(LOOK_KEY);
  localStorage.removeItem('saqqa_theme');
  window.dispatchEvent(new Event('saqqa-ui'));
}
export const isDark = (look) => look.theme === 'dark' || (look.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);

// بيتطبق على صفحات البرنامج بس — الفواتير المطبوعة وصفحات العملاء بتفضل بشكلها
export function applyLook(look) {
  const root = document.documentElement;
  const vars = ['--brand', '--brand-dark', '--brand-text', '--accent', '--accent-dark', '--ui-zoom', '--ui-font'];
  if (!look) {
    vars.forEach((v) => root.style.removeProperty(v));
    ['density', 'tiles', 'nav'].forEach((k) => root.removeAttribute(`data-${k}`));
    root.dataset.theme = localStorage.getItem('saqqa_theme') === 'dark' ? 'dark' : 'light';
    return;
  }
  const set = (k, v, on) => (on ? root.style.setProperty(k, v) : root.style.removeProperty(k));
  const brand = readable(look.brand, 5);
  const accent = readable(look.accent, 2.9);
  const custom = look.brand !== DEFAULT_LOOK.brand;
  set('--brand', brand, custom);
  set('--brand-dark', darken(brand, 0.3), custom);
  set('--brand-text', isDark(look) ? lighten(accent, 0.5) : brand, custom);
  set('--accent', accent, look.accent !== DEFAULT_LOOK.accent);
  set('--accent-dark', darken(accent, 0.15), look.accent !== DEFAULT_LOOK.accent);
  const z = Math.max(80, Math.min(140, Number(look.zoom) || 100));
  set('--ui-zoom', String(z / 100), z !== 100);
  const font = FONTS[look.font] ? look.font : 'Cairo';
  set('--ui-font', font === 'system' ? "system-ui, 'Segoe UI', Tahoma, sans-serif" : `'${font}', 'Cairo', 'Segoe UI', Tahoma, sans-serif`, font !== 'Cairo');
  if (font === 'Tajawal' || font === 'Almarai') loadFont(font);
  root.dataset.density = look.density;
  root.dataset.tiles = look.tiles;
  root.dataset.nav = look.nav;
  root.dataset.theme = isDark(look) ? 'dark' : 'light';
}
function loadFont(font) {
  const id = `font-${font}`;
  if (document.getElementById(id)) return;
  const l = document.createElement('link');
  l.id = id; l.rel = 'stylesheet';
  l.href = `https://fonts.googleapis.com/css2?family=${font}:wght@400;700;800&display=swap`;
  document.head.appendChild(l);
}

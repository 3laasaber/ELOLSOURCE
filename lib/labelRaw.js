// الطباعة المباشرة للاستيكر: البرنامج بيرسم الاستيكر نقطة بنقطة ويبعته للطابعة بلغتها،
// فمقاس الورق والاتجاه والتكبير اللي في إعدادات الويندوز مالهمش أي دخل.
export const LANGS = { phomemo: 'Phomemo (M110 و M110S و M120)', tspl: 'Xprinter / HPRT / TSC', zpl: 'Zebra' };
export const DEFAULT_RAW = { v: 2, on: true, printer: '', lang: 'phomemo', dpi: 203, gap: 3, density: 10 };
// النوع من اسم الطابعة في الويندوز. الاسم المجهول = Phomemo لأنها طابعة الاستيكر اللي في المحل
export function guessLang(name) {
  if (/zebra|zdesigner|zpl/i.test(name)) return 'zpl';
  if (/xprinter|\bxp-|hprt|\btsc\b|gprinter|tspl/i.test(name)) return 'tspl';
  return 'phomemo';
}
export const canRaw = () => typeof window !== 'undefined' && !!window.electronAPI?.printRaw;

const FONT = "'Cairo', 'Segoe UI', Tahoma, sans-serif";
const PT = 25.4 / 72; // مم

function fitOne(ctx, text, weight, px, maxW, min) {
  let s = px;
  do { ctx.font = `${weight} ${s}px ${FONT}`; if (ctx.measureText(text).width <= maxW) break; s -= 0.5; } while (s > min);
  return s;
}
function wrapTwo(ctx, text, maxW) {
  const words = text.split(/\s+/).filter(Boolean);
  let first = '';
  let i = 0;
  while (i < words.length && ctx.measureText((first + ' ' + words[i]).trim()).width <= maxW) first = (first + ' ' + words[i++]).trim();
  return first ? [first, words.slice(i).join(' ')].filter(Boolean) : null;
}

// بيرسم الاستيكر معدول. كل القياسات بنقط الطابعة
function drawUpright({ size, dpmm, bars, code, name, co, price, fine }) {
  const W = Math.round(size.w * dpmm);
  const H = Math.round(size.h * dpmm);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const padX = Math.round(1.5 * dpmm);
  const padY = Math.round(1.2 * dpmm);
  const maxW = W - padX * 2;
  const min = 1.6 * dpmm; // أصغر خط بيتقري
  const px = (pt) => pt * PT * dpmm;
  const line = (text, y, h, dir = 'rtl') => { ctx.direction = dir; ctx.fillText(text, W / 2, y + h / 2); };
  let top = padY;
  let bottom = H - padY;
  if (co) {
    const s = fitOne(ctx, co, 800, px(fine.coPt), maxW, min);
    line(co, top, s * 1.25); top += s * 1.25;
  }
  if (name) {
    let s = px(fine.namePt);
    let lines;
    for (; ; s -= 0.5) {
      ctx.font = `700 ${s}px ${FONT}`;
      lines = wrapTwo(ctx, name, maxW);
      if (s <= min || (lines && lines.every((l) => ctx.measureText(l).width <= maxW))) break;
    }
    for (const l of lines || [name]) { line(l, top, s * 1.2); top += s * 1.2; }
  }
  if (price) {
    const s = fitOne(ctx, price, 900, px(fine.pricePt), maxW, min);
    bottom -= s * 1.2; line(price, bottom, s * 1.2);
  }
  if (fine.showCode) {
    const s = px(7);
    ctx.font = `700 ${s}px monospace`;
    bottom -= s * 1.1; line(code, bottom, s * 1.1, 'ltr');
  }
  // كل خط سُمكه عدد صحيح من النقط، ومساحة بيضا ١٠ خطوط على الجنبين عشان القارئ
  const roomy = Math.floor(W / (bars.length + 14));
  const fits = Math.floor((W - 2 * dpmm) / bars.length);
  const dots = Math.min(Math.round(fine.bar * dpmm / 8), roomy >= 2 ? roomy : fits);
  const y = Math.ceil(top + 0.4 * dpmm);
  const h = Math.floor(bottom - 0.4 * dpmm) - y;
  const problem = dots < 1 ? 'الباركود أطول من عرض الاستيكر' : h < 3 * dpmm ? 'مفيش مكان للباركود، صغّر الخط أو شيل سطر' : '';
  if (!problem) {
    const x = Math.floor((W - dots * bars.length) / 2);
    for (let i = 0; i < bars.length; i++) if (bars[i] === '1') ctx.fillRect(x + i * dots, y, dots, h);
  }
  return { canvas: c, problem };
}

// اللف والمراية بنفس معنى اختيارات شاشة المعاينة
function turnCanvas(src, rot, mirror) {
  if (!rot && !mirror) return src;
  const side = rot === 90 || rot === 270;
  const c = document.createElement('canvas');
  c.width = side ? src.height : src.width;
  c.height = side ? src.width : src.height;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  if (mirror) ctx.scale(-1, 1);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

export async function renderLabel({ product, price, size, rot, mirror, fine, co, dpi }) {
  const JsBarcode = (await import('jsbarcode')).default;
  await document.fonts?.load?.(`800 20px Cairo`, 'سعر');
  await document.fonts?.ready;
  const code = String(product.barcode || product.code);
  const enc = {};
  JsBarcode(enc, code, { format: 'CODE128' });
  const bars = enc.encodings.map((e) => e.data).join('');
  const dpmm = dpi / 25.4;
  const { canvas, problem } = drawUpright({ size, dpmm, bars, code, name: fine.showName ? product.name : '', co, price, fine });
  const out = turnCanvas(canvas, rot, mirror);
  // أبيض وأسود صريح: اللي في المعاينة هو اللي هيتحرق على الورق بالظبط
  const ctx = out.getContext('2d');
  const img = ctx.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < img.data.length; i += 4) { const v = img.data[i] < 150 ? 0 : 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; }
  ctx.putImageData(img, 0, 0);
  return { canvas: out, img, problem };
}

// صورة النقط لبايتات: bit لكل نقطة. cut = اللي بيتشال من الشمال/فوق لما التحريك بالسالب
function pack(img, cutX, cutY, blackBit) {
  const w = img.width - cutX;
  const h = img.height - cutY;
  const row = Math.ceil(w / 8);
  const out = new Uint8Array(row * h).fill(blackBit ? 0 : 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (img.data[((y + cutY) * img.width + x + cutX) * 4] === 0) out[y * row + (x >> 3)] ^= 128 >> (x & 7);
  }
  return { out, row, w, h };
}

// Phomemo M110: أوامر خاصة بيها (مابتفهمش TSPL، بتطلّع ورق فاضي). bit بـ1 = نقطة سودا.
// السطر لازم يبقى بعرض الاستيكر بالظبط والطابعة هي اللي بتحطه على الورق: في الـ M110S الرول
// ماشي على الحيطة اليمين، فالسطر الكامل (٣٨٤ نقطة) بيطلع مزحزح.
const PHOMEMO_HEAD = 384; // ٤٨ مم
function phomemoLabel(img, ox, oy, gap, density) {
  const w = Math.min(img.width, PHOMEMO_HEAD);
  const cut = Math.floor((img.width - w) / 2); // استيكر ٥٠ مم: بيتقص مللي من كل ناحية
  const row = Math.ceil(w / 8);
  const h = img.height;
  const head = [0x1b, 0x4e, 0x0d, 5, 0x1b, 0x4e, 0x04, density, 0x1f, 0x11, gap > 0 ? 0x0a : 0x0b, 0x1d, 0x76, 0x30, 0, row & 255, row >> 8, h & 255, h >> 8];
  const foot = [0x1f, 0xf0, 0x05, 0x00, 0x1f, 0xf0, 0x03, 0x00];
  const out = new Uint8Array(head.length + row * h + foot.length);
  out.set(head);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x + cut - ox;
    const sy = y - oy;
    if (sx < 0 || sy < 0 || sx >= img.width || sy >= h) continue;
    if (img.data[(sy * img.width + sx) * 4] === 0) out[head.length + y * row + (x >> 3)] |= 128 >> (x & 7);
  }
  out.set(foot, head.length + row * h);
  return out;
}

// labels = [{ img, count }] كلهم بنفس المقاس
export function buildJob(labels, { page, dx, dy, lang, dpi, gap, density }) {
  const dpmm = dpi / 25.4;
  const enc = new TextEncoder();
  const parts = [];
  const text = (t) => parts.push(enc.encode(t));
  const ox = Math.round(dx * dpmm);
  const oy = Math.round(dy * dpmm);
  if (lang === 'tspl') text(`\r\nSIZE ${page.w} mm,${page.h} mm\r\nGAP ${gap} mm,0 mm\r\nDIRECTION 0,0\r\nREFERENCE 0,0\r\nOFFSET 0 mm\r\nDENSITY ${density}\r\n`);
  for (const { img, count } of labels) {
    if (lang === 'phomemo') {
      const one = phomemoLabel(img, ox, oy, gap, density);
      for (let i = 0; i < count; i++) parts.push(one);
      continue;
    }
    const b = pack(img, Math.max(0, -ox), Math.max(0, -oy), lang === 'zpl');
    const x = Math.max(0, ox);
    const y = Math.max(0, oy);
    if (lang === 'zpl') {
      let hex = '';
      for (const v of b.out) hex += v.toString(16).padStart(2, '0');
      text(`~SD${String(Math.min(30, density * 2)).padStart(2, '0')}\n^XA^MNY^PON^PMN^LH0,0^LS0^LT0^PW${img.width}^LL${img.height}^FO${x},${y}^GFA,${b.out.length},${b.out.length},${b.row},${hex.toUpperCase()}^FS^PQ${count}^XZ\n`);
    } else {
      text(`CLS\r\nBITMAP ${x},${y},${b.row},${b.h},0,`);
      parts.push(b.out);
      text(`\r\nPRINT 1,${count}\r\n`);
    }
  }
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}

// الطابعة تمشّي كام استيكر وتقيس المسافة بينهم بنفسها
export function calibrateJob({ page, gap, lang }) {
  return new TextEncoder().encode(lang === 'zpl' ? '~JC\n' : `\r\nSIZE ${page.w} mm,${page.h} mm\r\nGAP ${gap} mm,0 mm\r\nGAPDETECT\r\n`);
}

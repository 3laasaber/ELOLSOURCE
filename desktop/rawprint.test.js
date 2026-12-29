// بيتشغل على ويندوز في GitHub Actions: طابعة وهمية بتكتب في ملف، ولازم الملف يطلع زي اللي اتبعت بالحرف
const assert = require('assert');
const fs = require('fs');
const { printRaw } = require('./rawprint');

(async () => {
  const [printer, file] = process.argv.slice(2);
  const data = Buffer.concat([Buffer.from('\r\nSIZE 38 mm,25 mm\r\nCLS\r\nBITMAP 0,0,38,200,0,'), Buffer.from(Array.from({ length: 150000 }, (_, i) => (i * 7) % 256)), Buffer.from('\r\nPRINT 1,1\r\n')]);
  const r = await printRaw(printer, data);
  assert.deepStrictEqual(r, { ok: true });
  let got = Buffer.alloc(0);
  for (let i = 0; i < 40 && got.length < data.length; i++) {
    await new Promise((x) => setTimeout(x, 500));
    try { got = fs.readFileSync(file); } catch {}
  }
  assert.ok(got.equals(data), `printed ${got.length} bytes, sent ${data.length}`);
  const bad = await printRaw('مفيش طابعة كده', data);
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.error);
  console.log('OK', data.length, 'bytes identical; missing printer →', bad.error);
})().catch((e) => { console.error(e); process.exit(1); });

// الطريق كامل على ويندوز: صفحة جوه برنامج الكمبيوتر الحقيقي → preload → main → الطابعة
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const [printer, file] = process.argv.slice(2);
const cfg = path.join(__dirname, 'config.json');
const old = fs.readFileSync(cfg);
const sent = Buffer.from(Array.from({ length: 9000 }, (_, i) => (i * 13) % 256));
const page = `<meta charset="utf-8"><script>(async () => {
  const p = ${JSON.stringify(printer)};
  const data = Uint8Array.from({ length: 9000 }, (_, i) => (i * 13) % 256);
  const out = { printers: await electronAPI.getPrinters(), ok: await electronAPI.printRaw(p, data), missing: await electronAPI.printRaw('nope', data), bad: await electronAPI.printRaw(p, 'text') };
  await fetch('/done', { method: 'POST', body: JSON.stringify(out) });
})().catch((e) => fetch('/done', { method: 'POST', body: JSON.stringify({ error: String(e) }) }));</script>`;

let app;
const finish = (code) => { fs.writeFileSync(cfg, old); if (app) app.kill(); process.exit(code); };
const srv = http.createServer((req, res) => {
  if (req.url !== '/done') { res.setHeader('content-type', 'text/html'); res.end(page); return; }
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', async () => {
    res.end();
    try {
      const r = JSON.parse(body);
      console.log(JSON.stringify(r));
      assert.ok(r.printers.includes(printer));
      assert.deepStrictEqual(r.ok, { ok: true });
      assert.strictEqual(r.missing.ok, false);
      assert.strictEqual(r.bad.ok, false);
      let got = Buffer.alloc(0);
      for (let i = 0; i < 40 && !got.equals(sent); i++) { await new Promise((x) => setTimeout(x, 500)); try { got = fs.readFileSync(file); } catch {} }
      assert.ok(got.equals(sent), `printed ${got.length} bytes, sent ${sent.length}`);
      console.log('OK app → printer identical');
      finish(0);
    } catch (e) { console.error(e); finish(1); }
  });
}).listen(8099, '127.0.0.1', () => {
  fs.writeFileSync(cfg, JSON.stringify({ url: 'http://127.0.0.1:8099/', title: 'test' }));
  app = spawn(require('electron'), ['.'], { cwd: __dirname, stdio: 'inherit' });
});
setTimeout(() => { console.error('timeout'); finish(1); }, 120000);

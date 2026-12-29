// بيبعت بايتات خام للطابعة عن طريق الويندوز من غير ما الدرايفر يعيد رسمها (نوع RAW)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PS = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class SaqqaRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
  public static void Send(string printer, byte[] data) {
    IntPtr h;
    Check(OpenPrinter(printer, out h, IntPtr.Zero));
    try {
      var di = new DOCINFO { pDocName = "Saqqa Label", pDataType = "RAW" };
      int job = StartDocPrinter(h, 1, di);
      if (job == 0 && Marshal.GetLastWin32Error() == 1804) { di.pDataType = "XPS_PASS"; job = StartDocPrinter(h, 1, di); }
      Check(job != 0);
      try {
        Check(StartPagePrinter(h));
        int at = 0;
        while (at < data.Length) {
          var chunk = new byte[Math.Min(65536, data.Length - at)];
          Array.Copy(data, at, chunk, 0, chunk.Length);
          int w;
          Check(WritePrinter(h, chunk, chunk.Length, out w));
          if (w <= 0) throw new Exception("printer accepted no data");
          at += w;
        }
        Check(EndPagePrinter(h));
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
try {
  [SaqqaRaw]::Send($env:SAQQA_PRINTER, [IO.File]::ReadAllBytes($env:SAQQA_FILE))
  [Console]::Out.Write('OK')
} catch {
  $e = $_.Exception
  while ($e.InnerException) { $e = $e.InnerException }
  [Console]::Out.Write('ERR ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($e.Message)))
  exit 1
}
`;

function printRaw(printer, data) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, error: 'الطباعة المباشرة على ويندوز بس' });
  return new Promise((resolve) => {
    let dir;
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saqqa-label-'));
      fs.writeFileSync(path.join(dir, 'job.bin'), data);
    } catch (e) { resolve({ ok: false, error: e.message }); return; }
    const done = (r) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} resolve(r); };
    // الاسم والملف في متغيرات بيئة مش جوه الأمر، فأي اسم طابعة (عربي أو فيه علامات) آمن
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], {
      windowsHide: true, timeout: 60000, env: { ...process.env, SAQQA_PRINTER: printer, SAQQA_FILE: path.join(dir, 'job.bin') },
    });
    let out = '';
    ps.stdout.on('data', (d) => { out += d; });
    ps.stderr.resume();
    ps.on('error', (e) => done({ ok: false, error: e.message }));
    ps.on('close', () => {
      if (out.trim() === 'OK') return done({ ok: true });
      const m = out.match(/ERR ([A-Za-z0-9+/=]+)/);
      done({ ok: false, error: m ? Buffer.from(m[1], 'base64').toString('utf8') : 'الويندوز ماردّش على أمر الطباعة' });
    });
  });
}

module.exports = { printRaw };

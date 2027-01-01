'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import {
  getSettings,
  saveSettings,
  listInvoices,
  runDailyBackup,
  checkCloudTables,
  cloudLinkHash,
  getCloudConfig,
  setCloudConfig,
  syncPull,
  pushAllToCloud,
  cloudEnabled,
  cleanupDuplicateProducts,
  resetFromCloud,
  listCashiers,
  saveCashier,
  deleteCashier,
} from '@/lib/db';
import { SCHEMA_SQL, DRIVE_SCRIPT, HARDEN_SQL } from '@/lib/setupTexts';
import { num, todayISO } from '@/lib/format';
import InvoiceDoc from '@/components/InvoiceDoc';
import ThermalReceipt from '@/components/ThermalReceipt';
import InvoiceDesignControls from '@/components/InvoiceDesignControls';
import { confirmBox, dangerBox } from '@/lib/ui';
import { serverMode } from '@/lib/auth';
import CredsCard from '@/components/CredsCard';

// فاتورة تجريبية للمعاينة الحية في تخصيص الشكل
const DEMO_INVOICE = {
  number: 9082,
  date: todayISO(),
  payment: 'نقدي',
  customer: { name: 'أحمد محمود', number: 1, address: 'شبين الكوم' },
  items: [
    { code: '41', name: 'طبق فاكهه حفر سيتي مربع', qty: 2, price: 255, total: 510, notes: '' },
    { code: '11', name: 'زباله راتان وطنيه رقم 1', qty: 5, price: 94, total: 470, notes: '' },
    { code: '3840', name: 'طشت سالي شفاف بالرسم 31 خورشيد', qty: 1, price: 38.35, total: 38.35, notes: '' },
  ],
  totals: { subtotal: 1018.35, discount: 0, net: 1018.35, paid: 1018.35, remaining: 0 },
};

// ضغط اللوجو المرفوع لحجم مناسب
function resizeLogo(file, maxSize = 300) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

const INV_TOGGLES = [
  ['showLogo', 'إظهار اللوجو'],
  ['showQr', 'إظهار QR الفاتورة'],
  ['showTime', 'إظهار الوقت'],
  ['showCustomerNo', 'سطر رقم العميل'],
  ['showAddressRow', 'سطر العنوان'],
  ['colCode', 'عمود رقم الصنف'],
  ['colNotes', 'عمود الملاحظات'],
  ['showPageNo', 'ترقيم الصفحات'],
];

// خطوة في معالج الربط — بتتقفل لوحدها لما تخلص عشان الصفحة تفضل نضيفة
function Step({ title, done = false, children }) {
  return (
    <details className="wizard-step" open={!done}>
      <summary style={{ cursor: 'pointer', fontWeight: 700, listStyle: 'none' }}>
        {done ? '✅ ' : ''}{title}
        {done && <span className="badge green" style={{ marginRight: 8 }}>متفعّلة</span>}
      </summary>
      <div style={{ marginTop: 10 }}>{children}</div>
    </details>
  );
}

function CopyBtn({ text, label }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={done ? 'btn-green' : 'btn-accent'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 3000);
        } catch {
          prompt('انسخ من هنا:', text);
        }
      }}
    >
      {done ? '✅ اتنسخ! روح الصقه' : label}
    </button>
  );
}

const PERMS = [
  { key: 'allowPriceEdit', label: 'الكاشير يقدر يعدل سعر الصنف في الفاتورة' },
  { key: 'allowDiscount', label: 'الكاشير يقدر يعمل خصومات' },
  { key: 'allowDeleteInvoice', label: 'الكاشير يقدر يحذف فواتير' },
  { key: 'cashierReports', label: 'الكاشير يشوف التقارير والمبيعات' },
  { key: 'cashierWhatsapp', label: 'الكاشير يدخل صفحة الواتساب' },
  { key: 'showStockInquiry', label: 'إظهار المخزون في صفحة استعلام الأسعار' },
];

export default function AdminPage() {
  const [s, setS] = useState(null);
  const [srv, setSrv] = useState(false); // كلمات السر على السيرفر
  const [msg, setMsg] = useState('');
  const [stats, setStats] = useState({ today: 0, month: 0, count: 0 });
  const [phoneQr, setPhoneQr] = useState('');
  const [invoiceQr, setInvoiceQr] = useState('');
  const [previewPaper, setPreviewPaper] = useState('a4');
  const [previewZoom, setPreviewZoom] = useState(65);
  const [cashDevice, setCashDevice] = useState(false);
  useEffect(()=>{setCashDevice(localStorage.getItem('saqqa_cash_only_device')==='1');},[]);
  const [apkQr, setApkQr] = useState(''); // QR تنزيل تطبيق المندوب
  const [repQr, setRepQr] = useState(''); // QR فتح تطبيق المندوب على طول
  const [tables, setTables] = useState(null); // فحص جداول السحابة
  const [checking, setChecking] = useState(false);
  // إدارة الكاشيرين بأسماء
  const [cashiers, setCashiers] = useState([]);
  const [newCashier, setNewCashier] = useState({ name: '', pin: '' });
  const [cashierMsg, setCashierMsg] = useState('');
  // معالج الربط
  const [wizUrl, setWizUrl] = useState('');
  const [wizKey, setWizKey] = useState('');
  const [wizMsg, setWizMsg] = useState('');
  const [wizBusy, setWizBusy] = useState(false);

  async function connectCloud() {
    if (!wizUrl || !wizKey) { setWizMsg('⚠️ الصق الاتنين الأول'); return; }
    setWizBusy(true);
    setWizMsg('⏳ جاري الاختبار...');
    setCloudConfig(wizUrl, wizKey);
    const ok = await syncPull();
    if (!ok) {
      setWizMsg('❌ مش متوصل — راجع الخطوة 2 (كود الجداول) والصق الرابط والمفتاح تاني');
      setWizBusy(false);
      return;
    }
    setWizMsg('⏳ اتوصلنا! جاري رفع كل الأصناف والفواتير...');
    const push = await pushAllToCloud();
    setWizMsg(push.ok ? `🎉 تمام! اترفع ${push.count} سجل — كل حاجة بقت أونلاين ومتزامنة` : `⚠️ ${push.error || 'مشكلة في الرفع'}`);
    setWizBusy(false);
  }

  function reloadCashiers() { setCashiers(listCashiers()); }

  function addCashier() {
    const r = saveCashier(newCashier);
    if (!r.ok) { setCashierMsg('⚠️ ' + r.reason); return; }
    setNewCashier({ name: '', pin: '' });
    setCashierMsg('✅ اتضاف الكاشير');
    reloadCashiers();
    setS((prev) => ({ ...prev, cashiers: getSettings().cashiers })); // نحدّث الكاشيرين بس من غير ما نلغي أي تعديلات تانية
  }

  async function removeCashier(id, name) {
    if (!(await dangerBox({ message: `حذف الكاشير "${name}"؟\nمش هيقدر يدخل بكلمة سره بعد كده.`, confirmText: 'احذف الكاشير' }))) return;
    deleteCashier(id);
    setCashierMsg('🗑️ اتحذف');
    reloadCashiers();
    setS((prev) => ({ ...prev, cashiers: getSettings().cashiers }));
  }

  useEffect(() => {
    setSrv(serverMode());
    setS(getSettings());
    reloadCashiers();
    const invoices = listInvoices();
    const now = new Date();
    const today = invoices.filter((i) => new Date(i.date).toDateString() === now.toDateString());
    const month = invoices.filter((i) => {
      const d = new Date(i.date);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    setStats({
      today: today.reduce((x, i) => x + (i.totals?.net || 0), 0),
      month: month.reduce((x, i) => x + (i.totals?.net || 0), 0),
      count: invoices.length,
    });
    const st = getSettings();
    const conf = getCloudConfig();
    if (conf) { setWizUrl(conf.url); setWizKey(conf.key); }
    // الـ QR بيشيل إعداد السحابة معاه — الموبايل بيتظبط تلقائياً أول ما يمسحه
    const base = (st.publicBaseUrl || window.location.origin).replace(/\/+$/, '');
    QRCode.toDataURL(base + '/rep' + cloudLinkHash(), { margin: 1, width: 180 }).then(setRepQr).catch(() => {});
    const url = base + '/inquiry' + cloudLinkHash();
    QRCode.toDataURL(url, { margin: 1, width: 180 }).then(setPhoneQr).catch(() => {});
    QRCode.toDataURL('https://t.me/saberalsaka',{margin:4,width:240}).then(setInvoiceQr).catch(()=>{});
    const apk = base + '/app/alsaka-rep.apk';
    QRCode.toDataURL(apk, { margin: 1, width: 180 }).then(setApkQr).catch(() => {});
  }, []);

  // حفظ تلقائي: أي تعديل في الإعدادات بيتخزن لوحده بعد نص ثانية — من غير أزرار
  const skipSave = useRef(true);
  useEffect(() => {
    if (!s) return;
    if (skipSave.current) { skipSave.current = false; return; }
    const t = setTimeout(() => {
      saveSettings(s);
      setMsg('✅ اتحفظ');
      setTimeout(() => setMsg(''), 1500);
    }, 500);
    return () => clearTimeout(t);
  }, [s]);

  if (!s) return null;
  const ar = s.arabicDigits;

  return (
    <div>
      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="stat orange">
          <div className="label">👑 مبيعات اليوم (أدمن فقط)</div>
          <div className="value">{num(stats.today, ar)}</div>
          <div className="sub">{s.currency}</div>
        </div>
        <div className="stat">
          <div className="label">مبيعات الشهر</div>
          <div className="value">{num(stats.month, ar)}</div>
          <div className="sub">{s.currency}</div>
        </div>
        <div className="stat green">
          <div className="label">إجمالي الفواتير</div>
          <div className="value">{num(stats.count, ar)}</div>
        </div>
      </div>

      <div className="grid cols-2">
        {srv && <CredsCard s={s} setS={setS} />}
        {!srv && (
<div className="card">
          <h3>🔐 كلمات السر</h3>
          <div className="grid" style={{ gap: 10 }}>
            <label className="field">
              <span>كلمة سر الكاشير (الدخول العادي)</span>
              <input dir="ltr" value={s.pin} onChange={(e) => setS({ ...s, pin: e.target.value })} />
            </label>
            <label className="field">
              <span>كلمة سر الأدمن (بتفتح كل حاجة)</span>
              <input dir="ltr" value={s.adminPassword} onChange={(e) => setS({ ...s, adminPassword: e.target.value })} />
            </label>
            <label className="field">
              <span>كلمة سر المحاسب (شاشة مالية فقط: تقارير وكشوف وسندات)</span>
              <input dir="ltr" value={s.accountantPassword} onChange={(e) => setS({ ...s, accountantPassword: e.target.value })} />
            </label>
            <label className="field">
              <span>كلمة سر استعلام الأسعار من الموبايل</span>
              <input dir="ltr" value={s.inquiryPassword} onChange={(e) => setS({ ...s, inquiryPassword: e.target.value })} />
            </label>
          </div>
        </div>
        )}

        <div className="card">
          <h3>🎛️ صلاحيات الكاشير</h3>
          <div style={{ display: 'grid', gap: 10 }}>
            {PERMS.map((p) => (
              <label key={p.key} style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto' }}
                  checked={!!s.perms[p.key]}
                  onChange={(e) => setS({ ...s, perms: { ...s.perms, [p.key]: e.target.checked } })}
                />
                {p.label}
              </label>
            ))}
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              أقصى خصم للكاشير:
              <input type="number" min="0" max="100" step="any" style={{ width: 80 }}
                value={s.perms.maxDiscountPct || ''} placeholder="بدون"
                onChange={(e) => setS({ ...s, perms: { ...s.perms, maxDiscountPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } })} />
              ٪ من الفاتورة <span className="muted" style={{ fontSize: 12 }}>(أكتر من كده محتاج كلمة سر الأدمن — فاضي = من غير حد)</span>
            </label>
          </div>
        </div>

        {!srv && (
<div className="card">
          <h3>👥 كاشيرين بأسماء</h3>
          <p className="muted" style={{ marginBottom: 10, fontSize: 13 }}>الفاتورة بتتسجّل باسم الكاشير اللي عملها.</p>
          <table className="tbl" style={{ marginBottom: 10 }}>
            <thead><tr><th>الاسم</th><th>كلمة السر</th><th></th></tr></thead>
            <tbody>
              {cashiers.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b></td>
                  <td dir="ltr">{c.pin}</td>
                  <td style={{ textAlign: 'center' }}>
                    <button className="btn-sm btn-red" onClick={() => removeCashier(c.id, c.name)}>🗑️ حذف</button>
                  </td>
                </tr>
              ))}
              {!cashiers.length && <tr><td colSpan={3} className="muted">مفيش كاشيرين بأسماء — بيدخلوا بكلمة الكاشير العامة</td></tr>}
            </tbody>
          </table>
          <div className="grid cols-3" style={{ gap: 8, alignItems: 'end' }}>
            <label className="field"><span>اسم الكاشير</span>
              <input value={newCashier.name} onChange={(e) => setNewCashier({ ...newCashier, name: e.target.value })} placeholder="مثال: كريم" /></label>
            <label className="field"><span>كلمة سر الدخول</span>
              <input dir="ltr" value={newCashier.pin} onChange={(e) => setNewCashier({ ...newCashier, pin: e.target.value })} placeholder="مثال: 1122" /></label>
            <button className="btn-green" onClick={addCashier}>➕ إضافة كاشير</button>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={!!s.requireNamedCashier}
              onChange={(e) => setS({ ...s, requireNamedCashier: e.target.checked })} />
            إلزام الدخول بكاشير باسمه (إلغاء كلمة الكاشير العامة)
          </label>
          {cashierMsg && <p style={{ marginTop: 8 }}>{cashierMsg}</p>}
        </div>
        )}
      </div>

      <div className="card" style={{ borderTop: '4px solid var(--accent)' }}>
        <h3>🪄 معالج الربط</h3>

        <Step title="1️⃣ المزامنة الأونلاين" done={cloudEnabled()}>
          <ol>
            <li>
              <a className="btn btn-primary btn-sm" href="https://supabase.com/dashboard/sign-up" target="_blank" rel="noreferrer">🌐 افتح موقع Supabase</a>
              &nbsp;← سجل دخول بزرار <b>GitHub</b> ← اضغط <b>New project</b> ← اكتب اسم <b>alsaka</b> وأي باسورد ← <b>Create</b> واستنى دقيقة
            </li>
            <li>
              من القايمة الشمال اختار <b>SQL Editor</b> ← اضغط هنا:&nbsp;
              <CopyBtn text={SCHEMA_SQL} label="📋 انسخ كود الجداول" />
              &nbsp;← الصقه في الصفحة واضغط <b>Run</b>
            </li>
            <li>
              من الترس تحت شمال <b>Project Settings ← API</b> ← انسخ <b>Project URL</b> و <b>anon public</b> والصقهم هنا:
              <div className="grid cols-2" style={{ margin: '8px 0', gap: 8 }}>
                <input dir="ltr" placeholder="https://xxxx.supabase.co" value={wizUrl} onChange={(e) => setWizUrl(e.target.value.trim())} />
                <input dir="ltr" placeholder="eyJhbGciOi..." value={wizKey} onChange={(e) => setWizKey(e.target.value.trim())} />
              </div>
              <button className="btn-green" disabled={wizBusy} onClick={connectCloud}>☁️ تفعيل ورفع كل البيانات</button>
              {wizMsg && <b style={{ marginRight: 10, fontSize: 13 }}>{wizMsg}</b>}
            </li>
          </ol>
        </Step>

        {cloudEnabled() && (
          <Step title="🔒 طبقة حماية إضافية (اختياري)">
            <ol style={{ fontSize: 14 }}>
              <li>Supabase: <b>Authentication ← Providers</b> ← فعّل <b>Anonymous sign-ins</b></li>
              <li>افتح البرنامج على <b>كل أجهزتك</b> مرة</li>
              <li><b>SQL Editor</b> ← <CopyBtn text={HARDEN_SQL} label="📋 انسخ كود التشديد" /> ← الصق و<b>Run</b></li>
            </ol>
            <p className="muted" style={{ fontSize: 12 }}>⚠️ اتبع الترتيب ده — أي جهاز مافتحش البرنامج هيفقد المزامنة لحد ما تفتحه.</p>
          </Step>
        )}

        {wizUrl && wizKey && (
          <Step title="⭐ خلي QR الفاتورة يفتح مع أي عميل للأبد">
            <ol>
              <li>
                <a className="btn btn-primary btn-sm" href="https://vercel.com/alaas-projects-f306dc93/alsaka/settings/environment-variables" target="_blank" rel="noreferrer">
                  🌐 افتح إعدادات موقعك في Vercel
                </a>
                &nbsp;(سجل دخول بجيتهاب لو طلب)
              </li>
              <li>
                في خانة <b>Key</b> اكتب: <code dir="ltr">NEXT_PUBLIC_SUPABASE_URL</code>
                &nbsp;وفي خانة <b>Value</b> الصق: <CopyBtn text={wizUrl} label="📋 انسخ القيمة الأولى" />
                &nbsp;← اضغط <b>Save</b>
              </li>
              <li>
                تاني: <b>Key</b> = <code dir="ltr">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>
                &nbsp;و<b>Value</b> = <CopyBtn text={wizKey} label="📋 انسخ القيمة التانية" />
                &nbsp;← <b>Save</b>
              </li>
              <li>
                <a className="btn btn-primary btn-sm" href="https://vercel.com/alaas-projects-f306dc93/alsaka" target="_blank" rel="noreferrer">
                  🌐 افتح صفحة المشروع
                </a>
                &nbsp;← تاب <b>Deployments</b> ← النقط الثلاثة ⋯ جنب أول واحد ← <b>Redeploy</b> ← واستنى دقيقتين. خلاص! 🎉
              </li>
            </ol>
          </Step>
        )}

        <Step title="2️⃣ نسخة احتياطية يومية على جوجل درايف" done={!!s.backupUrl}>
          <ol>
            <li>
              <a className="btn btn-primary btn-sm" href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">🌐 افتح Google Script</a>
              &nbsp;← سجل بحساب جوجل بتاعك — هيفتح مشروع جديد لوحده
            </li>
            <li>
              امسح الكود اللي في الصفحة و&nbsp;
              <CopyBtn text={DRIVE_SCRIPT} label="📋 انسخ كود الدرايف" />
              &nbsp;والصقه مكانه
            </li>
            <li>
              اضغط <b>Deploy</b> (فوق يمين) ← <b>New deployment</b> ← علامة الترس اختار <b>Web app</b> ←
              خلي <b>Who has access = Anyone</b> ← <b>Deploy</b> ← وافق على التصاريح ← انسخ الرابط اللي طلع والصقه هنا:
              <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
                <input dir="ltr" placeholder="https://script.google.com/macros/s/.../exec" value={s.backupUrl}
                  onChange={(e) => setS({ ...s, backupUrl: e.target.value.trim() })} />
                <button className="btn-green" onClick={async () => {
                  saveSettings({ backupUrl: s.backupUrl });
                  localStorage.removeItem('saqqa_last_backup');
                  await runDailyBackup();
                  setMsg('✅ اتبعتت نسخة تجريبية — بص على الدرايف هتلاقي مجلد SaqqaPOS-Backups');
                }} disabled={!s.backupUrl}>جرّب</button>
              </div>
            </li>
          </ol>
        </Step>

        <Step title="3️⃣ الواتساب" done={!!s.wa?.gatewayUrl}>
          <ol>
            <li>افتح <b>برنامج كاشير السقا</b> على الكمبيوتر</li>
            <li>من القايمة: صفحة <b>💬 واتساب</b> — هيظهر مربع QR</li>
            <li>من موبايل المحل: واتساب ← <b>الأجهزة المرتبطة</b> ← <b>ربط جهاز</b> ← صوّر الـ QR</li>
          </ol>
          <Link href="/whatsapp" className="btn btn-green btn-sm">💬 افتح صفحة الواتساب</Link>
        </Step>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>☁️ نسخ احتياطي يومي على جوجل درايف</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
            بيتبعت نسخة تلقائياً <b>مرة واحدة يومياً</b> على درايف العميل، والسكريبت بيحتفظ بآخر
            <b> 7 نسخ فقط</b> — مساحة ثابتة مش بتزيد. خطوات التفعيل في README (مجلد drive-backup).
          </p>
          <label className="field" style={{ marginBottom: 10 }}>
            <span>رابط سكريبت الدرايف (Apps Script Web App URL)</span>
            <input dir="ltr" placeholder="https://script.google.com/macros/s/.../exec"
              value={s.backupUrl} onChange={(e) => setS({ ...s, backupUrl: e.target.value.trim() })} />
          </label>
          <button className="btn-green" onClick={async () => {
            saveSettings({ backupUrl: s.backupUrl });
            localStorage.removeItem('saqqa_last_backup');
            await runDailyBackup();
            setMsg('✅ تم إرسال نسخة احتياطية الآن');
          }} disabled={!s.backupUrl}>
            ☁️ إرسال نسخة الآن للتجربة
          </button>
        </div>

        <div className="card">
          <h3>🩺 فحص جداول السحابة</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
            أي جدول ناقص معناه إن البيانات دي شغّالة على الجهاز بس ومش بتتزامن.
          </p>
          <button className="btn-primary" disabled={checking} onClick={async () => {
            setChecking(true);
            setTables(await checkCloudTables());
            setChecking(false);
          }}>{checking ? '⏳ بيفحص...' : '🩺 افحص دلوقتي'}</button>

          {tables && (
            <>
              {(() => {
                const missing = tables.filter((t) => t.ok === false);
                const unknown = tables.filter((t) => t.ok === null);
                return (
                  <div style={{ marginTop: 12 }}>
                    {missing.length > 0 && (
                      <p className="red-text" style={{ marginBottom: 8 }}>
                        ⚠️ فيه {missing.length} جدول ناقص — اضغط «📋 انسخ كود الجداول» تحت وشغّله في Supabase
                      </p>
                    )}
                    {missing.length === 0 && unknown.length === 0 && (
                      <p className="badge green" style={{ marginBottom: 8, display: 'inline-block' }}>
                        ✅ كل الجداول موجودة — كل حاجة بتتزامن
                      </p>
                    )}
                    {unknown.length === tables.length ? (
                      <p className="red-text" style={{ marginBottom: 8, lineHeight: 1.8 }}>
                        ⛔ سيرفر Supabase مش بيرد خالص. لو النت عندك شغال، يبقى المشروع غالباً
                        موقوف من Supabase — ادخل supabase.com بالحساب اللي عامل بيه المشروع
                        وشوف هل محتاج تدوس «Restore». البرنامج شغال على الجهاز عادي لحد ما يرجع.
                      </p>
                    ) : unknown.length > 0 && (
                      <p className="muted" style={{ marginBottom: 8 }}>
                        ⏱️ {unknown.length} جدول مارجّعوش رد — جرب الفحص تاني بعد شوية
                      </p>
                    )}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {tables.map((t) => (
                        <span key={t.name} className={`badge ${t.ok === true ? 'green' : t.ok === false ? 'red' : 'orange'}`}>
                          {t.ok === true ? '✅' : t.ok === false ? '❌' : '⏱️'} {t.label}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>

        {!srv && (
<div className="card">
          <h3>🛵 المندوبين وأكوادهم</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
            كل مندوب بيدخل التطبيق بكوده، والطلب والتحصيل بيوصلوك باسمه.
          </p>
          <table className="tbl" style={{ marginBottom: 10 }}>
            <thead><tr><th>الاسم</th><th>الكود</th><th></th></tr></thead>
            <tbody>
              {(s.repUsers || []).map((r, i) => (
                <tr key={i}>
                  <td>
                    <input value={r.name} onChange={(e) => {
                      const list = [...s.repUsers]; list[i] = { ...r, name: e.target.value }; setS({ ...s, repUsers: list });
                    }} />
                  </td>
                  <td>
                    <input dir="ltr" style={{ width: 110 }} value={r.code} onChange={(e) => {
                      const list = [...s.repUsers]; list[i] = { ...r, code: e.target.value.trim() }; setS({ ...s, repUsers: list });
                    }} />
                  </td>
                  <td>
                    <button className="btn-sm btn-red" onClick={() =>
                      setS({ ...s, repUsers: s.repUsers.filter((_, j) => j !== i) })}>🗑️</button>
                  </td>
                </tr>
              ))}
              {!(s.repUsers || []).length && (
                <tr><td colSpan={3} className="muted">مفيش مندوبين — أي حد معاه كلمة سر الاستعلام هيدخل من غير اسم</td></tr>
              )}
            </tbody>
          </table>
          <button className="btn-green" onClick={() =>
            setS({ ...s, repUsers: [...(s.repUsers || []), { name: '', code: '' }] })}>
            ➕ مندوب جديد
          </button>
        </div>
        )}

        <div className="card">
          <h3>🛵 تطبيق المندوب</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
            طلبات وتحصيل وحسابات عملاء وكاش معاه كام — وشغّال من غير نت. كل مندوب بيدخل بكوده ويشوف شغله هو بس.
          </p>
          <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap', textAlign: 'center' }}>
            <div>{repQr && <img src={repQr} alt="QR فتح تطبيق المندوب" style={{ display: 'block' }} />}<b style={{ fontSize: 13 }}>افتحه على طول<br />(أيفون وأندرويد)</b></div>
            <div>{apkQr && <img src={apkQr} alt="QR تنزيل التطبيق" style={{ display: 'block' }} />}<b style={{ fontSize: 13 }}>نزّله كتطبيق<br />(أندرويد)</b></div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <a className="btn" style={{ flex: 1, justifyContent: 'center' }} href="/rep" target="_blank" rel="noreferrer">👀 شوفه</a>
            <a className="btn btn-accent" style={{ flex: 1, justifyContent: 'center' }} href="/app/alsaka-rep.apk" download>⬇️ ملف أندرويد</a>
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.8 }}>
            اللي عنده التطبيق القديم مش محتاج ينزّل حاجة — هيتحوّل للجديد لوحده أول ما يدخل بكوده.
            على الأيفون: افتحه من سفاري ← مشاركة ← «إضافة إلى الشاشة الرئيسية».
          </p>
        </div>

        <div className="card">
          <h3>📱 الدخول من التليفون</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>امسحه بكاميرا الموبايل يفتح صفحة استعلام الأسعار.</p>
          {phoneQr && <img src={phoneQr} alt="QR" style={{ display: 'block', margin: '0 auto' }} />}
          <p style={{ textAlign: 'center', fontSize: 12 }} className="muted" dir="ltr">
            {(s.publicBaseUrl || (typeof window !== 'undefined' ? window.location.origin : '')) + '/inquiry'}
          </p>
          <p style={{ marginTop: 10, fontSize: 13 }}>
            🛒 <b>كتالوج العملاء</b> (شاركه مع عملائك — يتفرجوا ويطلبوا واتساب):
          </p>
          <p style={{ fontSize: 12 }} className="muted" dir="ltr">
            {(s.publicBaseUrl || (typeof window !== 'undefined' ? window.location.origin : '')) + '/catalog' + cloudLinkHash()}
          </p>
        </div>
      </div>

      <div className="card">
        <h3>أجهزة البيع وشاشة الأسعار</h3>
        <label style={{display:"flex",gap:8,alignItems:"center"}}><input type="checkbox" style={{width:"auto"}} checked={cashDevice} onChange={e=>{const v=e.target.checked;localStorage.setItem("saqqa_cash_only_device",v?"1":"0");setCashDevice(v);}}/> تخصيص هذا الجهاز للبيع النقدي فقط للموظفين</label>
        <p className="muted">إعداد محلي لهذا المتصفح؛ الأدمن يحتفظ بإمكانية الإدارة. ليس بديلًا عن صلاحيات السيرفر.</p>
        <a className="btn btn-primary" href="/price-kiosk" target="_blank" rel="noreferrer">فتح شاشة الباركود للعملاء</a>
      </div>
      <div className="card" style={{ borderTop: '4px solid var(--brand)' }}>
        <h3>🧾 تخصيص شكل فاتورة البيع — والمعاينة بتتغير قدامك فوراً</h3>
        <div className="invoice-designer-grid">
          <div className="invoice-designer-controls" style={{ display: 'grid', gap: 10 }}>
            <InvoiceDesignControls settings={s} onChange={setS} />
            {INV_TOGGLES.map(([key, label]) => (
              <label key={key} style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 'auto' }}
                  checked={s.invoice[key] !== false}
                  onChange={(e) => setS({ ...s, invoice: { ...s.invoice, [key]: e.target.checked } })} />
                {label}
              </label>
            ))}
            <label className="field"><span>حجم اللوجو</span>
              <select value={s.invoice.logoSize} onChange={(e) => setS({ ...s, invoice: { ...s.invoice, logoSize: e.target.value, logoPixels: undefined } })}>
                <option>صغير</option><option>وسط</option><option>كبير</option>
              </select></label>
            <label className="field"><span>حجم خط الجدول</span>
              <select value={s.invoice.fontSize} onChange={(e) => setS({ ...s, invoice: { ...s.invoice, fontSize: e.target.value, tableFont: undefined } })}>
                <option>صغير</option><option>وسط</option><option>كبير</option>
              </select></label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={s.invoice.autoPaginate !== false}
                onChange={(e) => setS({ ...s, invoice: { ...s.invoice, autoPaginate: e.target.checked } })} />
              توزيع تلقائي للأصناف لتوفير الورق
            </label>
            {s.invoice.autoPaginate === false && <label className="field"><span>الحد الأقصى للأصناف في الصفحة</span>
              <input type="number" min="1" max="60" value={s.invoice.rowsPerPage}
                onChange={(e) => setS({ ...s, invoice: { ...s.invoice, rowsPerPage: Number(e.target.value) || 40 } })} /></label>}
            <label className="field"><span>شكل الأرقام في الفاتورة</span>
              <select value={s.arabicDigits ? 'عربي' : 'إنجليزي'}
                onChange={(e) => setS({ ...s, arabicDigits: e.target.value === 'عربي' })}>
                <option value="عربي">عربي (١٢٣)</option>
                <option value="إنجليزي">إنجليزي (123)</option>
              </select></label>
            <label className="field"><span>اسم الشركة</span>
              <input value={s.companyName} onChange={(e) => setS({ ...s, companyName: e.target.value })} /></label>
            <label className="field"><span>عنوان المستند</span>
              <input value={s.docTitle} onChange={(e) => setS({ ...s, docTitle: e.target.value })} /></label>
            <label className="field"><span>التليفونات (أسفل الفاتورة)</span>
              <input value={s.phones} onChange={(e) => setS({ ...s, phones: e.target.value })} /></label>
            <label className="field"><span>سطر أسفل الفاتورة (سياسة الاستبدال مثلاً)</span>
              <input value={s.invoice.footerText} placeholder="البضاعة تُستبدل خلال 14 يوم بالفاتورة"
                onChange={(e) => setS({ ...s, invoice: { ...s.invoice, footerText: e.target.value } })} /></label>

            <div className="field"><span style={{ display: 'block', marginBottom: 4, fontSize: 13, fontWeight: 600, color: 'var(--muted)' }}>اللوجو</span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                  📷 {s.logoImage ? 'تغيير اللوجو' : 'رفع لوجو جديد'}
                  <input type="file" accept="image/*" hidden onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    try { setS({ ...s, logoImage: await resizeLogo(f) }); } catch { setMsg('❌ تعذر قراءة الصورة'); }
                  }} />
                </label>
                <img src={s.logoImage || '/logo.jpg'} alt="" className="thumb" />
                {s.logoImage && (
                  <button type="button" className="btn-sm btn-red" onClick={() => setS({ ...s, logoImage: '' })}>
                    رجّع لوجو ALSAKA
                  </button>
                )}
              </div>
            </div>

            <div className="field"><span style={{ display: 'block', marginBottom: 4, fontSize: 13, fontWeight: 600, color: 'var(--muted)' }}>
              خانات إضافية في بيانات الفاتورة (سيبها فاضية لو مش عايزها)</span>
              {[0, 1, 2].map((i) => {
                const cf = (s.invoice.customFields || [])[i] || { label: '', value: '' };
                const update = (patch) => {
                  const next = [...(s.invoice.customFields || [])];
                  while (next.length <= i) next.push({ label: '', value: '' });
                  next[i] = { ...next[i], ...patch };
                  setS({ ...s, invoice: { ...s.invoice, customFields: next } });
                };
                return (
                  <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                    <input placeholder={`اسم الخانة ${i + 1} (مثلاً: سجل تجاري)`} value={cf.label}
                      onChange={(e) => update({ label: e.target.value })} />
                    <input placeholder="قيمتها" value={cf.value}
                      onChange={(e) => update({ value: e.target.value })} />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="invoice-designer-preview">
            <div className="row" style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:8}}>
              <select aria-label="ورق المعاينة" value={previewPaper} onChange={e=>setPreviewPaper(e.target.value)}><option value="a4">A4</option><option value="a5">نصف A4</option><option value="thermal">حراري 80mm</option></select>
              <label>تكبير {previewZoom}% <input type="range" min="30" max="100" value={previewZoom} onChange={e=>setPreviewZoom(Number(e.target.value))}/></label>
              <button type="button" className="btn-green" onClick={()=>{saveSettings(s);setMsg('✅ تم حفظ شكل الفاتورة');}}>حفظ التصميم الآن</button>
            </div>
            <div className="inv-preview-wrap">
              <div className="inv-preview" style={{'--preview-zoom':previewZoom/100}}>
                {previewPaper==='thermal'?<ThermalReceipt invoice={DEMO_INVOICE} settings={s} qrDataUrl={invoiceQr}/>:<InvoiceDoc invoice={DEMO_INVOICE} settings={s} paper={previewPaper} qrDataUrl={invoiceQr}/>}
              </div>
            </div>
            <p className="muted" style={{fontSize:12}}>معاينة تجريبية — التغييرات تتطبق على الفواتير عند الطباعة بعد الحفظ.</p>
          </div>
        </div>
      </div>

      <div className="card">
        <h3>⚙️ تحكم سريع</h3>
        <div className="grid cols-4" style={{ alignItems: 'end' }}>
          <label className="field"><span>بداية ترقيم الفواتير</span>
            <input type="number" value={s.invoiceStart} onChange={(e) => setS({ ...s, invoiceStart: Number(e.target.value) || 1 })} /></label>
          <label className="field"><span>حد تنبيه المخزون</span>
            <input type="number" value={s.lowStock} onChange={(e) => setS({ ...s, lowStock: Number(e.target.value) || 0 })} /></label>
          <label className="field"><span>العملة</span>
            <input value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value })} /></label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={s.arabicDigits}
              onChange={(e) => setS({ ...s, arabicDigits: e.target.checked })} />
            أرقام عربية (١٢٣)
          </label>
          <label className="field"><span>ترتيب اقتراحات الأصناف في البيع</span>
            <select value={s.suggestSort || 'ذكي'} onChange={(e) => setS({ ...s, suggestSort: e.target.value })}>
              <option value="ذكي">ذكي (الأقرب لكلامك الأول)</option>
              <option value="أبجدي">أبجدي (أ ب ت...)</option>
              <option value="بالكود">برقم الصنف</option>
            </select></label>
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
          <Link href="/settings" className="btn btn-primary">🏢 بيانات الشركة والنسخ الاحتياطي</Link>
          <Link href="/whatsapp" className="btn btn-green">💬 إعدادات الواتساب</Link>
          <Link href="/reports" className="btn">📈 التقارير الكاملة</Link>
          <button className="btn" onClick={async () => {
            if (!(await confirmBox({ title: 'تنظيف المكرر', icon: '🧹', message: 'تنظيف الأصناف المكررة (اللي بنفس الكود اترفعت من أكتر من جهاز)؟', confirmText: 'نظّف' }))) return;
            setMsg('⏳ جاري التنظيف...');
            const n = await cleanupDuplicateProducts();
            setMsg(n ? `✅ تم حذف ${n} صنف مكرر` : '✅ مفيش أصناف مكررة');
          }}>🧹 تنظيف الأصناف المكررة</button>
          <button className="btn-accent" title="بيرفع شغلك المحلي وبعدين بيسحب كل البيانات نضيفة من السحابة — بيصلح أي لخبطة" onClick={async () => {
            if (!(await confirmBox({ title: '🩺 إعادة ربط بالسحابة', message: 'هيرفع أي شغل محلي الأول، وبعدين يسحب كل البيانات نضيفة من السحابة.\nده بيصلح أي لخبطة (تكرار / أسماء قديمة / بيانات ناقصة) في دقيقة.', confirmText: 'ابدأ الإصلاح' }))) return;
            setMsg('⏳ بنعيد ربط الجهاز بالسحابة... متقفلش الصفحة');
            const r = await resetFromCloud();
            if (r.ok) {
              setMsg(`✅ الجهاز اتربط من جديد: ${r.counts.products} صنف و${r.counts.invoices} فاتورة متطابقين مع السحابة — هنعمل تحديث للصفحة`);
              setTimeout(() => window.location.reload(), 2500);
            } else {
              setMsg('⚠️ ' + r.reason);
            }
          }}>🩺 إصلاح شامل — إعادة ربط بالسحابة</button>
        </div>
      </div>

      {msg && <div className="save-flash">{msg}</div>}
    </div>
  );
}

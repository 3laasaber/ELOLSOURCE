'use client';
import { useEffect, useState } from 'react';
import { getSettings, saveSettings, getSupabase } from '@/lib/db';
import { gatewayStatus, gatewayQr, gatewaySend, gatewayLogout, trackMessage, messageStatusText, waReasonText } from '@/lib/wa';
import { normalizePhone } from '@/lib/format';

const STATE_TEXT = {
  starting: 'البوابة بتبدأ', connecting: 'بيتصل بواتساب', qr: 'مستني مسح الـ QR', open: 'متصل',
  reconnecting: 'بيعيد الاتصال', replaced: 'الجلسة اتفتحت من مكان تاني', logged_out: 'اتعمل تسجيل خروج من الموبايل — امسح QR جديد',
};
const ago = (t) => (t ? new Date(t).toLocaleString('ar-EG') : '');

export default function WhatsappPage() {
  const [settings, setSettings] = useState(null);
  const [status, setStatus] = useState(null);
  const [qr, setQr] = useState('');
  const [testPhone, setTestPhone] = useState('');
  const [msg, setMsg] = useState('');
  const [preview, setPreview] = useState('');

  useEffect(() => {
    setSettings(getSettings());
  }, []);

  useEffect(() => {
    if (!settings?.wa?.gatewayUrl) return;
    let alive = true;
    async function poll() {
      const st = await gatewayStatus(settings.wa);
      if (!alive) return;
      setStatus(st);
      if (st.available && !st.connected) {
        try {
          const q = await gatewayQr(settings.wa);
          if (alive) setQr(q.qr || '');
        } catch { /* لسه مفيش QR */ }
      } else {
        setQr('');
      }
    }
    poll();
    const t = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [settings]);

  if (!settings) return null;
  const wa = settings.wa;

  function update(patch) {
    const next = saveSettings({ wa: { ...wa, ...patch } });
    setSettings(next);
  }

  // رسالة التجربة بنتابعها لحد ما توصل فعلاً (مش بس تدخل الطابور)
  async function sendTest() {
    const p = normalizePhone(testPhone);
    if (!/^\d{10,15}$/.test(p)) { setMsg('❌ ' + waReasonText('invalid_phone')); return; }
    setMsg('⏳ بنبعت...');
    try {
      const m = await gatewaySend(wa, p, `رسالة تجريبية من نظام ${settings.companyName} ✅\n${new Date().toLocaleString('ar-EG')}`, { kind: 'test' });
      setMsg(messageStatusText(m));
      const last = await trackMessage(wa, m.id, (u) => setMsg(messageStatusText(u)), { timeoutMs: 240000 });
      if (last && last.status === 'sent') setMsg(messageStatusText(last) + ' — لو موبايل العميل مقفول التأكيد هيوصل لما يفتح');
    } catch (e) {
      setMsg('❌ ' + e.message);
    }
  }

  // التشغيل من السيرفر بيوقف إرسال البرنامج نفسه، فمش بنفعّله غير لما نتأكد إن السيرفر متجهّز
  async function toggleServerReport(on) {
    if (on) {
      const sb = getSupabase();
      const { error } = sb ? await sb.rpc('saqqa_daily_report_preview') : { error: true };
      if (error) { setPreview('❌ التقرير من السيرفر لسه ماتفعّلش على الداتابيز، فالتقرير هيفضل يتبعت من البرنامج.'); return; }
    }
    setSettings(saveSettings({ dailyReport: { ...settings.dailyReport, server: on } }));
  }

  async function loadPreview() {
    try {
      const sb = getSupabase();
      if (!sb) throw new Error('السحابة مش متظبطة');
      const { data, error } = await sb.rpc('saqqa_daily_report_preview');
      if (error) throw error;
      setPreview(data || '');
    } catch (e) {
      setPreview('❌ تعذر المعاينة: ' + (e.message || e));
    }
  }

  return (
    <div>
      <div className="grid cols-2">
        <div className="card">
          <h3>🔌 بوابة الواتساب (تسجيل دخول بالـ QR)</h3>
          <p className="muted" style={{ marginBottom: 10, fontSize: 13 }}>
            بوابة <code>saqqa-whatsapp-gateway</code> (على Render) — حط رابطها والرمز هنا،
            وامسح الـ QR من واتساب زي واتساب ويب بالظبط.
          </p>
          <label className="field" style={{ marginBottom: 8 }}>
            <span>رابط البوابة</span>
            <input dir="ltr" placeholder="http://localhost:3900" value={wa.gatewayUrl}
              onChange={(e) => update({ gatewayUrl: e.target.value.trim() })} />
          </label>
          <label className="field" style={{ marginBottom: 12 }}>
            <span>رمز الحماية (Token)</span>
            <input dir="ltr" value={wa.token} onChange={(e) => update({ token: e.target.value.trim() })} />
          </label>

          {!wa.gatewayUrl ? (
            <span className="badge orange">لم يتم ضبط رابط البوابة</span>
          ) : !status ? (
            <span className="badge blue">جاري الفحص...</span>
          ) : !status.available ? (
            <span className="badge red">❌ {status.error || 'البوابة غير متاحة — تأكد إنها شغالة'}</span>
          ) : status.connected ? (
            <div>
              <span className="badge green">✅ متصل بالواتساب {status.me ? `(${status.me})` : ''}</span>
              <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge blue">في الطابور: {status.queue ?? 0}</span>
                <span className="badge blue">اتبعت النهارده: {status.sentToday ?? 0} / {status.dailyCap ?? '-'}</span>
                {status.counts && <span className="badge green">وصلت: {(status.counts.delivered || 0) + (status.counts.read || 0)}</span>}
                {status.counts?.failed > 0 && <span className="badge red">فشلت: {status.counts.failed}</span>}
                <button className="btn-sm btn-red" onClick={async () => { await gatewayLogout(wa); setStatus(null); }}>
                  تسجيل خروج
                </button>
              </div>
            </div>
          ) : status.paired && status.state !== 'qr' && status.state !== 'logged_out' ? (
            <span className="badge orange">⏳ {STATE_TEXT[status.state] || status.state} — الرسايل هتستنى في الطابور لحد ما يتصل</span>
          ) : (
            <div style={{ textAlign: 'center' }}>
              <p style={{ marginBottom: 8 }}>📱 امسح الكود من واتساب ← الأجهزة المرتبطة ← ربط جهاز</p>
              {qr ? <img src={qr} alt="QR" width={240} height={240} /> : <span className="badge orange">جاري توليد QR...</span>}
            </div>
          )}

          {status?.available && (
            <details style={{ marginTop: 12 }}>
              <summary className="muted" style={{ cursor: 'pointer', fontSize: 13 }}>🩺 تشخيص البوابة</summary>
              <div className="muted" style={{ fontSize: 12, marginTop: 6, lineHeight: 1.9 }}>
                <div>الحالة: {STATE_TEXT[status.state] || status.state || '-'}</div>
                <div>
                  حفظ الجلسة: {status.storage?.persistent
                    ? '✅ في قاعدة البيانات (مشفّرة) — مش هتحتاج QR بعد إعادة التشغيل'
                    : '⚠️ مؤقت — أي إعادة تشغيل للبوابة هتطلب QR جديد'}
                  {status.storage?.lastError ? ` — خطأ حفظ: ${status.storage.lastError}` : ''}
                </div>
                {status.version && <div>الإصدار: بوابة {status.version.gateway} — Baileys {status.version.baileys}</div>}
                {status.connectedAt && <div>متصل من: {ago(status.connectedAt)}</div>}
                {status.lastDisconnect && <div>آخر فصل: كود {status.lastDisconnect.code ?? '-'} — {ago(status.lastDisconnect.at)}</div>}
                {status.lastError && (
                  <div style={{ color: 'var(--red, #c0392b)' }}>
                    آخر خطأ إرسال ({status.lastError.stage}): {waReasonText(status.lastError.reason, status.lastError.code)} — {ago(status.lastError.at)}
                  </div>
                )}
                {status.hours && <div>ساعات إرسال رسايل العملاء: {status.hours} (إشعارات وتقارير الأدمن في أي وقت)</div>}
              </div>
            </details>
          )}
        </div>

        <div className="card">
          <h3>✉️ رسالة الشكر بعد الفاتورة</h3>
          <label className="field" style={{ marginBottom: 10 }}>
            <span>نص الرسالة — متغيرات: {'{name} {number} {total} {currency} {link} {company}'}</span>
            <textarea rows={7} value={wa.thanksTemplate} onChange={(e) => update({ thanksTemplate: e.target.value })} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={wa.autoSend}
              onChange={(e) => update({ autoSend: e.target.checked })} />
            إرسال تلقائي بعد حفظ كل فاتورة (عبر البوابة)
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={wa.sendInvoiceLink}
              onChange={(e) => update({ sendInvoiceLink: e.target.checked })} />
            إرفاق رابط الفاتورة الإلكترونية في الرسالة
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input dir="ltr" placeholder="رقم للتجربة 01xxxxxxxxx" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} />
            <button className="btn-green" onClick={sendTest} disabled={!status?.available || !status?.paired}>إرسال تجربة</button>
          </div>
          {msg && <p style={{ marginTop: 8 }}>{msg}</p>}
        </div>
      </div>

      <div className="grid cols-3">
        <div className="card">
          <h3>📊 تقرير آخر اليوم للأدمن</h3>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={settings.dailyReport.enabled}
              onChange={(e) => {
                const next = saveSettings({ dailyReport: { ...settings.dailyReport, enabled: e.target.checked } });
                setSettings(next);
              }} />
            تفعيل التقرير اليومي التلقائي
          </label>
          <label className="field" style={{ marginBottom: 8 }}>
            <span>الساعة (24 ساعة)</span>
            <input type="number" min="0" max="23" value={settings.dailyReport.hour}
              onChange={(e) => setSettings(saveSettings({ dailyReport: { ...settings.dailyReport, hour: Number(e.target.value) || 21 } }))} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={!!settings.dailyReport.server}
              onChange={(e) => toggleServerReport(e.target.checked)} />
            يتبعت من السيرفر (حتى لو البرنامج مقفول)
          </label>
          <p className="muted" style={{ fontSize: 12 }}>
            مبيعات ومحصل ومصاريف وصافي الدرج وفلوس المندوبين — بيتبعت لرقم الأدمن اللي في كارت الإشعارات.
            {settings.dailyReport.server ? ' السيرفر بيحسبه من البيانات اللي اترفعت للسحابة.' : ' لازم البرنامج يكون مفتوح وقت التقرير.'}
          </p>
          <button className="btn-sm" style={{ marginTop: 6 }} onClick={loadPreview}>👁️ معاينة تقرير السيرفر</button>
          {preview && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, marginTop: 6 }}>{preview}</pre>}
        </div>

        <div className="card">
          <h3>🔔 إشعارات فورية للأدمن</h3>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={settings.alerts.enabled}
              onChange={(e) => setSettings(saveSettings({ alerts: { ...settings.alerts, enabled: e.target.checked } }))} />
            تفعيل الإشعارات
          </label>
          <label className="field" style={{ marginBottom: 8 }}>
            <span>رقم واتساب الأدمن</span>
            <input dir="ltr" placeholder="01xxxxxxxxx" value={settings.alerts.adminPhone}
              onChange={(e) => setSettings(saveSettings({ alerts: { ...settings.alerts, adminPhone: e.target.value.trim() } }))} />
          </label>
          <label className="field">
            <span>إشعار لو فاتورة أكبر من</span>
            <input type="number" min="0" value={settings.alerts.bigInvoice}
              onChange={(e) => setSettings(saveSettings({ alerts: { ...settings.alerts, bigInvoice: Number(e.target.value) || 0 } }))} />
          </label>
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            بيوصلك إشعار عند: فاتورة كبيرة، حذف فاتورة، وعجز في إقفال اليومية.
          </p>
        </div>

        <div className="card">
          <h3>📕 تذكير المديونيات الأسبوعي</h3>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={settings.debtReminder.enabled}
              onChange={(e) => setSettings(saveSettings({ debtReminder: { ...settings.debtReminder, enabled: e.target.checked } }))} />
            تفعيل التذكير الأسبوعي
          </label>
          <label className="field" style={{ marginBottom: 8 }}>
            <span>اليوم</span>
            <select value={settings.debtReminder.weekday}
              onChange={(e) => setSettings(saveSettings({ debtReminder: { ...settings.debtReminder, weekday: Number(e.target.value) } }))}>
              <option value={0}>الأحد</option><option value={1}>الاثنين</option><option value={2}>الثلاثاء</option>
              <option value={3}>الأربعاء</option><option value={4}>الخميس</option><option value={5}>الجمعة</option>
              <option value={6}>السبت</option>
            </select>
          </label>
          <label className="field">
            <span>نص الرسالة — متغيرات: {'{name} {debt} {currency} {company}'}</span>
            <textarea rows={4} value={settings.debtReminder.template}
              onChange={(e) => setSettings(saveSettings({ debtReminder: { ...settings.debtReminder, template: e.target.value } }))} />
          </label>
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            بيتبعت لكل عميل عليه مديونية (بنفس نظام الحماية: تأخير عشوائي وحد يومي).
          </p>
        </div>
      </div>

      <div className="card">
        <h3>🛡️ الحماية من الحظر <span className="badge green">شغّالة تلقائياً</span></h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="badge">⏱️ تأخير بين الرسائل</span>
          <span className="badge">📊 حد يومي ١٥٠</span>
          <span className="badge">🌙 مفيش إرسال بالليل</span>
          <span className="badge">✅ فحص الرقم قبل الإرسال</span>
          <span className="badge">🔁 منع تكرار نفس الرسالة</span>
        </div>
        <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
          البوابة دي مش الـ API الرسمي لواتساب (WhatsApp Business API) — استخدمها بس لرسايل الفواتير والسندات لعملاء موافقين،
          ومن غير رسايل دعاية. واتساب ممكن يقيّد أو يحظر الرقم لو اتبعت لأرقام كتير جديدة، وممكن يمنع بدء محادثات جديدة (خطأ 463).
        </p>
        <details style={{ marginTop: 10 }}>
          <summary className="muted" style={{ cursor: 'pointer', fontSize: 13 }}>نصايح تحميك أكتر</summary>
          <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            استخدم رقم مخصص للشغل، وابعت قليل أول أسبوع. وزر الواتساب اليدوي آمن ١٠٠٪ في أي وقت.
          </p>
        </details>
      </div>
    </div>
  );
}

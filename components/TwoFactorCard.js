'use client';
// إعداد التحقق بخطوتين (Authenticator) — من صفحة الإعدادات (للأدمن بس)
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { fetchStatus, newSecret, otpauthUrl, setRoleSecret, clearRole, ROLE_LABEL } from '@/lib/twofa';

const ROLES = ['admin', 'accountant', 'cashier'];

export default function TwoFactorCard() {
  const [st, setSt] = useState(null); // { enabled, roles }
  const [loadErr, setLoadErr] = useState('');
  const [setup, setSetup] = useState(null); // { role, secret, qr }
  const [code, setCode] = useState('');
  const [adminCode, setAdminCode] = useState('');
  const [clearing, setClearing] = useState(null); // role
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoadErr('');
    try { setSt(await fetchStatus()); } catch { setLoadErr('مش قادر أوصل للسيرفر — اتأكد من النت'); }
  }
  useEffect(() => { load(); }, []);

  async function startSetup(role) {
    const secret = newSecret();
    const qr = await QRCode.toDataURL(otpauthUrl(secret, role), { margin: 1, width: 220 });
    setSetup({ role, secret, qr });
    setClearing(null);
    setCode('');
    setAdminCode('');
    setMsg('');
  }

  async function confirmSetup(e) {
    e.preventDefault();
    setBusy(true);
    const r = await setRoleSecret(setup.role, setup.secret, code, st?.enabled ? adminCode : '');
    setBusy(false);
    if (!r.ok) { setMsg('❌ ' + r.error); return; }
    setMsg(`✅ اتفعّل — ${ROLE_LABEL[setup.role]} بقى بيدخل بالتطبيق`);
    setSetup(null);
    load();
  }

  async function confirmClear(e) {
    e.preventDefault();
    setBusy(true);
    const r = await clearRole(clearing, adminCode);
    setBusy(false);
    if (!r.ok) { setMsg('❌ ' + r.error); return; }
    setMsg(clearing === 'admin' ? '✅ التحقق بخطوتين اتقفل' : `✅ ${ROLE_LABEL[clearing]} رجع يستخدم كود الأدمن`);
    setClearing(null);
    setAdminCode('');
    load();
  }

  const codeInput = (value, onChange, placeholder, autoFocus) => (
    <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} dir="ltr"
      autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
      style={{ width: 150, textAlign: 'center', letterSpacing: 4, fontSize: 18 }} />
  );

  return (
    <div className="card">
      <h3>🔐 التحقق بخطوتين (تطبيق Authenticator)</h3>
      <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
        بعد التفعيل محدش يدخل البرنامج من أي جهاز غير بكلمة السر + كود من تطبيق
        Google Authenticator أو Microsoft Authenticator على الموبايل. الكود بيتغير كل ٣٠ ثانية.
      </p>

      {loadErr && <p className="red-text">{loadErr} <button className="btn-sm" onClick={load}>جرّب تاني</button></p>}
      {!st && !loadErr && <p className="muted">⏳ بيحمّل...</p>}
      {st?.missing && <p className="red-text">السحابة لسه مافيهاش الخاصية دي.</p>}

      {st && !st.missing && !setup && !clearing && (
        st.enabled ? (
          <>
            <p style={{ marginBottom: 10 }}><span className="badge green">✅ متفعّل</span></p>
            <table className="tbl" style={{ maxWidth: 620 }}>
              <thead><tr><th>الدور</th><th>بيدخل بكود</th><th></th></tr></thead>
              <tbody>
                {ROLES.map((r) => {
                  const own = st.roles?.includes(r);
                  return (
                    <tr key={r}>
                      <td>{ROLE_LABEL[r]}</td>
                      <td>{r === 'admin' ? 'تطبيق الأدمن' : own ? 'تطبيق خاص بيه' : 'تطبيق الأدمن (نفس الكود)'}</td>
                      <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button className="btn-sm" onClick={() => startSetup(r)}>
                          {r === 'admin' ? '🔄 غيّر الموبايل' : own ? '🔄 غيّر' : '📱 اعمله تطبيق خاص'}
                        </button>
                        {r !== 'admin' && own && (
                          <button className="btn-sm" onClick={() => { setClearing(r); setAdminCode(''); setMsg(''); }}>رجّعه لكود الأدمن</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button className="btn-sm btn-red" style={{ marginTop: 12 }}
              onClick={() => { setClearing('admin'); setAdminCode(''); setMsg(''); }}>
              ⛔ إيقاف التحقق بخطوتين
            </button>
          </>
        ) : (
          <>
            <p style={{ marginBottom: 10 }}><span className="badge red">⚠️ مش متفعّل — أي حد يعرف كلمة السر يقدر يدخل</span></p>
            <button className="btn-accent" onClick={() => startSetup('admin')}>🔐 فعّل التحقق بخطوتين</button>
          </>
        )
      )}

      {setup && (
        <form onSubmit={confirmSetup} style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-start', marginTop: 6 }}>
          <div style={{ textAlign: 'center' }}>
            <img src={setup.qr} alt="QR" width={220} height={220} style={{ background: '#fff', borderRadius: 8 }} />
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>أو اكتب المفتاح يدوي:</div>
            <code dir="ltr" style={{ fontSize: 12, wordBreak: 'break-all', display: 'block', maxWidth: 220 }}>
              {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
            </code>
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <p style={{ fontWeight: 700, marginBottom: 8 }}>📱 موبايل {ROLE_LABEL[setup.role]}:</p>
            <ol style={{ paddingRight: 18, lineHeight: 1.9, fontSize: 14 }}>
              <li>نزّل <b>Google Authenticator</b> من Play Store أو App Store.</li>
              <li>اضغط <b>+</b> ← <b>Scan a QR code</b> وامسح الكود اللي جنبك.</li>
              <li>هيظهر «ALSAKA» وتحته ٦ أرقام — اكتبهم هنا:</li>
            </ol>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
              {codeInput(code, setCode, 'كود جديد', true)}
            </div>
            {st?.enabled && (
              <div style={{ marginTop: 10 }}>
                <div className="muted" style={{ fontSize: 13, marginBottom: 4 }}>
                  وكود الأدمن الحالي (من الموبايل اللي متسجّل عليه دلوقتي):
                </div>
                {codeInput(adminCode, setAdminCode, 'كود الأدمن')}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button className="btn-accent" disabled={busy}>{busy ? '⏳...' : '✅ تأكيد'}</button>
              <button type="button" className="btn-sm" onClick={() => { setSetup(null); setMsg(''); }}>إلغاء</button>
            </div>
            {setup.role === 'admin' && !st?.enabled && (
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                ⚠️ مهم: اعمل صورة للمفتاح ده واحتفظ بيها في مكان آمن — لو الموبايل ضاع تقدر تضيفه على موبايل تاني.
              </p>
            )}
          </div>
        </form>
      )}

      {clearing && (
        <form onSubmit={confirmClear} style={{ marginTop: 6 }}>
          <p style={{ marginBottom: 8 }}>
            {clearing === 'admin'
              ? '⛔ إيقاف التحقق بخطوتين لكل الأدوار — اكتب كود الأدمن للتأكيد:'
              : `${ROLE_LABEL[clearing]} هيرجع يدخل بكود الأدمن — اكتب كود الأدمن للتأكيد:`}
          </p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {codeInput(adminCode, setAdminCode, 'كود الأدمن', true)}
            <button className={clearing === 'admin' ? 'btn-red' : 'btn-accent'} disabled={busy}>{busy ? '⏳...' : 'تأكيد'}</button>
            <button type="button" className="btn-sm" onClick={() => { setClearing(null); setMsg(''); }}>إلغاء</button>
          </div>
        </form>
      )}

      {msg && <p style={{ marginTop: 10 }}>{msg}</p>}
    </div>
  );
}

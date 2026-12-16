'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { resolveLogin } from '@/lib/db';
import { needSecondFactor, verifyCode } from '@/lib/twofa';

const ROLE_HOME = { admin: '/', accountant: '/', cashier: '/' };

export default function LoginPage() {
  const router = useRouter();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // الخطوة التانية: كود تطبيق Authenticator
  const [pending, setPending] = useState(null); // { user, offline }
  const [code, setCode] = useState('');

  function enter(u) {
    sessionStorage.setItem('saqqa_authed', '1');
    sessionStorage.setItem('saqqa_role', u.role);
    sessionStorage.setItem('saqqa_cashier_name', u.name); // اسم اللي داخل — بيتسجل على الفاتورة
    router.replace(ROLE_HOME[u.role] || '/pos');
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const u = resolveLogin(pin);
    if (!u) {
      setErr('كلمة السر غير صحيحة');
      setPin('');
      return;
    }
    setBusy(true);
    setErr('');
    const st = await needSecondFactor();
    setBusy(false);
    if (st.block) { setErr(st.block); return; }
    if (!st.need) { enter(u); return; }
    setPending({ user: u, offline: st.offline });
    setCode('');
  }

  async function submitCode(e) {
    e.preventDefault();
    if (busy || !pending) return;
    setBusy(true);
    setErr('');
    const r = await verifyCode(pending.user.role, code, pending.offline);
    setBusy(false);
    if (r.ok) { enter(pending.user); return; }
    setErr(r.error);
    setCode('');
  }

  return (
    <div className="login-bg">
      <div className="pinbox card">
        <img src="/logo.jpg" alt="ALSAKA" className="login-logo" />
        <h2 style={{ color: 'var(--brand)', marginBottom: 4 }}>السقا للأدوات المنزلية</h2>
        {!pending ? (
          <>
            <p className="muted" style={{ marginBottom: 16 }}>أدخل كلمة السر — كاشير أو محاسب أو أدمن</p>
            <form onSubmit={submit}>
              <input
                type="password"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="••••"
                dir="ltr"
              />
              {err && <p className="red-text" style={{ marginTop: 8 }}>{err}</p>}
              <button className="btn-accent" disabled={busy} style={{ marginTop: 14, width: '100%', justifyContent: 'center' }}>
                {busy ? '⏳ لحظة...' : '🔓 دخول'}
              </button>
            </form>
          </>
        ) : (
          <>
            <p style={{ marginBottom: 4, fontWeight: 700 }}>🔐 كود التحقق</p>
            <p className="muted" style={{ marginBottom: 14, fontSize: 13 }}>
              افتح تطبيق Authenticator على الموبايل واكتب الكود (٦ أرقام) اللي قدام «ALSAKA»
              {pending.offline ? ' — مفيش نت، هنتحقق من الجهاز' : ''}
            </p>
            <form onSubmit={submitCode}>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                dir="ltr"
                style={{ textAlign: 'center', fontSize: 24, letterSpacing: 6 }}
              />
              {err && <p className="red-text" style={{ marginTop: 8 }}>{err}</p>}
              <button className="btn-accent" disabled={busy} style={{ marginTop: 14, width: '100%', justifyContent: 'center' }}>
                {busy ? '⏳ بيتأكد...' : '✅ تأكيد'}
              </button>
              <button type="button" className="btn-sm" style={{ marginTop: 10 }}
                onClick={() => { setPending(null); setPin(''); setErr(''); }}>
                ← رجوع
              </button>
            </form>
          </>
        )}
        <a href="/inquiry" className="muted" style={{ display: 'block', marginTop: 16, fontSize: 13 }}>
          📱 استعلام عن الأسعار من الموبايل ←
        </a>
      </div>
    </div>
  );
}

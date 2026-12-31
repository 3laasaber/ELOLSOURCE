'use client';
import RepAssignments from './RepAssignments';
// إدارة كلمات السر بعد نقلها للسيرفر — محفوظة مشفّرة هناك ومحدش يقدر يشوفها، بتتغيّر بس.
// أي تغيير محتاج كلمة سر الأدمن الحالية (حتى لو حد فتح جهاز الأدمن وهو سايبه).
import { useEffect, useState } from 'react';
import { listCreds, setCred, deleteCred } from '@/lib/auth';
import { uid, fmtDate } from '@/lib/format';
import { dangerBox } from '@/lib/ui';

const MAIN = [
  { id: 'admin', role: 'admin', label: 'كلمة سر الأدمن (بتفتح كل حاجة)' },
  { id: 'accountant', role: 'accountant', label: 'كلمة سر المحاسب' },
  { id: 'cashier', role: 'cashier', label: 'كلمة الكاشير العامة' },
  { id: 'inquiry', role: 'inquiry', label: 'كلمة استعلام الأسعار من الموبايل' },
];

export default function CredsCard({ s, setS }) {
  const [creds, setCreds] = useState(null); // null = لسه بيحمّل / false = مفيش وصول
  const [admin, setAdmin] = useState('');
  const [vals, setVals] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [newCashier, setNewCashier] = useState({ name: '', pin: '' });
  const [newRep, setNewRep] = useState({ name: '', code: '' });

  async function reload() {
    const l = await listCreds();
    setCreds(l || false);
  }
  useEffect(() => { reload(); }, []);

  const byId = new Map((creds || []).map((c) => [c.id, c]));
  const ar = s.arabicDigits;
  const cashiers = (s.cashiers || []).filter((c) => c && c.name);
  const reps = (s.repUsers || []).filter((r) => r && r.name);
  const repId = (r) => 'rep:' + (r.id || r.name);

  async function run(fn, okText) {
    if (!admin.trim()) { setMsg('⚠️ اكتب كلمة سر الأدمن الحالية فوق الأول'); return false; }
    setBusy(true);
    setMsg('⏳ ...');
    const r = await fn();
    setBusy(false);
    setMsg(r.ok ? '✅ ' + okText : '⚠️ ' + r.error);
    if (r.ok) reload();
    return r.ok;
  }

  async function changeMain(m) {
    const p = String(vals[m.id] || '').trim();
    if (!p) { setMsg('⚠️ اكتب كلمة السر الجديدة'); return; }
    const ok = await run(() => setCred(admin, { id: m.id, role: m.role, name: byId.get(m.id)?.name || '', password: p }), 'اتغيرت');
    if (ok) {
      setVals((v) => ({ ...v, [m.id]: '' }));
      if (m.id === 'admin') setAdmin(p);
    }
  }

  async function changeOne(id, role, name) {
    const p = String(vals[id] || '').trim();
    if (!p) { setMsg('⚠️ اكتب كلمة السر الجديدة'); return; }
    if (await run(() => setCred(admin, { id, role, name, password: p }), 'اتغيرت')) setVals((v) => ({ ...v, [id]: '' }));
  }

  async function addCashier() {
    const name = newCashier.name.trim();
    if (!name || !newCashier.pin.trim()) { setMsg('⚠️ لازم اسم وكلمة سر'); return; }
    const id = uid();
    if (await run(() => setCred(admin, { id: 'cashier:' + id, role: 'cashier', name, password: newCashier.pin }), 'اتضاف الكاشير')) {
      setS((prev) => ({ ...prev, cashiers: [...(prev.cashiers || []), { id, name }] }));
      setNewCashier({ name: '', pin: '' });
    }
  }

  async function removeCashier(c) {
    if (!(await dangerBox({ message: `حذف الكاشير "${c.name}"؟\nمش هيقدر يدخل بكلمة سره بعد كده.`, confirmText: 'احذف الكاشير' }))) return;
    if (await run(() => deleteCred(admin, 'cashier:' + c.id), 'اتحذف')) {
      setS((prev) => ({ ...prev, cashiers: (prev.cashiers || []).filter((x) => x.id !== c.id) }));
    }
  }

  async function addRep() {
    const name = newRep.name.trim();
    if (!name || !newRep.code.trim()) { setMsg('⚠️ لازم اسم وكود'); return; }
    const id = uid();
    if (await run(() => setCred(admin, { id: 'rep:' + id, role: 'rep', name, password: newRep.code }), 'اتضاف المندوب')) {
      setS((prev) => ({ ...prev, repUsers: [...(prev.repUsers || []), { id, name }] }));
      setNewRep({ name: '', code: '' });
    }
  }

  async function removeRep(r) {
    if (!(await dangerBox({ message: `حذف المندوب "${r.name}"؟\nكوده هيبطل يشتغل فوراً (حتى لو داخل دلوقتي).`, confirmText: 'احذف المندوب' }))) return;
    if (await run(() => deleteCred(admin, repId(r)), 'اتحذف')) {
      setS((prev) => ({ ...prev, repUsers: (prev.repUsers || []).filter((x) => repId(x) !== repId(r)) }));
    }
  }

  const changed = (id) => {
    const c = byId.get(id);
    return c ? <small className="muted">آخر تغيير {fmtDate(c.updated_at, ar)}</small> : <small className="red-text">مش متسجلة</small>;
  };
  const changeRow = (id, role, name) => (
    <div style={{ display: 'flex', gap: 6 }}>
      <input dir="ltr" type="password" autoComplete="new-password" placeholder="جديدة" style={{ width: 110 }}
        value={vals[id] || ''} onChange={(e) => setVals((v) => ({ ...v, [id]: e.target.value }))} />
      <button className="btn-sm" disabled={busy} onClick={() => changeOne(id, role, name)}>تغيير</button>
    </div>
  );

  return (
    <div className="card" style={{ gridColumn: '1 / -1' }}>
      <h3>🔐 كلمات السر والكاشيرين والمندوبين</h3>
      <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
        كلمات السر محفوظة مشفّرة على السيرفر — محدش (ولا حتى إحنا) يقدر يشوفها، تقدر تغيّرها بس.
        أي تغيير محتاج كلمة سر الأدمن الحالية.
      </p>
      {creds === false && (
        <p className="red-text" style={{ marginBottom: 10 }}>
          مش قادر أوصل للسيرفر (أو الجهاز ده محتاج دخول تاني وهو متصل بالنت) — التعديل هنا محتاج نت.
        </p>
      )}
      <label className="field" style={{ maxWidth: 320, marginBottom: 12 }}>
        <span>🔑 كلمة سر الأدمن الحالية</span>
        <input dir="ltr" type="password" autoComplete="current-password" value={admin} onChange={(e) => setAdmin(e.target.value)} />
      </label>

      <div className="grid cols-2" style={{ gap: 10, marginBottom: 16 }}>
        {MAIN.map((m) => (
          <div key={m.id} className="field">
            <span>{m.label} {changed(m.id)}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <input dir="ltr" type="password" autoComplete="new-password" placeholder="كلمة السر الجديدة"
                value={vals[m.id] || ''} onChange={(e) => setVals((v) => ({ ...v, [m.id]: e.target.value }))} />
              <button className="btn-sm" disabled={busy} onClick={() => changeMain(m)}>تغيير</button>
            </div>
          </div>
        ))}
      </div>

      <div className="grid cols-2" style={{ gap: 16 }}>
        <div>
          <h4 style={{ marginBottom: 6 }}>👥 كاشيرين بأسماء</h4>
          <table className="tbl" style={{ marginBottom: 8 }}>
            <thead><tr><th>الاسم</th><th>كلمة السر</th><th></th></tr></thead>
            <tbody>
              {cashiers.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b><br />{changed('cashier:' + c.id)}</td>
                  <td>{changeRow('cashier:' + c.id, 'cashier', c.name)}</td>
                  <td><button className="btn-sm btn-red" disabled={busy} onClick={() => removeCashier(c)}>🗑️</button></td>
                </tr>
              ))}
              {!cashiers.length && <tr><td colSpan={3} className="muted">مفيش كاشيرين بأسماء — بيدخلوا بكلمة الكاشير العامة</td></tr>}
            </tbody>
          </table>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'end' }}>
            <input style={{ flex: 1, minWidth: 110 }} placeholder="اسم الكاشير" value={newCashier.name}
              onChange={(e) => setNewCashier({ ...newCashier, name: e.target.value })} />
            <input dir="ltr" type="password" autoComplete="new-password" style={{ width: 110 }} placeholder="كلمة السر" value={newCashier.pin}
              onChange={(e) => setNewCashier({ ...newCashier, pin: e.target.value })} />
            <button className="btn-green" disabled={busy} onClick={addCashier}>➕ إضافة</button>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={!!s.requireNamedCashier}
              onChange={(e) => setS({ ...s, requireNamedCashier: e.target.checked })} />
            إلزام الدخول بكاشير باسمه (إلغاء كلمة الكاشير العامة)
          </label>
        </div>

        <div>
          <h4 style={{ marginBottom: 6 }}>🛵 المندوبين وأكوادهم</h4>
          <table className="tbl" style={{ marginBottom: 8 }}>
            <thead><tr><th>الاسم</th><th>الكود</th><th></th></tr></thead>
            <tbody>
              {reps.map((r) => (
                <tr key={repId(r)}>
                  <td><b>{r.name}</b><br />{changed(repId(r))}</td>
                  <td>{changeRow(repId(r), 'rep', r.name)}</td>
                  <td><button className="btn-sm btn-red" disabled={busy} onClick={() => removeRep(r)}>🗑️</button></td>
                </tr>
              ))}
              {!reps.length && <tr><td colSpan={3} className="muted">مفيش مندوبين — اللي معاه كلمة الاستعلام بيدخل من غير اسم</td></tr>}
            </tbody>
          </table>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input style={{ flex: 1, minWidth: 110 }} placeholder="اسم المندوب" value={newRep.name}
              onChange={(e) => setNewRep({ ...newRep, name: e.target.value })} />
            <input dir="ltr" type="password" autoComplete="new-password" style={{ width: 110 }} placeholder="الكود" value={newRep.code}
              onChange={(e) => setNewRep({ ...newRep, code: e.target.value })} />
            <button className="btn-green" disabled={busy} onClick={addRep}>➕ إضافة</button>
          </div>
        </div>
      </div>
      {Array.isArray(creds) && <RepAssignments reps={creds.filter(c => c.role === "rep")} admin={admin} />}
      {msg && <p style={{ marginTop: 10 }}>{msg}</p>}
    </div>
  );
}

'use client';
// المواعيد والمهام: اللي لازم يتعمل النهارده والأيام الجاية
import { useEffect, useState } from 'react';
import { getSettings, listCustomers } from '@/lib/db';
import { REPEATS, listTasks, saveTask, finishTask, reopenTask, removeTask } from '@/lib/tasks';
import { daysUntil } from '@/lib/cheques';
import { localDay } from '@/lib/salePricing';
import { num, fmtDate } from '@/lib/format';
import { dangerBox } from '@/lib/ui';
import { waMeLink } from '@/lib/wa';
import LocalOnly from '@/components/LocalOnly';

const blank = () => ({ id: '', title: '', due: localDay(), repeat: '', party: '', phone: '' });

export default function TasksPage() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(blank);
  const [showDone, setShowDone] = useState(false);
  const [toast, setToast] = useState('');
  const reload = () => setData({ settings: getSettings(), rows: listTasks(), customers: listCustomers() });
  useEffect(reload, []);
  if (!data) return null;
  const ar = data.settings.arabicDigits;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 3000); };
  const run = (fn, ok) => { try { fn(); if (ok) say(ok); } catch (e) { say('⛔ ' + e.message); } reload(); };
  const rows = data.rows.filter((t) => Boolean(t.done) === showDone);
  if (showDone) rows.sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
  const when = (t) => {
    if (t.done) return <span className="badge green">✅ {fmtDate(t.doneAt, ar)}</span>;
    const d = daysUntil(t.due);
    if (d < 0) return <span className="badge red">متأخر {num(-d, ar)} يوم</span>;
    return d === 0 ? <span className="badge orange">النهارده</span> : <span className="badge blue">بعد {num(d, ar)} يوم</span>;
  };

  return (
    <div>
      <LocalOnly />
      <form className="card" onSubmit={(e) => { e.preventDefault(); run(() => { saveTask(form); setForm(blank()); }, '✅ اتحفظ'); }}>
        <h3>📌 {form.id ? 'تعديل' : 'ميعاد أو مهمة جديدة'}</h3>
        <div className="grid cols-3" style={{ marginBottom: 12 }}>
          <label className="field"><span>المطلوب</span><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="دفع إيجار المحل" /></label>
          <label className="field"><span>اليوم</span><input type="date" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></label>
          <label className="field"><span>التكرار</span><select value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })}>{Object.entries(REPEATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field"><span>يخص مين (اختياري)</span>
            <input list="t-cust" value={form.party} onChange={(e) => { const c = data.customers.find((x) => x.name === e.target.value); setForm({ ...form, party: e.target.value, phone: c?.phone || form.phone }); }} />
            <datalist id="t-cust">{data.customers.map((c) => <option key={c.id} value={c.name} />)}</datalist></label>
          <label className="field"><span>التليفون (اختياري)</span><input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        </div>
        <div style={{ display: 'flex', gap: 8 }}><button className="btn-green">💾 حفظ</button>{form.id && <button type="button" onClick={() => setForm(blank())}>إلغاء</button>}</div>
      </form>
      <div className="card">
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button className={showDone ? 'btn-sm' : 'btn-sm btn-primary'} onClick={() => setShowDone(false)}>المطلوب</button>
          <button className={showDone ? 'btn-sm btn-primary' : 'btn-sm'} onClick={() => setShowDone(true)}>اللي خلص</button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>اليوم</th><th>المطلوب</th><th>يخص</th><th>الحالة</th><th></th></tr></thead>
            <tbody>
              {rows.slice(0, 300).map((t) => (
                <tr key={t.id}>
                  <td>{fmtDate(t.due, ar)}{t.repeat && <div className="muted">🔁 {REPEATS[t.repeat]}</div>}</td>
                  <td><b>{t.title}</b></td><td>{t.party || '—'}</td><td>{when(t)}</td>
                  <td><div style={{ display: 'flex', gap: 6 }}>
                    {t.done ? <button className="btn-sm" onClick={() => run(() => reopenTask(t.id))}>↩️ رجّعها</button>
                      : <button className="btn-sm btn-green" onClick={() => run(() => finishTask(t.id), t.repeat ? '✅ خلصت واتجدد الميعاد الجاي' : '✅ خلصت')}>✅ خلصت</button>}
                    {t.phone && <a className="btn btn-sm" aria-label="واتساب" target="_blank" rel="noreferrer" href={waMeLink(t.phone, '')}>💬</a>}
                    {!t.done && <button className="btn-sm" aria-label="تعديل" onClick={() => { setForm({ ...blank(), ...t }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>✏️</button>}
                    <button className="btn-sm btn-red" aria-label="حذف" onClick={async () => { if (await dangerBox({ title: 'حذف؟', message: t.title, confirmText: 'احذف' })) run(() => removeTask(t.id)); }}>🗑️</button>
                  </div></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={5} className="muted">{showDone ? 'لسه مفيش حاجة خلصت' : '✅ مفيش حاجة مستنية'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

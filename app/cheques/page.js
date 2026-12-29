'use client';
// الشيكات والأقساط: كل فلوس ليها ميعاد — جاية من عميل أو رايحة لمورد
import { useEffect, useMemo, useState } from 'react';
import { getSettings, listCustomers, listAllSuppliers, customerDebt, isAdmin } from '@/lib/db';
import {
  listCheques, addCheque, addInstallments, settleCheque, bounceCheque, reopenCheque, removeCheque,
  dueSummary, daysUntil, splitInstallments, PENDING, DONE, BOUNCED,
} from '@/lib/cheques';
import { localDay } from '@/lib/salePricing';
import { num, fmtDate } from '@/lib/format';
import { confirmBox, dangerBox } from '@/lib/ui';
import { waMeLink } from '@/lib/wa';
import { exportExcel } from '@/lib/excel';
import LocalOnly from '@/components/LocalOnly';

const EMPTY = { type: 'شيك', dir: 'in', party: '', phone: '', amount: '', due: '', number: '', bank: '', notes: '', count: 3 };

export default function ChequesPage() {
  const [settings, setSettings] = useState(null);
  const [rows, setRows] = useState([]);
  const [names, setNames] = useState({ in: [], out: [] });
  const [form, setForm] = useState(null);
  const [view, setView] = useState('open');
  const [q, setQ] = useState('');
  const [toast, setToast] = useState('');

  const reload = () => setRows(listCheques());
  useEffect(() => {
    setSettings(getSettings());
    setNames({ in: listCustomers(), out: listAllSuppliers() });
    reload();
    const party = new URLSearchParams(window.location.search).get('name');
    if (party) setForm({ ...EMPTY, type: 'أقساط', party, phone: listCustomers().find((c) => c.name === party)?.phone || '', amount: customerDebt(party) || '', due: localDay() });
  }, []);

  const sum = useMemo(() => dueSummary(rows), [rows]);
  const shown = useMemo(() => rows.filter((c) => {
    if (view === 'open' && c.status !== PENDING) return false;
    if (view === 'late' && !(c.status === PENDING && daysUntil(c.due) < 0)) return false;
    if (view === 'done' && c.status !== DONE) return false;
    if (view === 'bounced' && c.status !== BOUNCED) return false;
    return !q || c.party.includes(q) || String(c.number || '').includes(q);
  }), [rows, view, q]);

  if (!settings) return null;
  const ar = settings.arabicDigits;
  const cur = settings.currency;
  const money = (v) => `${num(v, ar)} ${cur}`;
  const say = (m) => { setToast(m); setTimeout(() => setToast(''), 3500); };
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const parts = form?.type === 'أقساط' ? splitInstallments(form.amount, form.count) : [];
  const debt = form && form.dir === 'in' && form.party ? customerDebt(form.party) : 0;

  function pickParty(party) {
    const known = names[form.dir].find((x) => x.name === party);
    set({ party, ...(known?.phone ? { phone: known.phone } : {}) });
  }

  function submit(e) {
    e.preventDefault();
    try {
      // التحصيل بيتخصم من حساب الاسم ده، فلازم يكون اسم متسجل فعلاً
      if (!names[form.dir].some((x) => x.name === form.party.trim())) throw new Error(form.dir === 'in' ? 'اختار عميل متسجل من القايمة' : 'اختار مورد متسجل من القايمة');
      if (form.type === 'أقساط') {
        addInstallments({ party: form.party, phone: form.phone, total: form.amount, count: form.count, first: form.due, dir: form.dir, notes: form.notes });
        say(`✅ اتقسمت على ${num(parts.length, ar)} أقساط`);
      } else {
        const { count, ...c } = form;
        addCheque(c);
        say('✅ اتسجل');
      }
      setForm(null);
      reload();
    } catch (err) { say('⚠️ ' + err.message); }
  }

  async function settle(c) {
    const out = c.dir === 'out';
    const owed = out ? 0 : customerDebt(c.party);
    const short = !out && owed < c.amount;
    const ok = await confirmBox({
      title: out ? 'اتصرف للمورد؟' : 'الفلوس وصلت؟', icon: '💵',
      message: `${c.type} ${c.number || ''} — ${c.party}\nالمبلغ: ${money(c.amount)}\n\n` + (out
        ? 'هيتسجل سند صرف ويتخصم من حساب المورد.'
        : short
          ? `⚠️ العميل عليه ${money(owed)} بس. هيتسجل سند قبض بـ ${money(owed)}، والباقي ${money(c.amount - owed)} مش هيتسجل في حسابه.`
          : 'هيتسجل سند قبض ويتخصم من حساب العميل.')
        + (c.type === 'قسط' ? '\nالقسط بيتحسب كاش في الدرج.' : '\nالشيك مابيدخلش الدرج.'),
      confirmText: out ? 'أيوة، اتصرف' : 'أيوة، وصلت',
    });
    if (!ok) return;
    try { settleCheque(c.id); say('✅ اتسجل السند'); } catch (e) { say('⛔ ' + e.message); }
    reload();
  }
  async function bounce(c) {
    if (!(await dangerBox({ title: 'ارتد؟', icon: '↩️', confirmText: 'أيوة، ارتد', message: `${c.type} ${c.party} بمبلغ ${money(c.amount)}${c.status === DONE ? '\n\nسند القبض هيتلغي والمديونية هترجع على العميل.' : ''}` }))) return;
    try { bounceCheque(c.id); say('اتسجل مرتد'); } catch (e) { say('⛔ ' + e.message); }
    reload();
  }
  async function remove(c) {
    if (!(await dangerBox(`حذف ${c.type} ${c.party} بمبلغ ${money(c.amount)}؟`))) return;
    try { removeCheque(c.id); } catch (e) { say('⛔ ' + e.message); }
    reload();
  }

  const remind = (c) => `أهلاً ${c.party} 🌹\nبنفكّر حضرتك بميعاد ${c.type} ${c.type === 'قسط' ? c.number : c.number ? 'رقم ' + c.number : ''} بمبلغ ${num(c.amount)} ${cur} يوم ${fmtDate(c.due)}.\n${settings.companyName}`;

  function dueBadge(c) {
    if (c.status === DONE) return <span className="badge green">{c.dir === 'out' ? 'اتصرف' : 'اتحصل'}</span>;
    if (c.status === BOUNCED) return <span className="badge red">ارتد</span>;
    const d = daysUntil(c.due);
    if (d < 0) return <span className="badge red">متأخر {num(-d, ar)} يوم</span>;
    if (d === 0) return <span className="badge orange">النهارده</span>;
    return <span className={`badge ${d <= 7 ? 'orange' : 'blue'}`}>بعد {num(d, ar)} يوم</span>;
  }

  return (
    <div>
      <LocalOnly />
      <div className="grid cols-4" style={{ marginBottom: 12 }}>
        <div className="stat green"><div className="label">⬇️ جاي خلال أسبوع</div><div className="value">{num(sum.inSoon, ar)}</div><div className="sub">من {money(sum.inAll)} مستنيين</div></div>
        <div className="stat orange"><div className="label">⬆️ رايح خلال أسبوع</div><div className="value">{num(sum.outSoon, ar)}</div><div className="sub">من {money(sum.outAll)} علينا</div></div>
        <div className="stat red"><div className="label">⏰ متأخر</div><div className="value">{num(sum.late, ar)}</div><div className="sub">عدّى ميعاده</div></div>
        <div className="stat"><div className="label">⚖️ الفرق خلال أسبوع</div><div className="value">{num(sum.inSoon - sum.outSoon, ar)}</div><div className="sub">الجاي ناقص الرايح</div></div>
      </div>

      {form ? (
        <div className="card">
          <h3>➕ {form.type === 'أقساط' ? 'تقسيط مبلغ' : 'شيك جديد'}</h3>
          <form onSubmit={submit} className="grid cols-4" style={{ alignItems: 'end' }}>
            <label className="field"><span>النوع</span>
              <select value={form.type} onChange={(e) => set({ type: e.target.value })}><option>شيك</option><option>أقساط</option></select></label>
            <label className="field"><span>الاتجاه</span>
              <select value={form.dir} onChange={(e) => set({ dir: e.target.value, party: '', phone: '' })}>
                <option value="in">جاي من عميل</option><option value="out">رايح لمورد</option></select></label>
            <label className="field"><span>{form.dir === 'in' ? 'العميل' : 'المورد'}{debt > 0 ? ` (عليه ${num(debt, ar)})` : ''}</span>
              <input list="chq-names" value={form.party} onChange={(e) => pickParty(e.target.value)} placeholder="اختار من القايمة" />
              <datalist id="chq-names">{names[form.dir].map((x) => <option key={x.id} value={x.name} />)}</datalist></label>
            <label className="field"><span>الهاتف</span>
              <input dir="ltr" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
            <label className="field"><span>{form.type === 'أقساط' ? 'المبلغ كله' : 'المبلغ'}</span>
              <input type="number" min="0" step="any" value={form.amount} onChange={(e) => set({ amount: e.target.value })} /></label>
            <label className="field"><span>{form.type === 'أقساط' ? 'أول قسط يوم' : 'تاريخ الاستحقاق'}</span>
              <input type="date" value={form.due} onChange={(e) => set({ due: e.target.value })} /></label>
            {form.type === 'أقساط' ? (
              <label className="field"><span>عدد الأقساط (كل شهر)</span>
                <input type="number" min="2" max="60" value={form.count} onChange={(e) => set({ count: e.target.value })} /></label>
            ) : (<>
              <label className="field"><span>رقم الشيك</span><input dir="ltr" value={form.number} onChange={(e) => set({ number: e.target.value })} /></label>
              <label className="field"><span>البنك</span><input value={form.bank} onChange={(e) => set({ bank: e.target.value })} /></label>
            </>)}
            <label className="field"><span>ملاحظات</span><input value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-green">💾 حفظ</button>
              <button type="button" onClick={() => setForm(null)}>إلغاء</button>
            </div>
          </form>
          {parts.length > 0 && <p className="muted" style={{ marginTop: 10 }}>كل قسط {money(parts[0])}{parts[parts.length - 1] !== parts[0] ? ` والأخير ${money(parts[parts.length - 1])}` : ''}</p>}
        </div>
      ) : null}

      <div className="card">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
          {[['open', 'المعلّق'], ['late', 'المتأخر'], ['done', 'المقفول'], ['bounced', 'المرتد'], ['all', 'الكل']].map(([k, l]) => (
            <button key={k} className={`btn-sm ${view === k ? 'btn-primary' : ''}`} onClick={() => setView(k)}>{l}</button>
          ))}
          <input style={{ maxWidth: 240 }} placeholder="🔍 الاسم أو رقم الشيك" value={q} onChange={(e) => setQ(e.target.value)} />
          <div style={{ marginRight: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn-accent" onClick={() => setForm({ ...EMPTY, due: localDay() })}>➕ شيك جديد</button>
            <button onClick={() => setForm({ ...EMPTY, type: 'أقساط', due: localDay() })}>🗓️ تقسيط مبلغ</button>
            {shown.length > 0 && <button onClick={() => exportExcel([['النوع', 'الاتجاه', 'الاسم', 'الرقم', 'البنك', 'المبلغ', 'الاستحقاق', 'الحالة'],
              ...shown.map((c) => [c.type, c.dir === 'out' ? 'لمورد' : 'من عميل', c.party, c.number || '', c.bank || '', c.amount, c.due, c.status])], 'شيكات-وأقساط')}>📊 Excel</button>}
          </div>
        </div>
        <table className="tbl">
          <thead><tr><th>الاستحقاق</th><th>الاسم</th><th>النوع</th><th>المبلغ</th><th>الحالة</th><th>إجراءات</th></tr></thead>
          <tbody>
            {shown.slice(0, 300).map((c) => (
              <tr key={c.id}>
                <td>{fmtDate(c.due, ar)}</td>
                <td><b>{c.party}</b>{c.notes ? <div className="muted" style={{ fontSize: 12 }}>{c.notes}</div> : null}</td>
                <td>{c.dir === 'out' ? '⬆️' : '⬇️'} {c.type} <span dir="ltr">{c.number}</span>{c.bank ? <span className="muted"> — {c.bank}</span> : ''}</td>
                <td className={c.dir === 'out' ? 'red-text' : 'green-text'}><b>{money(c.amount)}</b>
                  {c.status === DONE && c.posted < c.amount && <div className="muted" style={{ fontSize: 11 }}>اتسجل في الحساب {money(c.posted)}</div>}</td>
                <td>{dueBadge(c)}</td>
                <td><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {c.status === PENDING && <button className="btn-sm btn-green" onClick={() => settle(c)}>{c.dir === 'out' ? '✅ اتصرف' : '✅ اتحصل'}</button>}
                  {c.status === PENDING && c.dir === 'in' && c.phone && <a className="btn btn-sm" target="_blank" rel="noreferrer" href={waMeLink(c.phone, remind(c))}>💬 تذكير</a>}
                  {(c.status === PENDING || (c.status === DONE && c.dir === 'in' && isAdmin())) && <button className="btn-sm" onClick={() => bounce(c)}>↩️ ارتد</button>}
                  {c.status === BOUNCED && <button className="btn-sm" onClick={() => { reopenCheque(c.id); reload(); }}>🔄 رجّعه معلّق</button>}
                  {c.status !== DONE && isAdmin() && <button className="btn-sm btn-red" onClick={() => remove(c)}>🗑️</button>}
                </div></td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={6} className="muted">{rows.length ? 'مفيش حاجة هنا' : 'لسه مفيش شيكات أو أقساط — دوس «➕ شيك جديد»'}</td></tr>}
          </tbody>
        </table>
        {shown.length > 300 && <p className="muted">معروض أول {num(300, ar)} — استخدم البحث</p>}
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

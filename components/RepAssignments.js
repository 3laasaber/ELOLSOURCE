'use client';
import { useState } from 'react';
import { getSupabase } from '@/lib/db';

export default function RepAssignments({ reps, admin }) {
  const [rows, setRows] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('*');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const changes = (rows || []).filter(c => c.owner !== c.next);
  const visible = (rows || []).filter(c => (filter === '*' || filter === c.owner) &&
    [c.name,c.phone,c.address].join(' ').includes(search.trim()));
  const labels = new Map(reps.map(r => [r.id,r.name]));
  async function load() {
    if (changes.length && !window.confirm('تجاهل التغييرات غير المحفوظة؟')) return;
    setBusy(true);
    try {
      const { data, error } = await getSupabase().rpc('saqqa_assignment_list');
      if (error || !Array.isArray(data)) throw new Error();
      setRows(data.map(c => ({ ...c, next: c.owner })));
      setMessage('');
    } catch { setMessage('تعذّر تحميل التوزيع. تأكد من الاتصال وتفعيل تخصيص العملاء على السيرفر.'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!admin.trim()) return setMessage('اكتب كلمة سر الأدمن فوق الأول.');
    const moved = changes.filter(c => c.owner).length;
    if (moved && !window.confirm('هيتم سحب صلاحية المندوب السابق من ' + moved + ' عميل. حفظ؟')) return;
    setBusy(true);
    try {
      const { data, error } = await getSupabase().rpc('saqqa_assign_customers', {
        p_admin_password: admin.trim(),
        p_changes: changes.map(c => ({ id:c.id, before:c.owner, after:c.next })),
      });
      if (error) throw new Error();
      if (!data?.ok) return setMessage('راجع كلمة سر الأدمن وصلاحية الجلسة.');
      setRows(rows.map(c => ({ ...c, owner:c.next })));
      setMessage('تم حفظ توزيع العملاء.');
    } catch { setMessage('تعذّر تأكيد الحفظ. حدّث القائمة وراجع التوزيع قبل إعادة المحاولة.'); }
    finally { setBusy(false); }
  }
  function assign(ids, value) {
    setMessage('');
    setRows(rows.map(c => ids.has(c.id) ? { ...c, next:value } : c));
  }
  const options = reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>);
  return <fieldset disabled={busy} style={{ marginTop:16, padding:12, minWidth:0 }}>
    <legend>توزيع العملاء على المندوبين</legend>
    <p>لكل عميل مندوب واحد. العميل غير المخصص مش هيظهر لأي مندوب.</p>
    <button type="button" className="btn" onClick={load}>{busy ? 'جارٍ التنفيذ…' : rows ? 'تحديث القائمة' : 'اختيار العملاء'}</button>
    {rows && <>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBlock:10}}>
        <input placeholder="اسم أو تليفون أو عنوان" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="التوزيع الحالي" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="*">كل العملاء</option><option value="">غير مخصص</option>{options}
        </select>
        <select aria-label="المندوب الجديد" value={target} onChange={e=>setTarget(e.target.value)}>
          <option value="">إلغاء التخصيص</option>{options}
        </select>
        <button type="button" className="btn-sm" disabled={!visible.length} onClick={()=>{
          if (window.confirm('تطبيق «' + (labels.get(target)||'إلغاء التخصيص') + '» على كل النتائج (' + visible.length + ')؟'))
            assign(new Set(visible.map(c=>c.id)), target);
        }}>تطبيق على النتائج ({visible.length})</button>
      </div>
      <div style={{maxHeight:340,overflow:'auto'}}>
        {visible.map(c=><label key={c.id} style={{display:'flex',alignItems:'center',gap:8,paddingBlock:8,borderBottom:'1px solid #bbb',flexWrap:'wrap'}}>
          <span style={{flex:1,minWidth:150}}><b>{c.name}</b> {c.phone} · {c.address}
            {c.next!==c.owner && <small> (قبل التعديل: {labels.get(c.owner)||'غير مخصص'})</small>}
          </span>
          <select value={c.next} aria-label={'مندوب '+c.name} onChange={e=>assign(new Set([c.id]),e.target.value)}>
            <option value="">غير مخصص</option>{options}
          </select>
        </label>)}
        {!visible.length && <p>مفيش عملاء مطابقين.</p>}
      </div>
      <button className="btn-green" type="button" disabled={!changes.length} onClick={save}>حفظ التوزيع ({changes.length})</button>
    </>}
    <p role="status">{message}</p>
  </fieldset>;
}

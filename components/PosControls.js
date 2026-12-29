'use client';
// إعدادات شاشة البيع والرئيسية
import Link from 'next/link';
import { DEFAULT_SETTINGS } from '@/lib/db';

export function Check({ label, note, checked, onChange }) {
  return (
    <label className="opt-check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{label}{note && <small className="muted">{note}</small>}</span></label>
  );
}

export function PosControls({ s, set }) {
  const { pos } = s;
  const put = (patch) => set({ pos: { ...pos, ...patch } });
  const box = (k, label, note) => <Check key={k} label={label} note={note} checked={!!pos[k]} onChange={(v) => put({ [k]: v })} />;
  return (
    <>
      <div className="grid cols-2">
        <div className="card">
          <h3>🧾 الفاتورة بتبدأ إزاي</h3>
          <div className="grid" style={{ gap: 10 }}>
            <label className="field"><span>نوع الدفع</span><select value={pos.payment} onChange={(e) => put({ payment: e.target.value })}>{['نقدي', 'آجل', 'فيزا', 'محفظة إلكترونية'].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="field"><span>السعر من غير تحديد عميل</span><select value={pos.tier} onChange={(e) => put({ tier: e.target.value })}><option value="wholesale">سعر البيع (جملة)</option><option value="retail">سعر النقدي (قطاعي)</option></select></label>
            <label className="field"><span>الزر الكبير بيعمل إيه</span><select value={pos.printOnSave ? '1' : '0'} onChange={(e) => put({ printOnSave: e.target.value === '1' })}><option value="1">يحفظ ويطبع</option><option value="0">يحفظ بس</option></select></label>
            <label className="field"><span>تحذير لو ربح الفاتورة أقل من ٪ (0 = من غير)</span><input type="number" min="0" max="100" step="any" value={s.alerts.minMargin} onChange={(e) => set({ alerts: { ...s.alerts, minMargin: Math.max(0, Number(e.target.value) || 0) } })} /></label>
            <label className="field"><span>ترتيب اقتراحات الأصناف</span><select value={s.suggestSort} onChange={(e) => set({ suggestSort: e.target.value })}><option value="ذكي">الأقرب لكلامك الأول</option><option value="أبجدي">أبجدي</option><option value="بالكود">برقم الصنف</option></select></label>
          </div>
        </div>
        <div className="card">
          <h3>👁️ اللي بيظهر في شاشة البيع</h3>
          {box('banner', 'البانر الكبير «فاتورة بيع»')}
          {box('browse', 'شريط تصفّح الفواتير القديمة')}
          {box('phone', 'خانة تليفون العميل')}
          {box('rep', 'خانة المندوب')}
          {box('profit', 'ربح الفاتورة', 'للأدمن بس، والتحذير من الخسارة بيفضل شغال')}
          {box('haggle', 'خانة «الإجمالي بعد الاتفاق» مفتوحة على طول')}
          {box('hint', 'سطر النصيحة تحت الجدول')}
          <h3 style={{ marginTop: 16 }}>⚙️ التصرف</h3>
          {box('sound', 'صوت المسح والتنبيهات')}
          {box('autoNew', 'بعد «حفظ بس» يفتح فاتورة جديدة لوحده')}
          {box('needCustomer', 'لازم اسم عميل على كل فاتورة')}
          {box('blockShort', 'الكاشير مايبيعش أكتر من الرصيد المسجل', 'ماتشغّلهاش قبل ما ترصّد المخزون، وإلا البيع هيقف')}
        </div>
      </div>
      <div className="card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Link className="btn" href="/admin">🧾 شكل الفاتورة المطبوعة وصلاحيات الكاشير</Link>
        <Link className="btn" href="/barcodes">🏷️ تفصيل الاستيكر</Link>
        <button type="button" onClick={() => set({ pos: { ...DEFAULT_SETTINGS.pos } })}>↩️ رجّع شاشة البيع الأصلية</button>
      </div>
    </>
  );
}

const HOME = [
  ['sales', 'مبيعات النهارده'], ['profit', 'ربح النهارده'], ['drawer', 'فلوس الدرج'], ['debt', 'آجل على العملاء'],
  ['wa', 'زر ملخص اليوم واتساب'], ['todo', 'سطر «محتاج متابعة»'], ['fav', 'المفضلة فوق المربعات'], ['groups', 'عناوين الأقسام'],
];
export function HomeControls({ s, set }) {
  const off = s.ui.homeHide;
  return (
    <div className="card">
      <h3>🏠 اللي بيظهر في الرئيسية</h3>
      {HOME.map(([k, label]) => <Check key={k} label={label} checked={!off.includes(k)} onChange={(v) => set({ ui: { ...s.ui, homeHide: v ? off.filter((x) => x !== k) : [...off, k] } })} />)}
      <p className="muted" style={{ marginTop: 10 }}>أرقام الفلوس بتظهر للأدمن والمحاسب بس. المربعات نفسها بتتظبط من «القايمة والصفحات».</p>
    </div>
  );
}

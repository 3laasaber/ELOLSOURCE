'use client';
// ظبط شكل البرنامج على الجهاز ده — من زر 🎨 فوق لأي حد، ومن الإعدادات
import { useState } from 'react';
import { getSettings, saveSettings, isAdmin } from '@/lib/db';
import { COLORS, FONTS, DEFAULT_LOOK, getLook, saveDeviceLook, clearDeviceLook } from '@/lib/look';

function Choice({ label, value, options, onChange }) {
  return (
    <div className="opt-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="opt-btns">
        {options.map(([v, t]) => <button key={v} type="button" aria-pressed={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{t}</button>)}
      </div>
    </div>
  );
}

export default function LookControls() {
  const [look, setLook] = useState(() => getLook(getSettings()));
  const [msg, setMsg] = useState('');
  const set = (patch) => { const next = { ...look, ...patch }; setLook(next); saveDeviceLook(next); };
  const say = (m) => { setMsg(m); setTimeout(() => setMsg(''), 3000); };
  return (
    <div className="look">
      <div className="opt-row" role="group" aria-label="الألوان">
        <span>الألوان</span>
        <div className="opt-btns">
          {COLORS.map((c) => {
            const on = c.brand === look.brand && c.accent === look.accent;
            return <button key={c.name} type="button" title={c.name} aria-label={c.name} aria-pressed={on} className={`swatch ${on ? 'on' : ''}`} onClick={() => set({ brand: c.brand, accent: c.accent })}><i style={{ background: c.brand }} /><i style={{ background: c.accent }} /></button>;
          })}
        </div>
      </div>
      <div className="opt-row">
        <span>ألوان على مزاجك</span>
        <div className="opt-btns">
          <label className="color-pick"><input type="color" value={look.brand} onChange={(e) => set({ brand: e.target.value })} />القايمة والعناوين</label>
          <label className="color-pick"><input type="color" value={look.accent} onChange={(e) => set({ accent: e.target.value })} />الزراير</label>
        </div>
      </div>
      <label className="opt-row"><span>حجم الكلام {look.zoom}٪</span>
        <input type="range" min="80" max="140" step="5" value={look.zoom} onChange={(e) => set({ zoom: Number(e.target.value) })} /></label>
      <Choice label="الإضاءة" value={look.theme} onChange={(theme) => set({ theme })} options={[['light', '☀️ نهاري'], ['dark', '🌙 ليلي'], ['auto', 'زي الجهاز']]} />
      <Choice label="الخط" value={look.font} onChange={(font) => set({ font })} options={Object.entries(FONTS)} />
      <Choice label="المسافات" value={look.density} onChange={(density) => set({ density })} options={[['compact', 'مضغوطة'], ['normal', 'عادية'], ['wide', 'واسعة']]} />
      <Choice label="مربعات الرئيسية" value={look.tiles} onChange={(tiles) => set({ tiles })} options={[['small', 'صغيرة'], ['normal', 'عادية'], ['big', 'كبيرة']]} />
      <Choice label="القايمة الجانبية" value={look.nav} onChange={(nav) => set({ nav })} options={[['groups', 'أقسام بتتقفل'], ['open', 'كلها مفتوحة'], ['hidden', 'مخفية بزرار ☰']]} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
        <button type="button" onClick={() => { clearDeviceLook(); setLook(getLook(getSettings())); say('↩️ رجع للشكل العام'); }}>↩️ رجّع الشكل العام</button>
        {isAdmin() && (
          <>
            <button type="button" className="btn-primary" onClick={() => { saveSettings({ ui: { ...getSettings().ui, look } }); say('✅ أي جهاز ماغيّرش شكله بنفسه هياخد الشكل ده'); }}>📡 خلّيه الشكل العام لكل الأجهزة</button>
            <button type="button" onClick={() => { saveSettings({ ui: { ...getSettings().ui, look: null } }); clearDeviceLook(); setLook({ ...DEFAULT_LOOK }); say('↩️ رجع الشكل الأصلي'); }}>الشكل الأصلي</button>
          </>
        )}
      </div>
      {msg && <p className="green-text" role="status" style={{ marginTop: 8 }}>{msg}</p>}
    </div>
  );
}

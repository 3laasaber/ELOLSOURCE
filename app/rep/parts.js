'use client';
// القطع الصغيرة المشتركة في تطبيق المندوب
import { CANCELLED } from '@/lib/rep';

const PATHS = {
  home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  items: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10',
  cart: 'M3 4h2l2.5 11h10L20 7H6.2M9 20h.01M17 20h.01',
  people: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5M16 3.5a4 4 0 010 7.5M18 15c2.5.7 4 2.8 4 6',
  list: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 8v8M10.5 8v8M13.5 8v8M17 8v8',
  cash: 'M3 6h18v12H3zM12 15a3 3 0 100-6 3 3 0 000 6zM6 9h.01M18 15h.01',
  plus: 'M12 5v14M5 12h14',
  gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 100-4 2 2 0 000 4zM8 19a2 2 0 100-4 2 2 0 000 4z',
  phone: 'M5 3h4l2 5-2.5 1.5a11 11 0 006 6L16 13l5 2v4a2 2 0 01-2 2A16 16 0 013 5a2 2 0 012-2z',
  chat: 'M4 20l1.5-4A8 8 0 1112 20a8 8 0 01-4-1z',
  pin: 'M12 21s7-6.5 7-11.5A7 7 0 005 9.5C5 14.5 12 21 12 21zM12 12a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  sync: 'M20 11a8 8 0 00-14-4.5L4 9M4 4v5h5M4 13a8 8 0 0014 4.5l2-2.5M20 20v-5h-5',
  star: 'M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z',
  x: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
};
export function Icon({ n, size = 22, fill = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[n]} />
    </svg>
  );
}

export function Sheet({ title, onClose, children, foot }) {
  return (
    <div className="r-over" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="r-sheet" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="r-sheet-head">
          <b>{title}</b>
          <button className="r-ib" onClick={onClose} aria-label="اقفل"><Icon n="x" /></button>
        </div>
        <div className="r-sheet-body">{children}</div>
        {foot && <div className="r-sheet-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function Stepper({ value, onChange, label }) {
  return (
    <div className="r-step" onClick={(e) => e.stopPropagation()}>
      <button onClick={() => onChange(value + 1)} aria-label={`زوّد ${label}`}>+</button>
      <input type="number" inputMode="numeric" min="0" aria-label={`كمية ${label}`} value={value || ''} placeholder="0"
        onFocus={(e) => e.target.select()} onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))} />
      <button onClick={() => onChange(Math.max(0, value - 1))} aria-label={`قلّل ${label}`}>−</button>
    </div>
  );
}

export function statusOf(o) {
  if (o.queued) return { text: 'مستني النت', c: 'wait' };
  if (o.review) return { text: 'محتاج مراجعة', c: 'bad' };
  if (o.status === CANCELLED) return { text: 'لغيته', c: 'off' };
  if (!o.status || o.status === 'جديد') return { text: 'عند الكاشير', c: 'wait' };
  return { text: o.status, c: 'ok' };
}

export function OrderRow({ o, n, fmt, onClick }) {
  const st = statusOf(o);
  const pay = o.kind === 'تحصيل';
  return (
    <button className="r-row" onClick={onClick}>
      <span className={`r-dot ${pay ? 'pay' : ''}`}><Icon n={pay ? 'cash' : 'list'} size={19} /></span>
      <span className="r-grow">
        <b>{o.name || 'من غير اسم'}</b>
        <small>{pay ? `تحصيل ${o.method || 'نقدي'}` : `${n(o.count)} صنف`} · {fmt(o.createdAt)}</small>
      </span>
      <span className="r-end"><b>{n(o.total)}</b><em className={`r-tag ${st.c}`}>{st.text}</em></span>
    </button>
  );
}

'use client';
// القايمة على مزاج صاحب المحل: اسم كل صفحة، ومين يشوفها، والمفضلة، والترتيب
import { useState } from 'react';
import { NAV, orderedNav, orderedGroups, isLocked, navLabel } from '@/lib/nav';

const ROLES = [['admin', 'أدمن'], ['cashier', 'كاشير'], ['accountant', 'محاسب']];

export default function MenuControls({ s, set }) {
  const [group, setGroup] = useState('');
  const { ui, perms } = s;
  const hidden = perms.hidden || {};
  const nav = orderedNav(ui);
  const groups = orderedGroups(ui);
  const setUi = (patch) => set({ ui: { ...ui, ...patch } });

  function toggle(role, href) {
    const cur = hidden[role] || [];
    set({ perms: { ...perms, hidden: { ...hidden, [role]: cur.includes(href) ? cur.filter((x) => x !== href) : [...cur, href] } } });
  }
  function move(item, delta) {
    const same = nav.filter((n) => n.group === item.group);
    const other = same[same.indexOf(item) + delta];
    if (!other) return;
    const order = nav.map((n) => n.href);
    const a = order.indexOf(item.href);
    const b = order.indexOf(other.href);
    [order[a], order[b]] = [order[b], order[a]];
    setUi({ order });
  }
  function moveGroup(g, delta) {
    const next = [...groups];
    const i = next.indexOf(g);
    if (!next[i + delta]) return;
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    setUi({ groups: next });
  }
  const allowed = (n, role) => n.roles.includes(role) || (role === 'cashier' && n.perm && perms[n.perm]);

  return (
    <div className="card">
      <h3>🗂️ القايمة والصفحات</h3>
      <p className="muted" style={{ marginBottom: 12 }}>شيل العلامة تختفي الصفحة. عند الكاشير والمحاسب بتتقفل خالص، وعندك بتختفي من القايمة بس. النجمة بتطلّع الصفحة فوق في المفضلة.</p>
      {groups.map((g, gi) => {
        const list = nav.filter((n) => n.group === g);
        const open = group === g;
        return (
          <section key={g} className="menu-sec">
            <div className="menu-head">
              <button type="button" aria-expanded={open} onClick={() => setGroup(open ? '' : g)}>{open ? '▾' : '◂'} {g} <small className="muted">{list.length} صفحة</small></button>
              <button type="button" className="btn-sm" aria-label={`طلّع ${g}`} disabled={gi === 0} onClick={() => moveGroup(g, -1)}>▲</button>
              <button type="button" className="btn-sm" aria-label={`نزّل ${g}`} disabled={gi === groups.length - 1} onClick={() => moveGroup(g, 1)}>▼</button>
            </div>
            {open && (
              <table className="tbl">
                <thead><tr><th>الاسم</th><th>⭐</th>{ROLES.map(([k, t]) => <th key={k}>{t}</th>)}<th>الترتيب</th></tr></thead>
                <tbody>
                  {list.map((n, i) => (
                    <tr key={n.href}>
                      <td><div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{n.icon}
                        <input aria-label={`اسم ${n.label}`} style={{ minWidth: 130 }} maxLength={24} placeholder={n.label} value={ui.labels[n.href] ?? ''} onChange={(e) => { const labels = { ...ui.labels, [n.href]: e.target.value }; if (!e.target.value) delete labels[n.href]; setUi({ labels }); }} /></div></td>
                      <td><input type="checkbox" style={{ width: 'auto' }} aria-label={`${n.label} في المفضلة`} checked={ui.fav.includes(n.href)} onChange={() => setUi({ fav: ui.fav.includes(n.href) ? ui.fav.filter((x) => x !== n.href) : [...ui.fav, n.href] })} /></td>
                      {ROLES.map(([role, t]) => (
                        <td key={role}>{allowed(n, role)
                          ? <input type="checkbox" style={{ width: 'auto' }} aria-label={`${n.label} لـ${t}`} disabled={isLocked(n.href, role)} checked={isLocked(n.href, role) || !(hidden[role] || []).includes(n.href)} onChange={() => toggle(role, n.href)} />
                          : <span className="muted">—</span>}</td>
                      ))}
                      <td><div style={{ display: 'flex', gap: 4 }}>
                        <button type="button" className="btn-sm" aria-label={`طلّع ${n.label}`} disabled={i === 0} onClick={() => move(n, -1)}>▲</button>
                        <button type="button" className="btn-sm" aria-label={`نزّل ${n.label}`} disabled={i === list.length - 1} onClick={() => move(n, 1)}>▼</button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
      {ui.fav.length > 0 && <p style={{ marginTop: 10 }}>⭐ المفضلة: {ui.fav.map((h) => navLabel(NAV.find((n) => n.href === h), ui)).filter(Boolean).join('، ')}</p>}
      <button type="button" style={{ marginTop: 12 }} onClick={() => set({ ui: { ...ui, order: [], groups: [], labels: {}, fav: [] }, perms: { ...perms, hidden: {} } })}>↩️ رجّع القايمة الأصلية</button>
    </div>
  );
}

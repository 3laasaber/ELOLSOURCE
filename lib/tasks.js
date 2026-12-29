// المواعيد والمهام: تذكير بحاجة في يوم معيّن، مرة واحدة أو كل أسبوع/شهر
import { listExtras, getExtra, saveExtras, deleteExtra } from './db';
import { todayISO } from './format';
import { localDay } from './salePricing';
import { addMonths, daysUntil } from './cheques';

export const REPEATS = { '': 'مرة واحدة', week: 'كل أسبوع', month: 'كل شهر' };

export function listTasks() {
  return listExtras('task').sort((a, b) => String(a.due).localeCompare(String(b.due)));
}
export function dueTasks(rows = listTasks()) {
  return rows.filter((t) => !t.done && daysUntil(t.due) <= 0).length;
}

function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + n));
}

// الميعاد الجاي بعد النهارده. الشهري بيتحسب من أول ميعاد عشان يوم ٣١ مايتحوّلش لـ٢٨ على طول
export function nextDue(task, today = localDay()) {
  const start = task.start || task.due;
  const after = task.due > today ? task.due : today;
  for (let i = 1; i < 2000; i++) {
    const d = task.repeat === 'week' ? addDays(start, 7 * i) : addMonths(start, i);
    if (d > after) return d;
  }
  return task.due;
}

export function saveTask(t) {
  if (!String(t.title || '').trim()) throw new Error('اكتب المطلوب');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.due || '')) throw new Error('اختار اليوم');
  const old = t.id ? getExtra(t.id) : null;
  const start = old && old.due === t.due && old.start ? old.start : t.due;
  return saveExtras([{ ...old, ...t, kind: 'task', title: t.title.trim(), start, done: false }])[0];
}

export function finishTask(id) {
  const t = getExtra(id);
  if (!t || t.done) return t;
  const doneAt = todayISO();
  return saveExtras([t.repeat ? { ...t, due: nextDue(t), lastDone: doneAt } : { ...t, done: true, doneAt }])[0];
}
export function reopenTask(id) {
  const t = getExtra(id);
  return t ? saveExtras([{ ...t, done: false, doneAt: '' }])[0] : null;
}
export function removeTask(id) { deleteExtra(id); }

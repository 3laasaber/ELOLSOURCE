// الطابعة بتتحفظ على الجهاز نفسه: كل جهاز في المحل موصّل بطابعة مختلفة
const KEY = 'saqqa_printer';
export function getPrinter(settings) {
  const own = localStorage.getItem(KEY);
  return own === null ? settings?.printerName || '' : own;
}
export const setPrinter = (name) => localStorage.setItem(KEY, name);

'use client';
// صور الأصناف للصفحات العامة: بتتجاب للي ظاهر على الشاشة بس، مرة واحدة في الجلسة
import { useEffect, useState } from 'react';
import { cachedProductImage, loadProductImages } from '@/lib/db';

export function useLazyImages(visible) {
  const [, bump] = useState(0);
  const key = visible.map((p) => p.id).join(',');
  useEffect(() => {
    const need = visible.filter((p) => p && !p.image && cachedProductImage(p.id) === undefined);
    if (!need.length) return undefined;
    let alive = true;
    // تأخير بسيط عشان الكتابة في البحث ماتطلعش طلب مع كل حرف
    const t = setTimeout(() => { loadProductImages(need).then(() => alive && bump((x) => x + 1)); }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (p) => (p && (p.image || cachedProductImage(p.id))) || '';
}

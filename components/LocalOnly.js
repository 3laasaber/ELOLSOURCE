'use client';
// تنبيه: البيانات دي لسه على الجهاز ده بس (السيرفر بيقبلها بعد دخول أونلاين بكلمة السر)
import { useEffect, useState } from 'react';
import { extrasLocalOnly } from '@/lib/db';

export default function LocalOnly() {
  const [show, setShow] = useState(false);
  useEffect(() => { let on = true; extrasLocalOnly().then((v) => on && setShow(v)); return () => { on = false; }; }, []);
  if (!show) return null;
  return (
    <div className="card no-print" style={{ borderRight: '5px solid var(--accent)', padding: '10px 14px', marginBottom: 12 }}>
      📴 البيانات دي محفوظة على الجهاز ده بس. عشان تترفع وتظهر على باقي الأجهزة: اعمل خروج وادخل تاني بكلمة السر والنت شغال.
    </div>
  );
}

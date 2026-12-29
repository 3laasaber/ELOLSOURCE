// قايمة البرنامج كلها في مكان واحد — القايمة الجانبية ومربعات الرئيسية بيقروا من هنا
// roles: مين يشوف الصفحة · perm: صلاحية بتسمح للكاشير لو الأدمن فعّلها · group: القسم

export const NAV = [
  // — المبيعات —
  { href: '/pos', icon: '🧾', label: 'فاتورة بيع', title: 'فاتورة بيع', roles: ['admin', 'cashier'], group: 'المبيعات' },
  { href: '/returns', icon: '↩️', label: 'مرتجع بيع', title: 'مرتجع بيع', roles: ['admin', 'cashier'], group: 'المبيعات' },
  { href: '/quotes', icon: '📝', label: 'عرض أسعار', title: 'عروض أسعار للعملاء', roles: ['admin', 'cashier', 'accountant'], group: 'المبيعات' },
  { href: '/store-orders', icon: '📥', label: 'طلبات الفواتير', title: 'طلبات الفواتير من المندوبين والتجار', roles: ['admin', 'cashier', 'accountant'], group: 'المبيعات' },
  { href: '/offers', icon: '🎁', label: 'العروض', title: 'عروض وأسعار الكميات', roles: ['admin'], group: 'المبيعات' },
  { href: '/kits', icon: '🧺', label: 'أطقم جاهزة', title: 'أطقم وطلبات جاهزة', roles: ['admin', 'cashier'], group: 'المبيعات' },
  { href: '/invoices', icon: '📁', label: 'الفواتير', title: 'الفواتير', roles: ['admin', 'cashier', 'accountant'], group: 'المبيعات' },

  // — المشتريات —
  { href: '/purchases', icon: '🛒', label: 'فاتورة شراء', title: 'المشتريات والموردين', roles: ['admin', 'accountant'], group: 'المشتريات' },
  { href: '/purchase-returns', icon: '🔄', label: 'مرتجع مشتريات', title: 'مرتجع مشتريات لمورد', roles: ['admin', 'accountant'], group: 'المشتريات' },
  { href: '/order', icon: '📋', label: 'طلب بضاعة', title: 'طلب بضاعة من مورد', roles: ['admin', 'accountant'], group: 'المشتريات' },
  { href: '/supplier', icon: '🏭', label: 'حساب مورد ودفع', title: 'كشف حساب مورد ودفع', roles: ['admin', 'accountant'], group: 'المشتريات' },

  // — الخزينة —
  { href: '/payments', icon: '💵', label: 'تحصيل', title: 'سند قبض', roles: ['admin', 'cashier', 'accountant'], group: 'الخزينة' },
  { href: '/cheques', icon: '🗓️', label: 'شيكات وأقساط', title: 'الشيكات والأقساط ومواعيدها', roles: ['admin', 'accountant'], group: 'الخزينة' },
  { href: '/expenses', icon: '💸', label: 'مصروفات', title: 'المصاريف اليومية', roles: ['admin', 'cashier', 'accountant'], group: 'الخزينة' },
  { href: '/treasury', icon: '🏦', label: 'كشف الخزينة', title: 'كشف حساب الخزينة', roles: ['admin', 'accountant'], group: 'الخزينة' },
  { href: '/dayclose', icon: '⏰', label: 'إقفال وردية', title: 'إقفال يومية والخزنة', roles: ['admin', 'cashier', 'accountant'], group: 'الخزينة' },
  { href: '/staff', icon: '👷', label: 'موظفين ومرتبات', title: 'الموظفين: حضور وسلف ومرتبات', roles: ['admin', 'accountant'], group: 'الخزينة' },
  { href: '/reps', icon: '🛵', label: 'تحصيل المندوبين', title: 'تحصيل المندوبين', roles: ['admin', 'accountant'], group: 'الخزينة' },

  // — المخزن —
  { href: '/products', icon: '📦', label: 'الأصناف', title: 'الأصناف والمخزون', roles: ['admin', 'cashier'], group: 'المخزن' },
  { href: '/complete', icon: '🧩', label: 'كمّل البيانات', title: 'أصناف ناقصها سعر أو تكلفة أو مخزون', roles: ['admin'], group: 'المخزن' },
  { href: '/item', icon: '🔎', label: 'حركة صنف', title: 'مين اشترى الصنف ده وإمتى وبكام', roles: ['admin', 'cashier', 'accountant'], group: 'المخزن' },
  { href: '/stocktake', icon: '✅', label: 'جرد بضاعة', title: 'جرد المخزون', roles: ['admin', 'cashier'], group: 'المخزن' },
  { href: '/waste', icon: '🥡', label: 'هالك وكسر', title: 'الهالك والكسر', roles: ['admin', 'accountant'], group: 'المخزن' },
  { href: '/lowstock', icon: '📉', label: 'النواقص', title: 'النواقص', roles: ['admin', 'cashier', 'accountant'], group: 'المخزن' },
  { href: '/barcodes', icon: '🏷️', label: 'استيكر باركود', title: 'استيكر باركود', roles: ['admin', 'cashier'], group: 'المخزن' },
  { href: '/inquiry', icon: '📱', label: 'شاشة أسعار', title: 'استعلام أسعار', roles: ['admin', 'cashier', 'accountant'], group: 'المخزن' },
  { href: '/price-kiosk', icon: '🔎', label: 'شاشة باركود العملاء', title: 'سعر الصنف فقط', roles: ['admin','cashier','accountant'], group: 'المخزن' },

  // — العملاء —
  { href: '/customers', icon: '👥', label: 'العملاء', title: 'العملاء', roles: ['admin', 'cashier'], group: 'العملاء' },
  { href: '/statement', icon: '📄', label: 'كشف حساب', title: 'كشف حساب عميل', roles: ['admin', 'cashier', 'accountant'], group: 'العملاء' },
  { href: '/debts', icon: '📕', label: 'الآجل', title: 'متابعة الآجل والمديونيات', roles: ['admin', 'accountant'], group: 'العملاء' },

  // — التقارير —
  { href: '/reports', icon: '📈', label: 'التقارير', title: 'التقارير', roles: ['admin', 'accountant'], perm: 'cashierReports', group: 'التقارير' },
  { href: '/pnl', icon: '📗', label: 'أرباح وخسائر', title: 'كشف الأرباح والخسائر الشهري', roles: ['admin', 'accountant'], group: 'التقارير' },
  { href: '/targets', icon: '🎯', label: 'هدف الشهر', title: 'الهدف الشهري للمبيعات والربح', roles: ['admin', 'accountant'], group: 'التقارير' },
  { href: '/capital', icon: '🏛️', label: 'راس المال', title: 'راس المال: لينا كام وعلينا كام', roles: ['admin'], group: 'التقارير' },
  { href: '/top-customers', icon: '🏅', label: 'تحليل العملاء', title: 'أحسن العملاء ومين بيزيد ومين بيقل', roles: ['admin', 'accountant'], group: 'التقارير' },
  { href: '/insights', icon: '🧠', label: 'مركز الذكاء', title: 'نصايح تزوّد مكسبك', roles: ['admin', 'accountant'], group: 'التقارير' },
  { href: '/review', icon: '🚩', label: 'طلبات المراجعة', title: 'مستندات المحاسب شاكك فيها', roles: ['admin', 'accountant'], group: 'التقارير' },
  { href: '/pricelist', icon: '📃', label: 'قائمة أسعار', title: 'قائمة أسعار الجملة للطباعة والواتساب', roles: ['admin', 'accountant'], group: 'التقارير' },
  { href: '/accountant', icon: '🧮', label: 'شاشة المحاسب', title: 'برنامج المحاسب', roles: ['admin', 'accountant'], group: 'التقارير' },

  // — الإعدادات —
  { href: '/tasks', icon: '📌', label: 'مواعيد ومهام', title: 'المواعيد والمهام', roles: ['admin', 'cashier', 'accountant'], group: 'الإعدادات' },
  { href: '/whatsapp', icon: '💬', label: 'واتساب', title: 'واتساب', roles: ['admin'], perm: 'cashierWhatsapp', group: 'الإعدادات' },
  { href: '/audit', icon: '📜', label: 'سجل العمليات', title: 'سجل العمليات', roles: ['admin', 'accountant'], group: 'الإعدادات' },
  { href: '/settings', icon: '⚙️', label: 'الإعدادات', title: 'الإعدادات', roles: ['admin'], group: 'الإعدادات' },
  { href: '/admin', icon: '👑', label: 'لوحة الأدمن', title: 'لوحة الأدمن', roles: ['admin'], group: 'الإعدادات' },
];

export const NAV_GROUPS = ['المبيعات', 'المشتريات', 'الخزينة', 'المخزن', 'العملاء', 'التقارير', 'الإعدادات'];

// الرئيسية (مربعات) للكل — زي البرامج اللي متعودين عليها
export const HOME = { href: '/', icon: '🏠', label: 'الرئيسية', title: 'الرئيسية', roles: ['admin', 'cashier', 'accountant'] };

// صفحات ماينفعش تتخفي عشان محدش يقفل على نفسه
const LOCKED = { admin: ['/settings', '/admin'], cashier: ['/pos'] };
export const isLocked = (href, role) => !!LOCKED[role]?.includes(href);
const isHidden = (item, role, perms) => !isLocked(item.href, role) && !!perms?.hidden?.[role]?.includes(item.href);

// الترتيب والأسماء على مزاج صاحب المحل. أي صفحة جديدة مش في الترتيب المحفوظ بتفضل في مكانها الأصلي
export function orderedNav(ui) {
  const at = new Map((ui?.order || []).map((h, i) => [h, i]));
  if (!at.size) return NAV;
  const base = NAV.map((n, i) => [n, at.get(n.href) ?? i]);
  return base.sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}
export function orderedGroups(ui) {
  const saved = (ui?.groups || []).filter((g) => NAV_GROUPS.includes(g));
  return [...saved, ...NAV_GROUPS.filter((g) => !saved.includes(g))];
}
export const navLabel = (item, ui) => (item ? ui?.labels?.[item.href]?.trim() || item.label : '');
// اللي بيظهر في القايمة والمربعات للشخص ده
export function menuFor(role, { ui, perms }) {
  return orderedNav(ui).filter((n) => canSee(n, role, perms) && !isHidden(n, role, perms)).map((n) => ({ ...n, label: navLabel(n, ui) }));
}

export function canSee(item, role, perms) {
  if (role !== 'admin' && isHidden(item, role, perms)) return false;
  if (item.roles.includes(role)) return true;
  if (role === 'cashier' && item.perm && perms?.[item.perm]) return true;
  return false;
}

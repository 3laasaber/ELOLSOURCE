// تطبيق المندوب: مانيفست وأيقونة لوحده عشان يتثبّت على الموبايل كتطبيق مستقل
import './rep.css';

export const metadata = {
  title: 'مندوب السقا',
  description: 'تطبيق مندوبين شركة السقا للأدوات المنزلية: طلبات وتحصيل وحسابات العملاء',
  manifest: '/rep-manifest.json',
};
export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#142942' };

export default function RepLayout({ children }) {
  return children;
}

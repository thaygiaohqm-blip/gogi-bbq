import './globals.css';
import { ToastProvider } from '@/components/ui';
import { getSettingsSafe } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const s = await getSettingsSafe();
  return {
    title: `${s.restaurant_name} – ${s.slogan}`,
    description: 'Gọi món & quản lý quán lẩu nướng Hàn Quốc',
    applicationName: s.restaurant_name,
    icons: {
      icon: [{ url: '/favicon-32.png', sizes: '32x32', type: 'image/png' }, { url: '/favicon-48.png', sizes: '48x48', type: 'image/png' }, { url: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
      apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
    },
    appleWebApp: { capable: true, title: s.restaurant_name, statusBarStyle: 'default' },
  };
}

export const viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, themeColor: '#2f9e57' };

export default function RootLayout({ children }) {
  return (
    <html lang="vi">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@400;600;700;800&display=swap" rel="stylesheet" />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}

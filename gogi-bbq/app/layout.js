import './globals.css';
import { ToastProvider } from '@/components/ui';
import { getSettingsSafe } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const s = await getSettingsSafe();
  return { title: `${s.restaurant_name} – ${s.slogan}`, description: 'Gọi món & quản lý quán lẩu nướng Hàn Quốc' };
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
        <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🥩</text></svg>" />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}

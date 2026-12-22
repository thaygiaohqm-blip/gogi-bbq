import { getSettingsSafe } from '@/lib/db';

export const dynamic = 'force-dynamic';

// Thông tin app khi khách / nhân viên "Thêm vào màn hình chính" trên điện thoại
export default async function manifest() {
  const s = await getSettingsSafe();
  return {
    name: `${s.restaurant_name} – ${s.slogan}`,
    short_name: s.restaurant_name,
    description: 'Gọi món & quản lý quán lẩu nướng Hàn Quốc',
    start_url: '/quan-ly',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#fffaf0',
    theme_color: '#2f9e57',
    lang: 'vi',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

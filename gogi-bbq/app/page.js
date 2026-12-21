import Link from 'next/link';
import { getSettingsSafe } from '@/lib/db';
import { Mascot } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const s = await getSettingsSafe();
  return (
    <div className="hero">
      {s.db_error && (
        <div className="card mb" style={{ background: '#fde4df', borderColor: 'var(--red)' }}>
          <h3>⚠️ Web chưa kết nối được cơ sở dữ liệu</h3>
          <p className="small">{s.db_error}</p>
          <p className="small muted">Xem hướng dẫn "Đưa lên Vercel" trong file README.md.</p>
        </div>
      )}
      <div className="hero-card">
        <Mascot size={150} />
        <div className="grow" style={{ minWidth: 240 }}>
          <div className="badge yellow">🔥 고기고기 · Korean BBQ</div>
          <h1 style={{ marginTop: 8 }}>{s.restaurant_name}</h1>
          <p>{s.slogan}</p>
          <div className="row wrap">
            <Link className="btn lg" href="/login">👩‍🍳 Đăng nhập nhân viên / quản lý</Link>
          </div>
        </div>
      </div>
      <div className="grid mt" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', marginTop: 20 }}>
        <div className="card"><h3>📱 Khách gọi món</h3><p className="muted small">Quét mã QR dán trên bàn để xem thực đơn, gọi món, gọi thêm và theo dõi tổng tiền.</p></div>
        <div className="card"><h3>🔔 Báo order tức thì</h3><p className="muted small">Màn hình quản lý nhận thông báo và bill từng bàn cập nhật ngay khi khách bấm xác nhận.</p></div>
        <div className="card"><h3>📍 Ghé chúng mình</h3><p className="muted small">{s.address}<br />☎ {s.phone}</p></div>
      </div>
    </div>
  );
}

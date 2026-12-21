'use client';
import { useEffect, useState } from 'react';
import { api, useToast } from '@/components/ui';

const FIELDS = [
  ['restaurant_name', 'Tên quán'],
  ['slogan', 'Khẩu hiệu'],
  ['address', 'Địa chỉ'],
  ['phone', 'Số điện thoại'],
  ['google_maps_url', 'Link ghim Google Maps của quán', 'https://maps.app.goo.gl/…'],
  ['google_review_url', 'Link viết đánh giá Google (tuỳ chọn, ưu tiên hơn link Maps)', 'https://g.page/r/…/review'],
  ['facebook_url', 'Link Fanpage Facebook', 'https://facebook.com/tenquan'],
  ['auto_reset_minutes', 'Tự reset bàn nếu chưa gọi món sau (phút)'],
  ['public_base_url', 'Địa chỉ web dùng trong mã QR (để trống = địa chỉ đang mở)', 'https://gogi.vn hoặc http://192.168.1.10:3000'],
];

export default function Settings() {
  const toast = useToast();
  const [s, setS] = useState(null);
  const [demo, setDemo] = useState(0);
  const [pw, setPw] = useState({ old: '', password: '' });
  const load = () => api('admin/settings').then((r) => { setS(r.settings); setDemo(r.demoBills); });
  useEffect(() => { load(); }, []);
  if (!s) return <p className="muted">Đang tải…</p>;
  const save = async () => { try { await api('admin/settings', { method: 'PUT', body: s }); toast('Đã lưu cài đặt', 'ok'); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div style={{ maxWidth: 720 }}>
      <div className="page-head"><h1>⚙️ Cài đặt</h1><button className="btn green" onClick={save}>💾 Lưu</button></div>
      <div className="card col mb">
        {FIELDS.map(([k, l, ph]) => <div key={k} className="field"><label>{l}</label><input value={s[k] || ''} placeholder={ph} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></div>)}
      </div>
      <div className="card col mb">
        <h3>🔑 Đổi mật khẩu của tôi</h3>
        <div className="row wrap">
          <div className="field grow"><label>Mật khẩu hiện tại</label><input type="password" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} /></div>
          <div className="field grow"><label>Mật khẩu mới</label><input type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} /></div>
        </div>
        <button className="btn white" style={{ alignSelf: 'flex-start' }} onClick={async () => { try { await api('auth/password', { method: 'POST', body: pw }); setPw({ old: '', password: '' }); toast('Đã đổi mật khẩu', 'ok'); } catch (e) { toast(e.message, 'err'); } }}>Đổi mật khẩu</button>
      </div>
      {demo > 0 && (
        <div className="card col">
          <h3>🧹 Dữ liệu mẫu</h3>
          <p className="small muted">Hệ thống đang có {demo.toLocaleString('vi-VN')} bill mẫu để bạn xem thử biểu đồ doanh thu. Hãy xoá trước khi quán bắt đầu dùng thật.</p>
          <button className="btn red" style={{ alignSelf: 'flex-start' }} onClick={async () => { if (!confirm('Xoá toàn bộ bill mẫu?')) return; await api('admin/clear-demo', { method: 'POST' }); load(); toast('Đã xoá dữ liệu mẫu', 'ok'); }}>Xoá dữ liệu doanh thu mẫu</button>
        </div>
      )}
    </div>
  );
}

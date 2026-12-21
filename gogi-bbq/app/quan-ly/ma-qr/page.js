'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, useToast } from '@/components/ui';

export default function QrPage() {
  const toast = useToast();
  const [tables, setTables] = useState([]);
  const [base, setBase] = useState('');
  const [name, setName] = useState('');
  const [qrs, setQrs] = useState({});

  const load = async () => {
    const [t, s] = await Promise.all([api('admin/tables'), api('admin/settings')]);
    setTables(t.tables);
    setName(s.settings.restaurant_name);
    setBase((s.settings.public_base_url || window.location.origin).replace(/\/$/, ''));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!base) return;
    Promise.all(tables.map(async (t) => [t.id, await QRCode.toDataURL(`${base}/ban/${t.id}?k=${t.token}`, { width: 400, margin: 1, color: { dark: '#4e2e19', light: '#ffffff' } })]))
      .then((pairs) => setQrs(Object.fromEntries(pairs)));
  }, [tables, base]);

  const regen = async (t) => {
    if (!confirm(`Đổi mã QR của ${t.name}? Mã cũ đã in sẽ không dùng được nữa.`)) return;
    await api(`admin/tables/${t.id}`, { method: 'PATCH', body: { regenerate: true } });
    load(); toast('Đã tạo mã mới, hãy in lại mã cho bàn này', 'ok');
  };

  return (
    <div>
      <div className="page-head no-print">
        <h1>📱 Mã QR các bàn</h1>
        <div className="row wrap">
          <button className="btn white" onClick={async () => { await api('admin/tables', { method: 'POST' }); load(); }}>+ Thêm bàn</button>
          <button className="btn green" onClick={() => window.print()}>🖨 In tất cả</button>
        </div>
      </div>
      <p className="small muted no-print">Mã QR trỏ tới <b>{base}</b>. Điện thoại của khách phải truy cập được địa chỉ này (cùng Wi-Fi của quán, hoặc tên miền thật khi đưa web lên mạng). Đổi địa chỉ trong mục Cài đặt.</p>
      <div className="qr-sheet">
        {tables.map((t) => (
          <div key={t.id} className="qr-card">
            <div style={{ fontWeight: 800, color: 'var(--brown)' }}>{name}</div>
            <div className="tn">{t.name}</div>
            {qrs[t.id] ? <img src={qrs[t.id]} alt={`QR ${t.name}`} /> : <div style={{ height: 200 }} />}
            <div className="small">📱 Quét để gọi món</div>
            <div className="row no-print" style={{ justifyContent: 'center', marginTop: 6 }}>
              <a className="btn ghost sm" href={`/ban/${t.id}?k=${t.token}`} target="_blank" rel="noreferrer">Mở thử</a>
              <button className="btn ghost sm" onClick={() => regen(t)}>🔄 Đổi mã</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

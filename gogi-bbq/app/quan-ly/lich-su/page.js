'use client';
import { useState } from 'react';
import { api, money, fmtTime, usePolling } from '@/components/ui';
import BillModal from '@/components/bill-modal';

const STATUS = { paid: ['Đã thanh toán', 'green'], cancelled: ['Đã huỷ', 'red'], expired: ['Tự reset (không gọi món)', ''] };

export default function History() {
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  usePolling(() => api('staff/history').then(setData), 15000, []);
  const open = async (id) => setDetail((await api('staff/history?id=' + id)).detail);
  if (!data) return <p className="muted">Đang tải…</p>;
  const paid = data.sessions.filter((s) => s.status === 'paid');
  return (
    <div>
      <div className="page-head"><h1>🧾 Bill hôm nay</h1></div>
      <div className="kpis">
        <div className="kpi"><div className="l">Bill đã thanh toán</div><div className="v">{paid.length}</div></div>
        <div className="kpi"><div className="l">Bàn huỷ / tự reset</div><div className="v">{data.sessions.length - paid.length}</div></div>
      </div>
      <div className="card tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Mã bill</th><th>Bàn</th><th>Giờ</th><th>Người tiếp nhận</th><th>Trạng thái</th><th style={{ textAlign: 'right' }}>Tổng</th><th></th></tr></thead>
          <tbody>
            {data.sessions.map((s) => (
              <tr key={s.id}>
                <td className="bold">{s.bill_code}</td><td>Bàn {s.table_id}</td>
                <td className="small">{fmtTime(s.opened_at)} → {fmtTime(s.closed_at)}</td>
                <td className="small">{s.opened_by_type === 'staff' ? '👩‍🍳 ' + (s.opener || '') : '📱 Khách tự order'}</td>
                <td><span className={'badge ' + STATUS[s.status][1]}>{STATUS[s.status][0]}</span></td>
                <td className="price" style={{ textAlign: 'right' }}>{s.status === 'paid' ? money(s.total) : '—'}</td>
                <td><button className="btn ghost sm" onClick={() => open(s.id)}>Xem</button></td>
              </tr>
            ))}
            {!data.sessions.length && <tr><td colSpan={7} className="muted center">Hôm nay chưa có bill nào được đóng.</td></tr>}
          </tbody>
        </table>
      </div>
      <BillModal detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}


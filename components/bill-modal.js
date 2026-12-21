'use client';
import { money, fmtTime, Modal } from '@/components/ui';

export default function BillModal({ detail, onClose }) {
  return (
    <Modal open={!!detail} onClose={onClose} title={`🧾 ${detail?.session?.bill_code || ''}`}>
      {detail && (
        <div className="col">
          <div className="small">Bàn {detail.session.table_id} · Người tiếp nhận: <b>{detail.session.opened_by_name}</b>{detail.session.closed_by ? <> · Thu ngân: <b>{detail.session.closed_by}</b></> : null}</div>
          {detail.bill.orders.map((o, i) => (
            <div key={o.id} style={{ borderTop: '2px dashed var(--line)', paddingTop: 6 }}>
              <div className="tiny muted">Lượt {i + 1} · {fmtTime(o.created_at)} · {o.by_name}</div>
              {o.note && <div className="tiny">📝 {o.note}</div>}
              {o.items.map((it) => <div key={it.id} className="row between small"><span>{it.qty} × {it.name}</span><b>{money(it.qty * it.price)}</b></div>)}
            </div>
          ))}
          <div className="row between" style={{ borderTop: '3px solid var(--brown-d)', paddingTop: 6 }}><span>Tạm tính</span><b>{money(detail.bill.subtotal)}</b></div>
          {detail.session.discount > 0 && <div className="row between"><span>Giảm giá</span><b>-{money(detail.session.discount)}</b></div>}
          {detail.session.status === 'paid' && <div className="row between"><span>Đã thu</span><span className="price" style={{ fontSize: 22 }}>{money(detail.session.total)}</span></div>}
        </div>
      )}
    </Modal>
  );
}

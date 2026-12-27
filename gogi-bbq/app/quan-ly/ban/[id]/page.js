'use client';
import { use, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useShell } from '@/components/shell-ctx';
import QRCode from 'qrcode';
import { api, money, fmtTime, fmtDateTime, Modal, useToast, usePolling, DishPic } from '@/components/ui';

export default function TableDetail({ params }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const { live, refresh, info, user } = useShell();
  const [d, setD] = useState(null);
  const [menu, setMenu] = useState({ categories: [], dishes: [] });
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [pick, setPick] = useState({});
  const [pickNote, setPickNote] = useState('');
  const [note, setNote] = useState('');
  const [discount, setDiscount] = useState('');
  const [modal, setModal] = useState(null);
  const [moveTo, setMoveTo] = useState('');
  const [busy, setBusy] = useState(false);
  const sessionRef = useRef(null);
  const [qr, setQr] = useState(null); // { url, img }

  const apply = (r) => {
    setD(r);
    if (r.session?.id !== sessionRef.current) {
      sessionRef.current = r.session?.id || null;
      setNote(r.session?.note || '');
      setDiscount(r.session?.discount ? String(r.session.discount) : '');
    }
  };
  const load = () => api(`staff/tables/${id}`).then(apply).catch((e) => toast(e.message, 'err'));
  usePolling(load, 3000, [id]);
  useEffect(() => { api('menu').then(setMenu); }, []);
  // Mã QR gọi món của bàn (giống mục "Mã QR các bàn")
  const qrToken = d?.table?.token, qrBase = d?.table?.qrBase;
  useEffect(() => {
    if (!qrToken) return;
    const url = `${(qrBase || window.location.origin).replace(/\/$/, '')}/ban/${id}?k=${qrToken}`;
    QRCode.toDataURL(url, { width: 480, margin: 1, color: { dark: '#4e2e19', light: '#ffffff' } }).then((img) => setQr({ url, img }));
  }, [qrToken, qrBase, id]);

  // Mở bill = nhân viên đã thấy order mới

  const dishes = useMemo(() => Object.fromEntries(menu.dishes.map((x) => [x.id, x])), [menu]);
  const pickLines = Object.entries(pick).filter(([k, v]) => v > 0 && dishes[k]).map(([k, v]) => ({ dish: dishes[k], qty: v }));

  const run = async (fn, okMsg) => {
    setBusy(true);
    try { const r = await fn(); if (r?.table) apply(r); if (okMsg) toast(okMsg, 'ok'); refresh(); return r; } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  if (!d) return <p className="muted">Đang tải…</p>;
  const s = d.session;
  const bill = d.bill;
  const sub = bill?.subtotal || 0;
  const disc = Math.min(sub, parseInt(discount || '0', 10) || 0);
  const freeTables = (live?.tables || []).filter((t) => !t.session && String(t.id) !== String(id));
  const filtered = menu.dishes.filter((x) => (cat === 'all' || String(x.category_id) === cat) && (!q || x.name.toLowerCase().includes(q.toLowerCase())));

  const addPicked = () => run(async () => {
    const r = await api(`staff/tables/${id}/items`, { method: 'POST', body: { items: pickLines.map((l) => ({ dishId: l.dish.id, qty: l.qty })), note: pickNote } });
    setPick({}); setPickNote('');
    return r;
  }, 'Đã thêm món vào bill');

  const pay = () => run(async () => {
    await api(`staff/tables/${id}/session`, { method: 'PATCH', body: { discount: disc } });
    const r = await api(`staff/tables/${id}/pay`, { method: 'POST', body: { discount: disc } });
    setModal(null);
    toast(`💰 Đã thanh toán ${money(r.total)} – ${r.bill_code}. Bàn đã sẵn sàng đón khách mới!`, 'ok');
    router.push('/quan-ly');
    return r;
  });
  const cancel = () => run(async () => { await api(`staff/tables/${id}/cancel`, { method: 'POST' }); setModal(null); router.push('/quan-ly'); }, 'Đã huỷ bàn, mã QR đã được reset');
  const move = () => run(async () => { const r = await api(`staff/tables/${id}/move`, { method: 'POST', body: { toTableId: moveTo } }); setModal(null); router.push(`/quan-ly/ban/${r.toTableId}`); }, 'Đã chuyển bàn');

  return (
    <div>
      <div className="page-head no-print">
        <div className="row">
          <Link href="/quan-ly" className="btn white sm">← Các bàn</Link>
          <h1>{d.table.name}</h1>
          {s ? <span className="badge yellow">Có khách</span> : <span className="badge green">Trống</span>}
        </div>
        {s && (
          <div className="row wrap">
            <button className="btn white sm" onClick={() => window.print()}>🖨 In bill</button>
            <button className="btn white sm" onClick={() => setModal('move')}>🔀 Chuyển bàn</button>
            <button className="btn red sm" onClick={() => setModal('cancel')}>✖ Huỷ bàn</button>
          </div>
        )}
      </div>

      <div className="two-col no-print">
        {/* ----- Bill ----- */}
        <div className="col">
          {!s ? (
            <div className="card center">
              <div style={{ fontSize: 56 }}>🍽️</div>
              <h2>Bàn đang trống</h2>
              <p className="muted small">Khách quét mã QR trên bàn để tự gọi món, hoặc bạn mở bàn và order giúp khách. Khi đó bạn sẽ là người tiếp nhận của bill.</p>
              <button className="btn green" disabled={busy} onClick={() => run(() => api(`staff/tables/${id}/open`, { method: 'POST' }), 'Đã mở bàn')}>👩‍🍳 Mở bàn – {user.name} tiếp nhận</button>
            </div>
          ) : (
            <div className="card">
              <div className="row between wrap">
                <div>
                  <div className="badge">{s.bill_code}</div>
                  <div className="small mt">Người tiếp nhận: <b>{s.opened_by_type === 'staff' ? '👩‍🍳 ' : '📱 '}{s.opened_by_name}</b></div>
                  <div className="tiny muted">Mở bàn lúc {fmtTime(s.opened_at)}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="tiny muted">Tạm tính</div>
                  <div className="price" style={{ fontSize: 28 }}>{money(sub)}</div>
                </div>
              </div>
              {d.autoResetAt && <div className="badge red mt">⏳ Chưa gọi món – bàn tự reset sau {Math.max(0, Math.ceil((d.autoResetAt - Date.now()) / 60000))} phút</div>}

              {bill.orders.filter((o) => o.items.length || o.note).map((o, i) => (
                <div key={o.id} className="mt" style={{ borderTop: '2px dashed var(--line)', paddingTop: 8, background: o.seen ? undefined : '#fff3e8', borderRadius: 10 }}>
                  <div className="row between tiny muted">
                    <span>Lượt {i + 1} · {fmtTime(o.created_at)} · Người order: <b style={{ color: 'var(--brown)' }}>{o.by_type === 'staff' ? '👩‍🍳 ' : '📱 '}{o.by_name}</b></span>
                    {!o.seen && <button className="btn sm green no-print" onClick={() => run(() => api(`staff/orders/${o.id}/accept`, { method: 'POST' }))}>🙋 Nhận phục vụ</button>}
                    {o.seen && o.accepted_name && <span className="no-print">✅ {o.accepted_name} đã nhận</span>}
                  </div>
                  {o.note && <div className="small" style={{ color: 'var(--brown)', fontWeight: 700 }}>📝 {o.note}</div>}
                  {o.items.map((it) => (
                    <div key={it.id} className="row bill-line" style={{ padding: '6px 0' }}>
                      <div className="grow">
                        <div className="bold">{it.name}</div>
                        <div className="tiny muted">{money(it.price)}{it.note ? ` · ${it.note}` : ''}</div>
                      </div>
                      <span className="qty no-print">
                        <button className="icon-btn minus" disabled={busy} onClick={() => run(() => api(`staff/items/${it.id}`, { method: 'PATCH', body: { qty: it.qty - 1 } }))}>−</button>
                        <b>{it.qty}</b>
                        <button className="icon-btn" disabled={busy} onClick={() => run(() => api(`staff/items/${it.id}`, { method: 'PATCH', body: { qty: it.qty + 1 } }))}>+</button>
                      </span>
                      <span className="bold line-amt">{money(it.price * it.qty)}</span>
                      <button className="btn ghost sm no-print" title="Ghi chú món" onClick={() => setModal({ type: 'itemNote', item: it, value: it.note || '' })}>📝</button>
                      <button className="btn ghost sm no-print" title="Xoá món" onClick={() => run(() => api(`staff/items/${it.id}`, { method: 'DELETE' }), 'Đã xoá món')}>🗑</button>
                    </div>
                  ))}
                </div>
              ))}
              {!bill.items.length && <p className="muted center" style={{ padding: 16 }}>Chưa có món nào trong bill.</p>}

              <div className="field mt no-print">
                <label>📝 Ghi chú bàn</label>
                <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (s.note || '') && run(() => api(`staff/tables/${id}/session`, { method: 'PATCH', body: { note } }), 'Đã lưu ghi chú')} placeholder="Vd: khách quen, sinh nhật, dị ứng hải sản…" />
              </div>
              <div className="row mt no-print">
                <div className="field grow"><label>Giảm giá (đ)</label><input type="number" min="0" step="1000" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" /></div>
                <div style={{ textAlign: 'right' }}><div className="tiny muted">Khách cần trả</div><div className="price" style={{ fontSize: 26 }}>{money(sub - disc)}</div></div>
              </div>
              <button className="btn green lg block mt no-print" disabled={busy || !bill.items.length} onClick={() => setModal('pay')}>💰 Đã thanh toán</button>
            </div>
          )}
          {qr && (
            <div className="card qr-mini">
              <img src={qr.img} alt={`Mã QR ${d.table.name}`} onClick={() => setModal('qr')} />
              <div className="grow">
                <h3 style={{ margin: 0 }}>📱 Mã QR gọi món</h3>
                <p className="small muted" style={{ margin: '4px 0 8px' }}>Khách quét mã này để xem thực đơn và tự gọi món cho {d.table.name}.</p>
                <div className="row wrap">
                  <button className="btn sm" onClick={() => setModal('qr')}>🔍 Phóng to cho khách quét</button>
                  <a className="btn white sm" href={qr.url} target="_blank" rel="noreferrer">Mở thử</a>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ----- Thêm món ----- */}
        <div className="card no-print">
          <div className="row between wrap"><h2 style={{ margin: 0 }}>➕ Thêm món</h2><input className="input" style={{ maxWidth: 200, flex: '1 1 140px' }} placeholder="🔍 Tìm món" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="tabs mt">
            <button className={'tab' + (cat === 'all' ? ' active' : '')} onClick={() => setCat('all')}>Tất cả</button>
            {menu.categories.map((c) => <button key={c.id} className={'tab' + (cat === String(c.id) ? ' active' : '')} onClick={() => setCat(String(c.id))}>{c.icon} {c.name}</button>)}
          </div>
          <div className="col" style={{ maxHeight: 420, overflow: 'auto', paddingRight: 4 }}>
            {filtered.map((x) => (
              <div key={x.id} className={'row' + (x.available ? '' : ' muted')} style={{ borderBottom: '1px dashed var(--line)', paddingBottom: 6 }}>
                <DishPic dish={x} size={40} />
                <div className="grow"><div className="bold small">{x.name}{!x.available && ' (hết)'}</div><div className="tiny price">{money(x.price)}</div></div>
                {pick[x.id] ? (
                  <span className="qty">
                    <button className="icon-btn minus" onClick={() => setPick((p) => ({ ...p, [x.id]: (p[x.id] || 0) - 1 }))}>−</button>
                    <b>{pick[x.id]}</b>
                    <button className="icon-btn" onClick={() => setPick((p) => ({ ...p, [x.id]: (p[x.id] || 0) + 1 }))}>+</button>
                  </span>
                ) : <button className="btn sm" disabled={!x.available} onClick={() => setPick((p) => ({ ...p, [x.id]: 1 }))}>+ Chọn</button>}
              </div>
            ))}
          </div>
          {pickLines.length > 0 && (
            <div className="col mt" style={{ background: 'var(--yellow-l)', padding: 10, borderRadius: 14 }}>
              <b>Đang chọn: {pickLines.reduce((t, l) => t + l.qty, 0)} món · {money(pickLines.reduce((t, l) => t + l.qty * l.dish.price, 0))}</b>
              <input className="input" placeholder="Ghi chú cho lượt gọi này (tuỳ chọn)" value={pickNote} onChange={(e) => setPickNote(e.target.value)} />
              <button className="btn green block" disabled={busy} onClick={addPicked}>✅ Thêm vào bill {s ? '' : '(tự mở bàn)'}</button>
            </div>
          )}
        </div>
      </div>

      {/* Bản in bill */}
      {s && (
        <div className="print-only receipt">
          <div className="r-name">{info?.name}</div>
          <div className="r-center">{info?.address}<br />ĐT: {info?.phone}</div>
          <div className="r-hr" />
          <div className="r-center r-bold">HOÁ ĐƠN THANH TOÁN</div>
          <div>{d.table.name} · {s.bill_code}</div>
          <div>Giờ in: {fmtDateTime(Date.now())}</div>
          <div>Tiếp nhận: {s.opened_by_name}</div>
          <div className="r-hr" />
          {bill.items.map((it) => (
            <div key={it.id} className="r-item">
              <div>{it.name}</div>
              <div className="r-row"><span>{it.qty} x {money(it.price)}</span><span>{money(it.qty * it.price)}</span></div>
            </div>
          ))}
          <div className="r-hr" />
          <div className="r-row"><span>Tạm tính</span><span>{money(sub)}</span></div>
          {disc > 0 && <div className="r-row"><span>Giảm giá</span><span>-{money(disc)}</span></div>}
          <div className="r-row r-total"><span>TỔNG CỘNG</span><span>{money(sub - disc)}</span></div>
          <div className="r-hr" />
          <div className="r-center">Cảm ơn quý khách! 감사합니다</div>
        </div>
      )}

      <Modal open={modal === 'qr'} onClose={() => setModal(null)} title={`📱 Mã QR ${d.table.name}`}>
        {qr && <div className="center"><img src={qr.img} alt="QR" style={{ width: 'min(360px, 80vw)', borderRadius: 16, border: '4px solid var(--yellow)' }} /><p className="small muted">Mời khách mở camera điện thoại và quét mã này để gọi món.</p></div>}
      </Modal>
      <Modal open={modal === 'pay'} onClose={() => setModal(null)} title="💰 Xác nhận thanh toán"
        footer={<><button className="btn white" onClick={() => setModal(null)}>Chưa</button><button className="btn green" disabled={busy} onClick={pay}>Đã nhận tiền</button></>}>
        <p>{d.table.name} · bill <b>{s?.bill_code}</b></p>
        <div className="row between"><span>Tạm tính</span><b>{money(sub)}</b></div>
        {disc > 0 && <div className="row between"><span>Giảm giá</span><b>-{money(disc)}</b></div>}
        <div className="row between mt"><span>Khách trả</span><span className="price" style={{ fontSize: 28 }}>{money(sub - disc)}</span></div>
        <p className="small muted">Sau khi xác nhận, tiền được ghi vào doanh thu, kho tự trừ theo định lượng món và mã QR của bàn được reset để đón khách mới.</p>
      </Modal>
      <Modal open={modal === 'cancel'} onClose={() => setModal(null)} title="✖ Huỷ bàn"
        footer={<><button className="btn white" onClick={() => setModal(null)}>Không</button><button className="btn red" disabled={busy} onClick={cancel}>Huỷ bàn</button></>}>
        <p>Huỷ lượt khách hiện tại của {d.table.name}? Bill sẽ không được tính vào doanh thu và mã QR được reset ngay.</p>
        {bill?.items?.length > 0 && <p className="badge red">Bàn đang có {bill.count} món ({money(sub)}). Nếu khách chuyển bàn, hãy dùng "Chuyển bàn" để giữ bill.</p>}
      </Modal>
      <Modal open={modal === 'move'} onClose={() => setModal(null)} title="🔀 Chuyển bàn"
        footer={<><button className="btn white" onClick={() => setModal(null)}>Huỷ</button><button className="btn green" disabled={busy || !moveTo} onClick={move}>Chuyển</button></>}>
        <p className="small muted">Toàn bộ bill sẽ chuyển sang bàn mới, bàn hiện tại được reset.</p>
        <div className="field"><label>Chuyển sang</label>
          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">— Chọn bàn trống —</option>
            {freeTables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      </Modal>
      <Modal open={modal?.type === 'itemNote'} onClose={() => setModal(null)} title="📝 Ghi chú món"
        footer={<button className="btn green" onClick={() => run(async () => { const r = await api(`staff/items/${modal.item.id}`, { method: 'PATCH', body: { note: modal.value } }); setModal(null); return r; }, 'Đã lưu')}>Lưu</button>}>
        {modal?.type === 'itemNote' && <input className="input" autoFocus value={modal.value} onChange={(e) => setModal({ ...modal, value: e.target.value })} placeholder="Vd: ít cay, nướng chín kỹ…" />}
      </Modal>
    </div>
  );
}

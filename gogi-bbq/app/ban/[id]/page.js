'use client';
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, money, fmtTime, Mascot, Modal, Stars, useToast, DishPic, usePolling } from '@/components/ui';

const TOPICS = [
  { key: 'food', label: 'Chất lượng đồ ăn', icon: '🥩' },
  { key: 'space', label: 'Không gian', icon: '🏮' },
  { key: 'service', label: 'Thái độ phục vụ', icon: '🙋' },
  { key: 'other', label: 'Khác', icon: '💬' },
];

function deviceKey() {
  let k = localStorage.getItem('gogi_device');
  if (!k) { k = (crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now()).replace(/-/g, ''); localStorage.setItem('gogi_device', k); }
  return k;
}

export default function GuestTable({ params }) {
  const { id } = use(params);
  const tableId = parseInt(id, 10);
  const toast = useToast();
  const [token, setToken] = useState('');
  const [info, setInfo] = useState(null);
  const [menu, setMenu] = useState({ categories: [], dishes: [] });
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [cat, setCat] = useState('all');
  const [view, setView] = useState('menu');
  const [cart, setCart] = useState({});
  const [orderNote, setOrderNote] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [noteFor, setNoteFor] = useState(null);
  const [sending, setSending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [calling, setCalling] = useState('');
  const [now, setNow] = useState(Date.now());
  const keyRef = useRef('');
  const lastKey = `gogi_last_${tableId}`;
  const cartKey = `gogi_cart_${tableId}`;

  const call = useCallback(async (claim, extra = {}) => {
    const last = JSON.parse(localStorage.getItem(lastKey) || 'null');
    const tk = new URLSearchParams(window.location.search).get('k') || '';
    const r = await api('guest/state', { method: 'POST', body: { tableId, token: tk, deviceKey: keyRef.current, claim, lastSessionId: last?.id, ...extra } });
    if (r.status === 'mine' && r.session) localStorage.setItem(lastKey, JSON.stringify({ id: r.session.id, ts: Date.now() }));
    setSt(r);
    setErr('');
    return r;
  }, [tableId, lastKey]);

  // Lần đầu mở trang (quét QR)
  useEffect(() => {
    keyRef.current = deviceKey();
    setToken(new URLSearchParams(window.location.search).get('k') || '');
    try { setCart(JSON.parse(localStorage.getItem(cartKey) || '{}')); } catch {}
    api('info').then(setInfo).catch(() => {});
    api('menu').then(setMenu).catch(() => {});
    (async () => {
      try {
        const last = JSON.parse(localStorage.getItem(lastKey) || 'null');
        // Nếu thiết bị vừa thanh toán xong (trong 4 giờ) thì hiện màn hình cảm ơn thay vì giữ bàn
        if (last && Date.now() - last.ts < 4 * 3600e3) {
          const r = await call(false);
          if (r.status !== 'free') return;
        }
        await call(true);
      } catch (e) { setErr(e.message); }
    })();
  }, [call, cartKey, lastKey]);

  useEffect(() => { localStorage.setItem(cartKey, JSON.stringify(cart)); }, [cart, cartKey]);

  // Cập nhật bill liên tục
  usePolling(() => {
    setNow(Date.now());
    if (keyRef.current && st && ['mine', 'busy', 'join'].includes(st.status)) call(false).catch(() => {});
  }, 5000, [st?.status]);

  const dishes = useMemo(() => Object.fromEntries(menu.dishes.map((d) => [d.id, d])), [menu]);
  const cartLines = Object.entries(cart).filter(([k, v]) => v.qty > 0 && dishes[k]).map(([k, v]) => ({ dish: dishes[k], ...v }));
  const cartTotal = cartLines.reduce((t, l) => t + l.dish.price * l.qty, 0);
  const cartCount = cartLines.reduce((t, l) => t + l.qty, 0);
  const billTotal = st?.bill?.subtotal || 0;
  const hasOrdered = (st?.bill?.items?.length || 0) > 0;

  const setQty = (dishId, delta) => setCart((c) => {
    const cur = c[dishId] || { qty: 0, note: '' };
    const qty = Math.max(0, Math.min(99, cur.qty + delta));
    return { ...c, [dishId]: { ...cur, qty } };
  });

  const submitOrder = async () => {
    if (!cartLines.length && !orderNote.trim()) return toast('Bạn chưa chọn món nào', 'err');
    setSending(true);
    try {
      const r = await api('guest/order', {
        method: 'POST',
        body: { tableId, token, deviceKey: keyRef.current, note: orderNote, items: cartLines.map((l) => ({ dishId: l.dish.id, qty: l.qty, note: l.note })) },
      });
      if (r.session) localStorage.setItem(lastKey, JSON.stringify({ id: r.session.id, ts: Date.now() }));
      setSt(r);
      setCart({});
      setOrderNote('');
      setCartOpen(false);
      setView('bill');
      toast(hasOrdered ? 'Đã gửi món gọi thêm! Bếp đang chuẩn bị 🔥' : 'Đã gọi món thành công! Bếp đang chuẩn bị 🔥', 'ok');
    } catch (e) { toast(e.message, 'err'); } finally { setSending(false); }
  };

  const restart = async () => {
    localStorage.removeItem(lastKey);
    setView('menu');
    try { await call(true); } catch (e) { setErr(e.message); }
  };

  /* ---------- Render ---------- */
  const header = (
    <div className="g-head">
      <div className="row between">
        <div className="row">
          <Mascot size={52} />
          <div>
            <div className="name">{info?.name || 'Gogi Gogi'}</div>
            <div className="small" style={{ opacity: .9 }}>{info?.slogan}</div>
          </div>
        </div>
        <div className="g-table-pill">{st?.table?.name || `Bàn ${tableId}`}</div>
      </div>
      {st?.viewer && (
        <div className="badge yellow mt" style={{ fontSize: 14 }}>👩‍🍳 Bạn đang order giúp khách với tư cách nhân viên: <b>{st.viewer.name}</b></div>
      )}
    </div>
  );

  if (err) {
    return <div className="g-wrap">{header}<div className="big-state"><div className="emoji">😵</div><h2>Ôi, có lỗi rồi</h2><p className="muted">{err}</p><button className="btn" onClick={() => location.reload()}>Thử lại</button></div></div>;
  }
  if (!st) return <div className="g-wrap">{header}<div className="big-state"><Mascot size={120} /><p className="muted">Đang nhóm than…</p></div></div>;

  if (st.status === 'join') {
    // Khách đi cùng quét mã: xác nhận là khách của bàn để cùng gọi món
    const lines = Object.values((st.bill?.items || []).reduce((m, it) => {
      const k = it.dish_id + '|' + it.price;
      m[k] = m[k] || { name: it.name, price: it.price, qty: 0 };
      m[k].qty += it.qty;
      return m;
    }, {}));
    const join = async () => {
      setJoining(true);
      try { await call(false, { join: true }); toast('Đã vào bàn! Bạn có thể gọi món cùng mọi người 🔥', 'ok'); } catch (e) { toast(e.message, 'err'); } finally { setJoining(false); }
    };
    return (
      <div className="g-wrap" style={{ paddingBottom: 40 }}>{header}
        <div className="big-state" style={{ paddingBottom: 12 }}>
          <div className="emoji">🙋</div>
          <h2>{st.table.name} đã có khách đang sử dụng</h2>
          <p>Hãy xác nhận bạn chính là khách của bàn này để đặt món tiếp cùng mọi người.</p>
        </div>
        <div style={{ padding: '0 12px' }} className="col">
          <div className="card">
            <div className="row between"><h3 style={{ margin: 0 }}>🧾 Bill hiện tại</h3><span className="badge">{st.session.bill_code}</span></div>
            <div className="small muted">Mở bàn lúc {fmtTime(st.session.opened_at)}</div>
            {!lines.length && <p className="muted center">Bàn chưa gọi món nào.</p>}
            {lines.map((l, i) => (
              <div key={i} className="row between" style={{ borderBottom: '1px dashed var(--line)', padding: '6px 0' }}>
                <span>{l.qty} × {l.name}</span><b>{money(l.qty * l.price)}</b>
              </div>
            ))}
            <div className="row between mt" style={{ borderTop: '3px solid var(--brown-d)', paddingTop: 8 }}>
              <b>Tổng tiền</b><span className="price" style={{ fontSize: 26 }}>{money(st.bill?.subtotal || 0)}</span>
            </div>
          </div>
          <button className="btn green lg block" disabled={joining} onClick={join}>{joining ? 'Đang vào bàn…' : '✅ Tôi là khách của bàn này'}</button>
          <p className="small muted center">Nếu bạn ngồi bàn khác, vui lòng quét mã QR dán trên bàn của mình, hoặc gọi nhân viên để được hỗ trợ.</p>
        </div>
      </div>
    );
  }

  if (st.status === 'busy') {
    return (
      <div className="g-wrap">{header}
        <div className="big-state">
          <div className="emoji">🔒</div>
          <h2>Bàn này đang có khách sử dụng</h2>
          <p className="muted">Mã QR của {st.table.name} đang được một thiết bị khác dùng để gọi món.<br />Nếu bạn vừa chuyển sang bàn này hoặc cần hỗ trợ, vui lòng gọi nhân viên nhé!</p>
          <button className="btn" onClick={() => call(true).catch((e) => setErr(e.message))}>🔄 Kiểm tra lại</button>
        </div>
      </div>
    );
  }

  if (st.status === 'ended' || st.status === 'free') {
    const s = st.session;
    return (
      <div className="g-wrap" style={{ paddingBottom: 40 }}>{header}
        <div className="big-state" style={{ paddingBottom: 10 }}>
          <div className="emoji">{s?.status === 'paid' ? '🥰' : '👋'}</div>
          <h2>{s?.status === 'paid' ? 'Cảm ơn quý khách!' : 'Lượt gọi món đã kết thúc'}</h2>
          {s && <p className="muted">Bill <b>{s.bill_code}</b> {s.status === 'paid' ? `đã thanh toán ${money(s.total)}` : 'đã được nhân viên đóng'}.</p>}
          <button className="btn green" onClick={restart}>🍖 Bắt đầu lượt gọi món mới</button>
        </div>
        {s && <div style={{ padding: '0 12px' }}><Feedback session={s} deviceKey={keyRef.current} info={info} /></div>}
      </div>
    );
  }

  const shown = menu.categories.filter((c) => cat === 'all' || String(c.id) === cat);
  const resetLeft = st.autoResetAt ? Math.max(0, Math.ceil((st.autoResetAt - now) / 60000)) : null;

  // Nút gọi nhân viên / nhắc mang món
  const sendCall = async (kind) => {
    setCalling(kind);
    try {
      const r = await api('guest/call', { method: 'POST', body: { tableId, token, deviceKey: keyRef.current, kind } });
      setSt((x) => ({ ...x, calls: r.calls || x.calls }));
      toast(r.already ? 'Nhân viên đã nhận được yêu cầu, sẽ tới ngay ạ!' : kind === 'call' ? '🔔 Đã gọi nhân viên, vui lòng chờ trong giây lát!' : '⏰ Đã nhắc nhân viên mang món ra cho bàn mình!', 'ok');
    } catch (e) { toast(e.message, 'err'); } finally { setCalling(''); }
  };
  const lastCall = (st.calls || [])[0];
  const callLabel = (k) => (k === 'remind' ? 'nhắc mang món' : 'gọi nhân viên');
  const callNote = !lastCall ? null : !lastCall.handled_at
    ? { text: `⏳ Đã ${callLabel(lastCall.kind)} lúc ${fmtTime(lastCall.created_at)}, nhân viên sẽ tới ngay…` }
    : now - lastCall.handled_at < 3 * 60e3 ? { done: true, text: `✅ ${lastCall.handled_name || 'Nhân viên'} đã nhận, đang tới bàn mình!` } : null;

  return (
    <div className="g-wrap">
      {header}
      {resetLeft !== null && (
        <div className="card mt" style={{ margin: '12px 12px 0', background: 'var(--yellow-l)', padding: 10 }}>
          <span className="small">⏳ Bàn đã được giữ cho bạn. Hãy gọi món trong <b>{resetLeft} phút</b>, nếu không bàn sẽ tự động mở lại cho khách khác.</span>
        </div>
      )}

      {view === 'menu' && (
        <>
          <div className="g-sticky">
            <div className="tabs">
              <button className={'tab' + (cat === 'all' ? ' active' : '')} onClick={() => setCat('all')}>🍽️ Tất cả</button>
              {menu.categories.map((c) => (
                <button key={c.id} className={'tab' + (cat === String(c.id) ? ' active' : '')} onClick={() => setCat(String(c.id))}>{c.icon} {c.name}</button>
              ))}
            </div>
          </div>
          {shown.map((c) => {
            const list = menu.dishes.filter((d) => d.category_id === c.id);
            if (!list.length) return null;
            return (
              <section key={c.id}>
                <div className="cat-title"><span style={{ fontSize: 28 }}>{c.icon}</span><h2>{c.name}</h2></div>
                <div className="dish-list">
                  {list.map((d) => {
                    const q = cart[d.id]?.qty || 0;
                    return (
                      <div key={d.id} className="dish">
                        <DishPic dish={d} />
                        <div className="grow">
                          <div className="dish-name">{d.name}</div>
                          <div className="tiny muted">{d.description}</div>
                          <div className="row between" style={{ marginTop: 6 }}>
                            <span className="price">{money(d.price)}<span className="tiny muted">/{d.unit}</span></span>
                            {q > 0 ? (
                              <span className="qty">
                                <button className="icon-btn minus" onClick={() => setQty(d.id, -1)} aria-label="Bớt">−</button>
                                <b>{q}</b>
                                <button className="icon-btn" onClick={() => setQty(d.id, 1)} aria-label="Thêm">+</button>
                              </span>
                            ) : (
                              <button className="btn sm" onClick={() => setQty(d.id, 1)}>+ Chọn</button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </>
      )}

      {view === 'bill' && (
        <div style={{ padding: 12 }} className="col">
          <div className="card">
            <div className="row between"><h2 style={{ margin: 0 }}>🧾 Đơn của bàn</h2><span className="badge">{st.session.bill_code}</span></div>
            <div className="small muted">Người tiếp nhận: <b>{st.session.opened_by_name}</b> · Mở bàn lúc {fmtTime(st.session.opened_at)}</div>
            {!hasOrdered && <p className="muted center" style={{ padding: 20 }}>Chưa có món nào. Chọn món ở Thực đơn rồi bấm xác nhận nhé!</p>}
            {st.bill.orders.filter((o) => o.items.length || o.note).map((o, i) => (
              <div key={o.id} className="mt" style={{ borderTop: '2px dashed var(--line)', paddingTop: 8 }}>
                <div className="tiny muted">Lượt {i + 1} · {fmtTime(o.created_at)} · Người order: <b>{o.by_name}</b></div>
                {o.items.map((it) => (
                  <div key={it.id} className="row between small">
                    <span>{it.qty} × {it.name}{it.note ? <span className="muted"> ({it.note})</span> : null}</span>
                    <span className="bold">{money(it.price * it.qty)}</span>
                  </div>
                ))}
                {o.note && <div className="tiny" style={{ color: 'var(--brown)' }}>📝 {o.note}</div>}
              </div>
            ))}
            <div className="row between mt" style={{ borderTop: '3px solid var(--brown-d)', paddingTop: 8 }}>
              <b>Tạm tính</b><span className="price" style={{ fontSize: 22 }}>{money(billTotal)}</span>
            </div>
          </div>
          <button className="btn lg block" onClick={() => setView('menu')}>➕ Gọi thêm món</button>
          <p className="tiny muted center">Thanh toán tại quầy hoặc gọi nhân viên. Tổng tiền có thể thay đổi nếu nhân viên điều chỉnh món.</p>
        </div>
      )}

      {view === 'feedback' && <div style={{ padding: 12 }}><Feedback session={st.session} deviceKey={keyRef.current} info={info} /></div>}

      {/* Thanh bill luôn nổi ở dưới */}
      <div className="bill-bar">
        <div className="bill-bar-in">
          {callNote && <div className={'call-note' + (callNote.done ? ' done' : '')}>{callNote.text}</div>}
          <div className="call-row">
            <button className="call-btn" disabled={!!calling} onClick={() => sendCall('call')}>🔔 Gọi nhân viên</button>
            <button className="call-btn remind" disabled={!!calling || !hasOrdered} onClick={() => sendCall('remind')}>⏰ Nhắc mang món</button>
          </div>
          <div className="row between">
            <div>
              <div className="tiny" style={{ opacity: .8 }}>Tổng bill hiện tại</div>
              <div className="bill-total">{money(billTotal)}</div>
            </div>
            <button className="btn" onClick={() => setCartOpen(true)}>
              🛒 Giỏ ({cartCount}){cartCount > 0 && <span className="small">· {money(cartTotal)}</span>}
            </button>
          </div>
          <div className="g-nav">
            <button className={view === 'menu' ? 'active' : ''} onClick={() => setView('menu')}><span className="nav-ic">🍖</span>Thực đơn</button>
            <button className={view === 'bill' ? 'active' : ''} onClick={() => setView('bill')}><span className="nav-ic">🧾</span>Đơn của tôi</button>
            <button className={view === 'feedback' ? 'active' : ''} onClick={() => setView('feedback')}><span className="nav-ic">💌</span>Phản ánh</button>
          </div>
        </div>
      </div>

      <Modal open={cartOpen} onClose={() => setCartOpen(false)} title={hasOrdered ? '🛒 Gọi thêm món' : '🛒 Món bạn đã chọn'}>
        {!cartLines.length && <p className="muted center">Giỏ đang trống. Chọn món ở thực đơn nhé!</p>}
        <div className="col">
          {cartLines.map((l) => (
            <div key={l.dish.id} className="card" style={{ padding: 10 }}>
              <div className="row">
                <DishPic dish={l.dish} size={48} />
                <div className="grow">
                  <div className="bold">{l.dish.name}</div>
                  <div className="small price">{money(l.dish.price * l.qty)}</div>
                </div>
                <span className="qty">
                  <button className="icon-btn minus" onClick={() => setQty(l.dish.id, -1)}>−</button>
                  <b>{l.qty}</b>
                  <button className="icon-btn" onClick={() => setQty(l.dish.id, 1)}>+</button>
                </span>
              </div>
              {noteFor === l.dish.id || l.note ? (
                <input className="input mt" placeholder="Ghi chú cho món này (vd: ít cay, không hành…)" value={l.note || ''} autoFocus={noteFor === l.dish.id}
                  onChange={(e) => setCart((c) => ({ ...c, [l.dish.id]: { ...c[l.dish.id], note: e.target.value } }))} />
              ) : (
                <button className="btn ghost sm mt" onClick={() => setNoteFor(l.dish.id)}>📝 Thêm ghi chú</button>
              )}
            </div>
          ))}
          <div className="field">
            <label>📝 Ghi chú cho bếp / nhân viên</label>
            <textarea className="input" placeholder="Vd: cho thêm nước suối không lạnh, thêm 2 bát nhỏ, thay than…" value={orderNote} onChange={(e) => setOrderNote(e.target.value)} />
          </div>
          <div className="row between"><b>Tiền món chọn thêm</b><span className="price" style={{ fontSize: 20 }}>{money(cartTotal)}</span></div>
          <div className="row between small muted"><span>Bill sau khi gọi</span><span>{money(billTotal + cartTotal)}</span></div>
          <button className="btn green lg block" disabled={sending || (!cartLines.length && !orderNote.trim())} onClick={submitOrder}>
            {sending ? 'Đang gửi…' : hasOrdered ? '✅ Xác nhận gọi thêm' : '✅ Xác nhận gọi món'}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function Feedback({ session, deviceKey, info }) {
  const toast = useToast();
  const [items, setItems] = useState(() => Object.fromEntries(TOPICS.map((t) => [t.key, { stars: 0, comment: '' }])));
  const [sending, setSending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [done, setDone] = useState(null);

  const send = async () => {
    setSending(true);
    try {
      const r = await api('guest/feedback', {
        method: 'POST',
        body: { sessionId: session.id, deviceKey, items: TOPICS.map((t) => ({ topic: t.label, ...items[t.key] })) },
      });
      setDone(r);
    } catch (e) { toast(e.message, 'err'); } finally { setSending(false); }
  };

  if (done) {
    return (
      <div className="card center">
        <div style={{ fontSize: 60 }}>{done.allFive ? '🤩' : '💚'}</div>
        <h2>Cảm ơn bạn đã góp ý!</h2>
        <p className="muted">Phản ánh của bạn (bill {session.bill_code}) đã được gửi tới quản lý quán.</p>
        {done.allFive && (
          <div className="col" style={{ background: 'var(--yellow-l)', borderRadius: 18, padding: 14, border: '2px dashed var(--yellow)' }}>
            <b>Bạn đã chấm 5 sao tất cả! {info?.name || 'Quán'} vui lắm luôn 🥹</b>
            <span className="small">Bạn giúp quán thêm một chút nữa nhé:</span>
            {done.google && <a className="btn green block" href={done.google} target="_blank" rel="noopener noreferrer">⭐ Đánh giá 5 sao trên Google Maps</a>}
            {done.facebook && <a className="btn brown block" href={done.facebook} target="_blank" rel="noopener noreferrer">👍 Đăng bài giới thiệu trên Facebook</a>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="col">
      <div>
        <h2 style={{ marginBottom: 2 }}>💌 Phản ánh & đánh giá</h2>
        <div className="small muted">Bill {session.bill_code}. Chọn mục bạn muốn góp ý, chấm sao và ghi lại cảm nhận.</div>
      </div>
      {TOPICS.map((t) => {
        const v = items[t.key];
        const on = v.stars > 0 || v.comment;
        return (
          <div key={t.key} className={'tray' + (on ? ' on' : '')}>
            <div className="row between wrap">
              <b>{t.icon} {t.label}</b>
              <Stars value={v.stars} onChange={(s) => setItems((x) => ({ ...x, [t.key]: { ...x[t.key], stars: s } }))} />
            </div>
            <textarea className="input mt" placeholder={`Cảm nhận của bạn về ${t.label.toLowerCase()}…`} value={v.comment}
              onChange={(e) => setItems((x) => ({ ...x, [t.key]: { ...x[t.key], comment: e.target.value } }))} />
          </div>
        );
      })}
      <button className="btn green lg block" disabled={sending} onClick={send}>{sending ? 'Đang gửi…' : '📨 Gửi phản ánh'}</button>
    </div>
  );
}

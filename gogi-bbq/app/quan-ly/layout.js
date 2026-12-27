'use client';
import { useEffect, useRef, useState } from 'react';
import { ShellCtx } from '@/components/shell-ctx';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api, Avatar, Mascot, playDing, usePolling, useToast, fmtTime } from '@/components/ui';


const NAV = [
  { href: '/quan-ly', label: 'Bàn & Bill', icon: '🔥', roles: ['admin', 'staff'] },
  { href: '/quan-ly/lich-su', label: 'Bill hôm nay', icon: '🧾', roles: ['admin', 'staff'] },
  { href: '/quan-ly/lich-lam', label: 'Lịch làm', icon: '📅', roles: ['admin', 'staff'] },
  { href: '/quan-ly/doanh-thu', label: 'Doanh thu', icon: '📈', roles: ['admin'] },
  { href: '/quan-ly/thuc-don', label: 'Thực đơn', icon: '🍖', roles: ['admin'] },
  { href: '/quan-ly/kho', label: 'Kho hàng', icon: '📦', roles: ['admin'] },
  { href: '/quan-ly/nhan-vien', label: 'Nhân viên & ca', icon: '👩‍🍳', roles: ['admin'] },
  { href: '/quan-ly/phan-anh', label: 'Phản ánh', icon: '💌', roles: ['admin'] },
  { href: '/quan-ly/ma-qr', label: 'Mã QR các bàn', icon: '📱', roles: ['admin'] },
  { href: '/quan-ly/cai-dat', label: 'Cài đặt', icon: '⚙️', roles: ['admin'] },
];

export default function Shell({ children }) {
  const router = useRouter();
  const path = usePathname();
  const toast = useToast();
  const [user, setUser] = useState(null);
  const [info, setInfo] = useState(null);
  const [live, setLive] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [sound, setSound] = useState(true);
  const seen = useRef(null);
  const shownAcc = useRef(null);
  const [accFlash, setAccFlash] = useState([]); // thông báo "nhân viên X đã nhận", tự mờ dần
  const [taking, setTaking] = useState(0);

  useEffect(() => {
    api('me').then((r) => {
      if (!r.user) router.replace('/login?next=' + encodeURIComponent(location.pathname));
      else setUser(r.user);
    });
    api('info').then(setInfo);
    setSound(localStorage.getItem('gogi_sound') !== '0');
  }, [router]);

  const refresh = async () => {
    try {
      const r = await api('staff/tables');
      setLive(r);
      const ids = new Set([...r.notifications.map((n) => 'o' + n.id), ...(r.calls || []).map((c) => 'c' + c.id)]);
      if (seen.current) {
        const fresh = [...ids].filter((k) => !seen.current.has(k));
        if (fresh.length && localStorage.getItem('gogi_sound') !== '0') playDing();
      }
      seen.current = ids;
      const acc = [...(r.accepted || []).map((a) => ({ ...a, id: 'o' + a.id })), ...(r.handledCalls || []).map((c) => ({ ...c, id: 'c' + c.id }))];
      if (shownAcc.current) {
        const freshAcc = acc.filter((a) => !shownAcc.current.has(a.id));
        if (freshAcc.length) {
          const items = freshAcc.map((a) => ({ ...a, key: a.id + '-' + Date.now() }));
          setAccFlash((x) => [...x, ...items]);
          setTimeout(() => setAccFlash((x) => x.filter((f) => !items.includes(f))), 5000);
        }
      }
      shownAcc.current = new Set([...(shownAcc.current || []), ...acc.map((a) => a.id)]);
    } catch (e) {
      if (e.status === 401) router.replace('/login');
    }
  };
  usePolling(() => { if (user) refresh(); }, 3000, [user]);

  useEffect(() => { setMenuOpen(false); }, [path]);

  if (!user) return <div className="big-state"><Mascot size={120} /><p className="muted">Đang tải…</p></div>;

  const nav = NAV.filter((n) => n.roles.includes(user.role));
  const allowed = nav.some((n) => (n.href === '/quan-ly' ? path === '/quan-ly' || path.startsWith('/quan-ly/ban') : path.startsWith(n.href)));
  const notifs = live?.notifications || [];

  const logout = async () => { await api('auth/logout', { method: 'POST' }); router.replace('/login'); };
  const accept = async (n) => {
    setTaking(n.id);
    try {
      const r = await api(`staff/orders/${n.id}/accept`, { method: 'POST' });
      if (r.takenBy) toast(`${r.takenBy} đã nhận order này trước rồi`, 'err');
    } catch (e) { toast(e.message, 'err'); }
    setTaking(0);
    refresh();
  };
  const acceptCall = async (c) => {
    setTaking('c' + c.id);
    try {
      const r = await api(`staff/calls/${c.id}/accept`, { method: 'POST' });
      if (r.takenBy) toast(`${r.takenBy} đã nhận yêu cầu này trước rồi`, 'err');
    } catch (e) { toast(e.message, 'err'); }
    setTaking(0);
    refresh();
  };
  // Order mới và yêu cầu của khách, cái cũ nhất lên trước
  const pending = [
    ...notifs.map((n) => ({ ...n, type: 'order', key: 'o' + n.id })),
    ...(live?.calls || []).map((c) => ({ ...c, type: 'call', key: 'c' + c.id })),
  ].sort((a, b) => a.created_at - b.created_at);
  const markAll = async () => { await api('staff/notifications/seen-all', { method: 'POST' }); refresh(); };
  const toggleSound = () => { const v = !sound; setSound(v); localStorage.setItem('gogi_sound', v ? '1' : '0'); if (v) playDing(); };

  const bell = (
    <button className="btn white sm bell" onClick={() => setBellOpen((x) => !x)} title="Thông báo order mới">
      🔔 {notifs.length > 0 && <span className="cnt">{notifs.length}</span>}
    </button>
  );

  return (
    <ShellCtx.Provider value={{ user, info, live, refresh, bell }}>
      <div className="shell">
        <div className="topbar">
          <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Menu">☰</button>
          <span>{info?.name || 'Gogi Gogi'}</span>
          {bell}
        </div>
        {menuOpen && <div className="overlay" style={{ zIndex: 85 }} onClick={() => setMenuOpen(false)} />}
        <aside className={'side' + (menuOpen ? ' open' : '')}>
          <div className="brand"><Mascot size={46} />{info?.name || 'Gogi Gogi'}</div>
          {nav.map((n) => {
            const active = n.href === '/quan-ly' ? path === '/quan-ly' || path.startsWith('/quan-ly/ban') : path.startsWith(n.href);
            return <Link key={n.href} href={n.href} className={active ? 'active' : ''}><span>{n.icon}</span>{n.label}</Link>;
          })}
          <div className="me">
            <div className="row"><Avatar user={user} /><div className="grow"><div className="bold" style={{ lineHeight: 1.1 }}>{user.name}</div><div className="tiny" style={{ opacity: .8 }}>{user.role === 'admin' ? 'Quản lý' : 'Nhân viên'}</div></div></div>
            <div className="row mt">
              <button className="btn sm white grow" onClick={toggleSound}>{sound ? '🔊 Âm báo' : '🔇 Tắt tiếng'}</button>
              <button className="btn sm" onClick={logout}>Thoát</button>
            </div>
          </div>
        </aside>
        <main className="main">
          {allowed ? children : (
            <div className="big-state"><div className="emoji">🙅</div><h2>Bạn không có quyền xem mục này</h2><p className="muted">Mục này chỉ dành cho quản lý.</p><Link className="btn" href="/quan-ly">Về trang Bàn & Bill</Link></div>
          )}
        </main>
      </div>
      {pending.length > 0 && (
        <div className="overlay order-pop-wrap">
          <div className="order-pop">
            <div className="order-pop-head">🔔 {pending.every((p) => p.type === 'call') ? 'Khách đang gọi' : 'Có order mới'}{pending.length > 1 ? ` (${pending.length})` : ''}</div>
            <div className="order-pop-list">
              {pending.map((n) => n.type === 'call' ? (
                <div key={n.key} className={'order-pop-item call-item' + (n.kind === 'remind' ? ' remind' : '')}>
                  <div className="row between"><b className="order-pop-table">Bàn {n.table_id}</b><span className="small muted">{fmtTime(n.created_at)}</span></div>
                  <div className="order-pop-line">{n.kind === 'remind' ? '⏰ Khách nhắc mang món ra' : '🔔 Khách gọi nhân viên tới bàn'}</div>
                  {n.kind === 'remind' && n.last_order_at && <div className="small muted">Lượt gọi món gần nhất lúc {fmtTime(n.last_order_at)} ({Math.max(1, Math.round((Date.now() - n.last_order_at) / 60000))} phút trước)</div>}
                  <div className="row mt">
                    <button className="btn green lg grow" disabled={taking === n.key} onClick={() => acceptCall(n)}>🙋 {n.kind === 'remind' ? 'Tôi mang ra ngay' : 'Tôi tới ngay'}</button>
                    <Link className="btn white" href={`/quan-ly/ban/${n.table_id}`}>Xem bill</Link>
                  </div>
                </div>
              ) : (
                <div key={n.key} className="order-pop-item">
                  <div className="row between"><b className="order-pop-table">Bàn {n.table_id}</b><span className="small muted">{fmtTime(n.created_at)}</span></div>
                  {n.items.map((i, k) => <div key={k} className="order-pop-line">{i.qty} × {i.name}{i.note && <span className="muted"> ({i.note})</span>}</div>)}
                  {n.note && <div className="small" style={{ color: 'var(--brown)', fontWeight: 700 }}>📝 {n.note}</div>}
                  <div className="row mt">
                    <button className="btn green lg grow" disabled={taking === n.id} onClick={() => accept(n)}>🙋 Nhận phục vụ</button>
                    <Link className="btn white" href={`/quan-ly/ban/${n.table_id}`}>Xem bill</Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {accFlash.length > 0 && (
        <div className="acc-flash-wrap">
          {accFlash.map((a) => <div key={a.key} className="acc-flash">✅ <b>{a.by_name || 'Nhân viên'}</b> {a.kind === 'remind' ? 'đang mang món ra' : a.kind === 'call' ? 'đang tới' : 'đã nhận phục vụ'} <b>Bàn {a.table_id}</b></div>)}
        </div>
      )}
      {bellOpen && (
        <div className="card notif-panel">
          <div className="row between mb"><h3 style={{ margin: 0 }}>🔔 Order mới ({notifs.length})</h3><button className="btn ghost sm" onClick={() => setBellOpen(false)}>Đóng</button></div>
          {!notifs.length && <p className="muted small">Chưa có order mới nào.</p>}
          {notifs.map((n) => (
            <div key={n.id} className="card" style={{ padding: 10, marginBottom: 8 }}>
              <div className="row between"><b>Bàn {n.table_id}</b><span className="tiny muted">{fmtTime(n.created_at)}</span></div>
              {n.items.map((i, k) => <div key={k} className="small">{i.qty} × {i.name}{i.note && <span className="muted"> ({i.note})</span>}</div>)}
              {n.note && <div className="small" style={{ color: 'var(--brown)' }}>📝 {n.note}</div>}
              <div className="row mt">
                <Link className="btn sm green" href={`/quan-ly/ban/${n.table_id}`} onClick={() => setBellOpen(false)}>Xem bill</Link>
                <button className="btn sm white" onClick={() => accept(n)}>🙋 Nhận phục vụ</button>
              </div>
            </div>
          ))}
          {notifs.length > 1 && <button className="btn sm block" onClick={markAll}>Nhận phục vụ tất cả</button>}
        </div>
      )}
    </ShellCtx.Provider>
  );
}

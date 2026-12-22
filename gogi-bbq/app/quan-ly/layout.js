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
      const ids = new Set(r.notifications.map((n) => n.id));
      if (seen.current) {
        const fresh = r.notifications.filter((n) => !seen.current.has(n.id));
        if (fresh.length) {
          if (localStorage.getItem('gogi_sound') !== '0') playDing();
          fresh.slice(0, 3).forEach((n) => toast(`🔔 Bàn ${n.table_id} vừa gọi ${n.items.reduce((t, i) => t + i.qty, 0)} món${n.note ? ' · ' + n.note : ''}`, 'ok'));
        }
      }
      seen.current = ids;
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
                <button className="btn sm white" onClick={async () => { await api(`staff/orders/${n.id}/seen`, { method: 'POST' }); refresh(); }}>Đã xem</button>
              </div>
            </div>
          ))}
          {notifs.length > 1 && <button className="btn sm block" onClick={markAll}>Đánh dấu đã xem tất cả</button>}
        </div>
      )}
    </ShellCtx.Provider>
  );
}

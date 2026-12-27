'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useShell } from '@/components/shell-ctx';
import { money, minsAgo } from '@/components/ui';

export default function Dashboard() {
  const { live, bell } = useShell();
  const [filter, setFilter] = useState('all');
  if (!live) return <p className="muted">Đang tải danh sách bàn…</p>;
  const busy = live.tables.filter((t) => t.session);
  const list = live.tables.filter((t) => filter === 'all' || (filter === 'busy' ? t.session : !t.session));
  const openTotal = busy.reduce((s, t) => s + t.session.subtotal, 0);

  return (
    <div>
      <div className="page-head">
        <h1>🔥 Bàn & Bill</h1>
        <div className="row desk-only">{bell}</div>
      </div>
      <div className="kpis">
        <div className="kpi"><div className="l">Bàn đang có khách</div><div className="v">{busy.length}/{live.tables.length}</div></div>
        <div className="kpi"><div className="l">Tạm tính các bàn đang mở</div><div className="v">{money(openTotal)}</div></div>
        <div className="kpi"><div className="l">Order mới chưa xem</div><div className="v" style={{ color: live.notifications.length ? 'var(--red)' : undefined }}>{live.notifications.length}</div></div>
      </div>
      <div className="tabs mb">
        {[['all', 'Tất cả'], ['busy', '🟡 Có khách'], ['free', '🟢 Bàn trống']].map(([k, l]) => (
          <button key={k} className={'tab' + (filter === k ? ' active' : '')} onClick={() => setFilter(k)}>{l}</button>
        ))}
      </div>
      <div className="tables-grid">
        {list.map((t) => {
          const s = t.session;
          const cls = !s ? 'free' : s.unseen ? 'alert' : 'busy';
          return (
            <Link key={t.id} href={`/quan-ly/ban/${t.id}`} className={'tcard ' + cls}>
              {s?.unseen > 0 && <span className="ping">🔔 {s.unseen}</span>}
              <div className="row between"><span className="tnum">{t.id}</span><span className="tiny muted">👥 {t.seats}</span></div>
              {!s ? (
                <><div className="badge green" style={{ alignSelf: 'flex-start' }}>Bàn trống</div><div className="tiny muted" style={{ marginTop: 'auto' }}>Bấm để mở bàn & order</div></>
              ) : (
                <>
                  <div className="price" style={{ fontSize: 20 }}>{money(s.subtotal)}</div>
                  <div className="tiny">{s.count} món · {minsAgo(s.opened_at, live.now)}</div>
                  <div className="tiny muted" style={{ marginTop: 'auto' }}>{s.opened_by_type === 'staff' ? '👩‍🍳 ' : '📱 '}{s.opened_by_name}{s.devices > 1 ? ` · ${s.devices} máy` : ''}</div>
                  {s.autoResetAt && <div className="tiny" style={{ color: 'var(--red)' }}>⏳ Chưa gọi món · tự reset sau {Math.max(0, Math.ceil((s.autoResetAt - live.now) / 60000))}′</div>}
                </>
              )}
            </Link>
          );
        })}
      </div>
      <p className="tiny muted mt">🟢 Trống · 🟡 Có khách · 🟠 nhấp nháy = có order mới chưa xem. Danh sách tự cập nhật mỗi 3 giây.</p>
    </div>
  );
}

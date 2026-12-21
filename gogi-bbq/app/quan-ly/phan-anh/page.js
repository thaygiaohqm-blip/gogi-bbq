'use client';
import { useEffect, useState } from 'react';
import { api, fmtDateTime, Stars } from '@/components/ui';

export default function FeedbackAdmin() {
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('all');
  const load = () => api('admin/feedback').then(setData);
  useEffect(() => { load(); }, []);
  if (!data) return <p className="muted">Đang tải…</p>;
  const topics = {};
  data.feedback.forEach((f) => f.items.forEach((i) => { if (i.stars) { topics[i.topic] = topics[i.topic] || { sum: 0, n: 0 }; topics[i.topic].sum += i.stars; topics[i.topic].n += 1; } }));
  const list = data.feedback.filter((f) => filter === 'all' || (filter === 'five' ? f.all_five : filter === 'low' ? f.items.some((i) => i.stars && i.stars <= 3) : !f.is_read));
  return (
    <div>
      <div className="page-head"><h1>💌 Phản ánh của khách</h1>{data.unread > 0 && <button className="btn white" onClick={async () => { await api('admin/feedback/read-all', { method: 'POST' }); load(); }}>Đánh dấu đã đọc ({data.unread})</button>}</div>
      <div className="kpis">
        <div className="kpi"><div className="l">Tổng phản ánh</div><div className="v">{data.feedback.length}</div></div>
        {Object.entries(topics).map(([t, v]) => <div key={t} className="kpi"><div className="l">{t}</div><div className="v">{(v.sum / v.n).toFixed(1)} ⭐</div><div className="tiny muted">{v.n} lượt chấm</div></div>)}
      </div>
      <div className="tabs mb">
        {[['all', 'Tất cả'], ['unread', '🆕 Chưa đọc'], ['low', '⚠️ Có mục ≤ 3 sao'], ['five', '🤩 Toàn 5 sao']].map(([k, l]) => <button key={k} className={'tab' + (filter === k ? ' active' : '')} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <div className="col">
        {list.map((f) => (
          <div key={f.id} className="card" style={{ borderColor: f.is_read ? undefined : 'var(--green)' }}>
            <div className="row between wrap">
              <div className="row"><span className="badge">🧾 {f.bill_code}</span><span className="badge green">Bàn {f.table_id}</span>{f.all_five ? <span className="badge yellow">🤩 Toàn 5 sao</span> : null}{!f.is_read && <span className="badge red">Mới</span>}</div>
              <span className="small muted">🕒 {fmtDateTime(f.created_at)}</span>
            </div>
            <div className="grid mt" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 10 }}>
              {f.items.map((i, k) => (
                <div key={k} style={{ background: 'var(--cream)', borderRadius: 12, padding: 10 }}>
                  <div className="row between"><b className="small">{i.topic}</b>{i.stars > 0 && <Stars value={i.stars} readOnly />}</div>
                  {i.comment && <div className="small" style={{ marginTop: 4 }}>“{i.comment}”</div>}
                </div>
              ))}
            </div>
          </div>
        ))}
        {!list.length && <p className="muted center">Chưa có phản ánh nào.</p>}
      </div>
    </div>
  );
}

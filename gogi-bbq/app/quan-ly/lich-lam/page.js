'use client';
import { useEffect, useState } from 'react';
import { api, Avatar, useToast } from '@/components/ui';

const ST = { scheduled: 'Đã xếp', done: 'Đã làm', absent: 'Vắng' };
const WD = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function vnToday() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); }

export default function Schedule() {
  const toast = useToast();
  const [month, setMonth] = useState(vnToday().slice(0, 7));
  const [data, setData] = useState(null);
  const [who, setWho] = useState('all');
  const [showPast, setShowPast] = useState(false);
  useEffect(() => { api('staff/schedule?month=' + month).then(setData).catch((e) => toast(e.message, 'err')); }, [month, toast]);
  if (!data) return <p className="muted">Đang tải…</p>;

  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const firstWd = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const today = vnToday();
  const user = (id) => data.users.find((u) => u.id === id);
  const shown = data.shifts.filter((s) => who === 'all' || (who === 'me' ? s.user_id === data.me : String(s.user_id) === who));
  const mine = data.shifts.filter((s) => s.user_id === data.me && s.date >= today).slice(0, 7);
  const go = (d) => { const x = new Date(y, m - 1 + d, 1); setMonth(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); };
  const fmtDay = (date) => { const d = new Date(date + 'T00:00:00'); return `${WD[(d.getDay() + 6) % 7]}, ${date.slice(8)}/${date.slice(5, 7)}`; };

  return (
    <div>
      <div className="page-head"><h1>📅 Lịch làm</h1></div>

      <div className="card mb">
        <h3>Ca sắp tới của tôi</h3>
        {!mine.length && <p className="muted small">Bạn chưa được xếp ca nào sắp tới trong tháng này.</p>}
        <div className="col">
          {mine.map((s) => (
            <div key={s.id} className="row between" style={{ borderBottom: '1px dashed var(--line)', paddingBottom: 6 }}>
              <b>{s.date === today ? '🔥 Hôm nay' : fmtDay(s.date)}</b>
              <span>{s.shift_name} · {s.start_time}–{s.end_time}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="row between wrap mb">
          <div className="row"><button className="btn white sm" onClick={() => go(-1)}>‹</button><h2 style={{ margin: 0 }}>Tháng {m}/{y}</h2><button className="btn white sm" onClick={() => go(1)}>›</button></div>
          <select className="input" style={{ maxWidth: 240 }} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="all">Tất cả mọi người</option>
            <option value="me">Chỉ ca của tôi</option>
            {data.users.filter((u) => u.id !== data.me).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>

        {/* Máy tính: lịch dạng lưới */}
        <div className="hide-m" style={{ overflowX: 'auto' }}>
          <div className="cal" style={{ minWidth: 720 }}>
            {WD.map((d) => <div key={d} className="wd">{d}</div>)}
            {Array.from({ length: firstWd }).map((_, i) => <div key={'e' + i} />)}
            {Array.from({ length: days }).map((_, i) => {
              const date = `${month}-${String(i + 1).padStart(2, '0')}`;
              return (
                <div key={date} className={'d' + (date === today ? ' today' : '')}>
                  <span className="n">{i + 1}</span>
                  {shown.filter((s) => s.date === date).map((s) => (
                    <span key={s.id} className={'chip ' + s.status} style={s.user_id === data.me ? { fontWeight: 800, outline: '2px solid var(--green)' } : undefined}
                      title={`${user(s.user_id)?.name} · ${s.shift_name} ${s.start_time}–${s.end_time}`}>
                      {(user(s.user_id)?.name || '?').split(' ').slice(-1)[0]} · {s.shift_name.replace('Ca ', '')}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Điện thoại: danh sách theo ngày */}
        <div className="show-m col">
          {month === today.slice(0, 7) && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowPast((x) => !x)}>{showPast ? 'Ẩn các ngày đã qua' : 'Xem các ngày đã qua'}</button>}
          {Array.from({ length: days }).map((_, i) => {
            const date = `${month}-${String(i + 1).padStart(2, '0')}`;
            const list = shown.filter((s) => s.date === date);
            if (month === today.slice(0, 7) && date < today && !showPast) return null; // tháng này: mặc định từ hôm nay
            if (!list.length && date !== today) return null;
            return (
              <div key={date} style={{ borderBottom: '2px dashed var(--line)', paddingBottom: 8, background: date === today ? 'var(--green-l)' : undefined, borderRadius: 10, padding: 6 }}>
                <div className="bold" style={{ color: 'var(--brown)' }}>{date === today ? '🔥 Hôm nay · ' : ''}{fmtDay(date)}</div>
                {!list.length && <div className="small muted">Không có ca</div>}
                {list.map((s) => (
                  <div key={s.id} className="row" style={{ marginTop: 4 }}>
                    <Avatar user={user(s.user_id)} />
                    <div className="grow">
                      <div className="bold">{user(s.user_id)?.name}{s.user_id === data.me ? ' (tôi)' : ''}</div>
                      <div className="small muted">{s.shift_name} · {s.start_time}–{s.end_time}</div>
                    </div>
                    <span className={'badge ' + (s.status === 'done' ? 'green' : s.status === 'absent' ? 'red' : 'yellow')}>{ST[s.status]}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <div className="row mt small wrap"><span className="badge yellow">Đã xếp</span><span className="badge green">Đã làm</span><span className="badge red">Vắng</span><span className="small muted">Ca có viền xanh là ca của bạn.</span></div>
      </div>
    </div>
  );
}

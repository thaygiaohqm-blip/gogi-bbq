'use client';
import { useEffect, useState } from 'react';
import { api, money, Modal, useToast, Avatar, resizeImage } from '@/components/ui';
import { useShell } from '@/components/shell-ctx';

const ST = { scheduled: 'Đã xếp', done: 'Đã làm', absent: 'Vắng' };

function thisMonth() {
  const d = new Date(Date.now() + 7 * 3600e3);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function Staff() {
  const toast = useToast();
  const { user: me } = useShell();
  const [tab, setTab] = useState('list');
  const [users, setUsers] = useState([]);
  const [month, setMonth] = useState(thisMonth());
  const [sh, setSh] = useState(null);
  const [edit, setEdit] = useState(null);
  const [addShift, setAddShift] = useState(null);
  const [shiftEdit, setShiftEdit] = useState(null);
  const [typeEdit, setTypeEdit] = useState(null);

  const loadUsers = () => api('admin/users').then((r) => setUsers(r.users));
  const loadShifts = () => api('admin/shifts?month=' + month).then(setSh);
  useEffect(() => { loadUsers(); }, []);
  useEffect(() => { loadShifts(); }, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, msg) => { try { await fn(); if (msg) toast(msg, 'ok'); loadUsers(); loadShifts(); return true; } catch (e) { toast(e.message, 'err'); return false; } };

  const saveUser = () => run(async () => {
    const body = { ...edit, shift_rate: parseInt(edit.shift_rate, 10) || null };
    if (edit.id) await api(`admin/users/${edit.id}`, { method: 'PATCH', body });
    else await api('admin/users', { method: 'POST', body });
    setEdit(null);
  }, edit?.id ? 'Đã lưu' : `Đã cấp quyền cho ${edit?.email}. Người này vào trang Đăng nhập, nhập tên đăng nhập để tự tạo mật khẩu.`);

  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  const firstWd = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const todayStr = (() => { const d = new Date(Date.now() + 7 * 3600e3); return d.toISOString().slice(0, 10); })();
  const uname = (id) => sh?.users.find((u) => u.id === id)?.name || '?';
  const shiftMonth = (delta) => { const d = new Date(y, m - 1 + delta, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  const active = users.filter((u) => u.active);

  return (
    <div>
      <div className="page-head">
        <h1>👩‍🍳 Nhân viên & ca làm</h1>
        <button className="btn green" onClick={() => setEdit({ email: '', name: '', role: 'staff', phone: '', shift_rate: '', avatar: '' })}>+ Thêm nhân viên</button>
      </div>
      <div className="tabs mb">
        {[['list', '👥 Danh sách'], ['cal', '📅 Lịch làm'], ['pay', '💵 Bảng lương'], ['types', '⚙️ Thiết lập ca & lương']].map(([k, l]) => (
          <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'list' && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))' }}>
          {active.map((u) => {
            const p = sh?.payroll.find((x) => x.user_id === u.id);
            return (
              <div key={u.id} className="card">
                <div className="row">
                  <Avatar user={u} size="lg" />
                  <div className="grow">
                    <div className="bold" style={{ fontSize: 18 }}>{u.name}</div>
                    <div className="tiny muted" style={{ wordBreak: 'break-all' }}>{u.email}</div>
                    <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                      <span className={'badge ' + (u.role === 'admin' ? 'yellow' : 'green')}>{u.role === 'admin' ? '👑 Quản lý' : 'Nhân viên'}</span>
                      {!u.has_password && <span className="badge red">Chưa kích hoạt</span>}
                    </div>
                  </div>
                </div>
                <div className="small mt">☎ {u.phone || '—'}</div>
                <div className="small">💵 {u.shift_rate ? `Lương riêng ${money(u.shift_rate)}/giờ` : 'Lương theo mức mặc định của ca'}</div>
                {p && <div className="small">📅 Tháng {m}: <b>{p.done}</b> ca đã làm · {p.scheduled} ca đã xếp · <span className="price">{money(p.pay)}</span></div>}
                <div className="row mt wrap">
                  <button className="btn white sm" onClick={() => setEdit({ ...u, shift_rate: u.shift_rate || '' })}>✏️ Sửa</button>
                  <button className="btn ghost sm" onClick={() => run(() => api(`admin/users/${u.id}/reset-password`, { method: 'POST' }), 'Đã đặt lại. Người này sẽ tạo mật khẩu mới khi đăng nhập.')}>🔑 Đặt lại mật khẩu</button>
                  {u.id !== me.id && <button className="btn ghost sm" onClick={() => confirm(`Thu hồi quyền truy cập của ${u.name}?`) && run(() => api(`admin/users/${u.id}`, { method: 'DELETE' }), 'Đã thu hồi quyền')}>🚫 Thu hồi</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'cal' && sh && (
        <div className="card">
          <div className="row between mb wrap">
            <div className="row"><button className="btn white sm" onClick={() => shiftMonth(-1)}>‹</button><h2 style={{ margin: 0 }}>Tháng {m}/{y}</h2><button className="btn white sm" onClick={() => shiftMonth(1)}>›</button></div>
            <span className="tiny muted">Bấm vào ngày để xếp ca · bấm vào ca để chấm công (Đã làm / Vắng)</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <div className="cal" style={{ minWidth: 720 }}>
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <div key={d} className="wd">{d}</div>)}
              {Array.from({ length: firstWd }).map((_, i) => <div key={'e' + i} />)}
              {Array.from({ length: days }).map((_, i) => {
                const date = `${month}-${String(i + 1).padStart(2, '0')}`;
                const list = sh.shifts.filter((s) => s.date === date);
                return (
                  <div key={date} className={'d' + (date === todayStr ? ' today' : '')} onClick={(e) => e.target === e.currentTarget && setAddShift({ date, user_id: active[0]?.id, shift_type_id: sh.shiftTypes[0]?.id })}>
                    <div className="row between"><span className="n">{i + 1}</span><button className="btn ghost sm" style={{ padding: '0 6px' }} onClick={() => setAddShift({ date, user_id: active[0]?.id, shift_type_id: sh.shiftTypes[0]?.id })}>+</button></div>
                    {list.map((s) => <span key={s.id} className={'chip ' + s.status} title={`${uname(s.user_id)} · ${s.shift_name} · ${ST[s.status]}`} onClick={() => setShiftEdit(s)}>{uname(s.user_id).split(' ').slice(-1)[0]} · {s.shift_name.replace('Ca ', '')}</span>)}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="row mt small wrap">
            <span className="badge yellow">Đã xếp</span><span className="badge green">Đã làm</span><span className="badge red">Vắng</span>
          </div>
        </div>
      )}

      {tab === 'pay' && sh && (
        <div className="card">
          <div className="row between mb"><div className="row"><button className="btn white sm" onClick={() => shiftMonth(-1)}>‹</button><h2 style={{ margin: 0 }}>Bảng lương tháng {m}/{y}</h2><button className="btn white sm" onClick={() => shiftMonth(1)}>›</button></div></div>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Nhân viên</th><th>Ca đã làm</th><th>Ca đã xếp (chưa chấm)</th><th>Vắng</th><th style={{ textAlign: 'right' }}>Lương (ca đã làm)</th></tr></thead>
            <tbody>
              {sh.users.map((u) => { const p = sh.payroll.find((x) => x.user_id === u.id); if (!p || (!p.done && !p.scheduled && !p.absent)) return null; return (
                <tr key={u.id}><td><div className="row"><Avatar user={u} /><b>{u.name}</b></div></td><td>{p.done}</td><td>{p.scheduled}</td><td>{p.absent}</td><td className="price" style={{ textAlign: 'right', fontSize: 18 }}>{money(p.pay)}</td></tr>
              ); })}
              <tr><td colSpan={4} className="bold">Tổng quỹ lương</td><td className="price" style={{ textAlign: 'right', fontSize: 20 }}>{money(sh.payroll.reduce((t, p) => t + p.pay, 0))}</td></tr>
            </tbody>
          </table></div>
          <p className="tiny muted">Lương mỗi ca = mức lương của ca (tab Thiết lập ca), hoặc số giờ của ca × lương riêng theo giờ nếu nhân viên có thiết lập riêng. Mức lương được chốt tại thời điểm xếp ca.</p>
        </div>
      )}

      {tab === 'types' && sh && (
        <div className="card">
          <div className="row between mb"><h2 style={{ margin: 0 }}>Các ca làm việc</h2><button className="btn green sm" onClick={() => setTypeEdit({ name: '', start_time: '09:00', end_time: '14:00', pay: 150000 })}>+ Thêm ca</button></div>
          <table className="tbl"><thead><tr><th>Ca</th><th>Giờ</th><th>Lương mỗi ca</th><th></th></tr></thead>
            <tbody>{sh.shiftTypes.map((t) => <tr key={t.id}><td className="bold">{t.name}</td><td>{t.start_time} – {t.end_time}</td><td className="price">{money(t.pay)}</td><td><button className="btn ghost sm" onClick={() => setTypeEdit({ ...t })}>✏️ Sửa</button></td></tr>)}</tbody>
          </table>
        </div>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Sửa thông tin' : 'Cấp quyền truy cập'} footer={<button className="btn green" onClick={saveUser}>{edit?.id ? 'Lưu' : 'Cấp quyền'}</button>}>
        {edit && <div className="col">
          <div className="row">
            <Avatar user={edit} size="lg" />
            <label className="btn white sm">📷 Ảnh đại diện<input type="file" accept="image/*" hidden onChange={async (e) => e.target.files[0] && setEdit({ ...edit, avatar: await resizeImage(e.target.files[0], 200) })} /></label>
          </div>
          <div className="field"><label>Tên đăng nhập (hoặc email)</label><input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={edit.email} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, email: e.target.value.trim() })} placeholder="Vd: NguyenvanA" /><span className="tiny muted">Viết liền, không dấu. Không phân biệt chữ hoa/thường.</span></div>
          <div className="field"><label>Họ tên</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="row">
            <div className="field grow"><label>Quyền</label><select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}><option value="staff">Nhân viên (chỉ xem bàn & bill)</option><option value="admin">Quản lý (toàn quyền)</option></select></div>
            <div className="field grow"><label>Số điện thoại</label><input value={edit.phone || ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></div>
          </div>
          <div className="field"><label>Lương riêng theo giờ (để trống = theo mức của ca)</label><input type="number" step="1000" value={edit.shift_rate} onChange={(e) => setEdit({ ...edit, shift_rate: e.target.value })} /></div>
          {!edit.id && <p className="tiny muted">Sau khi cấp quyền, người này mở trang Đăng nhập, nhập tên đăng nhập này và tự tạo mật khẩu ở lần đầu.</p>}
        </div>}
      </Modal>

      <Modal open={!!addShift} onClose={() => setAddShift(null)} title={`Xếp ca ngày ${addShift?.date?.split('-').reverse().join('/')}`}
        footer={<button className="btn green" onClick={async () => (await run(() => api('admin/shifts', { method: 'POST', body: addShift }), 'Đã xếp ca')) && setAddShift(null)}>Xếp ca</button>}>
        {addShift && sh && <div className="col">
          <div className="field"><label>Nhân viên</label><select value={addShift.user_id} onChange={(e) => setAddShift({ ...addShift, user_id: e.target.value })}>{sh.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
          <div className="field"><label>Ca</label><select value={addShift.shift_type_id} onChange={(e) => setAddShift({ ...addShift, shift_type_id: e.target.value })}>{sh.shiftTypes.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.start_time}–{t.end_time}) · {money(t.pay)}</option>)}</select></div>
        </div>}
      </Modal>

      <Modal open={!!shiftEdit} onClose={() => setShiftEdit(null)} title={shiftEdit ? `${uname(shiftEdit.user_id)} · ${shiftEdit.shift_name}` : ''}>
        {shiftEdit && <div className="col">
          <div className="small">Ngày {shiftEdit.date.split('-').reverse().join('/')} · {shiftEdit.start_time}–{shiftEdit.end_time} · Lương ca: <b className="price">{money(shiftEdit.pay)}</b></div>
          <div className="row wrap">
            {Object.entries(ST).map(([k, l]) => <button key={k} className={'btn sm ' + (shiftEdit.status === k ? 'green' : 'white')} onClick={async () => { await run(() => api(`admin/shifts/${shiftEdit.id}`, { method: 'PATCH', body: { status: k } })); setShiftEdit(null); }}>{l}</button>)}
            <button className="btn red sm" onClick={async () => { await run(() => api(`admin/shifts/${shiftEdit.id}`, { method: 'DELETE' }), 'Đã xoá ca'); setShiftEdit(null); }}>Xoá ca</button>
          </div>
        </div>}
      </Modal>

      <Modal open={!!typeEdit} onClose={() => setTypeEdit(null)} title={typeEdit?.id ? 'Sửa ca' : 'Thêm ca'}
        footer={<>{typeEdit?.id && <button className="btn red" onClick={async () => (await run(() => api(`admin/shift-types/${typeEdit.id}`, { method: 'DELETE' }))) && setTypeEdit(null)}>Xoá</button>}
          <button className="btn green" onClick={async () => (await run(() => typeEdit.id ? api(`admin/shift-types/${typeEdit.id}`, { method: 'PATCH', body: typeEdit }) : api('admin/shift-types', { method: 'POST', body: typeEdit }), 'Đã lưu ca')) && setTypeEdit(null)}>Lưu</button></>}>
        {typeEdit && <div className="col">
          <div className="field"><label>Tên ca</label><input value={typeEdit.name} onChange={(e) => setTypeEdit({ ...typeEdit, name: e.target.value })} /></div>
          <div className="row">
            <div className="field grow"><label>Bắt đầu</label><input type="time" value={typeEdit.start_time} onChange={(e) => setTypeEdit({ ...typeEdit, start_time: e.target.value })} /></div>
            <div className="field grow"><label>Kết thúc</label><input type="time" value={typeEdit.end_time} onChange={(e) => setTypeEdit({ ...typeEdit, end_time: e.target.value })} /></div>
          </div>
          <div className="field"><label>Lương mỗi ca (đ)</label><input type="number" step="1000" value={typeEdit.pay} onChange={(e) => setTypeEdit({ ...typeEdit, pay: e.target.value })} /></div>
          <p className="tiny muted">Thay đổi mức lương chỉ áp dụng cho các ca xếp từ bây giờ.</p>
        </div>}
      </Modal>
    </div>
  );
}

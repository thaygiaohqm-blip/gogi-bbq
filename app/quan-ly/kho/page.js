'use client';
import { useEffect, useState } from 'react';
import { api, money, fmtDateTime, Modal, useToast } from '@/components/ui';

const fmtQ = (n) => (Math.round(n * 100) / 100).toLocaleString('vi-VN');

export default function Inventory() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [group, setGroup] = useState('all');
  const [adj, setAdj] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = () => api('admin/inventory').then(setData);
  useEffect(() => { load(); }, []);
  if (!data) return <p className="muted">Đang tải…</p>;

  const groups = [...new Set(data.items.map((i) => i.group_name))];
  const low = data.items.filter((i) => i.quantity <= i.min_quantity);
  const value = data.items.reduce((t, i) => t + Math.max(0, i.quantity) * (i.cost || 0), 0);
  const list = data.items.filter((i) => group === 'all' || (group === 'low' ? i.quantity <= i.min_quantity : i.group_name === group));

  const doAdjust = async () => {
    try {
      const change = (adj.dir === 'out' ? -1 : 1) * Math.abs(parseFloat(adj.amount) || 0);
      await api(`admin/inventory/${adj.item.id}/adjust`, { method: 'POST', body: { change, reason: adj.reason } });
      setAdj(null); load(); toast('Đã cập nhật kho', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };
  const save = async () => {
    try {
      if (edit.id) await api(`admin/inventory/${edit.id}`, { method: 'PATCH', body: edit });
      else await api('admin/inventory', { method: 'POST', body: edit });
      setEdit(null); load();
    } catch (e) { toast(e.message, 'err'); }
  };
  const del = async () => { if (!confirm('Xoá mặt hàng này?')) return; await api(`admin/inventory/${edit.id}`, { method: 'DELETE' }); setEdit(null); load(); };

  return (
    <div>
      <div className="page-head"><h1>📦 Kho hàng</h1><button className="btn green" onClick={() => setEdit({ name: '', unit: 'kg', quantity: 0, min_quantity: 0, group_name: 'Thịt', cost: 0 })}>+ Thêm mặt hàng</button></div>
      <div className="kpis">
        <div className="kpi"><div className="l">Số mặt hàng</div><div className="v">{data.items.length}</div></div>
        <div className="kpi"><div className="l">Sắp hết hàng</div><div className="v" style={{ color: low.length ? 'var(--red)' : undefined }}>{low.length}</div></div>
        <div className="kpi"><div className="l">Giá trị tồn kho (ước tính)</div><div className="v">{money(value)}</div></div>
      </div>
      <div className="tabs mb">
        <button className={'tab' + (group === 'all' ? ' active' : '')} onClick={() => setGroup('all')}>Tất cả</button>
        {groups.map((g) => <button key={g} className={'tab' + (group === g ? ' active' : '')} onClick={() => setGroup(g)}>{g}</button>)}
        <button className={'tab' + (group === 'low' ? ' active' : '')} onClick={() => setGroup('low')}>⚠️ Sắp hết</button>
      </div>
      <div className="card tbl-wrap mb">
        <table className="tbl">
          <thead><tr><th>Mặt hàng</th><th>Nhóm</th><th>Tồn kho</th><th>Mức tối thiểu</th><th>Giá nhập</th><th></th></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td className="bold">{i.name}</td><td><span className="badge">{i.group_name}</span></td>
                <td><b style={{ fontSize: 18, color: i.quantity <= i.min_quantity ? 'var(--red)' : 'var(--green-d)' }}>{fmtQ(i.quantity)}</b> {i.unit} {i.quantity <= i.min_quantity && <span className="badge red">Sắp hết</span>}</td>
                <td className="muted">{fmtQ(i.min_quantity)} {i.unit}</td>
                <td className="small">{money(i.cost)}/{i.unit}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn green sm" onClick={() => setAdj({ item: i, dir: 'in', amount: '', reason: '' })}>+ Nhập</button>{' '}
                  <button className="btn white sm" onClick={() => setAdj({ item: i, dir: 'out', amount: '', reason: '' })}>− Xuất</button>{' '}
                  <button className="btn ghost sm" onClick={() => setEdit({ ...i })}>✏️</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h3>Lịch sử nhập / xuất gần đây</h3>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Thời gian</th><th>Mặt hàng</th><th>Thay đổi</th><th>Lý do</th><th>Người thực hiện</th></tr></thead>
          <tbody>{data.log.map((l) => <tr key={l.id}><td className="small">{fmtDateTime(l.created_at)}</td><td>{l.item}</td><td className="bold" style={{ color: l.change > 0 ? 'var(--green-d)' : 'var(--red)' }}>{l.change > 0 ? '+' : ''}{fmtQ(l.change)} {l.unit}</td><td className="small">{l.reason}</td><td className="small muted">{l.user}</td></tr>)}
          {!data.log.length && <tr><td colSpan={5} className="muted center">Chưa có lịch sử. Kho tự trừ khi bill được thanh toán.</td></tr>}</tbody>
        </table></div>
      </div>
      <Modal open={!!adj} onClose={() => setAdj(null)} title={adj?.dir === 'in' ? `+ Nhập kho: ${adj?.item.name}` : `− Xuất kho: ${adj?.item.name}`} footer={<button className="btn green" onClick={doAdjust}>Xác nhận</button>}>
        {adj && <div className="col">
          <div className="field"><label>Số lượng ({adj.item.unit})</label><input type="number" step="0.01" autoFocus value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></div>
          <div className="field"><label>Lý do</label><input value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder={adj.dir === 'in' ? 'Nhập hàng từ nhà cung cấp…' : 'Hư hỏng, kiểm kê…'} /></div>
        </div>}
      </Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Sửa mặt hàng' : 'Thêm mặt hàng'} footer={<>{edit?.id && <button className="btn red" onClick={del}>Xoá</button>}<button className="btn green" onClick={save}>Lưu</button></>}>
        {edit && <div className="col">
          <div className="field"><label>Tên hàng</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="row">
            <div className="field grow"><label>Nhóm</label><input list="groups" value={edit.group_name} onChange={(e) => setEdit({ ...edit, group_name: e.target.value })} /><datalist id="groups">{['Thịt', 'Rau', 'Đồ uống', 'Khác', ...groups].filter((v, i, a) => a.indexOf(v) === i).map((g) => <option key={g} value={g} />)}</datalist></div>
            <div className="field" style={{ width: 100 }}><label>Đơn vị</label><input value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} /></div>
          </div>
          <div className="row">
            {!edit.id && <div className="field grow"><label>Tồn ban đầu</label><input type="number" step="0.01" value={edit.quantity} onChange={(e) => setEdit({ ...edit, quantity: e.target.value })} /></div>}
            <div className="field grow"><label>Mức cảnh báo</label><input type="number" step="0.01" value={edit.min_quantity} onChange={(e) => setEdit({ ...edit, min_quantity: e.target.value })} /></div>
            <div className="field grow"><label>Giá nhập / đơn vị</label><input type="number" step="1000" value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value })} /></div>
          </div>
        </div>}
      </Modal>
    </div>
  );
}

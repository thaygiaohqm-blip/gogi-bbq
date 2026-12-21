'use client';
import { useEffect, useState } from 'react';
import { api, money, Modal, useToast, DishPic, resizeImage } from '@/components/ui';

const EMPTY = { name: '', price: '', category_id: '', emoji: '🍖', description: '', unit: 'phần', available: 1, image: '', inventory_id: '', inventory_qty: '' };

export default function MenuAdmin() {
  const toast = useToast();
  const [menu, setMenu] = useState(null);
  const [inv, setInv] = useState([]);
  const [edit, setEdit] = useState(null);
  const [catEdit, setCatEdit] = useState(null);
  const [quick, setQuick] = useState({});

  const load = () => api('menu').then(setMenu);
  useEffect(() => { load(); api('admin/inventory').then((r) => setInv(r.items)); }, []);

  const save = async () => {
    try {
      const body = { ...edit, price: parseInt(edit.price, 10) || 0, category_id: parseInt(edit.category_id, 10), inventory_id: edit.inventory_id || null, inventory_qty: parseFloat(edit.inventory_qty) || 0 };
      if (edit.id) await api(`admin/dishes/${edit.id}`, { method: 'PATCH', body });
      else await api('admin/dishes', { method: 'POST', body });
      setEdit(null); load(); toast('Đã lưu món', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };
  const saveQuick = async (d) => {
    const q = quick[d.id];
    if (!q) return;
    try {
      await api(`admin/dishes/${d.id}`, { method: 'PATCH', body: { name: q.name ?? d.name, price: parseInt(q.price ?? d.price, 10) || 0 } });
      setQuick((x) => { const n = { ...x }; delete n[d.id]; return n; }); load(); toast('Đã cập nhật ' + (q.name ?? d.name), 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };
  const toggle = async (d) => { await api(`admin/dishes/${d.id}`, { method: 'PATCH', body: { available: !d.available } }); load(); };
  const del = async (d) => { if (!confirm(`Xoá món "${d.name}"?`)) return; await api(`admin/dishes/${d.id}`, { method: 'DELETE' }); load(); };
  const saveCat = async () => {
    try {
      if (catEdit.id) await api(`admin/categories/${catEdit.id}`, { method: 'PATCH', body: catEdit });
      else await api('admin/categories', { method: 'POST', body: catEdit });
      setCatEdit(null); load();
    } catch (e) { toast(e.message, 'err'); }
  };
  const delCat = async () => { try { await api(`admin/categories/${catEdit.id}`, { method: 'DELETE' }); setCatEdit(null); load(); } catch (e) { toast(e.message, 'err'); } };

  if (!menu) return <p className="muted">Đang tải…</p>;
  return (
    <div>
      <div className="page-head">
        <h1>🍖 Thực đơn</h1>
        <div className="row wrap">
          <button className="btn white" onClick={() => setCatEdit({ name: '', icon: '🍽️' })}>+ Danh mục</button>
          <button className="btn green" onClick={() => setEdit({ ...EMPTY, category_id: menu.categories[0]?.id })}>+ Thêm món</button>
        </div>
      </div>
      <p className="small muted">Sửa nhanh tên và giá ngay trong bảng rồi bấm 💾. Bấm "Chi tiết" để đổi ảnh, mô tả, danh mục hoặc định lượng trừ kho.</p>
      {menu.categories.map((c) => (
        <div key={c.id} className="card mb">
          <div className="row between mb">
            <h2 style={{ margin: 0 }}>{c.icon} {c.name}</h2>
            <button className="btn ghost sm" onClick={() => setCatEdit({ ...c })}>✏️ Sửa danh mục</button>
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <tbody>
                {menu.dishes.filter((d) => d.category_id === c.id).map((d) => {
                  const q = quick[d.id] || {};
                  return (
                    <tr key={d.id} style={{ opacity: d.available ? 1 : 0.55 }}>
                      <td style={{ width: 56 }}><DishPic dish={d} size={44} /></td>
                      <td><input className="input" value={q.name ?? d.name} onChange={(e) => setQuick((x) => ({ ...x, [d.id]: { ...x[d.id], name: e.target.value } }))} /></td>
                      <td style={{ width: 150 }}><input className="input" type="number" step="1000" value={q.price ?? d.price} onChange={(e) => setQuick((x) => ({ ...x, [d.id]: { ...x[d.id], price: e.target.value } }))} /></td>
                      <td style={{ width: 40 }}>{quick[d.id] && <button className="btn green sm" onClick={() => saveQuick(d)}>💾</button>}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className={'btn sm ' + (d.available ? 'white' : 'red')} onClick={() => toggle(d)}>{d.available ? '✅ Đang bán' : '⛔ Tạm hết'}</button>{' '}
                        <button className="btn ghost sm" onClick={() => setEdit({ ...EMPTY, ...d, inventory_id: d.inventory_id || '', inventory_qty: d.inventory_qty || '' })}>Chi tiết</button>{' '}
                        <button className="btn ghost sm" onClick={() => del(d)}>🗑</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Sửa món' : 'Thêm món mới'} footer={<button className="btn green" onClick={save}>Lưu món</button>}>
        {edit && (
          <div className="col">
            <div className="row"><DishPic dish={edit} />
              <div className="col grow">
                <label className="btn white sm" style={{ alignSelf: 'flex-start' }}>📷 Chọn ảnh<input type="file" accept="image/*" hidden onChange={async (e) => e.target.files[0] && setEdit({ ...edit, image: await resizeImage(e.target.files[0], 400) })} /></label>
                {edit.image && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setEdit({ ...edit, image: '' })}>Bỏ ảnh, dùng biểu tượng</button>}
              </div>
            </div>
            <div className="field"><label>Tên món</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
            <div className="row">
              <div className="field grow"><label>Giá (đ)</label><input type="number" step="1000" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></div>
              <div className="field" style={{ width: 100 }}><label>Đơn vị</label><input value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} /></div>
              <div className="field" style={{ width: 90 }}><label>Biểu tượng</label><input value={edit.emoji} onChange={(e) => setEdit({ ...edit, emoji: e.target.value })} /></div>
            </div>
            <div className="field"><label>Danh mục</label><select value={edit.category_id} onChange={(e) => setEdit({ ...edit, category_id: e.target.value })}>{menu.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</select></div>
            <div className="field"><label>Mô tả ngắn</label><input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></div>
            <div className="row">
              <div className="field grow"><label>Trừ kho khi bán (hàng)</label><select value={edit.inventory_id} onChange={(e) => setEdit({ ...edit, inventory_id: e.target.value })}><option value="">— Không trừ kho —</option>{inv.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select></div>
              <div className="field" style={{ width: 130 }}><label>Lượng / 1 món</label><input type="number" step="0.01" value={edit.inventory_qty} onChange={(e) => setEdit({ ...edit, inventory_qty: e.target.value })} /></div>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!catEdit} onClose={() => setCatEdit(null)} title={catEdit?.id ? 'Sửa danh mục' : 'Thêm danh mục'}
        footer={<>{catEdit?.id && <button className="btn red" onClick={delCat}>Xoá</button>}<button className="btn green" onClick={saveCat}>Lưu</button></>}>
        {catEdit && (
          <div className="row">
            <div className="field" style={{ width: 90 }}><label>Biểu tượng</label><input value={catEdit.icon} onChange={(e) => setCatEdit({ ...catEdit, icon: e.target.value })} /></div>
            <div className="field grow"><label>Tên danh mục</label><input value={catEdit.name} onChange={(e) => setCatEdit({ ...catEdit, name: e.target.value })} /></div>
            <div className="field" style={{ width: 80 }}><label>Thứ tự</label><input type="number" value={catEdit.sort ?? ''} onChange={(e) => setCatEdit({ ...catEdit, sort: e.target.value })} /></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

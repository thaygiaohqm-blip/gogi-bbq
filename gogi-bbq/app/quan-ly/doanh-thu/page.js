'use client';
import { useEffect, useState } from 'react';
import { api, money, shortMoney, fmtDateTime, useToast } from '@/components/ui';
import BillModal from '@/components/bill-modal';

const PERIODS = [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng'], ['year', 'Năm']];
const RANGE_NAME = { day: 'ngày', week: 'tuần', month: 'tháng', year: 'năm' };

export default function Revenue() {
  const toast = useToast();
  const [period, setPeriod] = useState('day');
  const [sel, setSel] = useState(null);
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [tab, setTab] = useState('products');

  useEffect(() => {
    const qs = new URLSearchParams({ period });
    if (sel) { qs.set('from', sel.start); qs.set('to', sel.end); }
    api('admin/revenue?' + qs).then(setData).catch((e) => toast(e.message, 'err'));
  }, [period, sel, toast]);

  if (!data) return <p className="muted">Đang tải…</p>;
  const bs = data.buckets;
  const max = Math.max(1, ...bs.map((b) => b.revenue));
  const current = bs.find((b) => b.start === data.range.from) || bs[bs.length - 1];
  const idx = bs.indexOf(current);
  const prev = idx > 0 ? bs[idx - 1] : null;
  const change = prev && prev.revenue ? Math.round(((current.revenue - prev.revenue) / prev.revenue) * 100) : null;
  const sum = data.summary;
  const totalQty = data.products.reduce((t, p) => t + p.qty, 0);
  const maxQty = Math.max(1, ...data.products.map((p) => p.qty));
  const byCat = Object.values(data.products.reduce((m, p) => { const k = p.category || 'Khác'; m[k] = m[k] || { name: k, qty: 0, revenue: 0 }; m[k].qty += p.qty; m[k].revenue += p.revenue; return m; }, {})).sort((a, b) => b.revenue - a.revenue);

  return (
    <div>
      <div className="page-head">
        <h1>📈 Doanh thu</h1>
        <div className="tabs">{PERIODS.map(([k, l]) => <button key={k} className={'tab' + (period === k ? ' active' : '')} onClick={() => { setPeriod(k); setSel(null); }}>{l}</button>)}</div>
      </div>

      <div className="kpis">
        <div className="kpi"><div className="l">Doanh thu {RANGE_NAME[period]} {current.label}</div><div className="v">{money(sum.revenue)}</div>
          {change !== null && <div className={'badge ' + (change >= 0 ? 'green' : 'red')}>{change >= 0 ? '▲' : '▼'} {Math.abs(change)}% so với kỳ trước</div>}</div>
        <div className="kpi"><div className="l">Số bill</div><div className="v">{sum.bills}</div><div className="tiny muted">📱 {sum.guest_bills || 0} khách tự order · 👩‍🍳 {sum.bills - (sum.guest_bills || 0)} nhân viên</div></div>
        <div className="kpi"><div className="l">Trung bình / bill</div><div className="v">{money(sum.bills ? sum.revenue / sum.bills : 0)}</div></div>
        <div className="kpi"><div className="l">Số món bán ra</div><div className="v">{totalQty}</div>{sum.discount > 0 && <div className="tiny muted">Đã giảm giá {money(sum.discount)}</div>}</div>
      </div>

      <div className="card mb">
        <div className="row between"><h3 style={{ margin: 0 }}>Doanh thu theo {RANGE_NAME[period]}</h3><span className="tiny muted">Bấm vào cột để xem chi tiết kỳ đó</span></div>
        <div className="bar-chart">
          {bs.map((b, i) => (
            <div key={b.start} className={'b' + (b.start === current.start ? ' sel' : '') + (bs.length > 12 && i % 5 !== 4 ? ' lab-skip' : '')} onClick={() => setSel(b)}>
              <span className="tip">{b.label}: {money(b.revenue)} · {b.bills} bill</span>
              <div className="fill" style={{ height: `${(b.revenue / max) * 100}%` }} />
              <span className="lab">{b.label}</span>
            </div>
          ))}
        </div>
        <div className="tiny muted">Cao nhất: {shortMoney(max)} · Tổng {bs.length} {RANGE_NAME[period]} gần nhất: {money(bs.reduce((t, b) => t + b.revenue, 0))}</div>
      </div>

      <div className="tabs mb">
        <button className={'tab' + (tab === 'products' ? ' active' : '')} onClick={() => setTab('products')}>🍖 Sản phẩm bán ra</button>
        <button className={'tab' + (tab === 'cats' ? ' active' : '')} onClick={() => setTab('cats')}>📂 Theo danh mục</button>
        <button className={'tab' + (tab === 'bills' ? ' active' : '')} onClick={() => setTab('bills')}>🧾 Danh sách bill ({data.bills.length})</button>
      </div>

      {tab === 'products' && (
        <div className="card tbl-wrap">
          <table className="tbl">
            <thead><tr><th className="hide-m">#</th><th>Món</th><th className="hide-m">Danh mục</th><th style={{ width: '30%' }}>Số lượng</th><th style={{ textAlign: 'right' }}>Doanh thu</th></tr></thead>
            <tbody>
              {data.products.map((p, i) => (
                <tr key={p.dish_id + p.name}>
                  <td className="hide-m">{i + 1}</td><td className="bold">{p.name}</td><td className="small muted hide-m">{p.category || '—'}</td>
                  <td><div className="row"><div className="hbar grow hide-m"><div style={{ width: `${(p.qty / maxQty) * 100}%` }} /></div><b style={{ minWidth: 34, textAlign: 'right' }}>{p.qty}</b></div></td>
                  <td className="price" style={{ textAlign: 'right' }}>{money(p.revenue)}</td>
                </tr>
              ))}
              {!data.products.length && <tr><td colSpan={5} className="muted center">Chưa có dữ liệu bán hàng trong kỳ này.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'cats' && (
        <div className="card tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Danh mục</th><th>Số lượng</th><th style={{ textAlign: 'right' }}>Doanh thu</th><th style={{ textAlign: 'right' }}>Tỷ trọng</th></tr></thead>
            <tbody>{byCat.map((c) => <tr key={c.name}><td className="bold">{c.name}</td><td>{c.qty}</td><td className="price" style={{ textAlign: 'right' }}>{money(c.revenue)}</td><td style={{ textAlign: 'right' }}>{sum.revenue ? Math.round((c.revenue / byCat.reduce((t, x) => t + x.revenue, 0)) * 100) : 0}%</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {tab === 'bills' && (
        <div className="card tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Mã bill</th><th>Bàn</th><th className="hide-m">Thanh toán lúc</th><th className="hide-m">Người tiếp nhận</th><th style={{ textAlign: 'right' }}>Tổng</th><th></th></tr></thead>
            <tbody>
              {data.bills.map((b) => (
                <tr key={b.id}>
                  <td className="bold">{b.bill_code}</td><td>Bàn {b.table_id}</td><td className="small hide-m">{fmtDateTime(b.closed_at)}</td>
                  <td className="small hide-m">{b.opened_by_type === 'staff' ? '👩‍🍳 ' + (b.opener || '') : '📱 Khách'}</td>
                  <td className="price" style={{ textAlign: 'right' }}>{money(b.total)}</td>
                  <td><button className="btn ghost sm" onClick={async () => setDetail(await api('admin/bills/' + b.id))}>Xem</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <BillModal detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { getDb, getSettings, billCode, computePay, DEFAULT_SETTINGS } from './db';
import { currentUser, createSession, destroySession } from './auth';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const now = () => Date.now();
const VN = 7 * 3600e3;

function requireUser(user) { if (!user) fail(401, 'Vui lòng đăng nhập'); return user; }
function requireAdmin(user) { requireUser(user); if (user.role !== 'admin') fail(403, 'Chỉ quản lý mới có quyền này'); return user; }
const int = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

/* ------------------------------------------------------------------ */
/* Bàn & bill                                                           */
/* ------------------------------------------------------------------ */

// Tự động reset bàn đã mở nhưng chưa gọi món sau N phút
function sweep(db) {
  const mins = int(getSettings().auto_reset_minutes, 20);
  const cutoff = now() - mins * 60e3;
  const idle = db.prepare(`SELECT s.id, s.table_id FROM table_sessions s WHERE s.status='open' AND s.opened_at < ?
     AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.session_id = s.id)`).all(cutoff);
  for (const s of idle) {
    db.prepare(`UPDATE table_sessions SET status='expired', closed_at=? WHERE id=?`).run(now(), s.id);
    db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=? AND current_session_id=?').run(s.table_id, s.id);
  }
}

function userName(db, id) {
  if (!id) return null;
  return db.prepare('SELECT name FROM users WHERE id=?').get(id)?.name || null;
}

function sessionInfo(db, s) {
  if (!s) return null;
  return {
    id: s.id, bill_code: s.bill_code, status: s.status, opened_at: s.opened_at, closed_at: s.closed_at,
    opened_by_type: s.opened_by_type, opened_by_name: s.opened_by_type === 'staff' ? userName(db, s.opened_by_user_id) : 'Khách tự order',
    note: s.note || '', discount: s.discount || 0, total: s.total || 0, table_id: s.table_id,
  };
}

function billOf(db, sessionId) {
  const items = db.prepare(`SELECT oi.id, oi.dish_id, oi.name, oi.price, oi.qty, oi.note, oi.order_id, o.created_at, o.by_type, o.by_user_id
      FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.session_id=? ORDER BY oi.id`).all(sessionId);
  const orders = db.prepare('SELECT id, created_at, by_type, by_user_id, note, seen FROM orders WHERE session_id=? ORDER BY id').all(sessionId)
    .map((o) => ({ ...o, by_name: o.by_type === 'staff' ? userName(db, o.by_user_id) : 'Khách', items: items.filter((i) => i.order_id === o.id) }));
  const subtotal = items.reduce((t, i) => t + i.price * i.qty, 0);
  return { items, orders, subtotal, count: items.reduce((t, i) => t + i.qty, 0) };
}

function openSession(db, tableId, user, deviceKey) {
  const info = db.prepare(`INSERT INTO table_sessions(table_id,status,opened_at,opened_by_type,opened_by_user_id,guest_key)
     VALUES(?,?,?,?,?,?)`).run(tableId, 'open', now(), user ? 'staff' : 'guest', user?.id || null, user ? null : deviceKey);
  const id = info.lastInsertRowid;
  db.prepare('UPDATE table_sessions SET bill_code=? WHERE id=?').run(billCode(id), id);
  db.prepare('UPDATE tables SET current_session_id=? WHERE id=?').run(id, tableId);
  return db.prepare('SELECT * FROM table_sessions WHERE id=?').get(id);
}

function getTable(db, id) {
  const t = db.prepare('SELECT * FROM tables WHERE id=?').get(int(id));
  if (!t) fail(404, 'Không tìm thấy bàn');
  return t;
}

function currentSession(db, table) {
  if (!table.current_session_id) return null;
  const s = db.prepare('SELECT * FROM table_sessions WHERE id=?').get(table.current_session_id);
  return s && s.status === 'open' ? s : null;
}

// Trạng thái bàn khi khách/nhân viên quét QR
function guestState(db, body, user, allowClaim) {
  sweep(db);
  const table = getTable(db, body.tableId);
  if (!user && body.token !== table.token) fail(403, 'Mã QR không hợp lệ hoặc đã được đổi. Vui lòng quét lại mã trên bàn.');
  const deviceKey = str(body.deviceKey, 64);
  let s = currentSession(db, table);
  const resetMin = int(getSettings().auto_reset_minutes, 20);
  const base = { table: { id: table.id, name: table.name }, viewer: user ? { name: user.name, role: user.role } : null, resetMinutes: resetMin };

  if (s) {
    const mine = user || (deviceKey && s.guest_key === deviceKey);
    if (!mine) return { ...base, status: 'busy' };
  } else {
    // Bàn trống: kiểm tra lượt cũ của thiết bị này (đã thanh toán / bị huỷ)
    const last = int(body.lastSessionId);
    if (last && !allowClaim) {
      const old = db.prepare('SELECT * FROM table_sessions WHERE id=? AND table_id=?').get(last, table.id);
      if (old && (user || old.guest_key === deviceKey) && old.status !== 'open') {
        return { ...base, status: 'ended', session: sessionInfo(db, old), bill: billOf(db, old.id) };
      }
    }
    if (!allowClaim) return { ...base, status: 'free' };
    s = openSession(db, table.id, user, deviceKey);
  }
  const bill = billOf(db, s.id);
  return {
    ...base, status: 'mine', session: sessionInfo(db, s), bill,
    autoResetAt: bill.items.length ? null : s.opened_at + resetMin * 60e3,
  };
}

function addOrder(db, sessionId, user, items, note) {
  const clean = [];
  for (const it of Array.isArray(items) ? items : []) {
    const d = db.prepare('SELECT * FROM dishes WHERE id=?').get(int(it.dishId));
    const qty = Math.min(99, int(it.qty));
    if (!d || qty <= 0) continue;
    if (!d.available) fail(400, `Món "${d.name}" tạm hết, vui lòng chọn món khác`);
    clean.push({ d, qty, note: str(it.note, 200) });
  }
  if (!clean.length && !str(note)) fail(400, 'Chưa chọn món nào');
  const oid = db.prepare('INSERT INTO orders(session_id,created_at,by_type,by_user_id,note,seen) VALUES(?,?,?,?,?,?)')
    .run(sessionId, now(), user ? 'staff' : 'guest', user?.id || null, str(note, 300), user ? 1 : 0).lastInsertRowid;
  const ins = db.prepare('INSERT INTO order_items(order_id,session_id,dish_id,name,price,qty,note) VALUES(?,?,?,?,?,?,?)');
  for (const c of clean) ins.run(oid, sessionId, c.d.id, c.d.name, c.d.price, c.qty, c.note);
  return oid;
}

/* ------------------------------------------------------------------ */
/* Doanh thu                                                            */
/* ------------------------------------------------------------------ */
function vnParts(ts) { const d = new Date(ts + VN); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay() }; }
const vnStart = (y, m, d) => Date.UTC(y, m, d) - VN;
const pad = (n) => String(n).padStart(2, '0');

function buckets(period) {
  const p = vnParts(now());
  const out = [];
  if (period === 'day') {
    for (let i = 29; i >= 0; i--) { const s = vnStart(p.y, p.m, p.d - i); const q = vnParts(s); out.push({ start: s, end: s + 864e5, label: `${pad(q.d)}/${pad(q.m + 1)}` }); }
  } else if (period === 'week') {
    const monday = vnStart(p.y, p.m, p.d - ((p.wd + 6) % 7));
    for (let i = 11; i >= 0; i--) { const s = monday - i * 7 * 864e5; const q = vnParts(s); out.push({ start: s, end: s + 7 * 864e5, label: `T.${pad(q.d)}/${pad(q.m + 1)}` }); }
  } else if (period === 'month') {
    for (let i = 11; i >= 0; i--) { const s = vnStart(p.y, p.m - i, 1); const q = vnParts(s); out.push({ start: s, end: vnStart(q.y, q.m + 1, 1), label: `${pad(q.m + 1)}/${q.y}` }); }
  } else {
    for (let i = 4; i >= 0; i--) out.push({ start: vnStart(p.y - i, 0, 1), end: vnStart(p.y - i + 1, 0, 1), label: String(p.y - i) });
  }
  return out;
}

function revenue(db, period) {
  const bs = buckets(period);
  const rows = db.prepare(`SELECT closed_at, total FROM table_sessions WHERE status='paid' AND closed_at>=? AND closed_at<?`).all(bs[0].start, bs[bs.length - 1].end);
  for (const b of bs) { b.revenue = 0; b.bills = 0; }
  for (const r of rows) {
    const b = bs.find((x) => r.closed_at >= x.start && r.closed_at < x.end);
    if (b) { b.revenue += r.total; b.bills += 1; }
  }
  return bs;
}

function sales(db, from, to) {
  const products = db.prepare(`SELECT oi.dish_id, oi.name, SUM(oi.qty) qty, SUM(oi.qty*oi.price) revenue, c.name category
      FROM order_items oi JOIN table_sessions s ON s.id=oi.session_id LEFT JOIN dishes d ON d.id=oi.dish_id LEFT JOIN categories c ON c.id=d.category_id
      WHERE s.status='paid' AND s.closed_at>=? AND s.closed_at<? GROUP BY oi.dish_id, oi.name ORDER BY qty DESC`).all(from, to);
  const bills = db.prepare(`SELECT s.id, s.bill_code, s.table_id, s.opened_at, s.closed_at, s.total, s.discount, s.opened_by_type, u.name opener
      FROM table_sessions s LEFT JOIN users u ON u.id=s.opened_by_user_id
      WHERE s.status='paid' AND s.closed_at>=? AND s.closed_at<? ORDER BY s.closed_at DESC LIMIT 300`).all(from, to);
  const sum = db.prepare(`SELECT COUNT(*) bills, COALESCE(SUM(total),0) revenue, COALESCE(SUM(discount),0) discount,
      SUM(CASE WHEN opened_by_type='guest' THEN 1 ELSE 0 END) guest_bills FROM table_sessions WHERE status='paid' AND closed_at>=? AND closed_at<?`).get(from, to);
  return { products, bills, summary: sum };
}

/* ------------------------------------------------------------------ */
/* Router                                                               */
/* ------------------------------------------------------------------ */
const routes = [];
const on = (method, pattern, fn) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, fn });
};

/* ---------- Auth ---------- */
on('GET', 'me', async ({ user }) => ({ user }));

on('POST', 'auth/login', async ({ body }) => {
  const db = getDb();
  const email = str(body.email, 200).toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);
  if (!u) fail(400, 'Email này chưa được quản lý cấp quyền');
  if (!u.password_hash) return { needSetup: true };
  if (!bcrypt.compareSync(String(body.password || ''), u.password_hash)) fail(400, 'Mật khẩu không đúng');
  await createSession(u.id);
  return { ok: true, role: u.role };
});

// Lần đầu đăng nhập: email đã được cấp quyền nhưng chưa có mật khẩu → tự đặt mật khẩu
on('POST', 'auth/setup', async ({ body }) => {
  const db = getDb();
  const email = str(body.email, 200).toLowerCase();
  const pw = String(body.password || '');
  if (pw.length < 6) fail(400, 'Mật khẩu cần ít nhất 6 ký tự');
  const u = db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);
  if (!u || u.password_hash) fail(400, 'Không thể đặt mật khẩu cho email này');
  const name = str(body.name, 100);
  db.prepare('UPDATE users SET password_hash=?, name=COALESCE(NULLIF(?,\'\'),name) WHERE id=?').run(bcrypt.hashSync(pw, 10), name, u.id);
  await createSession(u.id);
  return { ok: true, role: u.role };
});

on('POST', 'auth/logout', async () => { await destroySession(); return { ok: true }; });

on('POST', 'auth/password', async ({ user, body }) => {
  requireUser(user);
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  if (!bcrypt.compareSync(String(body.old || ''), u.password_hash || '')) fail(400, 'Mật khẩu cũ không đúng');
  if (String(body.password || '').length < 6) fail(400, 'Mật khẩu mới cần ít nhất 6 ký tự');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(String(body.password), 10), user.id);
  return { ok: true };
});

/* ---------- Public ---------- */
on('GET', 'info', async () => {
  const s = getSettings();
  return { name: s.restaurant_name, slogan: s.slogan, address: s.address, phone: s.phone, google_maps_url: s.google_maps_url, google_review_url: s.google_review_url, facebook_url: s.facebook_url };
});

on('GET', 'menu', async ({ user }) => {
  const db = getDb();
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort, id').all();
  const dishes = db.prepare(`SELECT * FROM dishes ${user ? '' : 'WHERE available=1'} ORDER BY sort, id`).all();
  return { categories, dishes };
});

/* ---------- Khách (quét QR) ---------- */
on('POST', 'guest/state', async ({ user, body }) => {
  const db = getDb();
  return db.transaction(() => guestState(db, body, user, !!body.claim))();
});

on('POST', 'guest/order', async ({ user, body }) => {
  const db = getDb();
  return db.transaction(() => {
    const st = guestState(db, body, user, true);
    if (st.status !== 'mine') fail(409, 'Bàn này đang có khách sử dụng');
    addOrder(db, st.session.id, user, body.items, body.note);
    return guestState(db, body, user, false);
  })();
});

on('POST', 'guest/feedback', async ({ user, body }) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM table_sessions WHERE id=?').get(int(body.sessionId));
  if (!s) fail(404, 'Không tìm thấy bill');
  if (!user && s.guest_key !== str(body.deviceKey, 64)) fail(403, 'Bạn không thể đánh giá bill này');
  const items = (Array.isArray(body.items) ? body.items : [])
    .map((i) => ({ topic: str(i.topic, 50), stars: Math.max(0, Math.min(5, int(i.stars))), comment: str(i.comment, 1000) }))
    .filter((i) => i.stars > 0 || i.comment);
  if (!items.length) fail(400, 'Vui lòng đánh giá ít nhất một mục');
  const rated = items.filter((i) => i.stars > 0);
  const allFive = rated.length > 0 && rated.every((i) => i.stars === 5) ? 1 : 0;
  db.prepare('INSERT INTO feedback(session_id,bill_code,table_id,created_at,items,all_five) VALUES(?,?,?,?,?,?)')
    .run(s.id, s.bill_code, s.table_id, now(), JSON.stringify(items), allFive);
  const st = getSettings();
  return { ok: true, allFive: !!allFive, google: st.google_review_url || st.google_maps_url, facebook: st.facebook_url };
});

/* ---------- Nhân viên: bàn & bill ---------- */
on('GET', 'staff/tables', async ({ user }) => {
  requireUser(user);
  const db = getDb();
  sweep(db);
  const resetMin = int(getSettings().auto_reset_minutes, 20);
  const tables = db.prepare('SELECT id,name,seats,current_session_id FROM tables ORDER BY id').all().map((t) => {
    const s = t.current_session_id ? db.prepare(`SELECT * FROM table_sessions WHERE id=? AND status='open'`).get(t.current_session_id) : null;
    if (!s) return { id: t.id, name: t.name, seats: t.seats, session: null };
    const agg = db.prepare('SELECT COALESCE(SUM(qty*price),0) sub, COALESCE(SUM(qty),0) cnt FROM order_items WHERE session_id=?').get(s.id);
    const unseen = db.prepare('SELECT COUNT(*) c FROM orders WHERE session_id=? AND seen=0').get(s.id).c;
    return {
      id: t.id, name: t.name, seats: t.seats,
      session: { ...sessionInfo(db, s), subtotal: agg.sub, count: agg.cnt, unseen, autoResetAt: agg.cnt ? null : s.opened_at + resetMin * 60e3 },
    };
  });
  const notifications = db.prepare(`SELECT o.id, o.created_at, o.note, s.table_id, s.bill_code FROM orders o JOIN table_sessions s ON s.id=o.session_id
      WHERE o.seen=0 AND s.status='open' ORDER BY o.id DESC LIMIT 50`).all()
    .map((o) => ({ ...o, items: db.prepare('SELECT name, qty, note FROM order_items WHERE order_id=?').all(o.id) }));
  return { tables, notifications, now: now() };
});

on('POST', 'staff/orders/:id/seen', async ({ user, params }) => {
  requireUser(user);
  getDb().prepare('UPDATE orders SET seen=1 WHERE id=?').run(int(params.id));
  return { ok: true };
});
on('POST', 'staff/notifications/seen-all', async ({ user }) => {
  requireUser(user);
  getDb().prepare('UPDATE orders SET seen=1 WHERE seen=0').run();
  return { ok: true };
});

function tableDetail(db, tableId) {
  sweep(db);
  const t = getTable(db, tableId);
  const s = currentSession(db, t);
  const resetMin = int(getSettings().auto_reset_minutes, 20);
  if (!s) return { table: { id: t.id, name: t.name, seats: t.seats }, session: null };
  const bill = billOf(db, s.id);
  return { table: { id: t.id, name: t.name, seats: t.seats }, session: sessionInfo(db, s), bill, autoResetAt: bill.items.length ? null : s.opened_at + resetMin * 60e3 };
}
function staffSession(db, tableId) {
  const t = getTable(db, tableId);
  const s = currentSession(db, t);
  if (!s) fail(400, 'Bàn này chưa có khách');
  return { t, s };
}

on('GET', 'staff/tables/:id', async ({ user, params }) => { requireUser(user); return tableDetail(getDb(), params.id); });

on('POST', 'staff/tables/:id/open', async ({ user, params }) => {
  requireUser(user);
  const db = getDb();
  return db.transaction(() => {
    sweep(db);
    const t = getTable(db, params.id);
    if (!currentSession(db, t)) openSession(db, t.id, user, null);
    return tableDetail(db, t.id);
  })();
});

on('POST', 'staff/tables/:id/items', async ({ user, params, body }) => {
  requireUser(user);
  const db = getDb();
  return db.transaction(() => {
    const t = getTable(db, params.id);
    let s = currentSession(db, t);
    if (!s) s = openSession(db, t.id, user, null);
    addOrder(db, s.id, user, body.items, body.note);
    return tableDetail(db, t.id);
  })();
});

on('PATCH', 'staff/items/:id', async ({ user, params, body }) => {
  requireUser(user);
  const db = getDb();
  const it = db.prepare('SELECT oi.*, s.table_id, s.status FROM order_items oi JOIN table_sessions s ON s.id=oi.session_id WHERE oi.id=?').get(int(params.id));
  if (!it || it.status !== 'open') fail(404, 'Không tìm thấy món trong bill đang mở');
  const qty = body.qty !== undefined ? int(body.qty) : it.qty;
  if (qty <= 0) db.prepare('DELETE FROM order_items WHERE id=?').run(it.id);
  else db.prepare('UPDATE order_items SET qty=?, note=? WHERE id=?').run(Math.min(qty, 99), body.note !== undefined ? str(body.note, 200) : it.note, it.id);
  return tableDetail(db, it.table_id);
});

on('DELETE', 'staff/items/:id', async ({ user, params }) => {
  requireUser(user);
  const db = getDb();
  const it = db.prepare('SELECT oi.*, s.table_id, s.status FROM order_items oi JOIN table_sessions s ON s.id=oi.session_id WHERE oi.id=?').get(int(params.id));
  if (!it || it.status !== 'open') fail(404, 'Không tìm thấy món trong bill đang mở');
  db.prepare('DELETE FROM order_items WHERE id=?').run(it.id);
  return tableDetail(db, it.table_id);
});

on('PATCH', 'staff/tables/:id/session', async ({ user, params, body }) => {
  requireUser(user);
  const db = getDb();
  const { t, s } = staffSession(db, params.id);
  if (body.note !== undefined) db.prepare('UPDATE table_sessions SET note=? WHERE id=?').run(str(body.note, 500), s.id);
  if (body.discount !== undefined) db.prepare('UPDATE table_sessions SET discount=? WHERE id=?').run(Math.max(0, int(body.discount)), s.id);
  return tableDetail(db, t.id);
});

on('POST', 'staff/tables/:id/pay', async ({ user, params, body }) => {
  requireUser(user);
  const db = getDb();
  return db.transaction(() => {
    const { t, s } = staffSession(db, params.id);
    const bill = billOf(db, s.id);
    if (!bill.items.length) fail(400, 'Bill chưa có món nào. Nếu khách rời đi, hãy dùng "Huỷ bàn".');
    const discount = Math.min(bill.subtotal, Math.max(0, int(body.discount ?? s.discount)));
    db.prepare(`UPDATE table_sessions SET status='paid', closed_at=?, closed_by_user_id=?, subtotal=?, discount=?, total=? WHERE id=?`)
      .run(now(), user.id, bill.subtotal, discount, bill.subtotal - discount, s.id);
    db.prepare('UPDATE orders SET seen=1 WHERE session_id=?').run(s.id);
    db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=?').run(t.id);
    // Trừ kho theo định lượng món
    for (const it of bill.items) {
      const d = db.prepare('SELECT inventory_id, inventory_qty FROM dishes WHERE id=?').get(it.dish_id);
      if (d?.inventory_id && d.inventory_qty) {
        const change = -d.inventory_qty * it.qty;
        db.prepare('UPDATE inventory SET quantity=quantity+?, updated_at=? WHERE id=?').run(change, now(), d.inventory_id);
        db.prepare('INSERT INTO inventory_log(item_id,change,reason,user_id,created_at) VALUES(?,?,?,?,?)').run(d.inventory_id, change, `Bán: ${it.name} × ${it.qty} (${s.bill_code})`, user.id, now());
      }
    }
    return { ok: true, bill_code: s.bill_code, total: bill.subtotal - discount };
  })();
});

on('POST', 'staff/tables/:id/cancel', async ({ user, params }) => {
  requireUser(user);
  const db = getDb();
  const { t, s } = staffSession(db, params.id);
  db.prepare(`UPDATE table_sessions SET status='cancelled', closed_at=?, closed_by_user_id=? WHERE id=?`).run(now(), user.id, s.id);
  db.prepare('UPDATE orders SET seen=1 WHERE session_id=?').run(s.id);
  db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=?').run(t.id);
  return { ok: true };
});

on('POST', 'staff/tables/:id/move', async ({ user, params, body }) => {
  requireUser(user);
  const db = getDb();
  return db.transaction(() => {
    const { t, s } = staffSession(db, params.id);
    const to = getTable(db, body.toTableId);
    if (currentSession(db, to)) fail(400, `${to.name} đang có khách`);
    db.prepare('UPDATE table_sessions SET table_id=? WHERE id=?').run(to.id, s.id);
    db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=?').run(t.id);
    db.prepare('UPDATE tables SET current_session_id=? WHERE id=?').run(s.id, to.id);
    return { ok: true, toTableId: to.id };
  })();
});

on('GET', 'staff/history', async ({ user, query }) => {
  requireUser(user);
  const db = getDb();
  const p = vnParts(now());
  const from = vnStart(p.y, p.m, p.d);
  const rows = db.prepare(`SELECT s.*, u.name opener, c.name closer FROM table_sessions s LEFT JOIN users u ON u.id=s.opened_by_user_id
      LEFT JOIN users c ON c.id=s.closed_by_user_id WHERE s.status IN ('paid','cancelled','expired') AND s.closed_at>=? ORDER BY s.closed_at DESC`).all(from);
  const id = int(query.get('id'));
  const ds = id ? db.prepare('SELECT * FROM table_sessions WHERE id=?').get(id) : null;
  const detail = ds ? { session: { ...sessionInfo(db, ds), closed_by: userName(db, ds.closed_by_user_id) }, bill: billOf(db, id) } : null;
  return { sessions: rows, detail };
});

/* ---------- Quản lý: thực đơn ---------- */
on('POST', 'admin/categories', async ({ user, body }) => {
  requireAdmin(user);
  const db = getDb();
  const max = db.prepare('SELECT COALESCE(MAX(sort),0) m FROM categories').get().m;
  db.prepare('INSERT INTO categories(name,icon,sort) VALUES(?,?,?)').run(str(body.name, 60) || 'Danh mục mới', str(body.icon, 8) || '🍽️', max + 1);
  return { ok: true };
});
on('PATCH', 'admin/categories/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const c = db.prepare('SELECT * FROM categories WHERE id=?').get(int(params.id));
  if (!c) fail(404, 'Không tìm thấy danh mục');
  db.prepare('UPDATE categories SET name=?, icon=?, sort=? WHERE id=?').run(str(body.name ?? c.name, 60), str(body.icon ?? c.icon, 8), int(body.sort ?? c.sort), c.id);
  return { ok: true };
});
on('DELETE', 'admin/categories/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = getDb();
  if (db.prepare('SELECT COUNT(*) c FROM dishes WHERE category_id=?').get(int(params.id)).c) fail(400, 'Danh mục còn món, hãy chuyển hoặc xoá món trước');
  db.prepare('DELETE FROM categories WHERE id=?').run(int(params.id));
  return { ok: true };
});

function dishFields(body, d = {}) {
  return [
    int(body.category_id ?? d.category_id), str(body.name ?? d.name, 120), Math.max(0, int(body.price ?? d.price)),
    str(body.emoji ?? d.emoji ?? '🍽️', 8), str(body.image ?? d.image ?? '', 300000), str(body.description ?? d.description ?? '', 300),
    str(body.unit ?? d.unit ?? 'phần', 20), body.available === undefined ? (d.available ?? 1) : (body.available ? 1 : 0),
    body.inventory_id === undefined ? d.inventory_id ?? null : (int(body.inventory_id) || null),
    num(body.inventory_qty ?? d.inventory_qty ?? 0),
  ];
}
on('POST', 'admin/dishes', async ({ user, body }) => {
  requireAdmin(user);
  const f = dishFields(body);
  if (!f[1]) fail(400, 'Vui lòng nhập tên món');
  getDb().prepare(`INSERT INTO dishes(category_id,name,price,emoji,image,description,unit,available,inventory_id,inventory_qty,sort)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(...f, 999);
  return { ok: true };
});
on('PATCH', 'admin/dishes/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const d = db.prepare('SELECT * FROM dishes WHERE id=?').get(int(params.id));
  if (!d) fail(404, 'Không tìm thấy món');
  db.prepare(`UPDATE dishes SET category_id=?,name=?,price=?,emoji=?,image=?,description=?,unit=?,available=?,inventory_id=?,inventory_qty=? WHERE id=?`)
    .run(...dishFields(body, d), d.id);
  return { ok: true };
});
on('DELETE', 'admin/dishes/:id', async ({ user, params }) => {
  requireAdmin(user);
  getDb().prepare('DELETE FROM dishes WHERE id=?').run(int(params.id));
  return { ok: true };
});

/* ---------- Quản lý: doanh thu ---------- */
on('GET', 'admin/revenue', async ({ user, query }) => {
  requireAdmin(user);
  const db = getDb();
  const period = ['day', 'week', 'month', 'year'].includes(query.get('period')) ? query.get('period') : 'day';
  const bs = revenue(db, period);
  const from = int(query.get('from')) || bs[bs.length - 1].start;
  const to = int(query.get('to')) || bs[bs.length - 1].end;
  return { period, buckets: bs, range: { from, to }, ...sales(db, from, to) };
});

on('GET', 'admin/bills/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = getDb();
  const s = db.prepare('SELECT * FROM table_sessions WHERE id=?').get(int(params.id));
  if (!s) fail(404, 'Không tìm thấy bill');
  return { session: { ...sessionInfo(db, s), closed_by: userName(db, s.closed_by_user_id), subtotal: s.subtotal }, bill: billOf(db, s.id) };
});

/* ---------- Quản lý: kho ---------- */
on('GET', 'admin/inventory', async ({ user }) => {
  requireAdmin(user);
  const db = getDb();
  return {
    items: db.prepare('SELECT * FROM inventory ORDER BY group_name, name').all(),
    log: db.prepare(`SELECT l.*, i.name item, i.unit, u.name user FROM inventory_log l LEFT JOIN inventory i ON i.id=l.item_id
        LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100`).all(),
  };
});
on('POST', 'admin/inventory', async ({ user, body }) => {
  requireAdmin(user);
  if (!str(body.name)) fail(400, 'Vui lòng nhập tên hàng');
  getDb().prepare('INSERT INTO inventory(name,unit,quantity,min_quantity,group_name,cost,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(str(body.name, 100), str(body.unit, 20) || 'kg', num(body.quantity), num(body.min_quantity), str(body.group_name, 40) || 'Khác', int(body.cost), now());
  return { ok: true };
});
on('PATCH', 'admin/inventory/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const i = db.prepare('SELECT * FROM inventory WHERE id=?').get(int(params.id));
  if (!i) fail(404, 'Không tìm thấy hàng');
  db.prepare('UPDATE inventory SET name=?, unit=?, min_quantity=?, group_name=?, cost=?, updated_at=? WHERE id=?')
    .run(str(body.name ?? i.name, 100), str(body.unit ?? i.unit, 20), num(body.min_quantity ?? i.min_quantity), str(body.group_name ?? i.group_name, 40), int(body.cost ?? i.cost), now(), i.id);
  return { ok: true };
});
on('POST', 'admin/inventory/:id/adjust', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const change = num(body.change);
  if (!change) fail(400, 'Số lượng thay đổi không hợp lệ');
  db.prepare('UPDATE inventory SET quantity=quantity+?, updated_at=? WHERE id=?').run(change, now(), int(params.id));
  db.prepare('INSERT INTO inventory_log(item_id,change,reason,user_id,created_at) VALUES(?,?,?,?,?)')
    .run(int(params.id), change, str(body.reason, 200) || (change > 0 ? 'Nhập kho' : 'Xuất kho'), user.id, now());
  return { ok: true };
});
on('DELETE', 'admin/inventory/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = getDb();
  db.prepare('UPDATE dishes SET inventory_id=NULL WHERE inventory_id=?').run(int(params.id));
  db.prepare('DELETE FROM inventory WHERE id=?').run(int(params.id));
  return { ok: true };
});

/* ---------- Quản lý: nhân viên & ca ---------- */
on('GET', 'admin/users', async ({ user }) => {
  requireAdmin(user);
  return { users: getDb().prepare('SELECT id,email,name,role,avatar,phone,shift_rate,active,created_at, password_hash IS NOT NULL AS has_password FROM users ORDER BY role, id').all() };
});
on('POST', 'admin/users', async ({ user, body }) => {
  requireAdmin(user);
  const db = getDb();
  const email = str(body.email, 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Email không hợp lệ');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) fail(400, 'Email này đã có trong danh sách');
  db.prepare('INSERT INTO users(email,name,role,avatar,phone,shift_rate,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(email, str(body.name, 100) || email.split('@')[0], body.role === 'admin' ? 'admin' : 'staff', str(body.avatar, 300000) || null, str(body.phone, 20), int(body.shift_rate) || null, now());
  return { ok: true };
});
on('PATCH', 'admin/users/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(int(params.id));
  if (!u) fail(404, 'Không tìm thấy nhân viên');
  const role = body.role ? (body.role === 'admin' ? 'admin' : 'staff') : u.role;
  const active = body.active === undefined ? u.active : (body.active ? 1 : 0);
  if (u.id === user.id && (role !== 'admin' || !active)) fail(400, 'Bạn không thể tự gỡ quyền quản lý của chính mình');
  db.prepare('UPDATE users SET name=?, role=?, avatar=?, phone=?, shift_rate=?, active=? WHERE id=?').run(
    str(body.name ?? u.name, 100), role, body.avatar === undefined ? u.avatar : (str(body.avatar, 300000) || null), str(body.phone ?? u.phone, 20),
    body.shift_rate === undefined ? u.shift_rate : (int(body.shift_rate) || null), active, u.id);
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  return { ok: true };
});
on('POST', 'admin/users/:id/reset-password', async ({ user, params }) => {
  requireAdmin(user);
  const db = getDb();
  db.prepare('UPDATE users SET password_hash=NULL WHERE id=?').run(int(params.id));
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(int(params.id));
  return { ok: true };
});
on('DELETE', 'admin/users/:id', async ({ user, params }) => {
  requireAdmin(user);
  if (int(params.id) === user.id) fail(400, 'Không thể xoá chính mình');
  const db = getDb();
  db.prepare('UPDATE users SET active=0 WHERE id=?').run(int(params.id));
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(int(params.id));
  return { ok: true };
});

on('GET', 'admin/shift-types', async ({ user }) => { requireAdmin(user); return { shiftTypes: getDb().prepare('SELECT * FROM shift_types ORDER BY start_time').all() }; });
on('POST', 'admin/shift-types', async ({ user, body }) => {
  requireAdmin(user);
  getDb().prepare('INSERT INTO shift_types(name,start_time,end_time,pay) VALUES(?,?,?,?)').run(str(body.name, 50) || 'Ca mới', str(body.start_time, 5) || '09:00', str(body.end_time, 5) || '14:00', int(body.pay));
  return { ok: true };
});
on('PATCH', 'admin/shift-types/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const s = db.prepare('SELECT * FROM shift_types WHERE id=?').get(int(params.id));
  if (!s) fail(404, 'Không tìm thấy ca');
  db.prepare('UPDATE shift_types SET name=?, start_time=?, end_time=?, pay=? WHERE id=?').run(str(body.name ?? s.name, 50), str(body.start_time ?? s.start_time, 5), str(body.end_time ?? s.end_time, 5), int(body.pay ?? s.pay), s.id);
  return { ok: true };
});
on('DELETE', 'admin/shift-types/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = getDb();
  if (db.prepare('SELECT COUNT(*) c FROM work_shifts WHERE shift_type_id=?').get(int(params.id)).c) fail(400, 'Ca này đã được xếp lịch, không thể xoá');
  db.prepare('DELETE FROM shift_types WHERE id=?').run(int(params.id));
  return { ok: true };
});

on('GET', 'admin/shifts', async ({ user, query }) => {
  requireAdmin(user);
  const db = getDb();
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : (() => { const p = vnParts(now()); return `${p.y}-${pad(p.m + 1)}`; })();
  const shifts = db.prepare(`SELECT w.*, t.name shift_name, t.start_time, t.end_time FROM work_shifts w LEFT JOIN shift_types t ON t.id=w.shift_type_id
      WHERE w.date LIKE ? ORDER BY w.date, t.start_time`).all(month + '%');
  const users = db.prepare('SELECT id,name,email,role,avatar,phone,shift_rate FROM users WHERE active=1 ORDER BY role DESC, id').all();
  const payroll = users.map((u) => {
    const mine = shifts.filter((s) => s.user_id === u.id);
    const done = mine.filter((s) => s.status === 'done');
    return { user_id: u.id, scheduled: mine.filter((s) => s.status === 'scheduled').length, done: done.length, absent: mine.filter((s) => s.status === 'absent').length, pay: done.reduce((t, s) => t + (s.pay || 0), 0) };
  });
  return { month, shifts, users, payroll, shiftTypes: db.prepare('SELECT * FROM shift_types ORDER BY start_time').all() };
});
on('POST', 'admin/shifts', async ({ user, body }) => {
  requireAdmin(user);
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(int(body.user_id));
  const t = db.prepare('SELECT * FROM shift_types WHERE id=?').get(int(body.shift_type_id));
  if (!u || !t || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) fail(400, 'Thiếu thông tin ca làm');
  if (db.prepare('SELECT 1 FROM work_shifts WHERE user_id=? AND date=? AND shift_type_id=?').get(u.id, body.date, t.id)) fail(400, 'Nhân viên đã có ca này trong ngày');
  db.prepare('INSERT INTO work_shifts(user_id,date,shift_type_id,status,pay) VALUES(?,?,?,?,?)').run(u.id, body.date, t.id, 'scheduled', computePay(t, u.shift_rate));
  return { ok: true };
});
on('PATCH', 'admin/shifts/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const status = ['scheduled', 'done', 'absent'].includes(body.status) ? body.status : 'scheduled';
  db.prepare('UPDATE work_shifts SET status=? WHERE id=?').run(status, int(params.id));
  return { ok: true };
});
on('DELETE', 'admin/shifts/:id', async ({ user, params }) => { requireAdmin(user); getDb().prepare('DELETE FROM work_shifts WHERE id=?').run(int(params.id)); return { ok: true }; });

/* ---------- Quản lý: phản ánh ---------- */
on('GET', 'admin/feedback', async ({ user }) => {
  requireAdmin(user);
  const rows = getDb().prepare('SELECT * FROM feedback ORDER BY id DESC LIMIT 300').all().map((f) => ({ ...f, items: JSON.parse(f.items || '[]') }));
  return { feedback: rows, unread: rows.filter((r) => !r.is_read).length };
});
on('POST', 'admin/feedback/read-all', async ({ user }) => { requireAdmin(user); getDb().prepare('UPDATE feedback SET is_read=1').run(); return { ok: true }; });

/* ---------- Quản lý: cài đặt & QR ---------- */
on('GET', 'admin/settings', async ({ user }) => { requireAdmin(user); return { settings: getSettings(), demoBills: getDb().prepare('SELECT COUNT(*) c FROM table_sessions WHERE demo=1').get().c }; });
on('PUT', 'admin/settings', async ({ user, body }) => {
  requireAdmin(user);
  const db = getDb();
  const up = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (body[k] !== undefined) up.run(k, str(body[k], 500));
  return { ok: true, settings: getSettings() };
});
on('POST', 'admin/clear-demo', async ({ user }) => {
  requireAdmin(user);
  const db = getDb();
  db.transaction(() => {
    db.prepare('DELETE FROM order_items WHERE session_id IN (SELECT id FROM table_sessions WHERE demo=1)').run();
    db.prepare('DELETE FROM orders WHERE session_id IN (SELECT id FROM table_sessions WHERE demo=1)').run();
    db.prepare('DELETE FROM table_sessions WHERE demo=1').run();
  })();
  return { ok: true };
});
on('GET', 'admin/tables', async ({ user }) => { requireAdmin(user); return { tables: getDb().prepare('SELECT id,name,token,seats FROM tables ORDER BY id').all() }; });
on('POST', 'admin/tables', async ({ user }) => {
  requireAdmin(user);
  const db = getDb();
  const id = db.prepare('SELECT COALESCE(MAX(id),0)+1 n FROM tables').get().n;
  db.prepare('INSERT INTO tables(id,name,token,seats) VALUES(?,?,?,4)').run(id, `Bàn ${id}`, crypto.randomBytes(6).toString('hex'));
  return { ok: true };
});
on('PATCH', 'admin/tables/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = getDb();
  const t = getTable(db, params.id);
  db.prepare('UPDATE tables SET name=?, seats=? WHERE id=?').run(str(body.name ?? t.name, 40), int(body.seats ?? t.seats, 4), t.id);
  if (body.regenerate) db.prepare('UPDATE tables SET token=? WHERE id=?').run(crypto.randomBytes(6).toString('hex'), t.id);
  return { ok: true };
});

/* ------------------------------------------------------------------ */
export async function handle(method, req, segments) {
  const path = (segments || []).join('/');
  const route = routes.find((r) => r.method === method && r.re.test(path));
  if (!route) return Response.json({ error: 'Không tìm thấy' }, { status: 404 });
  const m = path.match(route.re);
  const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  try {
    let body = {};
    if (method !== 'GET' && method !== 'DELETE') body = await req.json().catch(() => ({}));
    const user = await currentUser();
    const query = new URL(req.url).searchParams;
    const data = await route.fn({ user, body, params, query, req });
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
    console.error(e);
    return Response.json({ error: 'Lỗi máy chủ, vui lòng thử lại' }, { status: 500 });
  }
}

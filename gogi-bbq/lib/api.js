import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { getDb, withTx, getSettings, clearSettingsCache, billCode, computePay, DEFAULT_SETTINGS } from './db';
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
async function sweep(db) {
  // Mỗi máy chủ chỉ dọn bàn quá hạn tối đa 30 giây một lần
  if (Date.now() - (globalThis.__gogiSweep || 0) < 30e3) return;
  globalThis.__gogiSweep = Date.now();
  const mins = int((await getSettings(db)).auto_reset_minutes, 20);
  const cutoff = now() - mins * 60e3;
  const idle = await db.prepare(`SELECT s.id, s.table_id FROM table_sessions s WHERE s.status='open' AND s.opened_at < ?
     AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.session_id = s.id)`).all(cutoff);
  for (const s of idle) {
    await db.prepare(`UPDATE table_sessions SET status='expired', closed_at=? WHERE id=?`).run(now(), s.id);
    await db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=? AND current_session_id=?').run(s.table_id, s.id);
  }
}

async function userName(db, id) {
  if (!id) return null;
  return (await db.prepare('SELECT name FROM users WHERE id=?').get(id))?.name || null;
}

async function sessionInfo(db, s) {
  if (!s) return null;
  return {
    id: s.id, bill_code: s.bill_code, status: s.status, opened_at: s.opened_at, closed_at: s.closed_at,
    opened_by_type: s.opened_by_type, opened_by_name: s.opened_by_type === 'staff' ? await userName(db, s.opened_by_user_id) : 'Khách tự order',
    note: s.note || '', discount: s.discount || 0, total: s.total || 0, table_id: s.table_id,
  };
}

async function billOf(db, sessionId) {
  const items = await db.prepare(`SELECT oi.id, oi.dish_id, oi.name, oi.price, oi.qty, oi.note, oi.order_id, o.created_at, o.by_type, o.by_user_id
      FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.session_id=? ORDER BY oi.id`).all(sessionId);
  const rawOrders = await db.prepare('SELECT id, created_at, by_type, by_user_id, note, seen, device_key, accepted_by FROM orders WHERE session_id=? ORDER BY id').all(sessionId);
  // Đánh số thiết bị: máy mở bàn = máy 1, các máy xác nhận vào sau = máy 2, 3…
  const sess = await db.prepare('SELECT guest_key FROM table_sessions WHERE id=?').get(sessionId);
  const joined = await db.prepare('SELECT device_key FROM session_devices WHERE session_id=? ORDER BY joined_at').all(sessionId);
  const devices = [sess?.guest_key, ...joined.map((d) => d.device_key)].filter(Boolean);
  const guestLabel = (key) => {
    if (devices.length < 2) return 'Khách';
    const i = devices.indexOf(key);
    return i >= 0 ? `Khách (máy ${i + 1})` : 'Khách';
  };
  const orders = [];
  for (const o of rawOrders) {
    const { device_key, accepted_by, ...rest } = o;
    const accepted_name = accepted_by && o.by_type !== 'staff' ? await userName(db, accepted_by) : null;
    orders.push({ ...rest, accepted_name, by_name: o.by_type === 'staff' ? await userName(db, o.by_user_id) : guestLabel(device_key), items: items.filter((i) => i.order_id === o.id) });
  }
  const subtotal = items.reduce((t, i) => t + i.price * i.qty, 0);
  return { items, orders, subtotal, count: items.reduce((t, i) => t + i.qty, 0), devices: devices.length };
}

async function openSession(db, tableId, user, deviceKey) {
  const info = await db.prepare(`INSERT INTO table_sessions(table_id,status,opened_at,opened_by_type,opened_by_user_id,guest_key)
     VALUES(?,?,?,?,?,?)`).run(tableId, 'open', now(), user ? 'staff' : 'guest', user?.id || null, user ? null : deviceKey);
  const id = info.lastInsertRowid;
  await db.prepare('UPDATE table_sessions SET bill_code=? WHERE id=?').run(billCode(id), id);
  await db.prepare('UPDATE tables SET current_session_id=? WHERE id=?').run(id, tableId);
  return await db.prepare('SELECT * FROM table_sessions WHERE id=?').get(id);
}

async function getTable(db, id) {
  const t = await db.prepare('SELECT * FROM tables WHERE id=?').get(int(id));
  if (!t) fail(404, 'Không tìm thấy bàn');
  return t;
}

async function currentSession(db, table) {
  if (!table.current_session_id) return null;
  const s = await db.prepare('SELECT * FROM table_sessions WHERE id=?').get(table.current_session_id);
  return s && s.status === 'open' ? s : null;
}

// Trạng thái bàn khi khách/nhân viên quét QR
// Thiết bị này có thuộc lượt khách của bàn không (máy mở bàn hoặc máy đã xác nhận vào bàn)
async function isMember(db, s, deviceKey) {
  if (!deviceKey) return false;
  if (s.guest_key === deviceKey) return true;
  return !!(await db.prepare('SELECT 1 FROM session_devices WHERE session_id=? AND device_key=?').get(s.id, deviceKey));
}

/* Khách gọi nhân viên / nhắc mang món */
const CALL_KINDS = { call: { label: 'Gọi nhân viên', cooldown: 60e3 }, remind: { label: 'Nhắc mang món', cooldown: 120e3 } };
async function recentCalls(db, sessionId) {
  return await db.prepare(`SELECT c.id, c.kind, c.created_at, c.handled_at, u.name AS handled_name FROM guest_calls c
      LEFT JOIN users u ON u.id=c.handled_by WHERE c.session_id=? AND c.created_at > ? ORDER BY c.id DESC LIMIT 4`).all(sessionId, now() - 15 * 60e3);
}

async function guestState(db, body, user, allowClaim) {
  await sweep(db);
  const table = await getTable(db, body.tableId);
  if (!user && body.token !== table.token) fail(403, 'Mã QR không hợp lệ hoặc đã được đổi. Vui lòng quét lại mã trên bàn.');
  const deviceKey = str(body.deviceKey, 64);
  let s = await currentSession(db, table);
  const resetMin = int((await getSettings(db)).auto_reset_minutes, 20);
  const base = { table: { id: table.id, name: table.name }, viewer: user ? { name: user.name, role: user.role } : null, resetMinutes: resetMin };

  if (s) {
    if (!user && !(await isMember(db, s, deviceKey))) {
      if (body.join && deviceKey) {
        // Khách đi cùng đã xác nhận là khách của bàn → cho cùng gọi món
        await db.prepare('INSERT INTO session_devices(session_id,device_key,joined_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').run(s.id, deviceKey, now());
      } else {
        // Hiện bill hiện tại để khách xác nhận trước khi gọi tiếp
        return { ...base, status: 'join', session: await sessionInfo(db, s), bill: await billOf(db, s.id) };
      }
    }
  } else {
    // Bàn trống: kiểm tra lượt cũ của thiết bị này (đã thanh toán / bị huỷ)
    const last = int(body.lastSessionId);
    if (last && !allowClaim) {
      const old = await db.prepare('SELECT * FROM table_sessions WHERE id=? AND table_id=?').get(last, table.id);
      if (old && old.status !== 'open' && (user || (await isMember(db, old, deviceKey)))) {
        return { ...base, status: 'ended', session: await sessionInfo(db, old), bill: await billOf(db, old.id) };
      }
    }
    if (!allowClaim) return { ...base, status: 'free' };
    s = await openSession(db, table.id, user, deviceKey);
  }
  const bill = await billOf(db, s.id);
  return {
    ...base, status: 'mine', session: await sessionInfo(db, s), bill, calls: await recentCalls(db, s.id),
    autoResetAt: bill.items.length ? null : s.opened_at + resetMin * 60e3,
  };
}

async function addOrder(db, sessionId, user, items, note, deviceKey = null) {
  const clean = [];
  for (const it of Array.isArray(items) ? items : []) {
    const d = await db.prepare('SELECT * FROM dishes WHERE id=?').get(int(it.dishId));
    const qty = Math.min(99, int(it.qty));
    if (!d || qty <= 0) continue;
    if (!d.available) fail(400, `Món "${d.name}" tạm hết, vui lòng chọn món khác`);
    clean.push({ d, qty, note: str(it.note, 200) });
  }
  if (!clean.length && !str(note)) fail(400, 'Chưa chọn món nào');
  const oid = (await db.prepare('INSERT INTO orders(session_id,created_at,by_type,by_user_id,note,seen,device_key) VALUES(?,?,?,?,?,?,?)')
    .run(sessionId, now(), user ? 'staff' : 'guest', user?.id || null, str(note, 300), user ? 1 : 0, user ? null : deviceKey)).lastInsertRowid;
  const ins = await db.prepare('INSERT INTO order_items(order_id,session_id,dish_id,name,price,qty,note) VALUES(?,?,?,?,?,?,?)');
  for (const c of clean) await ins.run(oid, sessionId, c.d.id, c.d.name, c.d.price, c.qty, c.note);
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

async function revenue(db, period) {
  const bs = buckets(period);
  const rows = await db.prepare(`SELECT closed_at, total FROM table_sessions WHERE status='paid' AND closed_at>=? AND closed_at<?`).all(bs[0].start, bs[bs.length - 1].end);
  for (const b of bs) { b.revenue = 0; b.bills = 0; }
  for (const r of rows) {
    const b = bs.find((x) => r.closed_at >= x.start && r.closed_at < x.end);
    if (b) { b.revenue += r.total; b.bills += 1; }
  }
  return bs;
}

async function sales(db, from, to) {
  const products = await db.prepare(`SELECT oi.dish_id, oi.name, SUM(oi.qty) qty, SUM(oi.qty*oi.price) revenue, c.name category
      FROM order_items oi JOIN table_sessions s ON s.id=oi.session_id LEFT JOIN dishes d ON d.id=oi.dish_id LEFT JOIN categories c ON c.id=d.category_id
      WHERE s.status='paid' AND s.closed_at>=? AND s.closed_at<? GROUP BY oi.dish_id, oi.name, c.name ORDER BY qty DESC`).all(from, to);
  const bills = await db.prepare(`SELECT s.id, s.bill_code, s.table_id, s.opened_at, s.closed_at, s.total, s.discount, s.opened_by_type, u.name opener
      FROM table_sessions s LEFT JOIN users u ON u.id=s.opened_by_user_id
      WHERE s.status='paid' AND s.closed_at>=? AND s.closed_at<? ORDER BY s.closed_at DESC LIMIT 300`).all(from, to);
  const sum = await db.prepare(`SELECT COUNT(*) bills, COALESCE(SUM(total),0) revenue, COALESCE(SUM(discount),0) discount,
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
  const db = await getDb();
  const email = str(body.email, 200).toLowerCase();
  const u = await db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);
  if (!u) fail(400, 'Tên đăng nhập / email này chưa được quản lý cấp quyền');
  if (!u.password_hash) return { needSetup: true };
  if (!bcrypt.compareSync(String(body.password || ''), u.password_hash)) fail(400, 'Mật khẩu không đúng');
  await createSession(u.id);
  return { ok: true, role: u.role };
});

// Lần đầu đăng nhập: email đã được cấp quyền nhưng chưa có mật khẩu → tự đặt mật khẩu
on('POST', 'auth/setup', async ({ body }) => {
  const db = await getDb();
  const email = str(body.email, 200).toLowerCase();
  const pw = String(body.password || '');
  if (pw.length < 6) fail(400, 'Mật khẩu cần ít nhất 6 ký tự');
  const u = await db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(email);
  if (!u || u.password_hash) fail(400, 'Không thể đặt mật khẩu cho email này');
  const name = str(body.name, 100);
  await db.prepare('UPDATE users SET password_hash=?, name=COALESCE(NULLIF(?,\'\'),name) WHERE id=?').run(bcrypt.hashSync(pw, 10), name, u.id);
  await createSession(u.id);
  return { ok: true, role: u.role };
});

on('POST', 'auth/logout', async () => { await destroySession(); return { ok: true }; });

on('POST', 'auth/password', async ({ user, body }) => {
  requireUser(user);
  const db = await getDb();
  const u = await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  if (!bcrypt.compareSync(String(body.old || ''), u.password_hash || '')) fail(400, 'Mật khẩu cũ không đúng');
  if (String(body.password || '').length < 6) fail(400, 'Mật khẩu mới cần ít nhất 6 ký tự');
  await db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(String(body.password), 10), user.id);
  return { ok: true };
});

/* ---------- Public ---------- */
on('GET', 'info', async () => {
  const s = await getSettings();
  return { name: s.restaurant_name, slogan: s.slogan, address: s.address, phone: s.phone, google_maps_url: s.google_maps_url, google_review_url: s.google_review_url, facebook_url: s.facebook_url };
});

on('GET', 'menu', async ({ user }) => {
  const db = await getDb();
  const categories = await db.prepare('SELECT * FROM categories ORDER BY sort, id').all();
  const dishes = await db.prepare(`SELECT * FROM dishes ${user ? '' : 'WHERE available=1'} ORDER BY sort, id`).all();
  return { categories, dishes };
});

/* ---------- Khách (quét QR) ---------- */
on('POST', 'guest/state', async ({ user, body }) => {
  const db = await getDb();
  return withTx((db) => guestState(db, body, user, !!body.claim));
});

on('POST', 'guest/order', async ({ user, body }) => {
  const db = await getDb();
  return withTx(async (db) => {
    const st = await guestState(db, body, user, true);
    if (st.status !== 'mine') fail(409, 'Bàn này đang có khách sử dụng');
    await addOrder(db, st.session.id, user, body.items, body.note, str(body.deviceKey, 64));
    return await guestState(db, body, user, false);
  });
});

on('POST', 'guest/call', async ({ user, body }) => {
  const kind = CALL_KINDS[body.kind] ? body.kind : 'call';
  return await withTx(async (db) => {
    const st = await guestState(db, body, user, false);
    if (st.status !== 'mine') fail(409, 'Bạn cần là khách của bàn này mới gọi được nhân viên');
    const sid = st.session.id;
    if (kind === 'remind' && !st.bill.items.length) fail(400, 'Bàn chưa gọi món nào để nhắc');
    const last = await db.prepare('SELECT created_at, handled_by FROM guest_calls WHERE session_id=? AND kind=? ORDER BY id DESC LIMIT 1').get(sid, kind);
    if (last && !last.handled_by) return { ok: true, already: true, calls: st.calls }; // đang chờ nhân viên, không gửi trùng
    if (last && now() - last.created_at < CALL_KINDS[kind].cooldown) {
      fail(429, `Bạn vừa ${CALL_KINDS[kind].label.toLowerCase()}, vui lòng chờ ${Math.ceil((CALL_KINDS[kind].cooldown - (now() - last.created_at)) / 1000)} giây nữa nhé`);
    }
    await db.prepare('INSERT INTO guest_calls(session_id,table_id,kind,created_at,device_key) VALUES(?,?,?,?,?)').run(sid, st.table.id, kind, now(), str(body.deviceKey, 64));
    return { ok: true, calls: await recentCalls(db, sid) };
  });
});
on('POST', 'staff/calls/:id/accept', async ({ user, params }) => {
  requireUser(user);
  return await withTx(async (db) => {
    const c = await db.prepare('SELECT * FROM guest_calls WHERE id=?').get(int(params.id));
    if (!c) fail(404, 'Không tìm thấy yêu cầu');
    if (c.handled_by && c.handled_by !== user.id) return { ok: false, takenBy: await userName(db, c.handled_by) };
    if (!c.handled_by) await db.prepare('UPDATE guest_calls SET handled_by=?, handled_at=? WHERE id=?').run(user.id, now(), c.id);
    return { ok: true };
  });
});

on('POST', 'guest/feedback', async ({ user, body }) => {
  const db = await getDb();
  const s = await db.prepare('SELECT * FROM table_sessions WHERE id=?').get(int(body.sessionId));
  if (!s) fail(404, 'Không tìm thấy bill');
  if (!user && !(await isMember(db, s, str(body.deviceKey, 64)))) fail(403, 'Bạn không thể đánh giá bill này');
  const items = (Array.isArray(body.items) ? body.items : [])
    .map((i) => ({ topic: str(i.topic, 50), stars: Math.max(0, Math.min(5, int(i.stars))), comment: str(i.comment, 1000) }))
    .filter((i) => i.stars > 0 || i.comment);
  if (!items.length) fail(400, 'Vui lòng đánh giá ít nhất một mục');
  const rated = items.filter((i) => i.stars > 0);
  const allFive = rated.length > 0 && rated.every((i) => i.stars === 5) ? 1 : 0;
  await db.prepare('INSERT INTO feedback(session_id,bill_code,table_id,created_at,items,all_five) VALUES(?,?,?,?,?,?)')
    .run(s.id, s.bill_code, s.table_id, now(), JSON.stringify(items), allFive);
  const st = await getSettings(db);
  return { ok: true, allFive: !!allFive, google: st.google_review_url || st.google_maps_url, facebook: st.facebook_url };
});

/* ---------- Nhân viên: bàn & bill ---------- */
on('GET', 'staff/tables', async ({ user }) => {
  requireUser(user);
  const db = await getDb();
  await sweep(db);
  const resetMin = int((await getSettings(db)).auto_reset_minutes, 20);
  const rows = await db.prepare(`SELECT s.*, t.id AS tid, t.name AS tname, t.seats AS tseats, s.id AS sid,
      (SELECT COALESCE(SUM(qty*price),0) FROM order_items WHERE session_id=s.id) AS sub,
      (SELECT COALESCE(SUM(qty),0) FROM order_items WHERE session_id=s.id) AS cnt,
      (SELECT COUNT(*) FROM orders WHERE session_id=s.id AND seen=0) AS unseen,
      (SELECT COUNT(*) FROM session_devices WHERE session_id=s.id) + (CASE WHEN s.guest_key IS NULL THEN 0 ELSE 1 END) AS devices,
      u.name AS opener
    FROM tables t LEFT JOIN table_sessions s ON s.id=t.current_session_id AND s.status='open'
    LEFT JOIN users u ON u.id=s.opened_by_user_id ORDER BY t.id`).all();
  const tables = rows.map((r) => ({
    id: r.tid, name: r.tname, seats: r.tseats,
    session: r.sid ? {
      id: r.sid, bill_code: r.bill_code, status: r.status, opened_at: r.opened_at, opened_by_type: r.opened_by_type,
      opened_by_name: r.opened_by_type === 'staff' ? r.opener : 'Khách tự order', note: r.note || '', discount: r.discount || 0, table_id: r.tid,
      subtotal: r.sub, count: r.cnt, unseen: r.unseen, devices: r.devices, autoResetAt: r.cnt ? null : r.opened_at + resetMin * 60e3,
    } : null,
  }));
  const notifs = await db.prepare(`SELECT o.id, o.created_at, o.note, s.table_id, s.bill_code FROM orders o JOIN table_sessions s ON s.id=o.session_id
      WHERE o.seen=0 AND s.status='open' ORDER BY o.id DESC LIMIT 50`).all();
  const nItems = notifs.length ? await db.prepare(`SELECT order_id, name, qty, note FROM order_items WHERE order_id IN (${notifs.map(() => '?').join(',')})`).all(...notifs.map((n) => n.id)) : [];
  const notifications = notifs.map((o) => ({ ...o, items: nItems.filter((i) => i.order_id === o.id) }));
  // Các lượt order vừa được nhân viên nhận trong 20 giây qua (để báo cho mọi máy)
  const accepted = await db.prepare(`SELECT o.id, o.accepted_at, s.table_id, u.name AS by_name FROM orders o
      JOIN table_sessions s ON s.id=o.session_id LEFT JOIN users u ON u.id=o.accepted_by
      WHERE o.accepted_at > ? ORDER BY o.accepted_at`).all(now() - 20e3);
  // Khách gọi nhân viên / nhắc mang món đang chờ, và các yêu cầu vừa có người nhận
  const calls = await db.prepare(`SELECT c.id, c.kind, c.created_at, c.table_id,
      (SELECT MAX(created_at) FROM orders WHERE session_id=c.session_id) AS last_order_at
      FROM guest_calls c JOIN table_sessions s ON s.id=c.session_id
      WHERE c.handled_by IS NULL AND s.status='open' ORDER BY c.id`).all();
  const handledCalls = await db.prepare(`SELECT c.id, c.kind, c.handled_at, c.table_id, u.name AS by_name FROM guest_calls c
      LEFT JOIN users u ON u.id=c.handled_by WHERE c.handled_at > ? ORDER BY c.handled_at`).all(now() - 20e3);
  return { tables, notifications, accepted, calls, handledCalls, now: now() };
});

// Nhân viên bấm "Nhận phục vụ": thông báo giữa màn hình tắt ở mọi máy, mọi máy thấy ai đã nhận
on('POST', 'staff/orders/:id/accept', async ({ user, params }) => {
  requireUser(user);
  return await withTx(async (db) => {
    const o = await db.prepare('SELECT o.id, o.seen, o.accepted_by, s.table_id FROM orders o JOIN table_sessions s ON s.id=o.session_id WHERE o.id=?').get(int(params.id));
    if (!o) fail(404, 'Không tìm thấy order');
    if (o.accepted_by && o.accepted_by !== user.id) return { ok: false, takenBy: await userName(db, o.accepted_by) };
    if (!o.seen) await db.prepare('UPDATE orders SET seen=1, accepted_by=?, accepted_at=? WHERE id=?').run(user.id, now(), o.id);
    return { ok: true };
  });
});
on('POST', 'staff/orders/:id/seen', async ({ user, params }) => {
  requireUser(user);
  await (await getDb()).prepare('UPDATE orders SET seen=1, accepted_by=?, accepted_at=? WHERE id=? AND seen=0').run(user.id, now(), int(params.id));
  return { ok: true };
});
on('POST', 'staff/notifications/seen-all', async ({ user }) => {
  requireUser(user);
  await (await getDb()).prepare('UPDATE orders SET seen=1, accepted_by=?, accepted_at=? WHERE seen=0').run(user.id, now());
  return { ok: true };
});

async function tableDetail(db, tableId) {
  await sweep(db);
  const t = await getTable(db, tableId);
  const s = await currentSession(db, t);
  const st = await getSettings(db);
  const resetMin = int(st.auto_reset_minutes, 20);
  // Kèm mã QR của bàn để nhân viên mở cho khách quét ngay trên trang bàn
  const table = { id: t.id, name: t.name, seats: t.seats, token: t.token, qrBase: st.public_base_url || '' };
  if (!s) return { table, session: null };
  const bill = await billOf(db, s.id);
  return { table, session: await sessionInfo(db, s), bill, autoResetAt: bill.items.length ? null : s.opened_at + resetMin * 60e3 };
}
async function staffSession(db, tableId) {
  const t = await getTable(db, tableId);
  const s = await currentSession(db, t);
  if (!s) fail(400, 'Bàn này chưa có khách');
  return { t, s };
}

on('GET', 'staff/tables/:id', async ({ user, params }) => { requireUser(user); return await tableDetail(await getDb(), params.id); });

on('POST', 'staff/tables/:id/open', async ({ user, params }) => {
  requireUser(user);
  const db = await getDb();
  return withTx(async (db) => {
    await sweep(db);
    const t = await getTable(db, params.id);
    if (!await currentSession(db, t)) await openSession(db, t.id, user, null);
    return await tableDetail(db, t.id);
  });
});

on('POST', 'staff/tables/:id/items', async ({ user, params, body }) => {
  requireUser(user);
  const db = await getDb();
  return withTx(async (db) => {
    const t = await getTable(db, params.id);
    let s = await currentSession(db, t);
    if (!s) s = await openSession(db, t.id, user, null);
    await addOrder(db, s.id, user, body.items, body.note);
    return await tableDetail(db, t.id);
  });
});

on('PATCH', 'staff/items/:id', async ({ user, params, body }) => {
  requireUser(user);
  const db = await getDb();
  const it = await db.prepare('SELECT oi.*, s.table_id, s.status FROM order_items oi JOIN table_sessions s ON s.id=oi.session_id WHERE oi.id=?').get(int(params.id));
  if (!it || it.status !== 'open') fail(404, 'Không tìm thấy món trong bill đang mở');
  const qty = body.qty !== undefined ? int(body.qty) : it.qty;
  if (qty <= 0) await db.prepare('DELETE FROM order_items WHERE id=?').run(it.id);
  else await db.prepare('UPDATE order_items SET qty=?, note=? WHERE id=?').run(Math.min(qty, 99), body.note !== undefined ? str(body.note, 200) : it.note, it.id);
  return await tableDetail(db, it.table_id);
});

on('DELETE', 'staff/items/:id', async ({ user, params }) => {
  requireUser(user);
  const db = await getDb();
  const it = await db.prepare('SELECT oi.*, s.table_id, s.status FROM order_items oi JOIN table_sessions s ON s.id=oi.session_id WHERE oi.id=?').get(int(params.id));
  if (!it || it.status !== 'open') fail(404, 'Không tìm thấy món trong bill đang mở');
  await db.prepare('DELETE FROM order_items WHERE id=?').run(it.id);
  return await tableDetail(db, it.table_id);
});

on('PATCH', 'staff/tables/:id/session', async ({ user, params, body }) => {
  requireUser(user);
  const db = await getDb();
  const { t, s } = await staffSession(db, params.id);
  if (body.note !== undefined) await db.prepare('UPDATE table_sessions SET note=? WHERE id=?').run(str(body.note, 500), s.id);
  if (body.discount !== undefined) await db.prepare('UPDATE table_sessions SET discount=? WHERE id=?').run(Math.max(0, int(body.discount)), s.id);
  return await tableDetail(db, t.id);
});

on('POST', 'staff/tables/:id/pay', async ({ user, params, body }) => {
  requireUser(user);
  const db = await getDb();
  return withTx(async (db) => {
    const { t, s } = await staffSession(db, params.id);
    const bill = await billOf(db, s.id);
    if (!bill.items.length) fail(400, 'Bill chưa có món nào. Nếu khách rời đi, hãy dùng "Huỷ bàn".');
    const discount = Math.min(bill.subtotal, Math.max(0, int(body.discount ?? s.discount)));
    await db.prepare(`UPDATE table_sessions SET status='paid', closed_at=?, closed_by_user_id=?, subtotal=?, discount=?, total=? WHERE id=?`)
      .run(now(), user.id, bill.subtotal, discount, bill.subtotal - discount, s.id);
    await db.prepare('UPDATE orders SET seen=1 WHERE session_id=?').run(s.id);
    await db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=?').run(t.id);
    // Trừ kho theo định lượng món
    for (const it of bill.items) {
      const d = await db.prepare('SELECT inventory_id, inventory_qty FROM dishes WHERE id=?').get(it.dish_id);
      if (d?.inventory_id && d.inventory_qty) {
        const change = -d.inventory_qty * it.qty;
        await db.prepare('UPDATE inventory SET quantity=quantity+?, updated_at=? WHERE id=?').run(change, now(), d.inventory_id);
        await db.prepare('INSERT INTO inventory_log(item_id,change,reason,user_id,created_at) VALUES(?,?,?,?,?)').run(d.inventory_id, change, `Bán: ${it.name} × ${it.qty} (${s.bill_code})`, user.id, now());
      }
    }
    return { ok: true, bill_code: s.bill_code, total: bill.subtotal - discount };
  });
});

on('POST', 'staff/tables/:id/cancel', async ({ user, params }) => {
  requireUser(user);
  const db = await getDb();
  const { t, s } = await staffSession(db, params.id);
  await db.prepare(`UPDATE table_sessions SET status='cancelled', closed_at=?, closed_by_user_id=? WHERE id=?`).run(now(), user.id, s.id);
  await db.prepare('UPDATE orders SET seen=1 WHERE session_id=?').run(s.id);
  await db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=?').run(t.id);
  return { ok: true };
});

on('POST', 'staff/tables/:id/move', async ({ user, params, body }) => {
  requireUser(user);
  const db = await getDb();
  return withTx(async (db) => {
    const { t, s } = await staffSession(db, params.id);
    const to = await getTable(db, body.toTableId);
    if (await currentSession(db, to)) fail(400, `${to.name} đang có khách`);
    await db.prepare('UPDATE table_sessions SET table_id=? WHERE id=?').run(to.id, s.id);
    await db.prepare('UPDATE tables SET current_session_id=NULL WHERE id=?').run(t.id);
    await db.prepare('UPDATE tables SET current_session_id=? WHERE id=?').run(s.id, to.id);
    return { ok: true, toTableId: to.id };
  });
});

on('GET', 'staff/history', async ({ user, query }) => {
  requireUser(user);
  const db = await getDb();
  const p = vnParts(now());
  const from = vnStart(p.y, p.m, p.d);
  const rows = await db.prepare(`SELECT s.*, u.name opener, c.name closer FROM table_sessions s LEFT JOIN users u ON u.id=s.opened_by_user_id
      LEFT JOIN users c ON c.id=s.closed_by_user_id WHERE s.status IN ('paid','cancelled','expired') AND s.closed_at>=? ORDER BY s.closed_at DESC`).all(from);
  const id = int(query.get('id'));
  const ds = id ? await db.prepare('SELECT * FROM table_sessions WHERE id=?').get(id) : null;
  const detail = ds ? { session: { ...(await sessionInfo(db, ds)), closed_by: await userName(db, ds.closed_by_user_id) }, bill: await billOf(db, id) } : null;
  return { sessions: rows, detail };
});

/* ---------- Quản lý: thực đơn ---------- */
on('POST', 'admin/categories', async ({ user, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const max = (await db.prepare('SELECT COALESCE(MAX(sort),0) m FROM categories').get()).m;
  await db.prepare('INSERT INTO categories(name,icon,sort) VALUES(?,?,?)').run(str(body.name, 60) || 'Danh mục mới', str(body.icon, 8) || '🍽️', max + 1);
  return { ok: true };
});
on('PATCH', 'admin/categories/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const c = await db.prepare('SELECT * FROM categories WHERE id=?').get(int(params.id));
  if (!c) fail(404, 'Không tìm thấy danh mục');
  await db.prepare('UPDATE categories SET name=?, icon=?, sort=? WHERE id=?').run(str(body.name ?? c.name, 60), str(body.icon ?? c.icon, 8), int(body.sort ?? c.sort), c.id);
  return { ok: true };
});
on('DELETE', 'admin/categories/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = await getDb();
  if ((await db.prepare('SELECT COUNT(*) c FROM dishes WHERE category_id=?').get(int(params.id))).c) fail(400, 'Danh mục còn món, hãy chuyển hoặc xoá món trước');
  await db.prepare('DELETE FROM categories WHERE id=?').run(int(params.id));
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
  await (await getDb()).prepare(`INSERT INTO dishes(category_id,name,price,emoji,image,description,unit,available,inventory_id,inventory_qty,sort)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(...f, 999);
  return { ok: true };
});
on('PATCH', 'admin/dishes/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const d = await db.prepare('SELECT * FROM dishes WHERE id=?').get(int(params.id));
  if (!d) fail(404, 'Không tìm thấy món');
  await db.prepare(`UPDATE dishes SET category_id=?,name=?,price=?,emoji=?,image=?,description=?,unit=?,available=?,inventory_id=?,inventory_qty=? WHERE id=?`)
    .run(...dishFields(body, d), d.id);
  return { ok: true };
});
on('DELETE', 'admin/dishes/:id', async ({ user, params }) => {
  requireAdmin(user);
  await (await getDb()).prepare('DELETE FROM dishes WHERE id=?').run(int(params.id));
  return { ok: true };
});

/* ---------- Quản lý: doanh thu ---------- */
on('GET', 'admin/revenue', async ({ user, query }) => {
  requireAdmin(user);
  const db = await getDb();
  const period = ['day', 'week', 'month', 'year'].includes(query.get('period')) ? query.get('period') : 'day';
  const bs = await revenue(db, period);
  const from = int(query.get('from')) || bs[bs.length - 1].start;
  const to = int(query.get('to')) || bs[bs.length - 1].end;
  return { period, buckets: bs, range: { from, to }, ...(await sales(db, from, to)) };
});

on('GET', 'admin/bills/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = await getDb();
  const s = await db.prepare('SELECT * FROM table_sessions WHERE id=?').get(int(params.id));
  if (!s) fail(404, 'Không tìm thấy bill');
  return { session: { ...(await sessionInfo(db, s)), closed_by: await userName(db, s.closed_by_user_id), subtotal: s.subtotal }, bill: await billOf(db, s.id) };
});

/* ---------- Quản lý: kho ---------- */
on('GET', 'admin/inventory', async ({ user }) => {
  requireAdmin(user);
  const db = await getDb();
  return {
    items: await db.prepare('SELECT * FROM inventory ORDER BY group_name, name').all(),
    log: await db.prepare(`SELECT l.*, i.name item, i.unit, u.name user FROM inventory_log l LEFT JOIN inventory i ON i.id=l.item_id
        LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100`).all(),
  };
});
on('POST', 'admin/inventory', async ({ user, body }) => {
  requireAdmin(user);
  if (!str(body.name)) fail(400, 'Vui lòng nhập tên hàng');
  await (await getDb()).prepare('INSERT INTO inventory(name,unit,quantity,min_quantity,group_name,cost,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(str(body.name, 100), str(body.unit, 20) || 'kg', num(body.quantity), num(body.min_quantity), str(body.group_name, 40) || 'Khác', int(body.cost), now());
  return { ok: true };
});
on('PATCH', 'admin/inventory/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const i = await db.prepare('SELECT * FROM inventory WHERE id=?').get(int(params.id));
  if (!i) fail(404, 'Không tìm thấy hàng');
  await db.prepare('UPDATE inventory SET name=?, unit=?, min_quantity=?, group_name=?, cost=?, updated_at=? WHERE id=?')
    .run(str(body.name ?? i.name, 100), str(body.unit ?? i.unit, 20), num(body.min_quantity ?? i.min_quantity), str(body.group_name ?? i.group_name, 40), int(body.cost ?? i.cost), now(), i.id);
  return { ok: true };
});
on('POST', 'admin/inventory/:id/adjust', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const change = num(body.change);
  if (!change) fail(400, 'Số lượng thay đổi không hợp lệ');
  await db.prepare('UPDATE inventory SET quantity=quantity+?, updated_at=? WHERE id=?').run(change, now(), int(params.id));
  await db.prepare('INSERT INTO inventory_log(item_id,change,reason,user_id,created_at) VALUES(?,?,?,?,?)')
    .run(int(params.id), change, str(body.reason, 200) || (change > 0 ? 'Nhập kho' : 'Xuất kho'), user.id, now());
  return { ok: true };
});
on('DELETE', 'admin/inventory/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = await getDb();
  await db.prepare('UPDATE dishes SET inventory_id=NULL WHERE inventory_id=?').run(int(params.id));
  await db.prepare('DELETE FROM inventory WHERE id=?').run(int(params.id));
  return { ok: true };
});

/* ---------- Quản lý: nhân viên & ca ---------- */
on('GET', 'admin/users', async ({ user }) => {
  requireAdmin(user);
  return { users: await (await getDb()).prepare('SELECT id,email,name,role,avatar,phone,shift_rate,active,created_at, password_hash IS NOT NULL AS has_password FROM users ORDER BY role, id').all() };
});
on('POST', 'admin/users', async ({ user, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const email = str(body.email, 200).toLowerCase();
  // Chấp nhận email hoặc tên đăng nhập viết liền không dấu (vd: nguyenvana)
  if (!/^[a-z0-9._@+-]{3,100}$/.test(email)) fail(400, 'Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới, viết liền (ít nhất 3 ký tự), hoặc là một email');
  if (await db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) fail(400, 'Tên đăng nhập / email này đã có trong danh sách');
  await db.prepare('INSERT INTO users(email,name,role,avatar,phone,shift_rate,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(email, str(body.name, 100) || email.split('@')[0], body.role === 'admin' ? 'admin' : 'staff', str(body.avatar, 300000) || null, str(body.phone, 20), int(body.shift_rate) || null, now());
  return { ok: true };
});
on('PATCH', 'admin/users/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const u = await db.prepare('SELECT * FROM users WHERE id=?').get(int(params.id));
  if (!u) fail(404, 'Không tìm thấy nhân viên');
  const role = body.role ? (body.role === 'admin' ? 'admin' : 'staff') : u.role;
  const active = body.active === undefined ? u.active : (body.active ? 1 : 0);
  if (u.id === user.id && (role !== 'admin' || !active)) fail(400, 'Bạn không thể tự gỡ quyền quản lý của chính mình');
  await db.prepare('UPDATE users SET name=?, role=?, avatar=?, phone=?, shift_rate=?, active=? WHERE id=?').run(
    str(body.name ?? u.name, 100), role, body.avatar === undefined ? u.avatar : (str(body.avatar, 300000) || null), str(body.phone ?? u.phone, 20),
    body.shift_rate === undefined ? u.shift_rate : (int(body.shift_rate) || null), active, u.id);
  if (!active) await db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  return { ok: true };
});
on('POST', 'admin/users/:id/reset-password', async ({ user, params }) => {
  requireAdmin(user);
  const db = await getDb();
  await db.prepare('UPDATE users SET password_hash=NULL WHERE id=?').run(int(params.id));
  await db.prepare('DELETE FROM sessions WHERE user_id=?').run(int(params.id));
  return { ok: true };
});
on('DELETE', 'admin/users/:id', async ({ user, params }) => {
  requireAdmin(user);
  if (int(params.id) === user.id) fail(400, 'Không thể xoá chính mình');
  const db = await getDb();
  await db.prepare('UPDATE users SET active=0 WHERE id=?').run(int(params.id));
  await db.prepare('DELETE FROM sessions WHERE user_id=?').run(int(params.id));
  return { ok: true };
});

on('GET', 'admin/shift-types', async ({ user }) => { requireAdmin(user); return { shiftTypes: await (await getDb()).prepare('SELECT * FROM shift_types ORDER BY start_time').all() }; });
on('POST', 'admin/shift-types', async ({ user, body }) => {
  requireAdmin(user);
  await (await getDb()).prepare('INSERT INTO shift_types(name,start_time,end_time,pay) VALUES(?,?,?,?)').run(str(body.name, 50) || 'Ca mới', str(body.start_time, 5) || '09:00', str(body.end_time, 5) || '14:00', int(body.pay));
  return { ok: true };
});
on('PATCH', 'admin/shift-types/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const s = await db.prepare('SELECT * FROM shift_types WHERE id=?').get(int(params.id));
  if (!s) fail(404, 'Không tìm thấy ca');
  await db.prepare('UPDATE shift_types SET name=?, start_time=?, end_time=?, pay=? WHERE id=?').run(str(body.name ?? s.name, 50), str(body.start_time ?? s.start_time, 5), str(body.end_time ?? s.end_time, 5), int(body.pay ?? s.pay), s.id);
  return { ok: true };
});
on('DELETE', 'admin/shift-types/:id', async ({ user, params }) => {
  requireAdmin(user);
  const db = await getDb();
  if ((await db.prepare('SELECT COUNT(*) c FROM work_shifts WHERE shift_type_id=?').get(int(params.id))).c) fail(400, 'Ca này đã được xếp lịch, không thể xoá');
  await db.prepare('DELETE FROM shift_types WHERE id=?').run(int(params.id));
  return { ok: true };
});

on('GET', 'admin/shifts', async ({ user, query }) => {
  requireAdmin(user);
  const db = await getDb();
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : (() => { const p = vnParts(now()); return `${p.y}-${pad(p.m + 1)}`; })();
  const shifts = await db.prepare(`SELECT w.*, t.name shift_name, t.start_time, t.end_time FROM work_shifts w LEFT JOIN shift_types t ON t.id=w.shift_type_id
      WHERE w.date LIKE ? ORDER BY w.date, t.start_time`).all(month + '%');
  const users = await db.prepare('SELECT id,name,email,role,avatar,phone,shift_rate FROM users WHERE active=1 ORDER BY role DESC, id').all();
  const payroll = users.map((u) => {
    const mine = shifts.filter((s) => s.user_id === u.id);
    const done = mine.filter((s) => s.status === 'done');
    return { user_id: u.id, scheduled: mine.filter((s) => s.status === 'scheduled').length, done: done.length, absent: mine.filter((s) => s.status === 'absent').length, pay: done.reduce((t, s) => t + (s.pay || 0), 0) };
  });
  return { month, shifts, users, payroll, shiftTypes: await db.prepare('SELECT * FROM shift_types ORDER BY start_time').all() };
});
on('POST', 'admin/shifts', async ({ user, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const u = await db.prepare('SELECT * FROM users WHERE id=?').get(int(body.user_id));
  const t = await db.prepare('SELECT * FROM shift_types WHERE id=?').get(int(body.shift_type_id));
  if (!u || !t || !/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) fail(400, 'Thiếu thông tin ca làm');
  if (await db.prepare('SELECT 1 FROM work_shifts WHERE user_id=? AND date=? AND shift_type_id=?').get(u.id, body.date, t.id)) fail(400, 'Nhân viên đã có ca này trong ngày');
  await db.prepare('INSERT INTO work_shifts(user_id,date,shift_type_id,status,pay) VALUES(?,?,?,?,?)').run(u.id, body.date, t.id, 'scheduled', computePay(t, u.shift_rate));
  return { ok: true };
});
on('PATCH', 'admin/shifts/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const status = ['scheduled', 'done', 'absent'].includes(body.status) ? body.status : 'scheduled';
  await db.prepare('UPDATE work_shifts SET status=? WHERE id=?').run(status, int(params.id));
  return { ok: true };
});
on('DELETE', 'admin/shifts/:id', async ({ user, params }) => { requireAdmin(user); await (await getDb()).prepare('DELETE FROM work_shifts WHERE id=?').run(int(params.id)); return { ok: true }; });

/* ---------- Nhân viên: xem lịch làm (không có lương) ---------- */
on('GET', 'staff/schedule', async ({ user, query }) => {
  requireUser(user);
  const db = await getDb();
  const month = /^\d{4}-\d{2}$/.test(query.get('month') || '') ? query.get('month') : (() => { const p = vnParts(now()); return `${p.y}-${pad(p.m + 1)}`; })();
  const shifts = await db.prepare(`SELECT w.id, w.user_id, w.date, w.shift_type_id, w.status, t.name shift_name, t.start_time, t.end_time
      FROM work_shifts w LEFT JOIN shift_types t ON t.id=w.shift_type_id WHERE w.date LIKE ? ORDER BY w.date, t.start_time`).all(month + '%');
  const users = await db.prepare('SELECT id, name, avatar, role FROM users WHERE active=1 ORDER BY role DESC, id').all();
  const shiftTypes = await db.prepare('SELECT id, name, start_time, end_time FROM shift_types ORDER BY start_time').all();
  return { month, me: user.id, shifts, users, shiftTypes };
});

/* ---------- Quản lý: phản ánh ---------- */
on('GET', 'admin/feedback', async ({ user }) => {
  requireAdmin(user);
  const rows = (await (await getDb()).prepare('SELECT * FROM feedback ORDER BY id DESC LIMIT 300').all()).map((f) => ({ ...f, items: JSON.parse(f.items || '[]') }));
  return { feedback: rows, unread: rows.filter((r) => !r.is_read).length };
});
on('POST', 'admin/feedback/read-all', async ({ user }) => { requireAdmin(user); await (await getDb()).prepare('UPDATE feedback SET is_read=1').run(); return { ok: true }; });

/* ---------- Quản lý: cài đặt & QR ---------- */
on('GET', 'admin/settings', async ({ user }) => { requireAdmin(user); return { settings: await getSettings(), demoBills: (await (await getDb()).prepare('SELECT COUNT(*) c FROM table_sessions WHERE demo=1').get()).c }; });
on('PUT', 'admin/settings', async ({ user, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const up = await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (body[k] !== undefined) await up.run(k, str(body[k], 500));
  clearSettingsCache();
  return { ok: true, settings: await getSettings(db) };
});
on('POST', 'admin/clear-demo', async ({ user }) => {
  requireAdmin(user);
  const db = await getDb();
  await withTx(async (db) => {
    await db.prepare('DELETE FROM order_items WHERE session_id IN (SELECT id FROM table_sessions WHERE demo=1)').run();
    await db.prepare('DELETE FROM orders WHERE session_id IN (SELECT id FROM table_sessions WHERE demo=1)').run();
    await db.prepare('DELETE FROM table_sessions WHERE demo=1').run();
  });
  return { ok: true };
});
on('GET', 'admin/tables', async ({ user }) => { requireAdmin(user); return { tables: await (await getDb()).prepare('SELECT id,name,token,seats FROM tables ORDER BY id').all() }; });
on('POST', 'admin/tables', async ({ user }) => {
  requireAdmin(user);
  const db = await getDb();
  const id = (await db.prepare('SELECT COALESCE(MAX(id),0)+1 n FROM tables').get()).n;
  await db.prepare('INSERT INTO tables(id,name,token,seats) VALUES(?,?,?,4)').run(id, `Bàn ${id}`, crypto.randomBytes(6).toString('hex'));
  return { ok: true };
});
on('PATCH', 'admin/tables/:id', async ({ user, params, body }) => {
  requireAdmin(user);
  const db = await getDb();
  const t = await getTable(db, params.id);
  await db.prepare('UPDATE tables SET name=?, seats=? WHERE id=?').run(str(body.name ?? t.name, 40), int(body.seats ?? t.seats, 4), t.id);
  if (body.regenerate) await db.prepare('UPDATE tables SET token=? WHERE id=?').run(crypto.randomBytes(6).toString('hex'), t.id);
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

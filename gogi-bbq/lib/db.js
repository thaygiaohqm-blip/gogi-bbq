import { createClient } from '@libsql/client';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

/*
 * Cơ sở dữ liệu: libSQL / Turso.
 *  - Trên Vercel (hoặc bất kỳ máy chủ nào): đặt TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (cơ sở dữ liệu Turso online).
 *  - Chạy trên máy tính: không cần cấu hình gì, dữ liệu lưu vào file data/gogi.db.
 */
// Vercel có thể thêm tiền tố vào tên biến (vd: STORAGE_TURSO_DATABASE_URL) nên tìm theo đuôi tên
const envBySuffix = (suffix) => Object.entries(process.env).find(([k, v]) => k.endsWith(suffix) && v)?.[1];
function dbUrl() {
  const url = process.env.TURSO_DATABASE_URL || envBySuffix('TURSO_DATABASE_URL') || process.env.LIBSQL_URL ||
    (String(process.env.DATABASE_URL || '').startsWith('libsql:') ? process.env.DATABASE_URL : '');
  if (url) return url;
  if (process.env.VERCEL) {
    throw new Error('Chưa cấu hình cơ sở dữ liệu: hãy thêm biến TURSO_DATABASE_URL và TURSO_AUTH_TOKEN trong Vercel → Settings → Environment Variables rồi Redeploy.');
  }
  return 'file:' + (process.env.DB_PATH || 'data/gogi.db');
}

const toObj = (rs) => rs.rows.map((r) => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]])));

/* Lớp bọc nhỏ cho API giống better-sqlite3 nhưng bất đồng bộ: await db.prepare(sql).get/all/run(...args) */
const cleanArgs = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a));
function wrap(exec0) {
  const exec = (stmt) => exec0({ sql: stmt.sql, args: cleanArgs(stmt.args) });
  return {
    prepare(sql) {
      return {
        all: async (...args) => toObj(await exec({ sql, args })),
        get: async (...args) => toObj(await exec({ sql, args }))[0],
        run: async (...args) => {
          const rs = await exec({ sql, args });
          return { changes: rs.rowsAffected, lastInsertRowid: rs.lastInsertRowid !== undefined ? Number(rs.lastInsertRowid) : undefined };
        },
      };
    },
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, role TEXT NOT NULL DEFAULT 'staff',
  password_hash TEXT, avatar TEXT, phone TEXT, shift_rate INTEGER, active INTEGER DEFAULT 1, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER, created_at INTEGER, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT, icon TEXT, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY, name TEXT, unit TEXT, quantity REAL DEFAULT 0, min_quantity REAL DEFAULT 0,
  group_name TEXT, cost INTEGER DEFAULT 0, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS inventory_log (id INTEGER PRIMARY KEY, item_id INTEGER, change REAL, reason TEXT, user_id INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS dishes (
  id INTEGER PRIMARY KEY, category_id INTEGER, name TEXT, price INTEGER, emoji TEXT, image TEXT, description TEXT,
  unit TEXT, available INTEGER DEFAULT 1, inventory_id INTEGER, inventory_qty REAL DEFAULT 0, sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tables (id INTEGER PRIMARY KEY, name TEXT, token TEXT, seats INTEGER DEFAULT 4, current_session_id INTEGER);
CREATE TABLE IF NOT EXISTS table_sessions (
  id INTEGER PRIMARY KEY, table_id INTEGER, bill_code TEXT, status TEXT, opened_at INTEGER,
  opened_by_type TEXT, opened_by_user_id INTEGER, guest_key TEXT, note TEXT,
  closed_at INTEGER, closed_by_user_id INTEGER, subtotal INTEGER DEFAULT 0, discount INTEGER DEFAULT 0,
  total INTEGER DEFAULT 0, demo INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ts_status ON table_sessions(status, closed_at);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, session_id INTEGER, created_at INTEGER, by_type TEXT, by_user_id INTEGER, note TEXT, seen INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER, session_id INTEGER, dish_id INTEGER, name TEXT, price INTEGER, qty INTEGER, note TEXT
);
CREATE INDEX IF NOT EXISTS idx_oi_session ON order_items(session_id);
CREATE INDEX IF NOT EXISTS idx_oi_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY, session_id INTEGER, bill_code TEXT, table_id INTEGER, created_at INTEGER,
  items TEXT, all_five INTEGER, is_read INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS session_devices (session_id INTEGER, device_key TEXT, joined_at INTEGER, PRIMARY KEY (session_id, device_key));
CREATE TABLE IF NOT EXISTS shift_types (id INTEGER PRIMARY KEY, name TEXT, start_time TEXT, end_time TEXT, pay INTEGER);
CREATE TABLE IF NOT EXISTS work_shifts (
  id INTEGER PRIMARY KEY, user_id INTEGER, date TEXT, shift_type_id INTEGER, status TEXT DEFAULT 'scheduled', pay INTEGER, note TEXT
);
`;

export const DEFAULT_SETTINGS = {
  restaurant_name: 'Gogi Gogi',
  slogan: 'Lẩu nướng Hàn Quốc · 고기고기',
  address: '12 Trần Phú, phường Nha Trang, tỉnh Khánh Hoà',
  phone: '0900 000 000',
  google_maps_url: 'https://maps.google.com/?q=Gogi+Gogi+BBQ',
  google_review_url: '',
  facebook_url: 'https://www.facebook.com/',
  auto_reset_minutes: '20',
  public_base_url: '',
};

/* ---------------- Dữ liệu mẫu (tạo 1 lần, gửi theo lô để chạy nhanh qua mạng) ---------------- */
function rowsInsert(table, cols, rows, chunk = 300) {
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    out.push({ sql: `INSERT INTO ${table}(${cols.join(',')}) VALUES ${part.map(() => '(' + cols.map(() => '?').join(',') + ')').join(',')}`, args: part.flat() });
  }
  return out;
}

function buildSeed() {
  const now = Date.now();
  const st = [];
  st.push(...rowsInsert('settings', ['key', 'value'], Object.entries(DEFAULT_SETTINGS)));

  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@gogi.vn').toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
  const staffHash = bcrypt.hashSync('123456', 10);
  st.push(...rowsInsert('users', ['id', 'email', 'name', 'role', 'password_hash', 'phone', 'shift_rate', 'created_at'], [
    [1, adminEmail, 'Chủ quán', 'admin', bcrypt.hashSync(adminPass, 10), '0900000000', null, now],
    [2, 'lan@gogi.vn', 'Nguyễn Thị Lan', 'staff', staffHash, '0901111111', null, now],
    [3, 'minh@gogi.vn', 'Trần Văn Minh', 'staff', staffHash, '0902222222', 30000, now],
    [4, 'hoa@gogi.vn', 'Lê Thu Hoa', 'staff', null, '0903333333', null, now],
  ]));
  const staffIds = [2, 3, 4];
  const rates = { 2: null, 3: 30000, 4: null };

  const shiftTypes = [
    { id: 1, name: 'Ca sáng', start_time: '09:00', end_time: '14:00', pay: 150000 },
    { id: 2, name: 'Ca chiều', start_time: '14:00', end_time: '18:00', pay: 130000 },
    { id: 3, name: 'Ca tối', start_time: '17:00', end_time: '23:00', pay: 200000 },
  ];
  st.push(...rowsInsert('shift_types', ['id', 'name', 'start_time', 'end_time', 'pay'], shiftTypes.map((s) => [s.id, s.name, s.start_time, s.end_time, s.pay])));

  const invRows = [
    ['beef_belly', 'Ba chỉ bò Mỹ', 'kg', 25, 5, 'Thịt', 280000],
    ['beef_rib', 'Sườn bò (galbi)', 'kg', 15, 4, 'Thịt', 420000],
    ['beef_loin', 'Thăn bò Úc', 'kg', 10, 3, 'Thịt', 450000],
    ['beef_tongue', 'Lưỡi bò', 'kg', 6, 2, 'Thịt', 320000],
    ['pork_belly', 'Ba chỉ heo', 'kg', 30, 6, 'Thịt', 150000],
    ['pork_neck', 'Nạc vai heo', 'kg', 15, 4, 'Thịt', 140000],
    ['pork_skin', 'Da heo', 'kg', 5, 1, 'Thịt', 80000],
    ['lettuce', 'Xà lách', 'kg', 8, 2, 'Rau', 40000],
    ['perilla', 'Lá tía tô Hàn', 'kg', 3, 1, 'Rau', 90000],
    ['mushroom', 'Nấm kim châm', 'kg', 6, 2, 'Rau', 60000],
    ['kimchi', 'Kim chi cải thảo', 'kg', 12, 3, 'Rau', 70000],
    ['tteok', 'Bánh gạo tteokbokki', 'kg', 8, 2, 'Khác', 60000],
    ['rice', 'Gạo', 'kg', 40, 10, 'Khác', 20000],
    ['egg', 'Trứng gà', 'quả', 120, 30, 'Khác', 3500],
    ['beer', 'Bia Hite (lon)', 'lon', 200, 48, 'Đồ uống', 18000],
    ['soju', 'Soju Chamisul', 'chai', 120, 24, 'Đồ uống', 45000],
    ['coke', 'Coca-Cola (lon)', 'lon', 96, 24, 'Đồ uống', 8000],
    ['water', 'Nước suối', 'chai', 100, 24, 'Đồ uống', 4000],
    ['charcoal', 'Than hoa', 'kg', 50, 10, 'Khác', 15000],
  ];
  const inv = {};
  invRows.forEach((r, i) => { inv[r[0]] = i + 1; });
  st.push(...rowsInsert('inventory', ['id', 'name', 'unit', 'quantity', 'min_quantity', 'group_name', 'cost', 'updated_at'], invRows.map((r, i) => [i + 1, ...r.slice(1), now])));

  const cats = { bo: 1, heo: 2, lau: 3, kem: 4, uong: 5 };
  st.push(...rowsInsert('categories', ['id', 'name', 'icon', 'sort'], [[1, 'Thịt bò', '🐮', 1], [2, 'Thịt heo', '🐷', 2], [3, 'Lẩu', '🍲', 3], [4, 'Món ăn kèm', '🍚', 4], [5, 'Đồ uống', '🍺', 5]]));
  const dishes = [
    [cats.bo, 'Ba chỉ bò Mỹ nướng', 159000, '🥩', 'Thái mỏng, nướng xèo xèo 200g', 'phần', inv.beef_belly, 0.2],
    [cats.bo, 'Sườn bò ướp Galbi', 249000, '🍖', 'Sườn bò ướp sốt Galbi truyền thống 250g', 'phần', inv.beef_rib, 0.25],
    [cats.bo, 'Thăn bò Úc', 229000, '🥩', 'Thăn mềm, chấm muối mè 200g', 'phần', inv.beef_loin, 0.2],
    [cats.bo, 'Lưỡi bò nướng chanh', 189000, '🍋', 'Lưỡi bò giòn sần sật 150g', 'phần', inv.beef_tongue, 0.15],
    [cats.bo, 'Bò cuộn nấm kim châm', 169000, '🍄', 'Bò Mỹ cuộn nấm, sốt mật ong', 'phần', inv.beef_belly, 0.15],
    [cats.heo, 'Ba chỉ heo Samgyeopsal', 129000, '🥓', 'Ba chỉ heo dày 250g', 'phần', inv.pork_belly, 0.25],
    [cats.heo, 'Ba chỉ heo sốt cay', 139000, '🌶️', 'Ướp sốt gochujang cay ngọt', 'phần', inv.pork_belly, 0.25],
    [cats.heo, 'Nạc vai heo nướng', 135000, '🍖', 'Nạc vai mềm ngọt 250g', 'phần', inv.pork_neck, 0.25],
    [cats.heo, 'Da heo giòn', 79000, '🐷', 'Da heo nướng giòn rụm', 'phần', inv.pork_skin, 0.15],
    [cats.lau, 'Lẩu kim chi', 199000, '🍲', 'Nồi lẩu kim chi chua cay cho 2–3 người', 'nồi', inv.kimchi, 0.3],
    [cats.lau, 'Lẩu quân đội Budae', 259000, '🫕', 'Xúc xích, mì, phô mai, đậu hũ', 'nồi', null, 0],
    [cats.kem, 'Cơm trộn Bibimbap', 69000, '🍚', 'Cơm trộn rau củ, trứng, sốt cay', 'tô', inv.rice, 0.15],
    [cats.kem, 'Kim chi cải thảo', 29000, '🥬', 'Kim chi nhà làm', 'đĩa', inv.kimchi, 0.1],
    [cats.kem, 'Tteokbokki phô mai', 79000, '🍢', 'Bánh gạo sốt cay phủ phô mai', 'đĩa', inv.tteok, 0.2],
    [cats.kem, 'Trứng hấp Hàn Quốc', 49000, '🥚', 'Trứng hấp xốp mềm trong niêu đất', 'niêu', inv.egg, 3],
    [cats.kem, 'Rau cuốn thêm', 25000, '🥗', 'Xà lách, lá tía tô, tỏi, ớt', 'rổ', inv.lettuce, 0.15],
    [cats.uong, 'Bia Hite', 35000, '🍺', 'Lon 355ml', 'lon', inv.beer, 1],
    [cats.uong, 'Soju Chamisul', 89000, '🍶', 'Chai 360ml – vị truyền thống', 'chai', inv.soju, 1],
    [cats.uong, 'Coca-Cola', 20000, '🥤', 'Lon 330ml', 'lon', inv.coke, 1],
    [cats.uong, 'Nước suối', 15000, '💧', 'Chai 500ml', 'chai', inv.water, 1],
  ];
  st.push(...rowsInsert('dishes', ['id', 'category_id', 'name', 'price', 'emoji', 'description', 'unit', 'inventory_id', 'inventory_qty', 'sort'], dishes.map((d, i) => [i + 1, ...d, i])));

  const tables = [];
  for (let i = 1; i <= 20; i++) tables.push([i, `Bàn ${i}`, crypto.randomBytes(6).toString('hex'), i % 5 === 0 ? 8 : 4]);
  st.push(...rowsInsert('tables', ['id', 'name', 'token', 'seats'], tables));

  // Lịch làm mẫu tháng hiện tại
  const today = new Date(now + 7 * 3600e3);
  const y = today.getUTCFullYear(), m = today.getUTCMonth();
  const work = [];
  for (let d = 1; d <= today.getUTCDate(); d++) {
    const date = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    staffIds.forEach((uid, idx) => {
      if ((d + idx) % 7 === 0) return;
      const t = shiftTypes[(d + idx) % 3];
      work.push([uid, date, t.id, d < today.getUTCDate() ? 'done' : 'scheduled', computePay(t, rates[uid])]);
    });
  }
  st.push(...rowsInsert('work_shifts', ['user_id', 'date', 'shift_type_id', 'status', 'pay'], work));

  if (process.env.SEED_DEMO !== '0') st.push(...buildDemoRevenue(dishes, staffIds, now));
  return st;
}

function buildDemoRevenue(dishes, staffIds, now) {
  const sessions = [], orders = [], items = [];
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let sid = 0;
  for (let day = 400; day >= 0; day--) {
    const weekend = new Date(now - day * 864e5).getUTCDay() % 6 === 0;
    const bills = Math.floor((day > 60 ? 6 : 10) + rnd() * 8 + (weekend ? 8 : 0));
    for (let b = 0; b < bills; b++) {
      const open = Math.round(now - day * 864e5 + (rnd() * 6 - 3) * 3600e3);
      const close = Math.round(open + (60 + rnd() * 60) * 60e3);
      const staff = rnd() < 0.4;
      const uid = staff ? staffIds[Math.floor(rnd() * staffIds.length)] : null;
      const n = 3 + Math.floor(rnd() * 5);
      if (close > now - 10 * 60e3) { for (let k = 0; k < n * 2; k++) rnd(); continue; }
      sid += 1;
      let sub = 0;
      for (let k = 0; k < n; k++) {
        const di = Math.floor(Math.pow(rnd(), 1.3) * dishes.length);
        const d = dishes[di];
        const q = 1 + Math.floor(rnd() * 3);
        items.push([sid, sid, di + 1, d[1], d[2], q]);
        sub += d[2] * q;
      }
      sessions.push([sid, 1 + Math.floor(rnd() * 20), billCode(sid, close), 'paid', open, staff ? 'staff' : 'guest', uid, close, staffIds[0], sub, 0, sub, 1]);
      orders.push([sid, sid, open + 120e3, staff ? 'staff' : 'guest', uid, 1]);
    }
  }
  return [
    ...rowsInsert('table_sessions', ['id', 'table_id', 'bill_code', 'status', 'opened_at', 'opened_by_type', 'opened_by_user_id', 'closed_at', 'closed_by_user_id', 'subtotal', 'discount', 'total', 'demo'], sessions),
    ...rowsInsert('orders', ['id', 'session_id', 'created_at', 'by_type', 'by_user_id', 'seen'], orders),
    ...rowsInsert('order_items', ['order_id', 'session_id', 'dish_id', 'name', 'price', 'qty'], items),
  ];
}

export function shiftHours(start, end) {
  const [h1, m1] = String(start || '0:0').split(':').map(Number);
  const [h2, m2] = String(end || '0:0').split(':').map(Number);
  let mins = h2 * 60 + m2 - (h1 * 60 + m1);
  if (mins <= 0) mins += 24 * 60;
  return mins / 60;
}

// Lương 1 ca: nếu nhân viên có lương riêng theo giờ thì = giờ × lương giờ, ngược lại lấy lương mặc định của ca
export function computePay(shiftType, hourlyRate) {
  if (!shiftType) return 0;
  if (hourlyRate) return Math.round(shiftHours(shiftType.start_time, shiftType.end_time) * hourlyRate);
  return shiftType.pay || 0;
}

export function billCode(id, ts = Date.now()) {
  const d = new Date(ts + 7 * 3600e3);
  const ymd = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `GG${ymd}-${String(id).padStart(5, '0')}`;
}

async function init(client) {
  if (dbUrl().startsWith('file:')) {
    const fs = await import('fs');
    const path = await import('path');
    fs.mkdirSync(path.dirname(dbUrl().slice(5)), { recursive: true });
  }
  await client.executeMultiple(SCHEMA);
  // Nâng cấp dữ liệu cũ: thêm cột ghi thiết bị đã gọi món
  const cols = await client.execute('PRAGMA table_info(orders)');
  const have = new Set(cols.rows.map((r) => r[1]));
  if (!have.has('device_key')) await client.execute('ALTER TABLE orders ADD COLUMN device_key TEXT');
  // Ghi nhân viên đã bấm "Nhận phục vụ" cho từng lượt order
  if (!have.has('accepted_by')) await client.execute('ALTER TABLE orders ADD COLUMN accepted_by INTEGER');
  if (!have.has('accepted_at')) await client.execute('ALTER TABLE orders ADD COLUMN accepted_at INTEGER');
  // Chỉ mục giúp mỗi lần làm mới màn hình chỉ đọc vài chục dòng thay vì quét cả bảng (tiết kiệm hạn mức Turso)
  await client.executeMultiple(`
    CREATE INDEX IF NOT EXISTS idx_orders_session ON orders(session_id, seen);
    CREATE INDEX IF NOT EXISTS idx_orders_seen ON orders(seen);
    CREATE INDEX IF NOT EXISTS idx_orders_accepted ON orders(accepted_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);
  const r = await client.execute('SELECT COUNT(*) c FROM users');
  if (Number(r.rows[0][0]) === 0) {
    try { await client.batch(buildSeed(), 'write'); } catch (e) {
      // Hai máy chủ cùng khởi tạo một lúc: máy kia đã tạo dữ liệu trước → bỏ qua
      const again = await client.execute('SELECT COUNT(*) c FROM users');
      if (Number(again.rows[0][0]) === 0) throw e;
    }
  }
}

function client() {
  if (!globalThis.__gogiClient) {
    globalThis.__gogiClient = createClient({ url: dbUrl(), authToken: process.env.TURSO_AUTH_TOKEN || envBySuffix('TURSO_AUTH_TOKEN') || process.env.DATABASE_AUTH_TOKEN });
  }
  return globalThis.__gogiClient;
}

export async function getDb() {
  const c = client();
  if (!globalThis.__gogiReady) globalThis.__gogiReady = init(c).catch((e) => { globalThis.__gogiReady = null; throw e; });
  await globalThis.__gogiReady;
  return wrap((stmt) => c.execute(stmt));
}

/* Chạy fn trong 1 giao dịch (transaction) – fn nhận đối tượng db giống getDb() */
export async function withTx(fn) {
  await getDb();
  const tx = await client().transaction('write');
  try {
    const result = await fn(wrap((stmt) => tx.execute(stmt)));
    await tx.commit();
    return result;
  } catch (e) {
    await tx.rollback().catch(() => {});
    throw e;
  } finally {
    tx.close();
  }
}

// Cài đặt ít khi đổi: giữ trong bộ nhớ 60 giây để không phải đọc lại ở mỗi lần làm mới màn hình
export function clearSettingsCache() { globalThis.__gogiSettings = null; }
export async function getSettings(db) {
  const c = globalThis.__gogiSettings;
  if (c && Date.now() - c.at < 60e3) return { ...c.v };
  const rows = await (db || (await getDb())).prepare('SELECT key,value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = r.value;
  globalThis.__gogiSettings = { at: Date.now(), v: s };
  return { ...s };
}

// Dùng cho trang hiển thị: không làm sập trang khi chưa cấu hình cơ sở dữ liệu
export async function getSettingsSafe() {
  try { return { ...(await getSettings()), db_error: null }; } catch (e) { return { ...DEFAULT_SETTINGS, db_error: e.message }; }
}

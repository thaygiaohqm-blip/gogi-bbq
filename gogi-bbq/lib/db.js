import pg from 'pg';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

/*
 * Cơ sở dữ liệu: PostgreSQL.
 *  - Trên Vercel: dùng Neon (Vercel → Storage → Neon, gói Free). Vercel tự thêm biến DATABASE_URL.
 *  - Chạy trên máy tính: không cần cài gì, dữ liệu lưu trong thư mục data/pgdata (PGlite).
 */
// Vercel có thể thêm tiền tố vào tên biến (vd: STORAGE_DATABASE_URL) nên tìm theo đuôi tên
function pgUrl() {
  // Chỉ nhận địa chỉ PostgreSQL (postgres://…), bỏ qua biến cũ của Turso (libsql://…) nếu còn sót
  const isPg = (v) => /^postgres(ql)?:\/\//.test(String(v || ''));
  const names = ['DATABASE_URL', 'POSTGRES_URL'];
  const url = names.map((n) => process.env[n]).find(isPg) ||
    Object.entries(process.env).find(([k, v]) => names.some((n) => k.endsWith(n)) && isPg(v))?.[1];
  if (url) return url;
  if (process.env.VERCEL) {
    throw new Error('Chưa kết nối cơ sở dữ liệu: vào Vercel → Storage → Create Database → chọn Neon (Free), nối với dự án gogi-bbq rồi Redeploy.');
  }
  return '';
}

// Số nguyên lớn (BIGINT) và tổng tiền (NUMERIC) trả về dạng số JavaScript thay vì chuỗi
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

// Đổi dấu ? trong câu lệnh thành $1, $2… theo cú pháp PostgreSQL (bỏ qua ? nằm trong chuỗi '…')
function toPg(sql) {
  let n = 0, out = '', inStr = false;
  for (const ch of sql) {
    if (ch === "'") inStr = !inStr;
    out += ch === '?' && !inStr ? '$' + ++n : ch;
  }
  return out;
}
const cleanArgs = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a));

/* Lớp bọc nhỏ: await db.prepare(sql).get/all/run(...args) – query(text, params) → { rows, rowCount } */
function wrap(query) {
  return {
    prepare(sql) {
      const text = toPg(sql);
      const isInsert = /^\s*insert\s/i.test(sql) && !/returning/i.test(sql);
      return {
        all: async (...args) => (await query(text, cleanArgs(args))).rows,
        get: async (...args) => (await query(text, cleanArgs(args))).rows[0],
        run: async (...args) => {
          const rs = await query(isInsert ? text + ' RETURNING *' : text, cleanArgs(args));
          return { changes: rs.rowCount, lastInsertRowid: rs.rows?.[0]?.id };
        },
      };
    },
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, role TEXT NOT NULL DEFAULT 'staff',
  password_hash TEXT, avatar TEXT, phone TEXT, shift_rate BIGINT, active BIGINT DEFAULT 1, created_at BIGINT
);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id BIGINT, created_at BIGINT, expires_at BIGINT);
CREATE TABLE IF NOT EXISTS categories (id BIGSERIAL PRIMARY KEY, name TEXT, icon TEXT, sort BIGINT DEFAULT 0);
CREATE TABLE IF NOT EXISTS inventory (
  id BIGSERIAL PRIMARY KEY, name TEXT, unit TEXT, quantity DOUBLE PRECISION DEFAULT 0, min_quantity DOUBLE PRECISION DEFAULT 0,
  group_name TEXT, cost BIGINT DEFAULT 0, updated_at BIGINT
);
CREATE TABLE IF NOT EXISTS inventory_log (id BIGSERIAL PRIMARY KEY, item_id BIGINT, change DOUBLE PRECISION, reason TEXT, user_id BIGINT, created_at BIGINT);
CREATE TABLE IF NOT EXISTS dishes (
  id BIGSERIAL PRIMARY KEY, category_id BIGINT, name TEXT, price BIGINT, emoji TEXT, image TEXT, description TEXT,
  unit TEXT, available BIGINT DEFAULT 1, inventory_id BIGINT, inventory_qty DOUBLE PRECISION DEFAULT 0, sort BIGINT DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tables (id BIGSERIAL PRIMARY KEY, name TEXT, token TEXT, seats BIGINT DEFAULT 4, current_session_id BIGINT);
CREATE TABLE IF NOT EXISTS table_sessions (
  id BIGSERIAL PRIMARY KEY, table_id BIGINT, bill_code TEXT, status TEXT, opened_at BIGINT,
  opened_by_type TEXT, opened_by_user_id BIGINT, guest_key TEXT, note TEXT,
  closed_at BIGINT, closed_by_user_id BIGINT, subtotal BIGINT DEFAULT 0, discount BIGINT DEFAULT 0,
  total BIGINT DEFAULT 0, demo BIGINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ts_status ON table_sessions(status, closed_at);
CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY, session_id BIGINT, created_at BIGINT, by_type TEXT, by_user_id BIGINT, note TEXT, seen BIGINT DEFAULT 0,
  device_key TEXT, accepted_by BIGINT, accepted_at BIGINT
);
CREATE TABLE IF NOT EXISTS order_items (
  id BIGSERIAL PRIMARY KEY, order_id BIGINT, session_id BIGINT, dish_id BIGINT, name TEXT, price BIGINT, qty BIGINT, note TEXT
);
CREATE INDEX IF NOT EXISTS idx_oi_session ON order_items(session_id);
CREATE INDEX IF NOT EXISTS idx_oi_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS feedback (
  id BIGSERIAL PRIMARY KEY, session_id BIGINT, bill_code TEXT, table_id BIGINT, created_at BIGINT,
  items TEXT, all_five BIGINT, is_read BIGINT DEFAULT 0
);
CREATE TABLE IF NOT EXISTS session_devices (session_id BIGINT, device_key TEXT, joined_at BIGINT, PRIMARY KEY (session_id, device_key));
CREATE TABLE IF NOT EXISTS shift_types (id BIGSERIAL PRIMARY KEY, name TEXT, start_time TEXT, end_time TEXT, pay BIGINT);
CREATE TABLE IF NOT EXISTS work_shifts (
  id BIGSERIAL PRIMARY KEY, user_id BIGINT, date TEXT, shift_type_id BIGINT, status TEXT DEFAULT 'scheduled', pay BIGINT, note TEXT
);
-- Chỉ mục giúp mỗi lần làm mới màn hình chỉ đọc vài dòng thay vì quét cả bảng
CREATE INDEX IF NOT EXISTS idx_orders_session ON orders(session_id, seen);
CREATE INDEX IF NOT EXISTS idx_orders_seen ON orders(seen);
CREATE INDEX IF NOT EXISTS idx_orders_accepted ON orders(accepted_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_ws_date ON work_shifts(date);
-- Khách bấm nút gọi nhân viên / nhắc mang món
CREATE TABLE IF NOT EXISTS guest_calls (
  id BIGSERIAL PRIMARY KEY, session_id BIGINT, table_id BIGINT, kind TEXT, created_at BIGINT, device_key TEXT,
  handled_by BIGINT, handled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_calls_session ON guest_calls(session_id, kind);
CREATE INDEX IF NOT EXISTS idx_calls_pending ON guest_calls(handled_by);
CREATE INDEX IF NOT EXISTS idx_calls_handled ON guest_calls(handled_at);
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
  for (let day = 120; day >= 0; day--) {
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

const SERIAL_TABLES = ['users', 'categories', 'inventory', 'inventory_log', 'dishes', 'tables', 'table_sessions', 'orders', 'order_items', 'feedback', 'shift_types', 'work_shifts', 'guest_calls'];

// Tạo bảng + dữ liệu mẫu lần đầu. q(text, params) chạy trên một kết nối riêng.
// Toàn bộ nằm trong 1 giao dịch với khoá pg_advisory_xact_lock: khoá tự nhả khi giao dịch kết thúc,
// nên vẫn đúng khi đi qua cổng gộp kết nối (pooler) của Neon. Nhiều máy chủ khởi động cùng lúc thì chỉ một máy tạo dữ liệu.
async function init(q) {
  await q('BEGIN');
  try {
    await q("SET LOCAL lock_timeout = '20s'");
    await q('SELECT pg_advisory_xact_lock(7311)');
    await q(SCHEMA);
    const r = await q('SELECT COUNT(*) AS c FROM users');
    if (Number(r.rows[0].c) === 0) {
      for (const st of buildSeed()) await q(toPg(st.sql), cleanArgs(st.args));
      // Dữ liệu mẫu có sẵn id → đặt lại bộ đếm id tự tăng
      for (const t of SERIAL_TABLES) await q(`SELECT setval(pg_get_serial_sequence('${t}','id'), GREATEST((SELECT COALESCE(MAX(id),0) FROM ${t}),1))`);
    }
    await q('COMMIT');
  } catch (e) {
    await q('ROLLBACK').catch(() => {});
    throw e;
  }
}

/* Kết nối: Neon/PostgreSQL qua pg.Pool, hoặc PGlite (file trên máy) khi chạy thử */
async function backend() {
  if (globalThis.__gogiBackend) return globalThis.__gogiBackend;
  const url = pgUrl();
  let be;
  if (url) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const pool = new pg.Pool({
      connectionString: url, max: 6, idleTimeoutMillis: 10000, connectionTimeoutMillis: 15000,
      statement_timeout: 20000, query_timeout: 25000, ssl: local ? false : { rejectUnauthorized: false },
    });
    pool.on('error', () => {});
    be = {
      query: (text, params) => pool.query(text, params),
      async tx(fn) {
        // Giao dịch "serializable": hai máy bấm cùng lúc thì một máy tự thử lại
        for (let attempt = 0; ; attempt++) {
          const c = await pool.connect();
          try {
            await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
            const result = await fn((t, p) => c.query(t, p));
            await c.query('COMMIT');
            return result;
          } catch (e) {
            await c.query('ROLLBACK').catch(() => {});
            if ((e.code === '40001' || e.code === '40P01') && attempt < 4) { await new Promise((r) => setTimeout(r, 30 + Math.random() * 120)); continue; }
            throw e;
          } finally { c.release(); }
        }
      },
      async init() {
        const c = await pool.connect();
        try { await init((t, p) => c.query(t, p)); } finally { c.release(); }
      },
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const fs = await import('fs');
    const dir = process.env.DB_PATH || 'data/pgdata';
    fs.mkdirSync(dir, { recursive: true });
    const db = await PGlite.create(dir, { parsers: { 20: (v) => Number(v), 1700: (v) => Number(v) } });
    const norm = (rs) => ({ rows: rs.rows, rowCount: rs.affectedRows ?? rs.rows.length });
    const run = (exec, t, p) => ((p && p.length) || !/;\s*\S/.test(t) ? exec.query(t, p || []) : exec.exec(t).then((a) => a[a.length - 1] || { rows: [] })).then(norm);
    be = {
      query: (t, p) => run(db, t, p),
      tx: (fn) => db.transaction((tx) => fn((t, p) => run(tx, t, p))),
      init: () => init((t, p) => {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK|SET LOCAL)|pg_advisory/i.test(t)) return Promise.resolve({ rows: [] }); // PGlite chạy một mình
        return run(db, t, p);
      }),
    };
  }
  globalThis.__gogiBackend = be;
  return be;
}

export async function getDb() {
  const be = await backend();
  if (!globalThis.__gogiReady) globalThis.__gogiReady = be.init().catch((e) => { globalThis.__gogiReady = null; throw e; });
  await globalThis.__gogiReady;
  return wrap(be.query);
}

/* Chạy fn trong 1 giao dịch (transaction) – fn nhận đối tượng db giống getDb() */
export async function withTx(fn) {
  await getDb();
  const be = await backend();
  return be.tx((q) => fn(wrap(q)));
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

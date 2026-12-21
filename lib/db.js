import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'data', 'gogi.db');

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
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY, session_id INTEGER, bill_code TEXT, table_id INTEGER, created_at INTEGER,
  items TEXT, all_five INTEGER, is_read INTEGER DEFAULT 0
);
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

function seed(db) {
  const now = Date.now();
  const hasSettings = db.prepare('SELECT COUNT(*) c FROM settings').get().c;
  if (!hasSettings) {
    const ins = db.prepare('INSERT INTO settings(key,value) VALUES(?,?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  }
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c) return;

  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@gogi.vn').toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
  const insUser = db.prepare('INSERT INTO users(email,name,role,password_hash,phone,shift_rate,created_at) VALUES(?,?,?,?,?,?,?)');
  insUser.run(adminEmail, 'Chủ quán', 'admin', bcrypt.hashSync(adminPass, 10), '0900000000', null, now);
  const staffHash = bcrypt.hashSync('123456', 10);
  const staffIds = [
    insUser.run('lan@gogi.vn', 'Nguyễn Thị Lan', 'staff', staffHash, '0901111111', null, now).lastInsertRowid,
    insUser.run('minh@gogi.vn', 'Trần Văn Minh', 'staff', staffHash, '0902222222', 30000, now).lastInsertRowid,
    insUser.run('hoa@gogi.vn', 'Lê Thu Hoa', 'staff', null, '0903333333', null, now).lastInsertRowid,
  ];

  // Ca làm
  const insShift = db.prepare('INSERT INTO shift_types(name,start_time,end_time,pay) VALUES(?,?,?,?)');
  const shiftIds = [
    insShift.run('Ca sáng', '09:00', '14:00', 150000).lastInsertRowid,
    insShift.run('Ca chiều', '14:00', '18:00', 130000).lastInsertRowid,
    insShift.run('Ca tối', '17:00', '23:00', 200000).lastInsertRowid,
  ];

  // Kho
  const insInv = db.prepare('INSERT INTO inventory(name,unit,quantity,min_quantity,group_name,cost,updated_at) VALUES(?,?,?,?,?,?,?)');
  const inv = {};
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
  for (const [key, ...r] of invRows) inv[key] = insInv.run(...r, now).lastInsertRowid;

  // Danh mục + món
  const insCat = db.prepare('INSERT INTO categories(name,icon,sort) VALUES(?,?,?)');
  const cats = {
    bo: insCat.run('Thịt bò', '🐮', 1).lastInsertRowid,
    heo: insCat.run('Thịt heo', '🐷', 2).lastInsertRowid,
    lau: insCat.run('Lẩu', '🍲', 3).lastInsertRowid,
    kem: insCat.run('Món ăn kèm', '🍚', 4).lastInsertRowid,
    uong: insCat.run('Đồ uống', '🍺', 5).lastInsertRowid,
  };
  const insDish = db.prepare(`INSERT INTO dishes(category_id,name,price,emoji,description,unit,inventory_id,inventory_qty,sort)
    VALUES(?,?,?,?,?,?,?,?,?)`);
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
  dishes.forEach((d, i) => insDish.run(...d, i));

  // Bàn 1..20
  const insTable = db.prepare('INSERT INTO tables(id,name,token,seats) VALUES(?,?,?,?)');
  for (let i = 1; i <= 20; i++) insTable.run(i, `Bàn ${i}`, crypto.randomBytes(6).toString('hex'), i % 5 === 0 ? 8 : 4);

  // Lịch làm mẫu cho tháng hiện tại
  const insWork = db.prepare('INSERT INTO work_shifts(user_id,date,shift_type_id,status,pay) VALUES(?,?,?,?,?)');
  const today = new Date(now + 7 * 3600e3);
  const y = today.getUTCFullYear(), m = today.getUTCMonth();
  const shiftRow = db.prepare('SELECT * FROM shift_types WHERE id=?');
  for (let d = 1; d <= today.getUTCDate(); d++) {
    const date = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    staffIds.forEach((uid, idx) => {
      if ((d + idx) % 7 === 0) return; // nghỉ 1 ngày/tuần
      const st = shiftIds[(d + idx) % 3];
      const rate = idx === 1 ? 30000 : null;
      const pay = computePay(shiftRow.get(st), rate);
      insWork.run(uid, date, st, d < today.getUTCDate() ? 'done' : 'scheduled', pay);
    });
  }

  if (process.env.SEED_DEMO !== '0') seedDemoRevenue(db, staffIds);
}

function seedDemoRevenue(db, staffIds) {
  const dishes = db.prepare('SELECT id,name,price FROM dishes').all();
  const insS = db.prepare(`INSERT INTO table_sessions(table_id,bill_code,status,opened_at,opened_by_type,opened_by_user_id,closed_at,closed_by_user_id,subtotal,discount,total,demo)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,1)`);
  const insO = db.prepare('INSERT INTO orders(session_id,created_at,by_type,by_user_id,seen) VALUES(?,?,?,?,1)');
  const insI = db.prepare('INSERT INTO order_items(order_id,session_id,dish_id,name,price,qty) VALUES(?,?,?,?,?,?)');
  const upd = db.prepare('UPDATE table_sessions SET subtotal=?, total=?, bill_code=? WHERE id=?');
  let seedRand = 42;
  const rnd = () => ((seedRand = (seedRand * 16807) % 2147483647) / 2147483647);
  const now = Date.now();
  for (let day = 400; day >= 0; day--) {
    const weekend = new Date(now - day * 864e5).getUTCDay() % 6 === 0;
    const bills = Math.floor((day > 60 ? 6 : 10) + rnd() * 8 + (weekend ? 8 : 0));
    for (let b = 0; b < bills; b++) {
      const open = now - day * 864e5 + (rnd() * 6 - 3) * 3600e3;
      const close = open + (60 + rnd() * 60) * 60e3;
      if (close > now - 10 * 60e3) continue; // hôm nay: chỉ tạo bill đã đóng trước giờ hiện tại
      const staff = rnd() < 0.4;
      const uid = staff ? staffIds[Math.floor(rnd() * staffIds.length)] : null;
      const sid = insS.run(1 + Math.floor(rnd() * 20), '', 'paid', open, staff ? 'staff' : 'guest', uid, close, staffIds[0], 0, 0, 0).lastInsertRowid;
      const oid = insO.run(sid, open + 120e3, staff ? 'staff' : 'guest', uid).lastInsertRowid;
      let sub = 0;
      const n = 3 + Math.floor(rnd() * 5);
      for (let k = 0; k < n; k++) {
        const d = dishes[Math.floor(Math.pow(rnd(), 1.3) * dishes.length)];
        const q = 1 + Math.floor(rnd() * 3);
        insI.run(oid, sid, d.id, d.name, d.price, q);
        sub += d.price * q;
      }
      upd.run(sub, sub, billCode(sid, close), sid);
    }
  }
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

export function getDb() {
  if (!globalThis.__gogiDb) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.exec(SCHEMA);
    db.transaction(() => seed(db))();
    globalThis.__gogiDb = db;
  }
  return globalThis.__gogiDb;
}

export function getSettings() {
  const rows = getDb().prepare('SELECT key,value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = r.value;
  return s;
}

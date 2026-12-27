import fs from 'fs';
import pg from 'pg';

// Xoá toàn bộ dữ liệu. Lần chạy web tiếp theo sẽ tự tạo lại dữ liệu mẫu.
const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (url) {
  const c = new pg.Client({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  await c.connect();
  const tables = ['settings', 'users', 'sessions', 'categories', 'inventory', 'inventory_log', 'dishes', 'tables', 'table_sessions', 'orders', 'order_items', 'feedback', 'session_devices', 'shift_types', 'work_shifts'];
  await c.query(`DROP TABLE IF EXISTS ${tables.join(',')} CASCADE`);
  await c.end();
  console.log('Đã xoá dữ liệu trên PostgreSQL / Neon.');
} else {
  const p = process.env.DB_PATH || 'data/pgdata';
  fs.rmSync(p, { recursive: true, force: true });
  console.log('Đã xoá dữ liệu ' + p);
}

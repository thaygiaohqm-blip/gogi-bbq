import fs from 'fs';
import { createClient } from '@libsql/client';

// Xoá toàn bộ dữ liệu. Lần chạy web tiếp theo sẽ tự tạo lại dữ liệu mẫu.
const url = process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL;
if (url) {
  const c = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  const tables = ['settings', 'users', 'sessions', 'categories', 'inventory', 'inventory_log', 'dishes', 'tables', 'table_sessions', 'orders', 'order_items', 'feedback', 'shift_types', 'work_shifts'];
  for (const t of tables) await c.execute(`DROP TABLE IF EXISTS ${t}`);
  console.log('Đã xoá dữ liệu trên Turso.');
} else {
  const p = process.env.DB_PATH || 'data/gogi.db';
  for (const f of [p, p + '-wal', p + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
  console.log('Đã xoá file dữ liệu ' + p);
}

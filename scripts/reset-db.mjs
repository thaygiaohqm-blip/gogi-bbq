import fs from 'fs';
import path from 'path';
const p = process.env.DB_PATH || path.join(process.cwd(), 'data', 'gogi.db');
for (const f of [p, p + '-wal', p + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
console.log('Đã xoá dữ liệu. Lần chạy tiếp theo sẽ tạo lại dữ liệu mẫu.');

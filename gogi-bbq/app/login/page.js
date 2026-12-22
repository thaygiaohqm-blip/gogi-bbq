'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, Mascot, useToast } from '@/components/ui';

export default function Login() {
  const router = useRouter();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = setup ? await api('auth/setup', { method: 'POST', body: { email, password, name } }) : await api('auth/login', { method: 'POST', body: { email, password } });
      if (r.needSetup) { setSetup(true); toast('Lần đầu đăng nhập: hãy tạo mật khẩu cho tài khoản này', 'ok'); return; }
      const next = new URLSearchParams(window.location.search).get('next');
      router.replace(next && next.startsWith('/') ? next : '/quan-ly');
    } catch (err) { toast(err.message, 'err'); } finally { setBusy(false); }
  };

  return (
    <div className="auth-box">
      <div className="center"><Mascot size={110} /></div>
      <form className="card col" onSubmit={submit}>
        <h1 className="center">{setup ? 'Tạo mật khẩu' : 'Đăng nhập'}</h1>
        <p className="muted small center" style={{ marginTop: -6 }}>
          {setup ? 'Tài khoản của bạn đã được quản lý cấp quyền. Hãy đặt mật khẩu để bắt đầu.' : 'Dành cho nhân viên và quản lý. Tên đăng nhập phải được quản lý cấp quyền trước.'}
        </p>
        <div className="field"><label>Tên đăng nhập hoặc email</label><input type="text" required value={email} onChange={(e) => setEmail(e.target.value.trim())} disabled={setup} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Vd: NguyenvanA" /></div>
        {setup && <div className="field"><label>Tên hiển thị</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Nguyễn Văn A" /></div>}
        <div className="field"><label>{setup ? 'Mật khẩu mới (ít nhất 6 ký tự)' : 'Mật khẩu'}</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={setup ? 'new-password' : 'current-password'} /></div>
        <button className="btn green lg block" disabled={busy}>{busy ? 'Đang xử lý…' : setup ? 'Lưu & vào làm việc' : 'Đăng nhập 🔥'}</button>
        {setup && <button type="button" className="btn ghost sm" onClick={() => setSetup(false)}>← Quay lại</button>}
      </form>
    </div>
  );
}

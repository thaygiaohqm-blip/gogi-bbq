'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export async function api(path, { method = 'GET', body } = {}) {
  // Không chờ mãi: quá 30 giây thì báo lỗi để người dùng bấm thử lại
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl && setTimeout(() => ctl.abort(), 30000);
  let res;
  try {
    res = await fetch('/api/' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: ctl?.signal,
    });
  } catch (e) {
    throw new Error(e?.name === 'AbortError' ? 'Máy chủ phản hồi quá lâu, vui lòng thử lại' : 'Mất kết nối mạng, vui lòng thử lại');
  } finally { if (timer) clearTimeout(timer); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Có lỗi xảy ra');
    err.status = res.status;
    throw err;
  }
  return data;
}

export const money = (n) => (Math.round(n || 0)).toLocaleString('vi-VN') + 'đ';
export const shortMoney = (n) => {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.0', '') + ' tỷ';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.0', '') + ' tr';
  if (n >= 1e3) return Math.round(n / 1e3) + 'k';
  return String(n);
};
export const fmtTime = (ts) => new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
export const fmtDateTime = (ts) => new Date(ts).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' });
export const minsAgo = (ts, now = Date.now()) => {
  const m = Math.max(0, Math.floor((now - ts) / 60000));
  if (m < 60) return `${m} phút`;
  return `${Math.floor(m / 60)}g${String(m % 60).padStart(2, '0')}`;
};

/* Linh vật: miếng thịt nướng dễ thương trên vỉ */
export function Mascot({ size = 90, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" style={style} aria-hidden="true">
      <ellipse cx="60" cy="104" rx="44" ry="8" fill="#4e2e19" opacity=".18" />
      <path d="M22 72 Q60 92 98 72 L92 96 Q60 108 28 96 Z" fill="#4e2e19" />
      <ellipse cx="60" cy="72" rx="40" ry="14" fill="#7a4a2a" stroke="#4e2e19" strokeWidth="3" />
      <g stroke="#4e2e19" strokeWidth="2" opacity=".55">
        <line x1="30" y1="72" x2="90" y2="72" /><line x1="36" y1="64" x2="84" y2="64" /><line x1="36" y1="80" x2="84" y2="80" />
      </g>
      <path d="M30 58 Q34 26 62 26 Q92 26 92 56 Q92 70 60 70 Q30 70 30 58 Z" fill="#f28b6b" stroke="#4e2e19" strokeWidth="3" />
      <path d="M40 40 Q56 34 72 40 M42 50 Q60 44 82 50" stroke="#fff3e6" strokeWidth="4" fill="none" strokeLinecap="round" />
      <circle cx="50" cy="56" r="3.5" fill="#4e2e19" /><circle cx="72" cy="56" r="3.5" fill="#4e2e19" />
      <path d="M56 61 Q61 66 66 61" stroke="#4e2e19" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <circle cx="44" cy="61" r="4" fill="#ff6b6b" opacity=".5" /><circle cx="78" cy="61" r="4" fill="#ff6b6b" opacity=".5" />
      <path d="M48 20 Q44 12 50 6 M62 18 Q58 10 64 4 M76 20 Q72 12 78 6" stroke="#bfae9f" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M96 30 l4 -8 l4 8 l-4 3z" fill="#ffd23f" stroke="#4e2e19" strokeWidth="1.5" />
    </svg>
  );
}

export function Stars({ value = 0, onChange, readOnly }) {
  return (
    <span className={'stars' + (readOnly ? ' ro' : '')}>
      {[1, 2, 3, 4, 5].map((i) => (
        <button type="button" key={i} className={'star' + (i <= value ? ' on' : '')} onClick={readOnly ? undefined : () => onChange?.(i === value ? 0 : i)} aria-label={`${i} sao`}>
          ⭐
        </button>
      ))}
    </span>
  );
}

export function Modal({ open, onClose, title, children, footer }) {
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="sheet">
        <div className="row between mb">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="icon-btn minus" onClick={onClose} aria-label="Đóng">×</button>
        </div>
        {children}
        {footer && <div className="row mt" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>{footer}</div>}
      </div>
    </div>
  );
}

export function Avatar({ user, size }) {
  const cls = 'avatar' + (size === 'lg' ? ' lg' : '');
  if (user?.avatar) return <img className={cls} src={user.avatar} alt={user.name || ''} />;
  const initials = (user?.name || user?.email || '?').split(' ').filter(Boolean).slice(-1)[0]?.[0]?.toUpperCase() || '?';
  return <span className={cls}>{initials}</span>;
}

/* Toast */
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, kind = '') => {
    const id = Math.random();
    setItems((x) => [...x, { id, text, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">{items.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function usePolling(fn, ms, deps = []) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    let alive = true;
    // Không làm mới khi màn hình đang ẩn (tắt màn hình, chuyển tab) để đỡ tốn lượt đọc dữ liệu
    const tick = () => alive && document.visibilityState !== 'hidden' && saved.current();
    tick();
    const t = setInterval(tick, ms);
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/* Âm báo "ting ting" khi có order mới */
export function playDing() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.4);
    });
  } catch {}
}

/* Thu nhỏ ảnh trước khi lưu (avatar, ảnh món) */
export function resizeImage(file, max = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function DishPic({ dish, size }) {
  const st = size ? { width: size, height: size, fontSize: size * 0.58 } : undefined;
  return <div className="dish-pic" style={st}>{dish.image ? <img src={dish.image} alt={dish.name} /> : dish.emoji || '🍽️'}</div>;
}

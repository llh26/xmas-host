// 聖誕裝飾：燈串、下雪、揭曉時的彩帶。全部尊重「減少動態效果」的系統設定。
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 在元素底部掛一串燈泡 */
export function lights(el) {
  if (!el || el.querySelector(':scope > .lights')) return;
  const box = document.createElement('div');
  box.className = 'lights';
  box.setAttribute('aria-hidden', 'true');
  const n = Math.ceil(Math.max(window.innerWidth, 1600) / 44) + 2;
  box.innerHTML = Array.from({ length: n }, (_, i) => `<i style="--d:${((i * 0.37) % 2.6).toFixed(2)}s"></i>`).join('');
  el.append(box);
}

/** 在元素裡下雪（可以重複呼叫，不會重複建立） */
export function snow(el, { density = 1 } = {}) {
  if (!el || el.querySelector(':scope > canvas.snow')) return;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  const c = document.createElement('canvas');
  c.className = 'snow';
  c.setAttribute('aria-hidden', 'true');
  el.prepend(c);
  const ctx = c.getContext('2d');
  let w = 0, h = 0, flakes = [], raf = 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const make = (y) => ({
    x: Math.random() * w,
    y: y ?? Math.random() * h,
    r: 0.8 + Math.random() * 2.2,
    vy: 0.25 + Math.random() * 0.6,
    phase: Math.random() * Math.PI * 2,
    sway: 0.3 + Math.random() * 0.7,
    a: 0.45 + Math.random() * 0.5,
  });
  const resize = () => {
    w = el.clientWidth; h = el.clientHeight;
    c.width = w * dpr; c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(140, Math.round((w * h) / 9000 * density));
    flakes = Array.from({ length: count }, () => make());
    if (reduceMotion()) draw(0);
  };
  const draw = (t) => {
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      ctx.globalAlpha = f.a;
      ctx.beginPath();
      ctx.arc(f.x + Math.sin(t / 1400 + f.phase) * 6 * f.sway, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
  const tick = (t) => {
    if (!c.isConnected) { ro.disconnect(); return; } // 畫面重繪後舊的雪就停掉
    for (const f of flakes) {
      f.y += f.vy;
      if (f.y - f.r > h) Object.assign(f, make(-4));
    }
    draw(t);
    raf = requestAnimationFrame(tick);
  };
  const ro = new ResizeObserver(() => { if (c.isConnected) resize(); else ro.disconnect(); });
  resize();
  ro.observe(el);
  if (reduceMotion()) return;
  raf = requestAnimationFrame(tick);
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf);
    if (!document.hidden && c.isConnected) raf = requestAnimationFrame(tick);
  });
}

/** 從某個元素的位置噴出金色、紅色、綠色的彩帶 */
export function burst(fromEl) {
  if (reduceMotion()) return;
  const c = document.createElement('canvas');
  c.className = 'burst';
  document.body.append(c);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = innerWidth, H = innerHeight;
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = fromEl?.getBoundingClientRect();
  const ox = r ? r.left + Math.min(r.width, 320) / 2 : W / 2;
  const oy = r ? r.top + r.height / 2 : H / 2;
  const colors = ['#f2c75c', '#ffe08a', '#e0303a', '#ffffff', '#4fc985'];
  const parts = Array.from({ length: 140 }, () => {
    const ang = Math.random() * Math.PI * 2, sp = 4 + Math.random() * 9;
    return { x: ox, y: oy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 4, w: 5 + Math.random() * 6, h: 3 + Math.random() * 4,
      rot: Math.random() * 6, vr: (Math.random() - .5) * .4, col: colors[(Math.random() * colors.length) | 0], star: Math.random() < .25 };
  });
  const start = performance.now();
  const frame = (t) => {
    const k = (t - start) / 2200;
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.22; p.vx *= 0.985; p.vy *= 0.985;
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.col;
      if (p.star) {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) { const rr = i % 2 ? 2.4 : 6; const a = (i * Math.PI) / 5; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
        ctx.fill();
      } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (k < 1) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}

/** 每一頁共用：頂部燈串 */
export function decorate() {
  lights(document.querySelector('.topbar'));
}

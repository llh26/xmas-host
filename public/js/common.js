import { snow, decorate } from '/js/festive.js';
// 共用工具：API 呼叫、時間格式、倒數、本機記錄、提示訊息
export const TZ = 'Asia/Taipei';
let serverOffset = 0;

export async function api(action, body = {}) {
  let res, data;
  try {
    res = await fetch('/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
    });
    data = await res.json();
  } catch {
    throw new Error('連不上伺服器，請檢查網路後再試一次。');
  }
  if (data?.now) serverOffset = Date.parse(data.now) - Date.now();
  if (!res.ok) {
    const e = new Error(data?.error || '發生錯誤');
    e.status = res.status;
    throw e;
  }
  return data;
}

export const now = () => Date.now() + serverOffset;

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const fmt = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
export const fmtTime = (iso) => fmt.format(new Date(iso));
const fmtClock = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const fmtShort = (iso) => fmtClock.format(new Date(iso));

/** ISO（UTC）→ datetime-local 的台北時間字串 */
export function toLocalInput(iso) {
  const d = new Date(Date.parse(iso) + 8 * 3600_000);
  return d.toISOString().slice(0, 16);
}
/** datetime-local 的台北時間 → ISO */
export function fromLocalInput(v) {
  if (!v) return '';
  return new Date(`${v}:00+08:00`).toISOString();
}

/** 每秒更新的倒數 */
export function startCountdown(el, targetIso, { onDone } = {}) {
  let done = false;
  const tick = () => {
    const ms = Date.parse(targetIso) - now();
    if (ms <= 0) {
      el.innerHTML = '時間到';
      if (!done) { done = true; onDone?.(); }
      return;
    }
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    const cell = (n, u) => `<span class="cd-cell">${n}<span class="u">${u}</span></span>`;
    el.innerHTML = (d ? cell(d, '天') : '') + cell(p(h), '時') + cell(p(m), '分') + cell(p(sec), '秒');
  };
  tick();
  const id = setInterval(tick, 1000);
  return () => clearInterval(id);
}

// ── 本機記錄（這台瀏覽器加入過哪些活動） ──
const KEY = 'xmas-host.events';
export function savedEvents() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}
export function rememberEvent(entry) {
  try {
    const list = savedEvents().filter((e) => e.token !== entry.token);
    list.unshift({ ...entry, savedAt: new Date().toISOString() });
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 20)));
  } catch { /* 無痕模式等情況存不了，沒關係，連結本身就能用 */ }
}

export const tokenFromHash = () => decodeURIComponent(location.hash.replace(/^#/, ''));
export const linkFor = (kind, token) => `${location.origin}/${kind}#${token}`;

// ── 提示訊息 ──
export function toast(msg, { error = false, ms = 3800 } = {}) {
  let box = document.getElementById('toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  const t = document.createElement('div');
  t.className = `toast${error ? ' err' : ''}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

/** 按鈕執行中的狀態 */
export async function busy(btn, fn, label) {
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${esc(label || '處理中…')}`;
  try { return await fn(); }
  catch (e) { toast(e.message, { error: true, ms: 6000 }); }
  finally { btn.disabled = false; btn.innerHTML = old; }
}

export function wireCopy(root = document) {
  for (const b of root.querySelectorAll('[data-copy]')) {
    b.addEventListener('click', async () => {
      const input = document.getElementById(b.dataset.copy);
      try { await navigator.clipboard.writeText(input.value); }
      catch { input.select(); document.execCommand('copy'); }
      toast('已複製');
    });
  }
}

export const PHASE_TEXT = {
  fill: { label: '距離填寫截止', target: 'deadlineAt' },
  locked: { label: '填寫已截止，等主辦人抽籤', target: null },
  prep: { label: '距離活動開始', target: 'startsAt' },
  live: { label: '活動進行中', target: null },
};

export const BRAND_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2L8.8 4.8 11 4.5z" fill="#f2c75c"/><path d="M12 8l4 5h-2l4.5 5.5H14V21h-4v-2.5H5.5L10 13H8z" fill="#5fbf86"/><circle cx="10" cy="14.6" r="1" fill="#ff4d55"/><circle cx="14.2" cy="16.8" r="1" fill="#f2c75c"/></svg>`;

export function renderBand(el, event) {
  const ph = PHASE_TEXT[event.phase];
  el.innerHTML = `
    <div class="wrap">
      <div>
        <div class="countdown-label">${esc(ph.label)}</div>
        <div class="countdown" id="cd">${ph.target ? '' : (event.phase === 'live' ? '<span class="cd-cell" style="padding:8px 14px">🎄 派對開始</span>' : '')}</div>
      </div>
      <div class="row">
        ${event.meetUrl ? `<a class="btn primary" href="${esc(event.meetUrl)}" target="_blank" rel="noopener noreferrer">加入會議</a>` : '<span class="muted" style="color:#b8cdbf">主辦人還沒設定會議連結</span>'}
      </div>
    </div>`;
  snow(el, { density: 0.8 });
  if (ph.target) return startCountdown(el.querySelector('#cd'), event[ph.target], { onDone: () => setTimeout(() => location.reload(), 1500) });
  return () => {};
}

// 每一頁載入時掛上燈串
decorate();

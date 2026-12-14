import { $, $$, api, busy, esc, toast, tokenFromHash } from '/js/common.js';
import { lights, snow, burst } from '/js/festive.js';

lights($('.bar'));

const token = tokenFromHash();
const pdfjsLib = window.pdfjsLib;
if (pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';

let s = null;               // liveState
let fresh = null;           // 剛揭曉的東西，用來播放一次動畫
const slide = { open: false, doc: null, page: 1, forId: null, rendering: false, pending: null };

const current = () => s.order[s.idx];

async function load() {
  if (!token) { $('#stage').innerHTML = '<p>網址裡沒有管理連結的代碼。</p>'; return; }
  try { s = await api('liveState', { token }); }
  catch (e) { $('#stage').innerHTML = `<h2>打不開主持頁</h2><p>${esc(e.message)}</p>`; return; }
  $('#back').href = `/host#${token}`;
  render();
}

async function update(body) {
  s = await api('liveUpdate', { token, ...body });
  render();
}

function render() {
  $('#title').textContent = s.event.name;
  document.title = `主持：${s.event.name}`;
  $('#rehearsal').hidden = !s.rehearsal;
  const meet = $('#meet');
  meet.hidden = !s.event.meetUrl;
  meet.href = s.event.meetUrl || '#';
  $$('[data-seg]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.seg === s.seg)));
  $('#order').innerHTML = s.order.map((p, i) =>
    `<li><button data-idx="${i}" aria-current="${i === s.idx}">${esc(p.nickname)}</button></li>`).join('');
  $$('#order button').forEach((b) => b.addEventListener('click', () => go(Number(b.dataset.idx))));
  if (!s.order.length) { $('#stage').innerHTML = '<p>沒有參加配對的人。</p>'; return; }
  if (s.seg === 'share') renderShare(); else renderGift();
  snow($('#stage'), { density: 0.6 });
  if (fresh === 'santa') burst($('.santa-reveal'));
  fresh = null;
}

function go(idx) {
  closeSlides();
  update({ op: 'goto', idx }).catch((e) => toast(e.message, { error: true }));
}

function navButtons() {
  return `<div class="row" style="margin-top:auto;padding-top:28px">
    <button class="btn" id="prev" ${s.idx === 0 ? 'disabled' : ''}>上一位</button>
    <button class="btn" id="next" ${s.idx >= s.order.length - 1 ? 'disabled' : ''}>下一位</button>
    <span class="muted" style="color:#8d9aad">第 ${s.idx + 1} 位，共 ${s.order.length} 位</span>
  </div>`;
}
function wireNav() {
  $('#prev')?.addEventListener('click', () => go(s.idx - 1));
  $('#next')?.addEventListener('click', () => go(s.idx + 1));
}

// ───────────── 近況分享 ─────────────
function renderShare() {
  const p = current();
  $('#stage').innerHTML = `
    <div class="who-small">下一位上台分享</div>
    <p class="mc">${esc(p.mcLine) || '<span style="color:#8d9aad">（還沒有串場詞，可以到管理頁生成）</span>'}</p>
    <h1 class="presenter">${esc(p.nickname)}</h1>
    <div class="row">
      ${p.hasSlide ? '<button class="btn primary" id="openSlides">開始簡報</button>' : `<span style="color:#c4cedb">${esc(p.nickname)} 沒有上傳簡報，請他在會議裡自己分享螢幕。</span>`}
    </div>
    ${p.hasSlide ? '<p class="hint">簡報中用鍵盤左右鍵翻頁，Esc 結束。</p>' : ''}
    ${navButtons()}
    <div class="slides" id="slides" hidden>
      <canvas id="canvas" aria-label="簡報"></canvas>
      <div class="sbar"><span id="pageNo"></span><span class="spacer" style="flex:1"></span>
        <button class="btn small ghost-light" id="prevPage">上一頁</button>
        <button class="btn small ghost-light" id="nextPage">下一頁</button>
        <button class="btn small ghost-light" id="closeSlides">結束簡報</button></div>
    </div>`;
  wireNav();
  $('#openSlides')?.addEventListener('click', (e) => busy(e.currentTarget, openSlides, '載入簡報…'));
  $('#prevPage').addEventListener('click', () => turn(-1));
  $('#nextPage').addEventListener('click', () => turn(1));
  $('#closeSlides').addEventListener('click', closeSlides);
  if (slide.open && slide.forId === p.id) { $('#slides').hidden = false; renderPage(); }
}

async function openSlides() {
  const p = current();
  if (!pdfjsLib) throw new Error('簡報元件載入失敗，請重新整理頁面，或請同學自己分享螢幕。');
  if (slide.forId !== p.id || !slide.doc) {
    const r = await api('liveSlideUrl', { token, participantId: p.id });
    if (!r.url) throw new Error('找不到簡報檔，請同學自己分享螢幕。');
    try {
      slide.doc = await pdfjsLib.getDocument({ url: r.url }).promise;
    } catch {
      throw new Error('這份 PDF 打不開，請同學自己分享螢幕。');
    }
    slide.forId = p.id;
    slide.page = 1;
  }
  slide.open = true;
  $('#slides').hidden = false;
  await renderPage();
}

function closeSlides() {
  slide.open = false;
  const el = $('#slides');
  if (el) el.hidden = true;
}

async function renderPage() {
  if (!slide.doc) return;
  if (slide.rendering) { slide.pending = slide.page; return; }
  slide.rendering = true;
  try {
    const page = await slide.doc.getPage(slide.page);
    const canvas = $('#canvas');
    const box = $('#slides');
    const availW = box.clientWidth;
    const availH = box.clientHeight - 48;
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(availW / base.width, availH / base.height);
    const dpr = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: scale * dpr });
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    $('#pageNo').textContent = `${slide.page} / ${slide.doc.numPages}`;
  } finally {
    slide.rendering = false;
    if (slide.pending && slide.pending !== slide.page) { slide.page = slide.pending; slide.pending = null; renderPage(); }
    else slide.pending = null;
  }
}

function turn(d) {
  if (!slide.doc || !slide.open) return;
  const n = Math.min(Math.max(1, slide.page + d), slide.doc.numPages);
  if (n === slide.page) return;
  slide.page = n;
  renderPage();
}

// ───────────── 拆禮物 ─────────────
const LVL = ['線索一・最難', '線索二', '線索三・最容易'];

function nextRevealStep(p) {
  if (p.expected === null) return 'expected';
  if (p.clues.length < p.clueTotal) return 'clue';
  if (p.santa === null) return 'santa';
  return null;
}

function renderGift() {
  const p = current();
  const step = nextRevealStep(p);
  const tags = Array.from({ length: Math.max(p.clueTotal, 0) }, (_, i) => {
    const t = p.clues[i];
    if (t === undefined) return `<div class="tag back"><span class="lvl">${LVL[i]}</span><span class="txt">還沒揭曉</span></div>`;
    const isFresh = fresh === `clue${i}`;
    return `<div class="tag${isFresh ? ' fresh' : ''}"><span class="lvl">${LVL[i]}</span><span class="txt">${esc(t)}</span></div>`;
  }).join('');

  $('#stage').innerHTML = `
    <div class="who-small">輪到這位拆禮物</div>
    <h1 class="presenter" style="font-size:clamp(2.4rem,6vw,4.4rem);margin-bottom:24px">${esc(p.nickname)}</h1>
    <div class="expect">
      <div class="q">${esc(p.nickname)} 覺得自己會收到</div>
      ${p.expected !== null ? `<div class="a">${esc(p.expected)}</div>` : '<button class="btn small" data-reveal="expected" style="margin-top:8px">揭曉</button>'}
    </div>
    ${p.clueTotal ? `<div class="tags">${tags}</div>` : '<p style="color:#c4cedb">這位 Santa 沒有準備線索，直接猜猜看吧。</p>'}
    ${p.santa !== null
      ? `<div class="who-small">送禮物的神秘 Santa 是</div><div class="santa-reveal${fresh === 'santa' ? ' fresh' : ''}">${esc(p.santa)}</div>`
      : ''}
    <div class="row">
      ${p.clues.length < p.clueTotal && p.expected !== null ? '<button class="btn primary" data-reveal="clue">揭曉下一條線索</button>' : ''}
      ${p.santa === null && (p.clues.length >= p.clueTotal || p.clueTotal === 0) && p.expected !== null ? '<button class="btn primary" data-reveal="santa">揭曉 Santa</button>' : ''}
      ${step === null ? '<button class="btn small" data-reveal="reset">重來這位</button>' : ''}
    </div>
    <p class="hint">${step ? '按空白鍵揭曉下一步。' : '這位全部揭曉了。'}</p>
    ${navButtons()}`;
  wireNav();
  $$('[data-reveal]').forEach((b) => b.addEventListener('click', () => reveal(b.dataset.reveal, b)));
}

async function reveal(what, btn) {
  const p = current();
  if (what === 'reset' && !confirm('要把這位的揭曉狀態重來嗎？')) return;
  const run = async () => {
    const before = p.clues.length;
    await api('liveUpdate', { token, op: 'reveal', participantId: p.id, what }).then((r) => { s = r; });
    fresh = what === 'clue' ? `clue${before}` : what;
    render();
  };
  if (btn) await busy(btn, run, '…'); else await run().catch((e) => toast(e.message, { error: true }));
}

// ───────────── 鍵盤 ─────────────
document.addEventListener('keydown', (e) => {
  if (!s || e.target.closest('input, textarea, select')) return;
  if (slide.open) {
    if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); turn(1); }
    else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); turn(-1); }
    else if (e.key === 'Escape') closeSlides();
    return;
  }
  if (s.seg === 'gift' && e.key === ' ' && !e.target.closest('button')) {
    e.preventDefault();
    const step = nextRevealStep(current());
    if (step) reveal(step);
  }
});
window.addEventListener('resize', () => { if (slide.open) renderPage(); });

$$('[data-seg]').forEach((b) => b.addEventListener('click', () => {
  closeSlides();
  update({ op: 'goto', seg: b.dataset.seg, idx: 0 }).catch((e) => toast(e.message, { error: true }));
}));
$('#shuffle').addEventListener('click', (e) => {
  if (!confirm('要重新隨機抽發表順序嗎？')) return;
  closeSlides();
  busy(e.currentTarget, () => update({ op: 'shuffle' }), '抽順序中…');
});

load();

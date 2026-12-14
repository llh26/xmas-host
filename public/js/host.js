import { $, $$, api, busy, esc, toast, fmtTime, toLocalInput, fromLocalInput, tokenFromHash, rememberEvent, renderBand, wireCopy, BRAND_SVG } from '/js/common.js';

$('#brand').insertAdjacentHTML('afterbegin', BRAND_SVG);
const token = tokenFromHash();
let state = null;
let stopCountdown = () => {};
let lastPhase = null;
const STYLES = { funny: '搞笑', warm: '溫馨', awards: '像頒獎典禮' };

async function load() {
  if (!token) { $('#loading').innerHTML = '<h2>網址裡沒有管理連結的代碼</h2><p>請打開建立活動時拿到的完整管理連結。</p>'; return; }
  try { state = await api('hostView', { token }); }
  catch (e) { $('#loading').innerHTML = `<h2>打不開管理頁</h2><p>${esc(e.message)}</p><a class="btn" href="/">回首頁</a>`; return; }
  rememberEvent({ role: 'host', token, code: state.event.code, name: state.event.name });
  render();
}

function render() {
  const ev = state.event;
  document.title = `管理：${ev.name}｜AI 聖誕派對主持人`;
  $('#evName').textContent = `${ev.name}（主辦人）`;
  if (lastPhase !== ev.phase || !$('#cd')) {
    stopCountdown();
    stopCountdown = renderBand($('#band'), ev);
    lastPhase = ev.phase;
  }
  $('#loading').hidden = true;
  $('#app').hidden = false;
  $('#code').textContent = ev.code;
  $('#invite').value = `${location.origin}/join/${ev.code}`;
  renderNext();
  renderPeople();
  renderMc();
  renderSettings();
}

function renderNext() {
  const ev = state.event;
  const ps = state.participants;
  const done = ps.filter((p) => p.completed).length;
  const box = $('#next');
  const demo = state.aiDemo ? '<div class="notice"><p>示範模式：伺服器還沒設定 <code>GROQ_API_KEY</code>，AI 功能會回傳範例資料。</p></div>' : '';

  if (ev.phase === 'fill') {
    box.innerHTML = `${demo}
      <h2>資料填寫中</h2>
      <p><strong style="font-size:1.4rem;font-family:var(--serif)">${done} / ${ps.length}</strong> 人填完資料。填寫會在 ${fmtTime(ev.deadlineAt)} 截止，截止後你就可以抽籤。</p>
      <p class="muted">沒填完的人不會參加配對，可以看下方名單去提醒他們。如果大家都填好了，可以提早截止。</p>
      <button class="btn" id="closeNow">現在截止填寫</button>`;
    $('#closeNow').addEventListener('click', (e) => {
      if (!confirm('截止後就不能再加入或修改資料了，確定嗎？')) return;
      busy(e.currentTarget, async () => { state = await api('hostUpdate', { token, deadlineAt: 'now' }); render(); toast('已截止填寫，可以抽籤了'); });
    });
  } else if (ev.phase === 'locked') {
    const enough = done >= 3;
    box.innerHTML = `${demo}
      <h2>可以抽籤了</h2>
      <p>${done} 人填完資料${ps.length - done ? `，${ps.length - done} 人沒填完（不會參加配對）` : ''}。</p>
      <p class="muted">抽籤會把填完的人隨機排成一圈，每個人送給下一位：不會抽到自己，也不會兩人互抽。結果只有每個人自己看得到，連你也看不到。</p>
      ${enough ? '' : '<div class="notice danger"><p>至少要 3 人填完才能抽籤。</p></div>'}
      <button class="btn primary" id="draw" ${enough ? '' : 'disabled'}>開始抽籤</button>`;
    $('#draw').addEventListener('click', (e) => {
      if (!confirm(`要用這 ${done} 人抽籤嗎？抽完就不能重抽。`)) return;
      busy(e.currentTarget, async () => {
        const r = await api('draw', { token });
        toast(`抽籤完成，${r.drawn} 人參加配對`);
        await refresh();
      }, '抽籤中…');
    });
  } else {
    const inDraw = ps.filter((p) => p.inDraw).length;
    box.innerHTML = `${demo}
      <h2>${ev.phase === 'live' ? '活動進行中' : '已抽籤，準備期'}</h2>
      <p>${inDraw} 人參加配對。大家現在可以看自己抽到誰、AI 禮物建議、做線索卡和上傳簡報。</p>
      <p class="muted">活動前記得先生成串場詞，並用主持頁彩排一次。活動當天在 Google Meet 分享「主持頁」這個分頁。</p>
      <a class="btn primary" href="/live#${encodeURIComponent(token)}" target="_blank" rel="noopener">打開主持頁</a>`;
  }
}

function renderPeople() {
  const ev = state.event;
  const drawn = ev.drawn;
  $('#people').innerHTML = state.participants.length
    ? state.participants.map((p) => {
      let badges = '';
      if (!drawn) badges = p.completed ? '<span class="badge ok">已填完</span>' : '<span class="badge warn">還沒填完</span>';
      else if (!p.inDraw) badges = '<span class="badge">沒有參加配對</span>';
      else {
        badges = `${p.clueReady ? '<span class="badge ok">線索已確認</span>' : '<span class="badge warn">線索未確認</span>'}
          ${p.hasSlide ? '<span class="badge ok">簡報已上傳</span>' : '<span class="badge">沒有簡報</span>'}`;
      }
      return `<li><span class="name">${esc(p.nickname)}</span>${badges}</li>`;
    }).join('')
    : '<li class="muted">還沒有人加入。把邀請連結貼到群組吧。</li>';
}

function renderMc() {
  const box = $('#mc');
  const ev = state.event;
  box.hidden = !ev.drawn;
  if (!ev.drawn) return;
  const people = state.participants.filter((p) => p.inDraw);
  const missing = people.filter((p) => !p.mcLine).length;
  box.innerHTML = `
    <h2>串場詞</h2>
    <p class="muted">活動當天介紹每位同學上台的開場白。AI 會參考每個人的「關於我」（勾選不用在串場的祕密不會給 AI）。先在這裡生成、讀過、改好，活動當天只讀取，不會現場呼叫 AI。</p>
    <div class="row" style="margin-bottom:16px">
      <label for="style" class="muted">風格</label>
      <select id="style" style="width:auto">${Object.entries(STYLES).map(([k, l]) => `<option value="${k}" ${k === ev.mcStyle ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn primary" id="genAll">${missing === people.length ? '全部生成' : missing ? `生成還沒有的 ${missing} 位` : '全部重新生成'}</button>
      <span class="muted" id="mcProgress" aria-live="polite"></span>
    </div>
    <div id="mcList">${people.map((p) => `
      <div class="field" data-id="${p.id}" style="margin-bottom:18px">
        <label for="mc-${p.id}" style="font-weight:600;display:block;margin-bottom:6px">${esc(p.nickname)}</label>
        <textarea id="mc-${p.id}" maxlength="200" placeholder="還沒生成">${esc(p.mcLine || '')}</textarea>
        <div class="row" style="margin-top:6px">
          <button class="btn small" data-act="gen">重新生成</button>
          <button class="btn small" data-act="save">儲存修改</button>
        </div>
      </div>`).join('')}</div>`;

  const style = () => $('#style').value;
  const genOne = async (id) => {
    const r = await api('mcGenerate', { token, participantId: id, style: style() });
    const p = state.participants.find((x) => x.id === id);
    p.mcLine = r.mcLine;
    $(`#mc-${id}`).value = r.mcLine;
  };
  $$('[data-act]', box).forEach((b) => b.addEventListener('click', () => {
    const id = b.closest('[data-id]').dataset.id;
    if (b.dataset.act === 'gen') busy(b, () => genOne(id), '生成中…');
    else busy(b, async () => {
      const r = await api('mcSave', { token, participantId: id, text: $(`#mc-${id}`).value });
      state.participants.find((x) => x.id === id).mcLine = r.mcLine;
      toast(r.sentences > 3 ? `已儲存（${r.sentences} 句，有點長）` : '已儲存');
    }, '儲存中…');
  }));
  // 批次生成：一個一個排隊送，避免撞到 Groq 每分鐘上限
  $('#genAll').addEventListener('click', (e) => {
    const all = missing === 0;
    if (all && !confirm('要用目前的風格把全部串場詞重新生成嗎？你改過的內容會被覆蓋。')) return;
    const targets = people.filter((p) => all || !p.mcLine);
    busy(e.currentTarget, async () => {
      let n = 0;
      for (const p of targets) {
        $('#mcProgress').textContent = `${++n} / ${targets.length}：${p.nickname}`;
        try { await genOne(p.id); }
        catch (err) { toast(`${p.nickname}：${err.message}`, { error: true }); }
      }
      $('#mcProgress').textContent = '完成';
      renderMc();
    }, '排隊生成中…');
  });
}

function renderSettings() {
  const ev = state.event;
  const f = $('#settings');
  const locked = ev.drawn;
  f.name.value = ev.name;
  f.deadlineAt.value = toLocalInput(ev.deadlineAt);
  f.startsAt.value = toLocalInput(ev.startsAt);
  f.budgetMin.value = ev.budgetMin;
  f.budgetMax.value = ev.budgetMax;
  f.meetUrl.value = ev.meetUrl;
  for (const n of ['name', 'deadlineAt', 'budgetMin', 'budgetMax']) f[n].disabled = locked;
  $('#settingsNote').textContent = locked ? '已經抽籤，只能修改會議連結和活動開始時間。' : '時間以台灣時間計算。';
}

$('#settings').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const body = { token, meetUrl: f.meetUrl.value.trim(), startsAt: fromLocalInput(f.startsAt.value) };
  if (!state.event.drawn) Object.assign(body, {
    name: f.name.value, deadlineAt: fromLocalInput(f.deadlineAt.value), budgetMin: f.budgetMin.value, budgetMax: f.budgetMax.value,
  });
  busy($('#saveSettings'), async () => {
    state = await api('hostUpdate', body);
    lastPhase = null;
    render();
    toast('設定已儲存');
  }, '儲存中…');
});

async function refresh() {
  try { state = await api('hostView', { token }); render(); } catch { /* 下次再試 */ }
}
// 填寫期每 30 秒更新完成名單（串場詞編輯中時不打斷）
setInterval(() => {
  if (document.hidden || !state) return;
  if (document.activeElement && document.activeElement.closest('#mc, #settings')) return;
  refresh();
}, 30000);

wireCopy();
window.addEventListener('hashchange', () => location.reload());
load();

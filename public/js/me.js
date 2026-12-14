import { $, $$, api, busy, esc, toast, fmtTime, fmtShort, tokenFromHash, rememberEvent, renderBand, linkFor, BRAND_SVG } from '/js/common.js';

$('#brand').insertAdjacentHTML('afterbegin', BRAND_SVG);
const token = tokenFromHash();
let state = null;
let tab = null;
let stopCountdown = () => {};
let chatTimer = null;
let viewGen = 0; // 每次切換分頁或聊天室就 +1，舊的非同步結果回來時就不再動畫面
let room = 'toReceiver';
let dirty = false;

const FIELDS = [
  { group: 'santa', key: 'interests', label: '興趣', hint: '例如：爬山、底片相機、桌遊', area: true },
  { group: 'santa', key: 'wishlist', label: '願望清單', hint: '最近想要、但還沒買的東西', area: true },
  { group: 'santa', key: 'gift_keywords', label: '喜好關鍵字', hint: '幾個形容你喜好的詞，例如：極簡、可愛、可以吃的' },
  { group: 'santa', key: 'dislikes', label: '雷區', hint: '例如：不要實用型禮物、不喝咖啡、對香氛過敏' },
  { group: 'ai', key: 'summary', label: '用一段話總結今年的自己', area: true },
  { group: 'ai', key: 'change', label: '今年最大的改變', area: true },
  { group: 'ai', key: 'about_keywords', label: '今年的你，3 個關鍵字', hint: '用頓號或逗號分開' },
  { group: 'ai', key: 'secret', label: '糗事或小祕密', hint: '選填。會用來做線索卡，讓猜的人有點梗。', area: true },
  { group: 'me', key: 'expected_gift', label: '你覺得自己會收到什麼？', hint: '拆禮物時由主辦人揭曉，送禮的人事先看不到。' },
];
const GROUPS = {
  santa: { title: '給抽到你的 Santa 看', who: '抽到你的人會看到這些，用來挑禮物；AI 禮物建議也會參考。' },
  ai: { title: '關於我（只有 AI 會讀）', who: '用來生成線索卡和主持串場詞，不會直接顯示給任何人。' },
  me: { title: '拆禮物時揭曉', who: '只有你自己看得到，揭曉前 Santa 也看不到。' },
};

async function load() {
  if (!token) { showFatal('網址裡沒有專屬連結的代碼。請打開加入活動時拿到的完整連結。'); return; }
  try {
    state = await api('me', { token });
  } catch (e) {
    showFatal(e.message);
    return;
  }
  rememberEvent({ role: 'guest', token, code: state.event.code, name: state.event.name, nickname: state.me.nickname });
  render();
}

function showFatal(msg) {
  $('#loading').innerHTML = `<h2>打不開這個頁面</h2><p>${esc(msg)}</p><a class="btn" href="/">回首頁</a>`;
}

function render() {
  const { event: ev, me } = state;
  document.title = `${ev.name}｜AI 聖誕派對主持人`;
  $('#evName').textContent = ev.name;
  stopCountdown();
  stopCountdown = renderBand($('#band'), ev);
  $('#loading').hidden = true;
  $('#app').hidden = false;
  $('#hello').textContent = `嗨，${me.nickname}`;
  $('#sub').textContent = `活動 ${fmtTime(ev.startsAt)}・禮物 ${ev.budgetMin}～${ev.budgetMax} 元`;

  const paired = ev.drawn && state.inDraw;
  const tabs = paired
    ? [['receiver', '我抽到的人'], ['clue', '我的線索卡'], ['chat', '聊天室'], ['slides', '簡報'], ['profile', '我的資料']]
    : [];
  const nav = $('#tabs');
  nav.hidden = !tabs.length;
  if (!tab || !tabs.some(([k]) => k === tab)) tab = tabs.length ? tabs[0][0] : 'profile';
  nav.innerHTML = tabs.map(([k, l]) =>
    `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${l}${k === 'chat' && hasUnread() ? '<span class="dot" aria-label="有新訊息"></span>' : ''}</button>`).join('');
  $$('button', nav).forEach((b) => b.addEventListener('click', () => {
    if (dirty && !confirm('資料還沒儲存，確定要離開嗎？')) return;
    dirty = false;
    tab = b.dataset.tab;
    render();
  }));
  renderView();
}

const hasUnread = () => Boolean(state.unread && (state.unread.toReceiver || state.unread.toSanta));

function renderView() {
  clearInterval(chatTimer);
  viewGen++;
  const v = $('#view');
  const ev = state.event;
  if (tab === 'profile') return renderProfile(v);
  if (tab === 'receiver') return renderReceiver(v);
  if (tab === 'clue') return renderClue(v);
  if (tab === 'chat') return renderChat(v);
  if (tab === 'slides') return renderSlides(v);
  v.textContent = '';
  void ev;
}

// ───────────── 我的資料 ─────────────
function renderProfile(v) {
  const { event: ev, me } = state;
  const editable = ev.phase === 'fill';
  const p = me.profile || {};
  let top = '';
  if (ev.phase === 'fill') {
    top = me.completed
      ? `<div class="notice ok"><p>資料已填完，會參加抽籤。${fmtShort(ev.deadlineAt)} 截止前都可以再修改。</p></div>`
      : `<div class="notice"><p>標 <strong style="color:var(--holly)">*</strong> 的都要填，才會參加抽籤。${fmtShort(ev.deadlineAt)} 截止。</p></div>`;
    top += `<div class="notice danger"><p>這個網站使用的 AI 免費方案沒有隱私保證，<strong>請不要填地址、電話、真實姓名</strong>。收件資訊請在抽籤後用匿名聊天室溝通。</p></div>`;
  } else if (ev.phase === 'locked') {
    top = `<div class="notice"><p>填寫已截止，資料鎖定了。等主辦人抽籤後，這裡會出現你抽到的人。</p></div>`;
    if (!me.completed) top += `<div class="notice danger"><p>你的資料沒有填完，這次不會參加配對。</p></div>`;
  } else if (!state.inDraw) {
    top = `<div class="notice danger"><p>抽籤時你的資料還沒填完，所以這次沒有參加交換禮物。活動當天仍然可以用上面的按鈕加入會議。</p></div>`;
  } else {
    top = `<p class="muted">資料已鎖定，以下是你填過的內容。</p>`;
  }

  const fieldHtml = (f) => {
    const val = p[f.key] || '';
    const meta = state.fields[f.key];
    const req = meta.required ? '<span class="req" aria-label="必填">*</span>' : '';
    const input = f.area
      ? `<textarea name="${f.key}" maxlength="${meta.max}" ${editable ? '' : 'disabled'}>${esc(val)}</textarea>`
      : `<input type="text" name="${f.key}" maxlength="${meta.max}" value="${esc(val)}" ${editable ? '' : 'disabled'}>`;
    const extra = f.key === 'secret'
      ? `<label class="check"><input type="checkbox" name="secret_no_mc" ${p.secret_no_mc ? 'checked' : ''} ${editable ? '' : 'disabled'}> 不要用在主持串場詞（仍會用在線索卡，生成後你可以自己刪改）</label>`
      : '';
    return `<label class="field"><span>${esc(f.label)}${req}</span>${input}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</label>${extra}`;
  };

  v.innerHTML = `${top}
    <form class="panel" id="pf" novalidate>
      ${Object.entries(GROUPS).map(([g, info]) => `
        <fieldset>
          <legend>${info.title}</legend>
          <span class="who-sees">${info.who}</span>
          ${FIELDS.filter((f) => f.group === g).map(fieldHtml).join('')}
        </fieldset>`).join('')}
      ${editable ? '<button class="btn primary" type="submit" id="saveBtn">儲存資料</button>' : ''}
    </form>`;

  if (!editable) return;
  const form = $('#pf');
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const profile = Object.fromEntries(FIELDS.map((f) => [f.key, form[f.key].value]));
    profile.secret_no_mc = form.secret_no_mc.checked;
    busy($('#saveBtn'), async () => {
      const r = await api('saveProfile', { token, profile });
      dirty = false;
      state.me.profile = profile;
      state.me.completed = r.completed;
      if (r.completed) toast('已儲存，資料填完了，會參加抽籤 🎁');
      else toast(`已儲存。還缺：${r.missing.map((k) => FIELDS.find((f) => f.key === k).label).join('、')}`, { ms: 6000 });
      if (tab === 'profile') renderProfile(v);
    }, '儲存中…');
  });
}
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// ───────────── 我抽到的人 ─────────────
function renderReceiver(v) {
  const r = state.receiver;
  const ev = state.event;
  v.innerHTML = `
    <section class="panel">
      <p class="muted" style="margin:0">你是這位朋友的神秘 Santa</p>
      <h2 style="font-size:2rem;margin-bottom:.6em">${esc(r.nickname)}</h2>
      <dl class="facts">
        <dt>興趣</dt><dd>${esc(r.interests) || '—'}</dd>
        <dt>願望清單</dt><dd>${esc(r.wishlist) || '—'}</dd>
        <dt>喜好關鍵字</dt><dd>${esc(r.gift_keywords) || '—'}</dd>
        <dt>雷區</dt><dd>${esc(r.dislikes) || '沒有特別寫'}</dd>
        <dt>預算</dt><dd>${ev.budgetMin}～${ev.budgetMax} 元</dd>
      </dl>
    </section>
    <section class="panel">
      <div class="row" style="justify-content:space-between;margin-bottom:12px">
        <h3 style="margin:0">AI 禮物建議</h3>
        <button class="btn small" id="regen" hidden></button>
      </div>
      <div id="ideas"><p class="muted">AI 正在想點子…</p></div>
      <p class="muted" style="margin:14px 0 0">價格為 AI 估計，以實際為準。需要收件資訊時，到「聊天室」問對方，你的身分不會曝光。</p>
    </section>`;
  const paint = () => {
    if (!$('#ideas')) return; // 已經切到別的分頁
    const g = state.giftIdeas;
    const left = state.limits.giftRegen - (state.giftRegenUsed || 0);
    const btn = $('#regen');
    btn.hidden = !g;
    btn.disabled = left <= 0;
    btn.textContent = left > 0 ? `換一批（剩 ${left} 次）` : '已經沒有重新生成次數';
    if (!g) return;
    $('#ideas').innerHTML = `${g.mock ? '<div class="notice"><p>示範模式：還沒設定 Groq 金鑰，以下是範例資料。</p></div>' : ''}
      <div class="ideas">${g.ideas.map((i) => {
        const q = encodeURIComponent(i.search_keywords);
        return `<article class="idea">
          <h4><span>${esc(i.name)}</span><span class="price">約 NT$${Number(i.price).toLocaleString()}</span></h4>
          <p>${esc(i.reason)}</p>
          <div class="shop muted">搜尋「${esc(i.search_keywords)}」：
            <a href="https://shopee.tw/search?keyword=${q}" target="_blank" rel="noopener noreferrer">蝦皮</a>
            <a href="https://www.momoshop.com.tw/search/searchShop.jsp?keyword=${q}" target="_blank" rel="noopener noreferrer">momo</a>
            <a href="https://www.google.com/search?tbm=shop&q=${q}" target="_blank" rel="noopener noreferrer">Google 購物</a>
          </div>
        </article>`;
      }).join('')}</div>`;
  };
  const fetchIdeas = async (regenerate) => {
    const r2 = await api('giftIdeas', { token, regenerate });
    state.giftIdeas = r2.giftIdeas;
    state.giftRegenUsed = r2.giftRegenUsed;
    paint();
  };
  $('#regen').addEventListener('click', (e) => busy(e.currentTarget, () => fetchIdeas(true), 'AI 想點子中…'));
  if (state.giftIdeas) paint();
  else fetchIdeas(false).catch((e) => { if (!$('#ideas')) return; $('#ideas').innerHTML = `<div class="notice danger"><p>${esc(e.message)}</p></div><button class="btn small" id="retry">再試一次</button>`; $('#retry').onclick = () => renderReceiver(v); });
}

// ───────────── 線索卡 ─────────────
const LVL = ['線索一・最難', '線索二', '線索三・最容易'];

function renderClue(v) {
  const ev = state.event;
  const c = state.clue || {};
  const editable = ev.phase === 'prep';
  const left = state.limits.clueGen - (state.clueGenUsed || 0);
  const draft = c.draft;
  // 有比「已確認版本」更新的草稿時，編輯區顯示草稿
  const useDraft = editable && draft && (!c.final || Date.parse(draft.generatedAt) > Date.parse(c.confirmedAt || 0));
  const current = (useDraft ? draft.clues : c.final) || ['', '', ''];

  let status = '';
  if (c.final && useDraft) status = `<div class="notice"><p>你已經有確認過的線索。下面是新生成的版本，按「儲存修改」才會取代舊的。</p></div>`;
  else if (c.final) status = `<div class="notice ok"><p>線索已確認${c.confirmedAt ? `（${fmtShort(c.confirmedAt)}）` : ''}。拆禮物時主辦人會一條一條揭曉。${editable ? '活動開始前都還能修改。' : ''}</p></div>`;
  else if (!editable) status = `<div class="notice danger"><p>你沒有在活動開始前確認線索，拆禮物時就沒有線索可以揭曉了。</p></div>`;

  let draftNote = '';
  if (useDraft) {
    draftNote = draft.status === 'passed'
      ? `<div class="notice ok"><p>AI 檢查通過（共 ${draft.rounds.length} 輪）。看看喜不喜歡，可以直接修改，確認後再送出。</p></div>`
      : `<div class="notice danger"><p>試了 ${draft.rounds.length} 輪都沒通過檢查。請參考下方「檢查紀錄」的原因自己改寫，或再生成一次。</p></div>`;
  }

  v.innerHTML = `
    <section class="panel">
      <h2>神秘線索卡</h2>
      <p>拆禮物時，收到你禮物的人要靠這 3 條線索猜「是誰送的」。線索描述的是<strong>你自己</strong>，由 AI 根據你的「關於我」寫成，再經過兩道把關：先用程式檢查有沒有出現暱稱或禁用詞，再由另一個 AI 檢查員判斷會不會太好認；沒過就自動退回重寫，最多 3 輪。</p>
      ${status}
      ${editable ? `
        <label class="field"><span>不想出現在線索裡的字（選填）</span>
          <input type="text" id="banned" maxlength="200" value="${esc(c.banned || '')}" placeholder="例如：真名、社團名、宿舍名，用逗號分開">
          <span class="hint">暱稱會自動檢查，不用寫。</span>
        </label>
        <button class="btn" id="gen" ${left <= 0 ? 'disabled' : ''}>${left > 0 ? `讓 AI 生成線索（剩 ${left} 次）` : 'AI 生成次數已用完，可以直接手寫'}</button>` : ''}
    </section>
    <section class="panel">
      ${useDraft && draft.mock ? '<div class="notice"><p>示範模式：還沒設定 Groq 金鑰，以下是範例資料。</p></div>' : ''}
      ${draftNote}
      <div class="tags" id="tags">
        ${current.map((t, i) => `<div class="tag"><span class="lvl">${LVL[i]}</span>${editable
          ? `<label style="position:absolute;left:-9999px" for="clue${i}">${LVL[i]}</label><textarea id="clue${i}" maxlength="80" placeholder="${i === 0 ? '還沒有線索，可以讓 AI 生成，或自己寫' : ''}">${esc(t)}</textarea>`
          : `<span class="txt">${esc(t) || '—'}</span>`}</div>`).join('')}
      </div>
      ${editable ? `<div class="row" style="margin-top:18px"><button class="btn primary" id="confirm">${c.final ? '儲存修改' : '確認送出線索'}</button><span class="muted">確認後主辦人才能在拆禮物時揭曉。</span></div>` : ''}
      ${draft ? renderLog(draft) : ''}
    </section>`;

  if (!editable) return;
  $('#gen')?.addEventListener('click', (e) => {
    if (left <= 0) return;
    busy(e.currentTarget, async () => {
      const r = await api('clueGenerate', { token, banned: $('#banned').value });
      state.clue = r.clue;
      state.clueGenUsed = r.clueGenUsed;
      if (tab === 'clue') renderClue(v);
      toast(r.clue.draft.status === 'passed' ? '線索生成好了，看看喜不喜歡' : '線索沒有通過檢查，請參考原因修改', { error: r.clue.draft.status !== 'passed' });
    }, 'AI 生成與檢查中，約 10～30 秒…');
  });
  $('#confirm').addEventListener('click', (e) => {
    const clues = [0, 1, 2].map((i) => $(`#clue${i}`).value.trim());
    if (clues.some((x) => !x)) { toast('3 條線索都要填', { error: true }); return; }
    busy(e.currentTarget, async () => {
      const r = await api('clueConfirm', { token, clues, banned: $('#banned').value });
      state.clue = r.clue;
      toast('線索已確認 🎁');
      if (tab === 'clue') renderClue(v);
    }, '檢查中…');
  });
}

function renderLog(draft) {
  return `<details class="log">
    <summary>AI 檢查紀錄（${draft.rounds.length} 輪）</summary>
    ${draft.rounds.map((r) => {
      const ruleFail = r.rule.length > 0;
      const verdict = ruleFail
        ? `<span class="verdict fail">規則檢查沒過</span>：${r.rule.map((x) => `第 ${x.clue} 條${esc(x.reason)}`).join('；')}`
        : r.inspector?.pass
          ? '<span class="verdict pass">規則檢查與 AI 檢查員都通過</span>'
          : `<span class="verdict fail">AI 檢查員退回</span>：${(r.inspector?.problems || []).map((x) => `第 ${x.clue} 條，${esc(x.reason)}`).join('；')}`;
      return `<div class="round"><strong>第 ${r.round} 輪</strong><ol>${r.clues.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>${verdict}</div>`;
    }).join('')}
  </details>`;
}

// ───────────── 聊天室 ─────────────
function renderChat(v) {
  clearInterval(chatTimer);
  const gen = ++viewGen;
  const u = state.unread || {};
  v.innerHTML = `
    <div class="room-switch" role="group" aria-label="選擇聊天室">
      <button class="btn small" data-room="toReceiver" aria-pressed="${room === 'toReceiver'}">和 ${esc(state.receiver.nickname)}（你是 Santa）${u.toReceiver ? '<span class="dot" aria-label="有新訊息"></span>' : ''}</button>
      <button class="btn small" data-room="toSanta" aria-pressed="${room === 'toSanta'}">和我的神秘 Santa${u.toSanta ? '<span class="dot" aria-label="有新訊息"></span>' : ''}</button>
    </div>
    <p class="muted">${room === 'toReceiver'
      ? '對方只會看到「神秘 Santa」，不會知道你是誰。可以用來問收件方式、尺寸、方便收貨的時間。'
      : '你的 Santa 可能會來問收件資訊。這裡沒有推播通知，記得常回來看看。'}</p>
    <div class="chat">
      <div class="chat-head"><span id="chatTitle">…</span><span class="muted">每 5 秒更新</span></div>
      <div class="chat-log" id="log" aria-live="polite"></div>
      <form class="chat-form" id="cf">
        <label for="msg" style="position:absolute;left:-9999px">訊息</label>
        <textarea id="msg" maxlength="500" placeholder="輸入訊息，Enter 送出，Shift+Enter 換行"></textarea>
        <button class="btn primary" type="submit">送出</button>
      </form>
    </div>`;
  $$('[data-room]', v).forEach((b) => b.addEventListener('click', () => { room = b.dataset.room; renderChat(v); }));

  const log = $('#log');
  let last = null;
  const seen = new Set();
  const add = (msgs) => {
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    for (const m of msgs) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      last = m.at;
      log.insertAdjacentHTML('beforeend', `<div class="msg${m.mine ? ' mine' : ''}">${esc(m.body)}<time>${fmtShort(m.at)}</time></div>`);
    }
    if (atBottom || msgs.some((m) => m.mine)) log.scrollTop = log.scrollHeight;
  };
  const poll = async (first) => {
    if (document.hidden && !first) return;
    try {
      const r = await api('chatList', { token, room, after: last });
      if (gen !== viewGen) return; // 已經離開這個聊天室
      $('#chatTitle').textContent = r.title;
      if (first && !r.messages.length) log.innerHTML = '<p class="muted" id="empty">還沒有訊息。</p>';
      if (r.messages.length) $('#empty')?.remove();
      add(r.messages);
      if (state.unread?.[room]) { state.unread[room] = false; updateDots(); }
    } catch (e) { if (first && gen === viewGen) toast(e.message, { error: true }); }
  };
  poll(true);
  chatTimer = setInterval(() => poll(false), 5000);

  const form = $('#cf'), msg = $('#msg');
  msg.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = msg.value.trim();
    if (!text) return;
    msg.value = '';
    try {
      const r = await api('chatSend', { token, room, text });
      if (gen !== viewGen) return;
      $('#empty')?.remove();
      add([r.message]);
    } catch (err) { msg.value = text; toast(err.message, { error: true }); }
  });
}

function updateDots() {
  const chatTab = $('[data-tab="chat"]');
  if (chatTab) {
    chatTab.querySelector('.dot')?.remove();
    if (hasUnread()) chatTab.insertAdjacentHTML('beforeend', '<span class="dot" aria-label="有新訊息"></span>');
  }
  for (const k of ['toReceiver', 'toSanta']) {
    const b = $(`[data-room="${k}"]`);
    if (!b) continue;
    b.querySelector('.dot')?.remove();
    if (state.unread?.[k]) b.insertAdjacentHTML('beforeend', '<span class="dot" aria-label="有新訊息"></span>');
  }
}

// 每 30 秒檢查一次有沒有新訊息（紅點）
setInterval(async () => {
  if (!state?.inDraw || document.hidden) return;
  try {
    const r = await api('me', { token });
    state.unread = r.unread;
    if (tab === 'chat') state.unread[room] = false;
    updateDots();
  } catch { /* 下次再試 */ }
}, 30000);

// ───────────── 簡報 ─────────────
function renderSlides(v) {
  const s = state.slide;
  const max = state.limits.slideMB;
  v.innerHTML = `
    <section class="panel">
      <h2>近況報告簡報</h2>
      <p>請把簡報匯出成 PDF 再上傳（Google 簡報：檔案 → 下載 → PDF；PowerPoint：另存新檔 → PDF）。活動當天輪到你時，主辦人會在主持頁幫你翻頁。檔案限 ${max} MB 以內。</p>
      <div id="current">${s
        ? `<div class="notice ok"><p>已上傳：<strong>${esc(s.name)}</strong>${s.size ? `（${(s.size / 1024 / 1024).toFixed(1)} MB）` : ''}</p></div>
           <div class="row" style="margin-bottom:18px"><button class="btn small" id="preview">預覽</button><button class="btn small" id="del">刪除</button></div>`
        : '<p class="muted">還沒有上傳。沒上傳也沒關係，當天可以自己在會議裡分享螢幕。</p>'}</div>
      <label class="field"><span>${s ? '換一份' : '選擇 PDF 檔'}</span>
        <input type="file" id="file" accept="application/pdf,.pdf">
      </label>
      <button class="btn primary" id="up">上傳</button>
      <p class="muted" id="progress" aria-live="polite"></p>
    </section>`;
  $('#preview')?.addEventListener('click', async () => {
    const w = window.open('', '_blank');
    try { const r = await api('mySlideUrl', { token }); w.location = r.url; }
    catch (e) { w.close(); toast(e.message, { error: true }); }
  });
  $('#del')?.addEventListener('click', (e) => {
    if (!confirm('確定要刪除已上傳的簡報嗎？')) return;
    busy(e.currentTarget, async () => { await api('slideDelete', { token }); state.slide = null; if (tab === 'slides') renderSlides(v); });
  });
  $('#up').addEventListener('click', (e) => {
    const file = $('#file').files[0];
    if (!file) { toast('請先選擇 PDF 檔', { error: true }); return; }
    if (file.size > max * 1024 * 1024) { toast(`檔案超過 ${max} MB，請壓縮後再上傳`, { error: true }); return; }
    busy(e.currentTarget, async () => {
      const { uploadUrl, path } = await api('slideUploadUrl', { token, filename: file.name, size: file.size, type: file.type });
      await putFile(uploadUrl, file, (pct) => { $('#progress').textContent = `上傳中 ${pct}%`; });
      const r = await api('slideConfirm', { token, path, name: file.name, size: file.size });
      state.slide = r.slide;
      state.slide.size ??= file.size;
      toast('簡報上傳好了');
      if (tab === 'slides') renderSlides(v);
    }, '上傳中…');
  });
}

function putFile(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.setRequestHeader('x-upsert', 'true');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`上傳失敗（${xhr.status}），請再試一次。`)));
    xhr.onerror = () => reject(new Error('上傳失敗，請檢查網路後再試一次。'));
    xhr.send(file);
  });
}

window.addEventListener('hashchange', () => location.reload());
load();
void linkFor;

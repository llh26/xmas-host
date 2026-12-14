// 所有 API 都從這裡進來：POST /api  { action, token?, ...參數 }
// 每個請求都先用 token 查出身分與活動，判斷目前階段，再決定能不能做。
import { getStore } from './store.js';
import { HttpError, fail, randomToken, randomCode, uuid, nowIso, drawCircle, shuffle, str } from './util.js';
import { giftIdeas, clueAgent, ruleCheckClues, mcLine, MC_STYLES, countSentences } from './ai.js';
import { aiEnabled } from './groq.js';

const MAX_PARTICIPANTS = 40;
const GIFT_REGEN_LIMIT = 3;
const CLUE_GEN_LIMIT = 3;
const SLIDE_MAX_BYTES = 20 * 1024 * 1024;

// 參加者要填的欄位
export const PROFILE_FIELDS = {
  interests: { max: 300, required: true },
  wishlist: { max: 300, required: true },
  gift_keywords: { max: 120, required: true },
  dislikes: { max: 200, required: false },
  summary: { max: 300, required: true },
  change: { max: 300, required: true },
  about_keywords: { max: 60, required: true },
  secret: { max: 300, required: false },
  expected_gift: { max: 120, required: true },
};

// ───────────────────────── 共用 ─────────────────────────
export function phaseOf(ev, now = Date.now()) {
  if (ev.status !== 'drawn') return now < Date.parse(ev.deadline_at) ? 'fill' : 'locked';
  return now < Date.parse(ev.starts_at) ? 'prep' : 'live';
}

function isComplete(profile) {
  return Object.entries(PROFILE_FIELDS).every(([k, f]) => !f.required || str(profile?.[k]).length > 0);
}

function publicEvent(ev) {
  return {
    code: ev.code,
    name: ev.name,
    startsAt: ev.starts_at,
    deadlineAt: ev.deadline_at,
    budgetMin: ev.budget_min,
    budgetMax: ev.budget_max,
    meetUrl: ev.meet_url || '',
    phase: phaseOf(ev),
    drawn: ev.status === 'drawn',
  };
}

async function loadParticipant(db, token) {
  if (!token || typeof token !== 'string' || token.length < 20) fail(401, '專屬連結不正確，請重新開啟你的專屬連結。');
  const me = await db.findOne('participants', { token });
  if (!me) fail(401, '找不到這個專屬連結，可能是複製時少了一段。');
  const ev = await db.findOne('events', { id: me.event_id });
  if (!ev) fail(404, '活動不存在');
  return { me, ev, phase: phaseOf(ev) };
}

async function loadHost(db, token) {
  if (!token || typeof token !== 'string' || token.length < 20) fail(401, '管理連結不正確。');
  const ev = await db.findOne('events', { host_token: token });
  if (!ev) fail(401, '找不到這個管理連結。');
  return { ev, phase: phaseOf(ev) };
}

function parseTime(v, label) {
  const t = Date.parse(v);
  if (!v || Number.isNaN(t)) fail(400, `${label}格式不正確`);
  return new Date(t).toISOString();
}

function validUrl(u) {
  if (!u) return '';
  const s = str(u, 300);
  try {
    const url = new URL(s);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw 0;
    return url.toString();
  } catch { fail(400, '會議連結要是完整網址，例如 https://meet.google.com/abc-defg-hij'); }
}

function needPhase(phase, allowed, msg) {
  if (!allowed.includes(phase)) fail(409, msg);
}

async function pairOf(db, ev, me) {
  const asGiver = await db.findOne('pairs', { event_id: ev.id, giver_id: me.id });
  const asReceiver = await db.findOne('pairs', { event_id: ev.id, receiver_id: me.id });
  return { asGiver, asReceiver };
}

// ───────────────────────── 公開（不需 token） ─────────────────────────
async function createEvent(db, b) {
  const name = str(b.name, 60);
  if (!name) fail(400, '請輸入活動名稱');
  const startsAt = parseTime(b.startsAt, '活動開始時間');
  const deadlineAt = parseTime(b.deadlineAt, '填寫截止時間');
  if (Date.parse(deadlineAt) >= Date.parse(startsAt)) fail(400, '填寫截止時間要早於活動開始時間');
  if (Date.parse(deadlineAt) <= Date.now()) fail(400, '填寫截止時間要在未來');
  const budgetMin = Math.round(Number(b.budgetMin));
  const budgetMax = Math.round(Number(b.budgetMax));
  if (!(budgetMin >= 0) || !(budgetMax > 0) || budgetMin > budgetMax) fail(400, '金額範圍不正確');

  for (let i = 0; i < 5; i++) {
    try {
      const ev = await db.insert('events', {
        id: uuid(), code: randomCode(), name, starts_at: startsAt, deadline_at: deadlineAt,
        budget_min: budgetMin, budget_max: budgetMax, meet_url: validUrl(b.meetUrl),
        host_token: randomToken(), status: 'open', live: {}, mc_style: 'funny',
      });
      return { code: ev.code, hostToken: ev.host_token, event: publicEvent(ev) };
    } catch (e) {
      if (e.pgCode !== '23505') throw e; // 代碼撞到就換一個
    }
  }
  fail(500, '產生活動代碼失敗，請再試一次');
}

async function eventByCode(db, b) {
  const code = str(b.code, 12).toUpperCase();
  const ev = code && await db.findOne('events', { code });
  if (!ev) fail(404, '找不到這個活動代碼，請確認有沒有打錯。');
  const people = await db.find('participants', { event_id: ev.id });
  return { event: publicEvent(ev), count: people.length, canJoin: phaseOf(ev) === 'fill' };
}

async function join(db, b) {
  const code = str(b.code, 12).toUpperCase();
  const nickname = str(b.nickname, 20);
  if (!nickname) fail(400, '請輸入暱稱');
  const ev = code && await db.findOne('events', { code });
  if (!ev) fail(404, '找不到這個活動代碼。');
  if (phaseOf(ev) !== 'fill') fail(409, '已經過了填寫截止時間，不能再加入了。');
  const people = await db.find('participants', { event_id: ev.id });
  if (people.length >= MAX_PARTICIPANTS) fail(409, `這個活動已經有 ${MAX_PARTICIPANTS} 人，人數已滿。`);
  const norm = (s) => s.toLowerCase().replace(/\s/g, '');
  if (people.some((p) => norm(p.nickname) === norm(nickname))) fail(409, '這個暱稱已經有人用了，換一個吧（拆禮物時要靠暱稱分辨大家）。');
  const me = await db.insert('participants', {
    id: uuid(), event_id: ev.id, token: randomToken(), nickname, profile: {}, completed: false,
    gift_regen: 0, clue_gen: 0, updated_at: nowIso(),
  });
  return { token: me.token, nickname, event: publicEvent(ev) };
}

// ───────────────────────── 參加者 ─────────────────────────
async function me(db, b) {
  const { me, ev, phase } = await loadParticipant(db, b.token);
  const out = {
    event: publicEvent(ev),
    me: { nickname: me.nickname, profile: me.profile || {}, completed: me.completed },
    fields: Object.fromEntries(Object.entries(PROFILE_FIELDS).map(([k, f]) => [k, { max: f.max, required: f.required }])),
    aiDemo: !aiEnabled(),
    limits: { giftRegen: GIFT_REGEN_LIMIT, clueGen: CLUE_GEN_LIMIT, slideMB: SLIDE_MAX_BYTES / 1024 / 1024 },
  };
  if (ev.status === 'drawn') {
    const { asGiver, asReceiver } = await pairOf(db, ev, me);
    out.inDraw = Boolean(asGiver);
    if (asGiver) {
      const r = await db.findOne('participants', { id: asGiver.receiver_id });
      const rp = r.profile || {};
      out.receiver = {
        nickname: r.nickname,
        interests: rp.interests || '', wishlist: rp.wishlist || '', gift_keywords: rp.gift_keywords || '', dislikes: rp.dislikes || '',
      };
      out.giftIdeas = me.gift_ideas;
      out.giftRegenUsed = me.gift_regen || 0;
      out.clue = me.clue || null;
      out.clueGenUsed = me.clue_gen || 0;
      out.slide = me.slide_path ? { name: me.slide_name, size: me.slide_size } : null;
      out.unread = {
        toReceiver: await hasUnread(db, asGiver, 'santa'),
        toSanta: asReceiver ? await hasUnread(db, asReceiver, 'recipient') : false,
      };
    }
  }
  return out;
}

async function hasUnread(db, pair, myRole) {
  const readAt = myRole === 'santa' ? pair.giver_read_at : pair.receiver_read_at;
  const other = myRole === 'santa' ? 'recipient' : 'santa';
  const opts = { order: ['created_at', 'desc'], limit: 1 };
  if (readAt) opts.gt = { created_at: readAt };
  const rows = await db.find('messages', { pair_id: pair.id, sender: other }, opts);
  return rows.length > 0;
}

async function saveProfile(db, b) {
  const { me, phase } = await loadParticipant(db, b.token);
  needPhase(phase, ['fill'], '已經過了填寫截止時間，資料已鎖定，不能再修改。');
  const input = b.profile || {};
  const profile = {};
  for (const [k, f] of Object.entries(PROFILE_FIELDS)) profile[k] = str(input[k], f.max);
  profile.secret_no_mc = Boolean(input.secret_no_mc);
  const completed = isComplete(profile);
  await db.update('participants', { id: me.id }, { profile, completed, updated_at: nowIso() });
  const missing = Object.entries(PROFILE_FIELDS).filter(([k, f]) => f.required && !profile[k]).map(([k]) => k);
  return { completed, missing };
}

async function requireGiver(db, b) {
  const ctx = await loadParticipant(db, b.token);
  needPhase(ctx.phase, ['prep', 'live'], '還沒抽籤，這個功能要等主辦人抽籤後才能使用。');
  const { asGiver, asReceiver } = await pairOf(db, ctx.ev, ctx.me);
  if (!asGiver) fail(403, '你這次沒有參加配對（抽籤時資料還沒填完）。');
  return { ...ctx, asGiver, asReceiver };
}

async function giftIdeasAction(db, b) {
  const { me, ev, asGiver } = await requireGiver(db, b);
  const regenerate = Boolean(b.regenerate);
  if (me.gift_ideas && !regenerate) return { giftIdeas: me.gift_ideas, giftRegenUsed: me.gift_regen || 0 };
  if (regenerate && (me.gift_regen || 0) >= GIFT_REGEN_LIMIT) fail(429, `重新生成最多 ${GIFT_REGEN_LIMIT} 次，已經用完了。`);
  const receiver = await db.findOne('participants', { id: asGiver.receiver_id });
  const res = await giftIdeas(receiver, { min: ev.budget_min, max: ev.budget_max });
  const gift_ideas = { ...res, generatedAt: nowIso() };
  const gift_regen = (me.gift_regen || 0) + (me.gift_ideas ? 1 : 0);
  await db.update('participants', { id: me.id }, { gift_ideas, gift_regen });
  return { giftIdeas: gift_ideas, giftRegenUsed: gift_regen };
}

async function clueGenerate(db, b) {
  const { me, phase } = await requireGiver(db, b);
  needPhase(phase, ['prep'], '活動已經開始，線索卡不能再更改。');
  if ((me.clue_gen || 0) >= CLUE_GEN_LIMIT) fail(429, `線索卡最多生成 ${CLUE_GEN_LIMIT} 次，已經用完了，可以直接手動編輯。`);
  const banned = str(b.banned, 200);
  // 先扣次數，避免連按
  await db.update('participants', { id: me.id }, { clue_gen: (me.clue_gen || 0) + 1 });
  const result = await clueAgent(me, { banned });
  const clue = {
    ...(me.clue || {}),
    draft: { status: result.status, clues: result.clues, rounds: result.rounds, mock: result.mock, generatedAt: nowIso() },
    banned,
  };
  await db.update('participants', { id: me.id }, { clue });
  return { clue, clueGenUsed: (me.clue_gen || 0) + 1 };
}

async function clueConfirm(db, b) {
  const { me, phase } = await requireGiver(db, b);
  needPhase(phase, ['prep'], '活動已經開始，線索卡不能再更改。');
  const clues = Array.isArray(b.clues) ? b.clues.map((c) => str(c, 80)) : [];
  if (clues.length !== 3 || clues.some((c) => !c)) fail(400, '請填好 3 條線索');
  const banned = str(b.banned ?? me.clue?.banned, 200);
  const problems = ruleCheckClues(clues, { nickname: me.nickname, banned, profile: {} });
  if (problems.length) fail(400, problems.map((p) => `第 ${p.clue} 條${p.reason}`).join('；'));
  const clue = { ...(me.clue || {}), banned, final: clues, confirmedAt: nowIso() };
  await db.update('participants', { id: me.id }, { clue });
  return { clue };
}

// 聊天室：room = 'toReceiver'（我是 Santa）或 'toSanta'（我是收禮的人）
async function chatPair(db, b) {
  const ctx = await requireGiver(db, b);
  const room = b.room === 'toSanta' ? 'toSanta' : 'toReceiver';
  const pair = room === 'toReceiver' ? ctx.asGiver : ctx.asReceiver;
  if (!pair) fail(404, '找不到這個聊天室');
  const myRole = room === 'toReceiver' ? 'santa' : 'recipient';
  return { ...ctx, pair, myRole };
}

async function chatList(db, b) {
  const { pair, myRole, asGiver } = await chatPair(db, b);
  const opts = { order: ['created_at', 'asc'], limit: 300 };
  if (b.after) opts.gt = { created_at: str(b.after, 40) };
  const rows = await db.find('messages', { pair_id: pair.id }, opts);
  const readCol = myRole === 'santa' ? 'giver_read_at' : 'receiver_read_at';
  await db.update('pairs', { id: pair.id }, { [readCol]: nowIso() });
  let title = '神秘 Santa';
  if (myRole === 'santa') {
    const r = await db.findOne('participants', { id: asGiver.receiver_id });
    title = r.nickname;
  }
  return {
    title,
    messages: rows.map((m) => ({ id: m.id, body: m.body, mine: m.sender === myRole, at: m.created_at })),
  };
}

async function chatSend(db, b) {
  const { pair, myRole } = await chatPair(db, b);
  const body = str(b.text, 500);
  if (!body) fail(400, '訊息是空的');
  const m = await db.insert('messages', { id: uuid(), pair_id: pair.id, sender: myRole, body, created_at: nowIso() });
  return { message: { id: m.id, body: m.body, mine: true, at: m.created_at } };
}

async function slideUploadUrl(db, b) {
  const { me, ev } = await requireGiver(db, b);
  const size = Number(b.size);
  if (!(size > 0)) fail(400, '檔案大小不正確');
  if (size > SLIDE_MAX_BYTES) fail(400, '檔案超過 20 MB，請壓縮後再上傳（PowerPoint 匯出 PDF 時可選「最小大小」）。');
  if (!/\.pdf$/i.test(str(b.filename, 200)) && b.type !== 'application/pdf') fail(400, '請上傳 PDF 檔');
  const path = `${ev.id}/${me.id}-${randomCode(8).toLowerCase()}.pdf`;
  const url = await db.signedUploadUrl(path);
  return { uploadUrl: url, path };
}

async function slideConfirm(db, b) {
  const { me, ev } = await requireGiver(db, b);
  const path = str(b.path, 200);
  if (!path.startsWith(`${ev.id}/${me.id}-`)) fail(403, '檔案路徑不正確');
  const info = await db.fileExists(path);
  if (!info) fail(400, '沒有找到上傳的檔案，請再上傳一次。');
  if (me.slide_path && me.slide_path !== path) await db.removeFile(me.slide_path).catch(() => {});
  const name = str(b.name, 120) || 'slides.pdf';
  await db.update('participants', { id: me.id }, { slide_path: path, slide_name: name, slide_size: (info.size ?? Number(b.size)) || null });
  return { slide: { name, size: info.size } };
}

async function slideDelete(db, b) {
  const { me } = await requireGiver(db, b);
  if (me.slide_path) await db.removeFile(me.slide_path).catch(() => {});
  await db.update('participants', { id: me.id }, { slide_path: null, slide_name: null, slide_size: null });
  return { slide: null };
}

async function mySlideUrl(db, b) {
  const { me } = await requireGiver(db, b);
  if (!me.slide_path) fail(404, '還沒有上傳簡報');
  return { url: await db.signedDownloadUrl(me.slide_path, 600) };
}

// ───────────────────────── 主辦人 ─────────────────────────
async function hostView(db, b) {
  const { ev, phase } = await loadHost(db, b.token);
  const people = await db.find('participants', { event_id: ev.id }, { order: ['created_at', 'asc'] });
  const pairs = ev.status === 'drawn' ? await db.find('pairs', { event_id: ev.id }) : [];
  const inDraw = new Set(pairs.map((p) => p.giver_id));
  return {
    event: { ...publicEvent(ev), mcStyle: ev.mc_style || 'funny' },
    aiDemo: !aiEnabled(),
    participants: people.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      completed: p.completed,
      inDraw: inDraw.has(p.id),
      clueReady: Boolean(p.clue?.final),
      hasSlide: Boolean(p.slide_path),
      mcLine: inDraw.has(p.id) ? p.mc_line : null,
    })),
  };
}

async function hostUpdate(db, b) {
  const { ev, phase } = await loadHost(db, b.token);
  const patch = {};
  if ('meetUrl' in b) patch.meet_url = validUrl(b.meetUrl);
  if (ev.status !== 'drawn') {
    if ('name' in b) { patch.name = str(b.name, 60); if (!patch.name) fail(400, '請輸入活動名稱'); }
    if ('deadlineAt' in b) patch.deadline_at = b.deadlineAt === 'now' ? nowIso() : parseTime(b.deadlineAt, '填寫截止時間');
    if ('budgetMin' in b || 'budgetMax' in b) {
      const mn = Math.round(Number(b.budgetMin ?? ev.budget_min));
      const mx = Math.round(Number(b.budgetMax ?? ev.budget_max));
      if (!(mn >= 0) || !(mx > 0) || mn > mx) fail(400, '金額範圍不正確');
      patch.budget_min = mn; patch.budget_max = mx;
    }
  } else if ('name' in b || 'deadlineAt' in b || 'budgetMin' in b || 'budgetMax' in b) {
    fail(409, '已經抽籤，只能修改會議連結和活動開始時間。');
  }
  if ('startsAt' in b) patch.starts_at = parseTime(b.startsAt, '活動開始時間');
  const dl = Date.parse(patch.deadline_at || ev.deadline_at);
  const st = Date.parse(patch.starts_at || ev.starts_at);
  if (dl >= st) fail(400, '填寫截止時間要早於活動開始時間');
  if (!Object.keys(patch).length) fail(400, '沒有要更新的內容');
  await db.update('events', { id: ev.id }, patch);
  return hostView(db, b);
}

async function draw(db, b) {
  const { ev, phase } = await loadHost(db, b.token);
  if (ev.status === 'drawn') fail(409, '已經抽過籤了。');
  needPhase(phase, ['locked'], '還沒到填寫截止時間。如果大家都填好了，可以先按「現在截止填寫」。');
  const people = (await db.find('participants', { event_id: ev.id })).filter((p) => p.completed);
  if (people.length < 3) fail(409, `目前只有 ${people.length} 人填完資料，至少要 3 人才能抽籤。`);
  // 先把狀態從 open 改成 drawn（條件更新），防止重複按兩次
  const locked = await db.update('events', { id: ev.id, status: 'open' }, { status: 'drawn', drawn_at: nowIso() });
  if (!locked.length) fail(409, '已經抽過籤了。');
  try {
    const ring = drawCircle(people.map((p) => p.id));
    await db.insertMany('pairs', ring.map(({ giver, receiver }) => ({
      id: uuid(), event_id: ev.id, giver_id: giver, receiver_id: receiver, created_at: nowIso(),
    })));
    // 預設發表順序也一併洗好，活動當天可以再重抽
    await db.update('events', { id: ev.id }, { live: { order: shuffle(people.map((p) => p.id)), seg: 'share', idx: 0, reveals: {} } });
  } catch (e) {
    await db.remove('pairs', { event_id: ev.id });
    await db.update('events', { id: ev.id }, { status: 'open', drawn_at: null });
    throw e;
  }
  return { drawn: people.length, skipped: (await db.find('participants', { event_id: ev.id })).length - people.length };
}

async function hostPerson(db, ev, id) {
  const p = id && await db.findOne('participants', { id: String(id) });
  if (!p || p.event_id !== ev.id) fail(404, '找不到這位參加者');
  return p;
}

async function mcGenerate(db, b) {
  const { ev } = await loadHost(db, b.token);
  if (ev.status !== 'drawn') fail(409, '抽籤之後才能生成串場詞。');
  const style = MC_STYLES.includes(b.style) ? b.style : (ev.mc_style || 'funny');
  if (style !== ev.mc_style) await db.update('events', { id: ev.id }, { mc_style: style });
  const p = await hostPerson(db, ev, b.participantId);
  const res = await mcLine(p, style);
  await db.update('participants', { id: p.id }, { mc_line: res.line });
  return { participantId: p.id, mcLine: res.line, mock: res.mock };
}

async function mcSave(db, b) {
  const { ev } = await loadHost(db, b.token);
  const p = await hostPerson(db, ev, b.participantId);
  const line = str(b.text, 200);
  await db.update('participants', { id: p.id }, { mc_line: line || null });
  return { participantId: p.id, mcLine: line, sentences: countSentences(line) };
}

// 主持頁的狀態：只回傳「已揭曉」的東西
async function liveState(db, b) {
  const { ev, phase } = await loadHost(db, b.token);
  if (ev.status !== 'drawn') fail(409, '抽籤之後才能使用主持頁。');
  const live = ev.live || {};
  const people = await db.find('participants', { event_id: ev.id });
  const byId = new Map(people.map((p) => [p.id, p]));
  const pairs = await db.find('pairs', { event_id: ev.id });
  const santaOf = new Map(pairs.map((p) => [p.receiver_id, p.giver_id]));
  const order = (live.order || []).filter((id) => byId.has(id));
  const reveals = live.reveals || {};
  return {
    event: publicEvent(ev),
    rehearsal: phase !== 'live',
    seg: live.seg || 'share',
    idx: Math.min(live.idx || 0, Math.max(order.length - 1, 0)),
    order: order.map((id) => {
      const p = byId.get(id);
      const santa = byId.get(santaOf.get(id));
      const r = reveals[id] || {};
      const clues = santa?.clue?.final || [];
      return {
        id,
        nickname: p.nickname,
        mcLine: p.mc_line || '',
        hasSlide: Boolean(p.slide_path),
        expected: r.expected ? (p.profile?.expected_gift || '（沒有填）') : null,
        clueTotal: clues.length,
        clues: clues.slice(0, r.clues || 0),
        santa: r.santa ? santa?.nickname || '' : null,
      };
    }),
  };
}

async function liveUpdate(db, b) {
  const { ev } = await loadHost(db, b.token);
  if (ev.status !== 'drawn') fail(409, '抽籤之後才能使用主持頁。');
  const live = { order: [], seg: 'share', idx: 0, reveals: {}, ...(ev.live || {}) };
  if (b.op === 'shuffle') {
    const pairs = await db.find('pairs', { event_id: ev.id });
    live.order = shuffle(pairs.map((p) => p.giver_id));
    live.idx = 0;
  } else if (b.op === 'goto') {
    if (b.seg === 'share' || b.seg === 'gift') live.seg = b.seg;
    if (Number.isInteger(b.idx)) live.idx = Math.max(0, Math.min(b.idx, live.order.length - 1));
  } else if (b.op === 'reveal') {
    const id = str(b.participantId, 60);
    if (!live.order.includes(id)) fail(404, '找不到這位參加者');
    const r = { expected: false, clues: 0, santa: false, ...(live.reveals[id] || {}) };
    if (b.what === 'expected') r.expected = true;
    else if (b.what === 'clue') r.clues = Math.min((r.clues || 0) + 1, 3);
    else if (b.what === 'santa') r.santa = true;
    else if (b.what === 'reset') Object.assign(r, { expected: false, clues: 0, santa: false });
    live.reveals = { ...live.reveals, [id]: r };
  } else fail(400, '未知的操作');
  await db.update('events', { id: ev.id }, { live });
  return liveState(db, b);
}

async function liveSlideUrl(db, b) {
  const { ev } = await loadHost(db, b.token);
  const p = await hostPerson(db, ev, b.participantId);
  if (!p.slide_path) return { url: null };
  return { url: await db.signedDownloadUrl(p.slide_path), name: p.slide_name };
}

// ───────────────────────── 路由 ─────────────────────────
const ACTIONS = {
  createEvent, eventByCode, join,
  me, saveProfile, giftIdeas: giftIdeasAction, clueGenerate, clueConfirm,
  chatList, chatSend, slideUploadUrl, slideConfirm, slideDelete, mySlideUrl,
  hostView, hostUpdate, draw, mcGenerate, mcSave, liveState, liveUpdate, liveSlideUrl,
};

export async function handleAction(body) {
  const fn = ACTIONS[body?.action];
  if (!fn) return { status: 400, data: { error: '未知的 API 動作' } };
  try {
    const data = await fn(getStore(), body);
    return { status: 200, data: { ...data, now: nowIso() } };
  } catch (e) {
    const status = e instanceof HttpError || e.status ? e.status : 500;
    if (status >= 500) console.error(`[${body.action}]`, e);
    return { status, data: { error: status >= 500 && !e.status ? '伺服器發生錯誤，請稍後再試。' : e.message } };
  }
}

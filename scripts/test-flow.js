// 完整流程測試（記憶體資料庫＋AI 示範模式）：建立活動 → 加入 → 填資料 → 抽籤 → AI 功能 → 聊天 → 主持頁
import assert from 'node:assert/strict';
import { memoryStore, setStore } from '../lib/store.js';

delete process.env.GROQ_API_KEY;
delete process.env.SUPABASE_URL;
const store = memoryStore(null);
setStore(store);
const { handleAction } = await import('../lib/api.js');

let step = 0;
async function call(action, body = {}, expectStatus = 200) {
  const { status, data } = await handleAction({ action, ...body });
  if (status !== expectStatus) {
    console.error(`  ✗ ${action} 預期 ${expectStatus}，實際 ${status}：`, data);
    process.exit(1);
  }
  return data;
}
const ok = (msg) => console.log(`  ✓ ${++step}. ${msg}`);
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const DAY = 86400_000;

// 建立活動
const created = await call('createEvent', {
  name: '大學同學聖誕聚', startsAt: iso(12 * DAY), deadlineAt: iso(3 * DAY), budgetMin: 300, budgetMax: 500, meetUrl: 'https://meet.google.com/abc-defg-hij',
});
assert.match(created.code, /^[A-Z0-9]{6}$/);
ok(`建立活動，代碼 ${created.code}`);
await call('createEvent', { name: 'x', startsAt: iso(DAY), deadlineAt: iso(2 * DAY), budgetMin: 1, budgetMax: 2 }, 400);
ok('截止時間晚於開始時間會被擋下');

// 加入
const info = await call('eventByCode', { code: created.code.toLowerCase() });
assert.equal(info.canJoin, true);
const names = ['小明', '阿華', 'Momo', '肥貓', '小安'];
const tokens = {};
for (const n of names) tokens[n] = (await call('join', { code: created.code, nickname: n })).token;
await call('join', { code: created.code, nickname: 'momo' }, 409);
ok(`${names.length} 人加入，重複暱稱會被擋下`);

// 填資料（小安只填一半）
const profile = (n) => ({
  interests: `${n}喜歡爬山、拍底片、手沖咖啡`, wishlist: '好用的保溫瓶', gift_keywords: '戶外 咖啡', dislikes: '不要實用型禮物',
  summary: `今年的${n}終於把拖了三年的駕照考到了，開始每週末自己開車去山上`, change: '從夜貓子變成早起的人',
  about_keywords: '駕照、早起、山', secret: '曾經在考場倒車入庫撞到三角錐', secret_no_mc: n === '阿華', expected_gift: '一本攝影集',
});
for (const n of names.slice(0, 4)) {
  const r = await call('saveProfile', { token: tokens[n], profile: profile(n) });
  assert.equal(r.completed, true);
}
const half = await call('saveProfile', { token: tokens['小安'], profile: { interests: '畫畫' } });
assert.equal(half.completed, false);
ok('4 人填完、1 人只填一半');

// 主辦人：看不到別人的關於我
let host = await call('hostView', { token: created.hostToken });
assert.equal(host.participants.filter((p) => p.completed).length, 4);
assert.ok(!JSON.stringify(host).includes('駕照'), '主辦人不應看到關於我');
ok('主辦人只看到完成狀態，看不到資料內容');

// 截止前不能抽籤；參加者拿 token 呼叫主辦人 API 會失敗
await call('draw', { token: created.hostToken }, 409);
await call('draw', { token: tokens['小明'] }, 401);
await call('giftIdeas', { token: tokens['小明'] }, 409);
ok('截止前不能抽籤、參加者不能冒充主辦人、抽籤前看不到禮物建議');

// 截止 → 鎖定
await call('hostUpdate', { token: created.hostToken, deadlineAt: iso(-60_000) });
await call('saveProfile', { token: tokens['小明'], profile: profile('小明') }, 409);
await call('join', { code: created.code, nickname: '遲到的人' }, 409);
ok('截止後禁止修改資料與新加入');

// 抽籤
const drawn = await call('draw', { token: created.hostToken });
assert.equal(drawn.drawn, 4);
assert.equal(drawn.skipped, 1);
await call('draw', { token: created.hostToken }, 409);
ok('抽籤：4 人配對、沒填完的 1 人不參加、不能重抽');

// 每個人只看到自己抽到誰；送禮的人看不到「期望收禮物」與「關於我」
const receivers = {};
for (const n of names.slice(0, 4)) {
  const m = await call('me', { token: tokens[n] });
  assert.ok(m.receiver && m.receiver.nickname !== n);
  assert.ok(!('expected_gift' in m.receiver) && !JSON.stringify(m.receiver).includes('攝影集'));
  assert.ok(!JSON.stringify(m.receiver).includes('駕照'));
  receivers[n] = m.receiver.nickname;
}
assert.equal(new Set(Object.values(receivers)).size, 4);
const absent = await call('me', { token: tokens['小安'] });
assert.equal(absent.inDraw, false);
host = await call('hostView', { token: created.hostToken });
assert.ok(!JSON.stringify(host).includes('receiver'));
ok('每人只看到自己的配對，收禮人的期望與關於我不外洩，主辦人看不到配對');

// 禮物建議
const g1 = await call('giftIdeas', { token: tokens['小明'] });
assert.ok(g1.giftIdeas.ideas.length >= 3);
const again = await call('giftIdeas', { token: tokens['小明'] });
assert.equal(again.giftRegenUsed, 0);
for (let i = 0; i < 3; i++) await call('giftIdeas', { token: tokens['小明'], regenerate: true });
await call('giftIdeas', { token: tokens['小明'], regenerate: true }, 429);
ok('禮物建議：存起來不重複生成，重新生成上限 3 次');

// 線索卡：示範模式第 1 輪會照抄原文 → 規則檢查擋下 → 第 2 輪通過
const c = await call('clueGenerate', { token: tokens['小明'], banned: '王小明' });
assert.equal(c.clue.draft.status, 'passed');
assert.equal(c.clue.draft.rounds.length, 2);
assert.ok(c.clue.draft.rounds[0].rule.length > 0);
ok(`線索卡：第 1 輪被規則檢查退回（${c.clue.draft.rounds[0].rule[0].reason}），第 2 輪通過`);
await call('clueConfirm', { token: tokens['小明'], clues: ['小明很愛爬山', 'b', 'c'] }, 400);
await call('clueConfirm', { token: tokens['小明'], clues: ['我是王小明', 'b', 'c'] }, 400);
await call('clueConfirm', { token: tokens['小明'], clues: c.clue.draft.clues });
ok('確認線索時再擋一次暱稱與禁用詞');
for (const n of ['阿華', 'Momo', '肥貓']) {
  const r = await call('clueGenerate', { token: tokens[n] });
  await call('clueConfirm', { token: tokens[n], clues: r.clue.draft.clues });
}

// 聊天室
const santaOfMomo = Object.entries(receivers).find(([, r]) => r === 'Momo')[0];
await call('chatSend', { token: tokens[santaOfMomo], room: 'toReceiver', text: '請問收件地址要寄哪裡？' });
let momo = await call('me', { token: tokens['Momo'] });
assert.equal(momo.unread.toSanta, true);
const momoChat = await call('chatList', { token: tokens['Momo'], room: 'toSanta' });
assert.equal(momoChat.title, '神秘 Santa');
assert.equal(momoChat.messages.length, 1);
assert.equal(momoChat.messages[0].mine, false);
momo = await call('me', { token: tokens['Momo'] });
assert.equal(momo.unread.toSanta, false);
await call('chatSend', { token: tokens['Momo'], room: 'toSanta', text: '寄到 7-11 店到店就好' });
const santaChat = await call('chatList', { token: tokens[santaOfMomo], room: 'toReceiver' });
assert.equal(santaChat.title, 'Momo');
assert.equal(santaChat.messages.length, 2);
ok('匿名聊天室：收禮人只看到「神秘 Santa」、新訊息紅點、讀了就消失');

// 簡報上傳
const up = await call('slideUploadUrl', { token: tokens['小明'], filename: 'a.pdf', size: 1000, type: 'application/pdf' });
await call('slideUploadUrl', { token: tokens['小明'], filename: 'a.pdf', size: 30 * 1024 * 1024 }, 400);
const sig = new URL(up.uploadUrl, 'http://x').searchParams.get('sig');
store.devWriteUpload(sig, Buffer.from('%PDF-1.4 fake'));
await call('slideConfirm', { token: tokens['小明'], path: up.path, name: 'a.pdf' });
await call('slideConfirm', { token: tokens['阿華'], path: up.path, name: 'a.pdf' }, 403);
ok('簡報上傳：超過 20 MB 擋下、不能認領別人的檔案');

// 串場詞
for (const p of host.participants.filter((x) => x.inDraw)) {
  const r = await call('mcGenerate', { token: created.hostToken, participantId: p.id, style: 'awards' });
  assert.ok(r.mcLine.includes(p.nickname));
}
const ahua = host.participants.find((p) => p.nickname === '阿華');
await call('mcSave', { token: created.hostToken, participantId: ahua.id, text: '下一位是阿華！' });
ok('串場詞：批次生成、可以編輯');

// 主持頁
let live = await call('liveState', { token: created.hostToken });
assert.equal(live.order.length, 4);
assert.equal(live.rehearsal, true);
assert.ok(live.order.every((p) => p.expected === null && p.clues.length === 0 && p.santa === null));
const target = live.order[0];
live = await call('liveUpdate', { token: created.hostToken, op: 'reveal', participantId: target.id, what: 'expected' });
live = await call('liveUpdate', { token: created.hostToken, op: 'reveal', participantId: target.id, what: 'clue' });
assert.equal(live.order[0].expected, '一本攝影集');
assert.equal(live.order[0].clues.length, 1);
assert.equal(live.order[0].santa, null);
live = await call('liveUpdate', { token: created.hostToken, op: 'reveal', participantId: target.id, what: 'santa' });
assert.equal(live.order[0].santa, Object.entries(receivers).find(([, r]) => r === target.nickname)[0]);
live = await call('liveUpdate', { token: created.hostToken, op: 'shuffle' });
assert.equal(live.order.length, 4);
const slide = await call('liveSlideUrl', { token: created.hostToken, participantId: host.participants.find((p) => p.nickname === '小明').id });
assert.ok(slide.url);
ok('主持頁：只回傳已揭曉的期望、線索與 Santa，可重抽順序、取得簡報');

// 活動開始後線索不能再改
await call('hostUpdate', { token: created.hostToken, startsAt: iso(-1000) });
live = await call('liveState', { token: created.hostToken });
assert.equal(live.rehearsal, false);
await call('clueConfirm', { token: tokens['小明'], clues: ['a', 'b', 'c'] }, 409);
await call('chatSend', { token: tokens['Momo'], room: 'toSanta', text: '收到了！謝謝' });
ok('活動開始：線索鎖定、聊天室仍可使用');

console.log('✅ 完整流程測試通過');

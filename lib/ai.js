// 三個 AI 功能：禮物建議、神秘線索卡（生成者＋規則檢查＋檢查員＋自動修正迴圈）、串場台詞。
// 沒有設定 GROQ_API_KEY 時使用「示範模式」的假資料，方便本機開發。
import { chatJSON, aiEnabled } from './groq.js';

const TW = '一律使用台灣慣用的繁體中文。';

// ───────────────────────── 禮物建議 ─────────────────────────
const giftSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['ideas'],
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'reason', 'price', 'search_keywords'],
        properties: {
          name: { type: 'string' },
          reason: { type: 'string' },
          price: { type: 'integer' },
          search_keywords: { type: 'string' },
        },
      },
    },
  },
};

export async function giftIdeas(receiver, budget) {
  const p = receiver.profile || {};
  if (!aiEnabled()) return { mock: true, model: 'demo', ideas: mockGifts(p, budget) };
  const system = `你是很會挑禮物的朋友，幫忙在聖誕交換禮物活動中替「送禮的人」想點子。${TW}
規則：
1. 給 3 到 5 個點子，彼此要有差異（不要都是同一類）。
2. 預估價格（新台幣整數）必須在預算範圍 ${budget.min}～${budget.max} 元之內。
3. 絕對要避開「雷區」寫到的東西。
4. 推薦理由要連結到對方的興趣或願望，30 字以內。
5. search_keywords 是可以直接貼到購物網站搜尋的關鍵字，2～4 個詞，用空白分隔。
只輸出 JSON。`;
  const user = `受贈者資料：
- 興趣：${p.interests || '（未填）'}
- 願望清單：${p.wishlist || '（未填）'}
- 關鍵字：${p.gift_keywords || '（未填）'}
- 雷區：${p.dislikes || '（沒有特別寫）'}
預算：${budget.min}～${budget.max} 元`;
  const { data, model } = await chatJSON({
    system, user, name: 'gift_ideas', schema: giftSchema, temperature: 0.9,
    validate: (o) => {
      const ideas = o?.ideas;
      if (!Array.isArray(ideas) || ideas.length < 3 || ideas.length > 5) return '需要 3 到 5 個點子';
      for (const i of ideas) {
        if (!i.name?.trim() || !i.reason?.trim() || !i.search_keywords?.trim()) return '每個點子都要有名稱、理由和搜尋關鍵字';
        if (!(i.price > 0)) return `「${i.name}」的價格不合理`;
        if (i.price > budget.max * 1.1 || i.price < budget.min * 0.6) return `「${i.name}」的價格 ${i.price} 元超出預算 ${budget.min}～${budget.max} 元`;
      }
      return null;
    },
  });
  return { mock: false, model, ideas: data.ideas };
}

function mockGifts(p, budget) {
  const mid = Math.round((budget.min + budget.max) / 2);
  const topic = (p.interests || p.gift_keywords || '生活').split(/[，,、\s]+/)[0] || '生活';
  return [
    { name: `${topic}主題小物組`, reason: `呼應對方喜歡的「${topic}」`, price: mid, search_keywords: `${topic} 禮物 小物` },
    { name: '手沖濾掛咖啡禮盒', reason: '熬夜趕報告時的續命好物', price: Math.max(budget.min, mid - 100), search_keywords: '濾掛咖啡 禮盒' },
    { name: '質感筆記本', reason: '可以記下明年的新計畫', price: Math.min(budget.max, mid + 50), search_keywords: '筆記本 質感 點線' },
  ];
}

// ───────────────────────── 神秘線索卡 ─────────────────────────
const clueSchema = {
  type: 'object', additionalProperties: false, required: ['clues'],
  properties: { clues: { type: 'array', items: { type: 'string' } } },
};
const checkSchema = {
  type: 'object', additionalProperties: false, required: ['pass', 'problems'],
  properties: {
    pass: { type: 'boolean' },
    problems: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['clue', 'reason'],
        properties: { clue: { type: 'integer' }, reason: { type: 'string' } },
      },
    },
  },
};

function aboutText(p, { forMc = false } = {}) {
  const lines = [
    `一段話總結今年的自己：${p.summary || '（未填）'}`,
    `今年最大的改變：${p.change || '（未填）'}`,
    `3 個關鍵字：${p.about_keywords || '（未填）'}`,
  ];
  if (p.secret && !(forMc && p.secret_no_mc)) lines.push(`糗事或小祕密（選填）：${p.secret}`);
  return lines.join('\n');
}

/** 第 1 關：規則檢查，不呼叫 AI */
export function ruleCheckClues(clues, { nickname, banned = '', profile = {} }) {
  const problems = [];
  const norm = (s) => String(s || '').toLowerCase().replace(/[\s　]/g, '');
  const words = [nickname, ...String(banned).split(/[，,、;；\n]+/)]
    .map((w) => norm(w)).filter((w) => w.length >= 1);
  // 暱稱是單一字的話太容易誤判，至少兩個字才比對；禁用詞照使用者寫的比
  const nick = norm(nickname);
  const sources = [profile.summary, profile.change, profile.secret].map(norm).filter(Boolean);

  clues.forEach((c, i) => {
    const t = norm(c);
    if (!t) { problems.push({ clue: i + 1, reason: '這條線索是空的' }); return; }
    if (nick.length >= 2 && t.includes(nick)) problems.push({ clue: i + 1, reason: '出現了暱稱' });
    for (const w of words.slice(1)) if (w && t.includes(w)) problems.push({ clue: i + 1, reason: `出現了禁用詞「${w}」` });
    // 直接照抄自己寫的原文（連續 10 個字一樣）
    const N = 10;
    for (let k = 0; k + N <= t.length; k++) {
      const sub = t.slice(k, k + N);
      if (sources.some((s) => s.includes(sub))) { problems.push({ clue: i + 1, reason: '直接照抄了「關於我」的原文，太好認' }); break; }
    }
  });
  return problems;
}

async function generateClues(p, feedback) {
  if (!aiEnabled()) return mockClues(p, feedback);
  const system = `你是聖誕交換禮物派對的「神秘線索卡」作家。拆禮物時，收禮的人要靠 3 條線索猜「這份禮物是誰送的」。${TW}
你會拿到送禮者自己寫的「關於我」。請寫 3 條描述送禮者的線索，排序由難到易：
- 第 1 條最難：抽象、用比喻或雙關，看完只會有模糊方向。
- 第 2 條中等：多一點具體線索，但仍然有好幾個人可能符合。
- 第 3 條最容易：讓熟的朋友有機會猜中，但不能一看就確定。
規則：
1. 不可以寫出名字、暱稱、學號、學校/公司/社團的正式名稱、精確地名。
2. 不可以直接引用原文長句、獨一無二的事件細節、固定口頭禪。
3. 要有趣、有梗，可以用謎語、比喻、反差。
4. 每條 40 字以內，用第三人稱「這位 Santa」來描述。
只輸出 JSON：{"clues": ["第1條", "第2條", "第3條"]}`;
  let user = `送禮者的「關於我」：\n${aboutText(p)}`;
  if (feedback?.length) {
    user += `\n\n上一版線索被退回，原因如下，請針對這些問題重寫全部 3 條：\n${feedback.map((f) => `- 第 ${f.clue} 條：${f.reason}`).join('\n')}`;
  }
  const { data, model } = await chatJSON({
    system, user, name: 'clues', schema: clueSchema, temperature: 1.0,
    validate: (o) => {
      if (!Array.isArray(o?.clues) || o.clues.length !== 3) return '需要剛好 3 條線索';
      if (o.clues.some((c) => typeof c !== 'string' || !c.trim())) return '線索不能是空的';
      if (o.clues.some((c) => c.length > 80)) return '每條線索要在 40 字左右，不要太長';
      return null;
    },
  });
  return { clues: data.clues.map((c) => c.trim()), model };
}

async function inspectClues(p, clues) {
  if (!aiEnabled()) return mockInspect(clues);
  const system = `你是聖誕交換禮物派對的「線索檢查員」，嚴格但公平。${TW}
情境：約 10 位彼此認識的大學同學，拆禮物時要靠 3 條線索猜送禮者是誰。
你會拿到送禮者的「關於我」和 3 條線索。判斷每條線索是否「太容易讓人一看就認出是誰」，例如：
- 寫出只有這個人才有的獨特事件、固定口頭禪、精確的地名/學校/社團/公司
- 直接照抄原文，熟人一眼就認得
- 第 1、2 條就已經把答案說死
不要過度嚴格：第 3 條本來就應該比較容易，只要不是「看了就百分之百確定」就算通過；有趣的比喻、模糊的興趣描述都可以通過。
輸出 JSON：pass 表示全部通過；problems 列出有問題的線索（clue 是 1 到 3 的編號）與具體原因（30 字以內），通過時 problems 為空陣列。`;
  const user = `送禮者的「關於我」：\n${aboutText(p)}\n\n要檢查的線索：\n${clues.map((c, i) => `${i + 1}. ${c}`).join('\n')}`;
  const { data, model } = await chatJSON({
    system, user, name: 'clue_check', schema: checkSchema, temperature: 0.2,
    validate: (o) => {
      if (typeof o?.pass !== 'boolean' || !Array.isArray(o.problems)) return '格式錯誤';
      if (!o.pass && o.problems.length === 0) return '判定不通過時要列出原因';
      return null;
    },
  });
  const problems = data.pass ? [] : data.problems.map((x) => ({ clue: Math.min(3, Math.max(1, x.clue | 0)), reason: x.reason }));
  return { pass: problems.length === 0, problems, model };
}

/**
 * Agent 流程：生成者 → 規則檢查 → AI 檢查員；任一關沒過就附原因退回生成者，最多 3 輪。
 * 回傳每一輪的紀錄，前端可以展開看（也很適合放進期末報告）。
 */
export async function clueAgent(santa, { banned = '', maxRounds = 3 } = {}) {
  const p = santa.profile || {};
  const rounds = [];
  let feedback = null;
  for (let r = 1; r <= maxRounds; r++) {
    const gen = await generateClues(p, feedback);
    const round = { round: r, clues: gen.clues, rule: [], inspector: null };
    rounds.push(round);

    round.rule = ruleCheckClues(gen.clues, { nickname: santa.nickname, banned, profile: p });
    if (round.rule.length) { feedback = round.rule; continue; }

    const ins = await inspectClues(p, gen.clues);
    round.inspector = { pass: ins.pass, problems: ins.problems };
    if (ins.pass) return { status: 'passed', clues: gen.clues, rounds, mock: !aiEnabled() };
    feedback = ins.problems;
  }
  return { status: 'failed', clues: rounds.at(-1).clues, rounds, mock: !aiEnabled() };
}

// 示範模式：第 1 輪故意放一個「照抄原文」的問題，讓你看得到修正迴圈怎麼運作
function mockClues(p, feedback) {
  const kw = (p.about_keywords || '咖啡、旅行、早起').split(/[，,、\s]+/).filter(Boolean);
  if (!feedback) {
    return { clues: [
      `這位 Santa 今年像一台慢慢暖機的老電腦，開機很久，跑起來很穩。`,
      `如果把今年拍成電影，片名大概和「${kw[0] || '改變'}」有關。`,
      (p.summary || '這位 Santa 今年過得很充實，認真生活。').slice(0, 30),
    ] };
  }
  return { clues: [
    `這位 Santa 今年像一台慢慢暖機的老電腦，開機很久，跑起來很穩。`,
    `如果把今年拍成電影，片名大概和「${kw[0] || '改變'}」有關。`,
    `這位 Santa 的行事曆上，「${kw[1] || kw[0] || '睡覺'}」佔了不少格子。`,
  ] };
}
function mockInspect() { return { pass: true, problems: [] }; }

// ───────────────────────── 串場台詞 ─────────────────────────
const STYLE = {
  funny: '搞笑：像綜藝節目主持人，可以吐槽但不能傷人',
  warm: '溫馨：像老朋友聚會，真誠、感性',
  awards: '頒獎典禮：浮誇、正式，像金馬獎頒獎人在唸入圍名單',
};
export const MC_STYLES = Object.keys(STYLE);

const mcSchema = {
  type: 'object', additionalProperties: false, required: ['line'],
  properties: { line: { type: 'string' } },
};

export function countSentences(s) {
  return String(s).split(/[。！？!?…]+/).map((x) => x.trim()).filter(Boolean).length;
}

export async function mcLine(person, style) {
  const p = person.profile || {};
  if (!aiEnabled()) return { mock: true, model: 'demo', line: mockMc(person.nickname, p, style) };
  const system = `你是線上聖誕聚會的主持人，要用一段開場白介紹「下一位上台分享今年近況的同學」。${TW}
風格：${STYLE[style] || STYLE.funny}
規則：
1. 2 到 3 句，總長 90 字以內。
2. 最後一句要把麥克風交給這位同學，並直接叫出他的暱稱。
3. 根據資料抓一兩個亮點，不要逐條唸資料，也不要捏造資料裡沒有的事件。
只輸出 JSON：{"line": "..."}`;
  const user = `同學暱稱：${person.nickname}\n${aboutText(p, { forMc: true })}`;
  const { data, model } = await chatJSON({
    system, user, name: 'mc_line', schema: mcSchema, temperature: 1.0,
    validate: (o) => {
      const line = o?.line?.trim();
      if (!line) return '台詞是空的';
      const n = countSentences(line);
      if (n > 3) return `寫了 ${n} 句，最多 3 句`;
      if (line.length > 140) return '太長了，請控制在 90 字左右';
      return null;
    },
  });
  return { mock: false, model, line: data.line.trim() };
}

function mockMc(nick, p, style) {
  const kw = (p.about_keywords || '').split(/[，,、\s]+/).filter(Boolean)[0] || '成長';
  if (style === 'warm') return `今年有人用「${kw}」寫下自己的一年。我們一起聽聽看，有請 ${nick}。`;
  if (style === 'awards') return `入圍本屆「年度${kw}獎」的是——讓我們以最熱烈的掌聲，歡迎 ${nick}！`;
  return `聽說有人今年的關鍵字是「${kw}」，到底是真的還是在硬撐？麥克風交給 ${nick}！`;
}

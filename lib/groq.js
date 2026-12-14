// Groq 呼叫：一律要求 JSON（json_schema strict），後端再驗證一次，不合格就附上原因重試。
// 遇到 429 會等一下重試；某個模型額度用完時自動換下一個模型。
import { sleep } from './util.js';

const DEFAULT_MODELS = 'openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b';
const API = 'https://api.groq.com/openai/v1/chat/completions';

export const aiEnabled = () => Boolean(process.env.GROQ_API_KEY);
const models = () => (process.env.GROQ_MODELS || DEFAULT_MODELS).split(',').map((s) => s.trim()).filter(Boolean);

// 同一個 function instance 內，記住哪些模型今天已經撞到上限，避免每次都白打一次
const exhaustedUntil = new Map();

export class AIError extends Error {
  constructor(message) { super(message); this.status = 503; }
}

function modelParams(model) {
  if (model.startsWith('openai/gpt-oss')) return { reasoning_effort: 'low', include_reasoning: false };
  if (model.startsWith('qwen/')) return { reasoning_effort: 'none', reasoning_format: 'hidden' };
  return {};
}

function parseRetryAfter(res, bodyText) {
  const h = Number(res.headers.get('retry-after'));
  if (Number.isFinite(h) && h > 0) return h;
  // 錯誤訊息常寫成 "Please try again in 1m8.97s" 或 "in 7.5s"
  const m = /try again in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i.exec(bodyText || '');
  if (m) return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  return 5;
}

/**
 * @param {object} o
 * @param {string} o.system
 * @param {string} o.user
 * @param {string} o.name      schema 名稱
 * @param {object} o.schema    JSON schema（strict）
 * @param {(obj:any)=>string|null} o.validate  回傳錯誤訊息或 null
 * @param {number} [o.temperature]
 * @param {number} [o.attempts]  格式不合格時最多嘗試幾次
 */
export async function chatJSON({ system, user, name, schema, validate, temperature = 0.9, attempts = 3, maxTokens = 2000 }) {
  const key = process.env.GROQ_API_KEY;
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const list = models();
  let mi = 0;
  let lastErr = '';
  let waitedTotal = 0;

  for (let attempt = 0; attempt < attempts; ) {
    while (mi < list.length && (exhaustedUntil.get(list[mi]) || 0) > Date.now()) mi++;
    if (mi >= list.length) throw new AIError('AI 今天的免費額度已經用完了，請明天再試，或先手動填寫。');
    const model = list[mi];

    let res, text;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_completion_tokens: maxTokens,
          response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
          ...modelParams(model),
        }),
      });
      text = await res.text();
    } catch (e) {
      lastErr = `連線失敗：${e.message}`;
      attempt++;
      await sleep(800);
      continue;
    }

    if (res.status === 429) {
      const wait = parseRetryAfter(res, text);
      // 等太久（例如每日上限）就換模型；短暫的每分鐘上限就等一下
      if (wait > 25 || waitedTotal + wait > 60) {
        exhaustedUntil.set(model, Date.now() + wait * 1000);
        mi++;
        continue;
      }
      waitedTotal += wait;
      await sleep(Math.ceil(wait * 1000) + 300);
      continue; // 429 不算一次嘗試
    }
    if (res.status === 401) throw new AIError('Groq API 金鑰無效，請檢查 GROQ_API_KEY。');
    if (res.status === 404 || (res.status === 400 && /model/i.test(text) && /not (found|exist)|decommission/i.test(text))) {
      // 模型下架或帳號不能用，換下一個
      exhaustedUntil.set(model, Date.now() + 3600_000);
      mi++;
      continue;
    }
    if (!res.ok) {
      lastErr = `Groq 回應 ${res.status}：${text.slice(0, 200)}`;
      attempt++;
      continue;
    }

    let content = '';
    let obj = null;
    try {
      content = JSON.parse(text).choices?.[0]?.message?.content ?? '';
      obj = JSON.parse(content);
    } catch {
      lastErr = '輸出不是合法的 JSON';
      attempt++;
      messages.push({ role: 'assistant', content: content || '(空白)' }, { role: 'user', content: '上一次的輸出不是合法 JSON，請只輸出符合格式的 JSON。' });
      continue;
    }
    const problem = validate ? validate(obj) : null;
    if (!problem) return { data: obj, model };
    lastErr = problem;
    attempt++;
    messages.push({ role: 'assistant', content }, { role: 'user', content: `上一次的輸出不合格：${problem}。請修正後重新輸出完整 JSON。` });
  }
  throw new AIError(`AI 連續 ${attempts} 次輸出不合格（${lastErr}），請稍後再試。`);
}

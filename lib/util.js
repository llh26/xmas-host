import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const fail = (status, message) => { throw new HttpError(status, message); };

/** 專屬連結用的隨機 token：32 bytes → 43 字元，猜中機率可忽略 */
export function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** 活動代碼：去掉容易看錯的 0/O、1/I/L */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randomCode(len = 6) {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return s;
}

export const uuid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

/** Fisher–Yates 洗牌，使用密碼學亂數 */
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 抽籤：把名單洗牌排成一圈，每個人送給圈裡的下一位。
 * 只要人數 ≥ 3，就不會抽到自己、不會互抽、不會有小圈圈。
 */
export function drawCircle(ids) {
  if (ids.length < 3) throw new Error('至少需要 3 人');
  const ring = shuffle(ids);
  return ring.map((giver, i) => ({ giver, receiver: ring[(i + 1) % ring.length] }));
}

export function str(v, max = 300) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, max);
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

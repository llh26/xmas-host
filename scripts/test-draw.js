// 可行性驗證：10 人名單重複抽 1,000 次，確認沒有人抽到自己、也沒有小圈圈
import { drawCircle } from '../lib/util.js';

const N = 10, RUNS = 1000;
const ids = Array.from({ length: N }, (_, i) => `p${i + 1}`);
let selfDraw = 0, smallLoop = 0, mutual = 0, notPerm = 0;
const firstReceiver = new Map();

for (let r = 0; r < RUNS; r++) {
  const pairs = drawCircle(ids);
  const next = new Map(pairs.map((p) => [p.giver, p.receiver]));
  if (pairs.some((p) => p.giver === p.receiver)) selfDraw++;
  if (new Set(pairs.map((p) => p.receiver)).size !== N || next.size !== N) notPerm++;
  if (pairs.some((p) => next.get(p.receiver) === p.giver)) mutual++;
  // 從 p1 出發走一圈，應該剛好走過 N 個人才回到 p1
  let cur = 'p1', steps = 0;
  do { cur = next.get(cur); steps++; } while (cur !== 'p1' && steps <= N);
  if (steps !== N) smallLoop++;
  firstReceiver.set(next.get('p1'), (firstReceiver.get(next.get('p1')) || 0) + 1);
}

console.log(`抽籤測試：${N} 人 × ${RUNS} 次`);
console.log(`  抽到自己：${selfDraw} 次`);
console.log(`  兩人互抽：${mutual} 次`);
console.log(`  出現小圈圈：${smallLoop} 次`);
console.log(`  有人沒收到或收到兩份：${notPerm} 次`);
console.log(`  p1 抽到每個人的次數（應該大致平均）：`, Object.fromEntries([...firstReceiver].sort()));
if (selfDraw || mutual || smallLoop || notPerm) { console.error('❌ 失敗'); process.exit(1); }
console.log('✅ 通過');

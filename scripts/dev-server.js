// 本機開發用的小伺服器：npm run dev → http://localhost:3000
// 沒有設定 SUPABASE_* 時資料存在 .data/ 資料夾；沒有 GROQ_API_KEY 時 AI 使用示範資料。
// 會自動讀取專案根目錄的 .env 檔。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
process.env.DEV_DATA_DIR ??= path.join(root, '.data');

const { handleAction } = await import('../lib/api.js');
const { getStore } = await import('../lib/store.js');

const PUBLIC = path.join(root, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.pdf': 'application/pdf' };

function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveStatic(res, urlPath) {
  // 和 vercel.json 一樣：cleanUrls + /join/:code
  let p = urlPath;
  if (p.startsWith('/join/')) p = '/join.html';
  if (p === '/') p = '/index.html';
  let file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
  if (!path.extname(file) && fs.existsSync(file + '.html')) file += '.html';
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(PUBLIC, '404.html')));
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Referrer-Policy': 'no-referrer' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api') {
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      let body = {};
      try { body = JSON.parse((await readBody(req)).toString('utf8') || '{}'); } catch {}
      const { status, data } = await handleAction(body);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
      return;
    }
    const store = getStore();
    if (url.pathname === '/__dev/upload' && req.method === 'PUT' && store.kind === 'memory') {
      const ok = store.devWriteUpload(url.searchParams.get('sig'), await readBody(req));
      res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok }));
      return;
    }
    if (url.pathname === '/__dev/file' && store.kind === 'memory') {
      const buf = store.devReadFile(url.searchParams.get('path') || '');
      if (!buf) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/pdf' }).end(buf);
      return;
    }
    serveStatic(res, decodeURIComponent(url.pathname));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end('error');
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, () => {
  const s = getStore();
  console.log(`🎄 http://localhost:${port}`);
  console.log(`   資料庫：${s.kind === 'memory' ? `本機檔案（${process.env.DEV_DATA_DIR}）` : 'Supabase'}`);
  console.log(`   AI：${process.env.GROQ_API_KEY ? 'Groq' : '示範模式（沒有設定 GROQ_API_KEY）'}`);
});

// 資料層：正式環境用 Supabase；沒有設定 Supabase 環境變數時，改用記憶體（本機開發／測試用）。
// 兩種實作提供同一組簡單的方法，業務邏輯只透過這組方法存取資料。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BUCKET = 'slides';
let _store = null;

export function getStore() {
  if (_store) return _store;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  _store = url && key ? supabaseStore(url, key) : memoryStore(process.env.DEV_DATA_DIR);
  return _store;
}

/** 測試用：換掉目前的 store */
export function setStore(s) { _store = s; }

// ───────────────────────── Supabase ─────────────────────────
function supabaseStore(url, key) {
  let clientPromise = null;
  const client = () => {
    clientPromise ||= import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
    return clientPromise;
  };
  const check = ({ data, error }) => {
    if (error) {
      const e = new Error(`資料庫錯誤：${error.message}`);
      e.status = 500;
      e.pgCode = error.code;
      throw e;
    }
    return data;
  };
  const applyOpts = (q, opts = {}) => {
    if (opts.gt) for (const [c, v] of Object.entries(opts.gt)) q = q.gt(c, v);
    if (opts.in) for (const [c, v] of Object.entries(opts.in)) q = q.in(c, v);
    if (opts.order) q = q.order(opts.order[0], { ascending: opts.order[1] !== 'desc' });
    if (opts.limit) q = q.limit(opts.limit);
    return q;
  };
  return {
    kind: 'supabase',
    async insert(table, row) {
      const sb = await client();
      return check(await sb.from(table).insert(row).select().single());
    },
    async insertMany(table, rows) {
      const sb = await client();
      return check(await sb.from(table).insert(rows).select());
    },
    async find(table, match = {}, opts = {}) {
      const sb = await client();
      return check(await applyOpts(sb.from(table).select('*').match(match), opts));
    },
    async findOne(table, match) {
      const sb = await client();
      return check(await sb.from(table).select('*').match(match).maybeSingle());
    },
    async update(table, match, patch) {
      const sb = await client();
      return check(await sb.from(table).update(patch).match(match).select());
    },
    async remove(table, match) {
      const sb = await client();
      check(await sb.from(table).delete().match(match));
    },
    async signedUploadUrl(filePath) {
      const sb = await client();
      const data = check(await sb.storage.from(BUCKET).createSignedUploadUrl(filePath));
      return data.signedUrl;
    },
    async signedDownloadUrl(filePath, seconds = 60 * 60 * 6) {
      const sb = await client();
      const data = check(await sb.storage.from(BUCKET).createSignedUrl(filePath, seconds));
      return data.signedUrl;
    },
    async fileExists(filePath) {
      const sb = await client();
      const dir = filePath.split('/').slice(0, -1).join('/');
      const name = filePath.split('/').pop();
      const { data } = await sb.storage.from(BUCKET).list(dir, { search: name });
      const f = (data || []).find((x) => x.name === name);
      return f ? { size: f.metadata?.size ?? null } : null;
    },
    async removeFile(filePath) {
      const sb = await client();
      await sb.storage.from(BUCKET).remove([filePath]);
    },
  };
}

// ───────────────────────── 記憶體（本機） ─────────────────────────
export function memoryStore(dataDir) {
  const tables = { events: [], participants: [], pairs: [], messages: [] };
  const dbFile = dataDir ? path.join(dataDir, 'db.json') : null;
  const filesDir = dataDir ? path.join(dataDir, 'files') : null;
  const memFiles = new Map();
  const uploadSigs = new Map();

  if (dbFile && fs.existsSync(dbFile)) Object.assign(tables, JSON.parse(fs.readFileSync(dbFile, 'utf8')));
  const persist = () => {
    if (!dbFile) return;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(dbFile, JSON.stringify(tables, null, 1));
  };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const matches = (row, match) => Object.entries(match).every(([k, v]) => row[k] === v);
  const t = (name) => tables[name] || (tables[name] = []);
  const defaults = {
    events: { status: 'open', live: {}, drawn_at: null, mc_style: 'funny', meet_url: '' },
    participants: { profile: {}, completed: false, gift_ideas: null, gift_regen: 0, clue: null, clue_gen: 0, mc_line: null, slide_path: null, slide_name: null, slide_size: null },
    pairs: { giver_read_at: null, receiver_read_at: null },
    messages: {},
  };
  const unique = { events: ['code', 'host_token'], participants: ['token'] };
  const insertRow = (table, row) => {
    const full = { ...(defaults[table] || {}), created_at: new Date().toISOString(), ...clone(row) };
    for (const col of unique[table] || []) {
      if (t(table).some((r) => r[col] === full[col])) {
        const e = new Error(`duplicate ${col}`); e.pgCode = '23505'; e.status = 409; throw e;
      }
    }
    t(table).push(full);
    return clone(full);
  };

  return {
    kind: 'memory',
    tables,
    async insert(table, row) { const r = insertRow(table, row); persist(); return r; },
    async insertMany(table, rows) { const r = rows.map((x) => insertRow(table, x)); persist(); return r; },
    async find(table, match = {}, opts = {}) {
      let rows = t(table).filter((r) => matches(r, match));
      if (opts.gt) for (const [c, v] of Object.entries(opts.gt)) rows = rows.filter((r) => r[c] > v);
      if (opts.in) for (const [c, v] of Object.entries(opts.in)) rows = rows.filter((r) => v.includes(r[c]));
      if (opts.order) {
        const [c, dir] = opts.order;
        rows = rows.slice().sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
      }
      if (opts.limit) rows = rows.slice(0, opts.limit);
      return clone(rows);
    },
    async findOne(table, match) {
      const r = t(table).find((x) => matches(x, match));
      return r ? clone(r) : null;
    },
    async update(table, match, patch) {
      const rows = t(table).filter((r) => matches(r, match));
      rows.forEach((r) => Object.assign(r, clone(patch)));
      persist();
      return clone(rows);
    },
    async remove(table, match) {
      tables[table] = t(table).filter((r) => !matches(r, match));
      persist();
    },
    async signedUploadUrl(filePath) {
      const sig = crypto.randomBytes(12).toString('hex');
      uploadSigs.set(sig, filePath);
      return `/__dev/upload?sig=${sig}`;
    },
    async signedDownloadUrl(filePath) {
      return `/__dev/file?path=${encodeURIComponent(filePath)}`;
    },
    async fileExists(filePath) {
      if (filesDir) {
        const p = path.join(filesDir, filePath);
        return fs.existsSync(p) ? { size: fs.statSync(p).size } : null;
      }
      return memFiles.has(filePath) ? { size: memFiles.get(filePath).length } : null;
    },
    async removeFile(filePath) {
      if (filesDir) fs.rmSync(path.join(filesDir, filePath), { force: true });
      memFiles.delete(filePath);
    },
    // 只有本機 dev server 會用到
    devWriteUpload(sig, buf) {
      const filePath = uploadSigs.get(sig);
      if (!filePath) return false;
      uploadSigs.delete(sig);
      if (filesDir) {
        const p = path.join(filesDir, filePath);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, buf);
      } else memFiles.set(filePath, buf);
      return true;
    },
    devReadFile(filePath) {
      if (filePath.includes('..')) return null;
      if (filesDir) {
        const p = path.join(filesDir, filePath);
        return fs.existsSync(p) ? fs.readFileSync(p) : null;
      }
      return memFiles.get(filePath) || null;
    },
  };
}

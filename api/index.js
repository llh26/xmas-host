// Vercel serverless function：唯一的後端入口 POST /api
// API 金鑰（Groq、Supabase）只存在這裡的環境變數，前端拿不到。
import { handleAction } from '../lib/api.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: '只接受 POST' });
    return;
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const { status, data } = await handleAction(body || {});
  res.status(status).json(data);
}

/* 工小策 · Supabase 连接
 *
 * 连接配置有两个来源，优先级从高到低：
 *   1. 设置 → 数据接入（工小数则是「造数与库表」）里手填的（存 kv，方便换机器演示）
 *   2. 构建时的 .env.local
 *
 * 密钥兼容两代命名：
 *   · 新版 VITE_SUPABASE_PUBLISHABLE_KEY（sb_publishable_… ）
 *   · 旧版 VITE_SUPABASE_ANON_KEY（eyJhbGciOi… 的 JWT）
 * 两者都是 Supabase 设计成随前端分发的公开密钥，都映射到 anon 角色。
 * 注意：service_role key 和 postgresql:// 连接串都不能进前端。
 * 另外本项目的 RLS 策略对演示全开，所以别把真实数据放进去。
 */
import { createClient } from '@supabase/supabase-js';
import { kv, envVar } from '../env.js';

const LS_KEY = 'zhice-supabase-conf';

export function readConfig() {
  let saved = {};
  try {
    saved = JSON.parse(kv.get(LS_KEY) || '{}');
  } catch { /* 忽略坏掉的缓存 */ }
  const envUrl = envVar('VITE_SUPABASE_URL') || envVar('SUPABASE_URL');
  const envKey = envVar('VITE_SUPABASE_PUBLISHABLE_KEY')
    || envVar('VITE_SUPABASE_ANON_KEY')
    || envVar('SUPABASE_ANON_KEY');
  return {
    url: saved.url || envUrl,
    anonKey: saved.anonKey || envKey,
    fromEnv: !saved.url && !!envUrl,
  };
}

export function writeConfig({ url, anonKey }) {
  kv.set(LS_KEY, JSON.stringify({ url: url.trim(), anonKey: anonKey.trim() }));
  cached = null;
}

export function clearConfig() {
  kv.remove(LS_KEY);
  cached = null;
}

export const isConfigured = () => {
  const c = readConfig();
  return !!(c.url && c.anonKey);
};

let cached = null;

export function getClient() {
  if (cached) return cached;
  const { url, anonKey } = readConfig();
  if (!url || !anonKey) throw new Error('未配置数据库连接（工小策：设置 → 数据接入；工小数：造数与库表）');
  cached = createClient(url, anonKey, {
    auth: { persistSession: false },
    db: { schema: 'public' },
  });
  return cached;
}

/** 连通性 + 建表检查：区分「连不上」和「连上了但没建表」 */
export async function ping() {
  const t0 = Date.now();
  const sb = getClient();
  const { error } = await sb.from('lake_customers').select('id', { count: 'exact', head: true });
  const ms = Date.now() - t0;

  if (!error) return { ok: true, ms };

  // PostgREST 对「表不存在」返回 PGRST205 / 42P01
  const missing = error.code === 'PGRST205' || error.code === '42P01'
    || /does not exist|schema cache/i.test(error.message || '');
  return {
    ok: false,
    ms,
    needsSchema: missing,
    message: missing
      ? '连接成功，但还没有建表——请到 Supabase 的 SQL Editor 执行 supabase/schema.sql'
      : (error.message || '连接失败'),
  };
}

export async function tableCounts() {
  const sb = getClient();
  const { data, error } = await sb.from('v_table_counts').select('*');
  if (error) throw error;
  const out = {};
  data.forEach((r) => { out[r.table_name] = Number(r.rows); });
  return out;
}

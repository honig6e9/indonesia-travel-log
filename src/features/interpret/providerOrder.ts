// 通訳で、ローカル AI の速い訳を差し替える AI の順番（優先順位）。
// 家の PC が読めるように、クラウドの <持ち主>/_meta/interpret-providers-<時刻>.json に置く（いちばん新しいものを使う）。
// 上書きはできない（Storage は追加だけ許している）ので、変えるたびに新しいファイルを足す。
// _meta は容量の退避で消されない。読めないときは、この端末に保存した順番か既定の順番を使う。
import type { SupabaseClient } from '@supabase/supabase-js';
import { BUCKET } from '../sync/supabaseTransport';

/** 既定の順番（Claude は最下位） */
export const DEFAULT_PROVIDER_ORDER = ['codex', 'gemini', 'claude'] as const;
export type RefineProvider = (typeof DEFAULT_PROVIDER_ORDER)[number];

const KEY = 'itl-provider-order';
const META = '_meta';
const PREFIX = 'interpret-providers-';

/** 知らない名前と重複を除き、足りないものを既定の順で後ろに足す */
export function normalizeOrder(v: unknown): RefineProvider[] {
  const known = new Set<string>(DEFAULT_PROVIDER_ORDER);
  const out: RefineProvider[] = [];
  for (const p of Array.isArray(v) ? v : []) {
    if (typeof p === 'string' && known.has(p) && !out.includes(p as RefineProvider)) out.push(p as RefineProvider);
  }
  for (const p of DEFAULT_PROVIDER_ORDER) if (!out.includes(p)) out.push(p);
  return out;
}

/** i 番目を delta（-1＝上、+1＝下）だけ動かす */
export function moveProvider(order: RefineProvider[], i: number, delta: number): RefineProvider[] {
  const j = i + delta;
  if (i < 0 || j < 0 || i >= order.length || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function getLocalOrder(): RefineProvider[] {
  try {
    return normalizeOrder(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return normalizeOrder(null);
  }
}

/** クラウドのいちばん新しい順番を読む（なければこの端末の順番） */
export async function loadProviderOrder(sb: SupabaseClient, ownerId: string): Promise<RefineProvider[]> {
  const { data, error } = await sb.storage.from(BUCKET).list(`${ownerId}/${META}`, { search: PREFIX, limit: 1, sortBy: { column: 'name', order: 'desc' } });
  if (error || !data?.length) return getLocalOrder();
  const { data: blob, error: e2 } = await sb.storage.from(BUCKET).download(`${ownerId}/${META}/${data[0].name}`);
  if (e2 || !blob) return getLocalOrder();
  const order = normalizeOrder((JSON.parse(await blob.text()) as { order?: unknown }).order);
  localStorage.setItem(KEY, JSON.stringify(order));
  return order;
}

/** 順番を保存して家の PC に知らせる */
export async function saveProviderOrder(sb: SupabaseClient, ownerId: string, order: RefineProvider[]) {
  const path = `${ownerId}/${META}/${PREFIX}${Date.now()}.json`;
  const body = new Blob([JSON.stringify({ order })], { type: 'application/json' });
  const { error } = await sb.storage.from(BUCKET).upload(path, body, { contentType: 'application/json', upsert: false });
  if (error) throw error;
  localStorage.setItem(KEY, JSON.stringify(order));
}

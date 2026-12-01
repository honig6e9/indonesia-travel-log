// UI の基調色（--accent）の選択。端末ごとに localStorage に保存し、<html data-accent> で styles.css の色を切り替える。
// 'sea' は今までの色（属性なし）。知らない値が保存されていても 'sea' として扱う。

export const ACCENTS = [
  { id: 'sea', label: '海（青緑）', bar: '#1f6f8b' },
  { id: 'sunset', label: '夕日（オレンジ）', bar: '#b5462f' },
  { id: 'forest', label: '森（緑）', bar: '#2f6b3a' },
  { id: 'night', label: '夜空（紫）', bar: '#6a4c9c' },
  { id: 'flower', label: '花（ピンク）', bar: '#a8336a' },
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

const KEY = 'itl-accent';

export function getAccent(): AccentId {
  const v = localStorage.getItem(KEY);
  return ACCENTS.find((a) => a.id === v)?.id ?? 'sea';
}

export function applyAccent(id: AccentId = getAccent()) {
  const root = document.documentElement;
  if (id === 'sea') root.removeAttribute('data-accent');
  else root.setAttribute('data-accent', id);
  const bar = ACCENTS.find((a) => a.id === id)?.bar;
  if (bar) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bar);
}

export function setAccent(id: AccentId) {
  if (id === 'sea') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, id);
  applyAccent(id);
}

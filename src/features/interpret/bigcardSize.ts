// みせるモード（全画面の訳文）の文字の大きさ。端末ごとに localStorage に保存する。
// 値は「画面に収まる最大の文字」の上限にかける倍率。1 が今までどおりの大きさ。

/** 選べる倍率（小さい順） */
export const BIGCARD_SCALES = [0.5, 0.65, 0.8, 1, 1.25] as const;
export const DEFAULT_BIGCARD_SCALE = 1;

const KEY = 'itl-bigcard-scale';

/** 選べる倍率のうち、いちばん近いものにそろえる（保存がない・壊れているときは既定） */
export function normalizeScale(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return DEFAULT_BIGCARD_SCALE;
  return BIGCARD_SCALES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), BIGCARD_SCALES[0]);
}

/** 1 段階大きく（delta=1）・小さく（delta=-1）。端より先には動かさない */
export function stepScale(scale: number, delta: number): number {
  const i = BIGCARD_SCALES.indexOf(normalizeScale(scale) as (typeof BIGCARD_SCALES)[number]);
  return BIGCARD_SCALES[Math.min(BIGCARD_SCALES.length - 1, Math.max(0, i + delta))];
}

export function getBigcardScale(): number {
  return normalizeScale(localStorage.getItem(KEY));
}

export function setBigcardScale(scale: number) {
  if (scale === DEFAULT_BIGCARD_SCALE) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, String(scale));
}

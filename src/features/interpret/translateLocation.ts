// 翻訳したときの現在地を記録する（その 1 回だけ取る。常時の追跡はしない）。
// 取れなかったとき（許可がない・時間切れ）は何もしない。翻訳はこれを待たない。

import type { TravelDB } from '../../db/db';
import { formatPosition, getCurrentPosition } from '../../lib/geo';

/** 通訳の 1 件に現在地を入れる（まだ場所がないときだけ）。戻り値は入れた場所 */
export async function recordTranslateLocation(db: TravelDB, id: string, get: () => Promise<string | null> = defaultGet): Promise<string | null> {
  const loc = await get();
  if (!loc) return null;
  const cur = await db.interpretations.get(id);
  if (!cur || cur.location) return null;
  await db.interpretations.update(id, { location: loc });
  return loc;
}

async function defaultGet(): Promise<string | null> {
  try {
    return formatPosition(await getCurrentPosition(15000));
  } catch {
    return null;
  }
}

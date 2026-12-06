// 翻訳したときの現在地の記録と、履歴の日付ごとのまとめ
import { describe, expect, it } from 'vitest';
import { TravelDB } from '../db/db';
import type { Interpretation } from '../db/types';
import { recordTranslateLocation } from '../features/interpret/translateLocation';
import { groupByDay } from '../features/interpret/historyDays';

let n = 0;
const here = async () => '-6.175392,106.827153（±12m）';
const item = (id: string, createdAt = new Date().toISOString()): Interpretation => ({ id, createdAt, mode: 'ja-id', status: 'local', inputText: 'こんにちは' });

describe('翻訳したときの現在地', () => {
  it('取れた場所を入れる', async () => {
    const db = new TravelDB(`interp-loc-${n++}`);
    await db.interpretations.put(item('a'));
    expect(await recordTranslateLocation(db, 'a', here)).toBe('-6.175392,106.827153（±12m）');
    expect((await db.interpretations.get('a'))?.location).toBe('-6.175392,106.827153（±12m）');
  });

  it('取れなければ何もしない（場所のない古い履歴もそのまま読める）', async () => {
    const db = new TravelDB(`interp-loc-${n++}`);
    await db.interpretations.put(item('a'));
    expect(await recordTranslateLocation(db, 'a', async () => null)).toBeNull();
    const got = await db.interpretations.get('a');
    expect(got?.location).toBeUndefined();
    expect(got?.inputText).toBe('こんにちは');
  });

  it('すでに場所があれば上書きしない', async () => {
    const db = new TravelDB(`interp-loc-${n++}`);
    await db.interpretations.put({ ...item('a'), location: '1.000000,2.000000（±5m）' });
    expect(await recordTranslateLocation(db, 'a', here)).toBeNull();
    expect((await db.interpretations.get('a'))?.location).toBe('1.000000,2.000000（±5m）');
  });
});

describe('履歴を日付で畳む', () => {
  it('新しい順のまま、日ごとに分ける', () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
    const groups = groupByDay([item('c', at(6, 20)), item('b', at(6, 9)), item('a', at(5, 23))]);
    expect(groups.map((g) => g.day)).toEqual(['2026-12-06', '2026-12-05']);
    expect(groups[0].label).toBe('12月6日（日曜日）');
    expect(groups[0].items.map((i) => i.id)).toEqual(['c', 'b']);
    expect(groups[1].items.map((i) => i.id)).toEqual(['a']);
  });

  it('履歴がなければ空', () => {
    expect(groupByDay([])).toEqual([]);
  });
});

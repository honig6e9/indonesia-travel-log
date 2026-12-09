// 手入力した文を、訳さずにそのまま全画面で見せる
import { describe, expect, it } from 'vitest';
import { typedShowItem } from '../features/interpret/typedShow';

/** 全画面が大きく出す文（InterpretScreen の BigCard と同じ決め方） */
function shown(it: NonNullable<ReturnType<typeof typedShowItem>>) {
  const lang = (it.speaker ?? 'me') === 'them' ? 'ja' : 'id';
  return it.sourceLang === lang ? it.sourceText : it.targetText;
}

describe('手入力から見せる', () => {
  it('空の入力では何も出さない', () => {
    expect(typedShowItem('   ')).toBeNull();
  });

  it('インドネシア語は入力した文がそのまま出る', () => {
    const it = typedShowItem(' Terima kasih ')!;
    expect(it.input).toBe('text');
    expect(it.status).toBe('done');
    expect(shown(it)).toBe('Terima kasih');
  });

  it('履歴に残すが、家の PC には送らず、訳の使い回しにも使わない', async () => {
    const { TravelDB } = await import('../db/db');
    const { findCachedTranslation } = await import('../features/interpret/interpretRepo');
    const db = new TravelDB('typed-show');
    const it = typedShowItem('Selamat pagi')!;
    expect(it.shown).toBe(true);
    await db.interpretations.put(it);
    const saved = await db.interpretations.get(it.id);
    expect(saved?.sourceText).toBe('Selamat pagi');
    // 送るのは status が local のものだけ
    expect(await db.interpretations.where('status').equals('local').count()).toBe(0);
    expect(await findCachedTranslation(db, 'Selamat pagi', 'id')).toBeNull();
  });

  it('日本語も入力した文がそのまま出る', () => {
    const it = typedShowItem('ありがとう')!;
    expect(it.speaker).toBe('them');
    expect(shown(it)).toBe('ありがとう');
  });
});

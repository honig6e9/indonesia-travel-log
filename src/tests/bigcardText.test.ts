// 見せるモードで、訳の代わりに元の入力を大きく出す
import { describe, expect, it } from 'vitest';
import type { Interpretation } from '../db/types';
import { bigcardText } from '../features/interpret/bigcardText';

const base: Interpretation = { id: 'a', createdAt: '2026-12-01T00:00:00Z', mode: 'ja-id', status: 'done' };

describe('見せるモードの大きな文', () => {
  it('ふだんは自分の発言の訳（インドネシア語）を出す', () => {
    const it = { ...base, speaker: 'me' as const, sourceText: 'ありがとう', sourceLang: 'ja', targetText: 'Terima kasih', targetLang: 'id' };
    expect(bigcardText(it)).toEqual({ text: 'Terima kasih', lang: 'id' });
  });

  it('元の入力を選ぶと、話した文をその言語で出す', () => {
    const it = { ...base, speaker: 'me' as const, sourceText: 'ありがとう', sourceLang: 'ja', targetText: 'Terima kasih', targetLang: 'id' };
    expect(bigcardText(it, true)).toEqual({ text: 'ありがとう', lang: 'ja' });
  });

  it('相手の発言も元の文（インドネシア語）を出せる。言語の記録がない古いデータは文から見分ける', () => {
    const it = { ...base, mode: 'id-ja' as const, sourceText: 'Berapa harganya?', targetText: 'いくらですか？' };
    expect(bigcardText(it)).toEqual({ text: 'いくらですか？', lang: 'ja' });
    expect(bigcardText(it, true)).toEqual({ text: 'Berapa harganya?', lang: 'id' });
  });

  it('元の文がまだなければ、訳を出したままにする', () => {
    const it = { ...base, speaker: 'me' as const, targetText: 'Halo' };
    expect(bigcardText(it, true).text).toBe('Halo');
  });
});

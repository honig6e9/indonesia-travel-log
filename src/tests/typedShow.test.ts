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

  it('日本語も入力した文がそのまま出る', () => {
    const it = typedShowItem('ありがとう')!;
    expect(it.speaker).toBe('them');
    expect(shown(it)).toBe('ありがとう');
  });
});

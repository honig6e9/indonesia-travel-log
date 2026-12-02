// みせるモードの文字の大きさ：既定は今までどおり（倍率 1）。古い・壊れた保存値も読める
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BIGCARD_SCALES, getBigcardScale, normalizeScale, setBigcardScale, stepScale } from '../features/interpret/bigcardSize';

describe('みせるモードの文字の大きさ', () => {
  it('知らない値は既定、近い値は選べる倍率にそろえる', () => {
    expect(normalizeScale(null)).toBe(1);
    expect(normalizeScale('壊れた')).toBe(1);
    expect(normalizeScale(-1)).toBe(1);
    expect(normalizeScale('0.8')).toBe(0.8);
    expect(normalizeScale(0.7)).toBe(0.65);
    expect(normalizeScale(9)).toBe(1.25);
  });

  it('1 段階ずつ変え、端より先には動かさない', () => {
    expect(stepScale(1, -1)).toBe(0.8);
    expect(stepScale(1, 1)).toBe(1.25);
    expect(stepScale(BIGCARD_SCALES[0], -1)).toBe(BIGCARD_SCALES[0]);
    expect(stepScale(1.25, 1)).toBe(1.25);
  });

  describe('この端末の保存', () => {
    let store: Map<string, string>;
    beforeEach(() => {
      store = new Map();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('保存がなければ既定、保存した大きさを読む、既定に戻すと保存を消す', () => {
      expect(getBigcardScale()).toBe(1);
      setBigcardScale(0.65);
      expect(getBigcardScale()).toBe(0.65);
      setBigcardScale(1);
      expect(store.has('itl-bigcard-scale')).toBe(false);
    });
  });
});

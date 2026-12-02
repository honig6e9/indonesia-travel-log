// 通訳の AI の順番（優先順位）：既定は Claude が最下位。古い・壊れた保存値も読める
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROVIDER_ORDER, getLocalOrder, moveProvider, normalizeOrder } from '../features/interpret/providerOrder';

describe('通訳の AI の順番', () => {
  it('既定は ChatGPT → Gemini → Claude（Claude が最下位）', () => {
    expect(DEFAULT_PROVIDER_ORDER).toEqual(['codex', 'gemini', 'claude']);
    expect(normalizeOrder(null)).toEqual(['codex', 'gemini', 'claude']);
  });

  it('知らない名前・重複は除き、足りないものは既定の順で後ろに足す', () => {
    expect(normalizeOrder(['claude', 'ollama', 'claude', 1])).toEqual(['claude', 'codex', 'gemini']);
    expect(normalizeOrder(['gemini'])).toEqual(['gemini', 'codex', 'claude']);
  });

  it('上へ・下へで入れ替え、端より先には動かさない', () => {
    const o = normalizeOrder(null);
    expect(moveProvider(o, 2, -1)).toEqual(['codex', 'claude', 'gemini']);
    expect(moveProvider(o, 0, 1)).toEqual(['gemini', 'codex', 'claude']);
    expect(moveProvider(o, 0, -1)).toBe(o);
    expect(moveProvider(o, 2, 1)).toBe(o);
  });

  describe('この端末の保存', () => {
    let store: Map<string, string>;
    beforeEach(() => {
      store = new Map();
      vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('保存がない・壊れているときは既定の順番', () => {
      expect(getLocalOrder()).toEqual(['codex', 'gemini', 'claude']);
      store.set('itl-provider-order', '{壊れた');
      expect(getLocalOrder()).toEqual(['codex', 'gemini', 'claude']);
    });

    it('保存した順番を読む', () => {
      store.set('itl-provider-order', JSON.stringify(['claude', 'gemini', 'codex']));
      expect(getLocalOrder()).toEqual(['claude', 'gemini', 'codex']);
    });
  });
});

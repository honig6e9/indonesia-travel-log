import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCENTS, getAccent, setAccent } from '../features/settings/accent';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');
const lightBg = /--bg:\s*(#[0-9a-fA-F]{6})/.exec(css.slice(0, darkAt))![1];
const darkBg = /--bg:\s*(#[0-9a-fA-F]{6})/.exec(css.slice(darkAt))![1];

/** :root[data-accent='id'] の色。明るい画面は最初の定義、暗い画面は 2 つめ（@media の中）の定義。 */
const rules = (id: string) =>
  [...css.matchAll(new RegExp(`:root\\[data-accent='${id}'\\]\\s*\\{\\s*--accent:\\s*(#[0-9a-fA-F]{6});\\s*--accent-text:\\s*(#[0-9a-fA-F]{6});`, 'g'))].map((m) => ({
    accent: m[1],
    text: m[2],
  }));

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('表示の色（選べる基調色）', () => {
  it('海以外の色は、明るい画面と暗い画面の両方に定義があり、読める濃さになっている', () => {
    for (const a of ACCENTS.filter((x) => x.id !== 'sea')) {
      const [light, dark] = rules(a.id);
      expect(light, a.id).toBeDefined();
      expect(dark, a.id).toBeDefined();
      expect(light.accent.toLowerCase()).toBe(a.bar.toLowerCase());
      expect(contrast(light.accent, light.text)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light.accent, lightBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark.accent, dark.text)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(dark.accent, darkBg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  describe('保存と読み出し', () => {
    let store: Map<string, string>;
    let attrs: Map<string, string>;
    beforeEach(() => {
      store = new Map();
      attrs = new Map();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      });
      vi.stubGlobal('document', {
        documentElement: {
          setAttribute: (k: string, v: string) => void attrs.set(k, v),
          removeAttribute: (k: string) => void attrs.delete(k),
        },
        querySelector: () => null,
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('何も保存していない・知らない値のときは今までの海の色', () => {
      expect(getAccent()).toBe('sea');
      store.set('itl-accent', 'unknown');
      expect(getAccent()).toBe('sea');
    });

    it('選んだ色を保存し、画面に反映する。海に戻すと元どおり', () => {
      setAccent('forest');
      expect(getAccent()).toBe('forest');
      expect(attrs.get('data-accent')).toBe('forest');
      setAccent('sea');
      expect(getAccent()).toBe('sea');
      expect(attrs.has('data-accent')).toBe(false);
      expect(store.has('itl-accent')).toBe(false);
    });
  });
});

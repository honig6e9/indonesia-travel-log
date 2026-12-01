import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));
const light = css.slice(0, css.indexOf('@media (prefers-color-scheme: dark)'));

const pick = (block: string, name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
  if (!m) throw new Error(`--${name} がない`);
  return m[1];
};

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

describe('UI の基調色', () => {
  it('オレンジ系の色はもう使わない', () => {
    expect(pick(light, 'accent').toLowerCase()).not.toBe('#b5462f');
    expect(pick(dark, 'accent').toLowerCase()).not.toBe('#e07a5f');
  });

  it('ボタンの文字が背景色の上で読める（コントラスト 4.5 以上）', () => {
    for (const block of [light, dark]) {
      expect(contrast(pick(block, 'accent'), pick(block, 'accent-text'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(pick(block, 'accent'), pick(block, 'bg'))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

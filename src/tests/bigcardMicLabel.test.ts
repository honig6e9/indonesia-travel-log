// 見せるモードの返事のマイク：アイコンと並べてもはみ出さないよう、文字だけ小さくする
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const tsx = readFileSync(new URL('../features/interpret/InterpretScreen.tsx', import.meta.url), 'utf8');

describe('見せるモードのマイクの文字', () => {
  it('ボタンの文字は専用の枠に入っている', () => {
    expect(tsx).toContain('<span className="bigcard-mic-label">');
  });

  it('文字はボタンより小さく、入りきらないときは省略する', () => {
    const rule = /\.bigcard-mic-label\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const size = /font-size:\s*([\d.]+)em/.exec(rule);
    expect(size).not.toBeNull();
    expect(Number(size![1])).toBeLessThan(1);
    expect(rule).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule).toMatch(/min-width:\s*0/);
  });
});

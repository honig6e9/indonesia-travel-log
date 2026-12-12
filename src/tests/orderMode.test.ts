// 注文モード：訳は品ごとに改行して届くので、画面でも改行して見せる
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { japaneseChunks } from '../features/interpret/InterpretScreen';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const py = readFileSync(new URL('../../worker/interpret_worker.py', import.meta.url), 'utf8');

describe('注文モード', () => {
  it('翻訳の指示に、品ごとの改行・数量の算用数字・要望を分ける決まりが入っている', () => {
    expect(py).toContain('+ ORDER_RULES');
    const rules = /ORDER_RULES = \(([\s\S]*?)\n\)/.exec(py)?.[1] ?? '';
    expect(rules).toContain('商品ごとに改行');
    expect(rules).toContain('算用数字');
    expect(rules).toContain('持ち帰り');
    expect(rules).toContain('説明や注記は書かない');
  });

  it('日本語の訳の改行は、全画面でも改行のかたまりになる', () => {
    const chunks = japaneseChunks('チャーハン: 2\nアイスティー: 1\n\n持ち帰り');
    expect(chunks.filter((c) => c === '\n')).toHaveLength(3);
    expect(chunks.join('')).toBe('チャーハン: 2\nアイスティー: 1\n\n持ち帰り');
  });

  it('訳文の欄は改行をそのまま出す', () => {
    for (const sel of ['.bigcard-target', '.check-target', '.result-card .target']) {
      const rule = new RegExp(`${sel.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
      expect(rule, sel).toMatch(/white-space:\s*pre-line/);
    }
  });
});

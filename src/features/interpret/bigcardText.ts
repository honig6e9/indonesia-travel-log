import type { Interpretation } from '../../db/types';
import { guessLang } from './interpretRepo';

/**
 * 全画面に大きく出す文と、その言語。
 * ふだんは、自分の発言は相手向け（インドネシア語）、相手の発言は自分向け（日本語）に出す。
 * 話した言語が読む人の言語と同じなら（相手が日本語で答えた など）、訳さずにそのまま出す。
 * original＝true のときは、訳ではなく元の入力（聞き取った・入力した文）を出す。
 */
export function bigcardText(item: Interpretation, original = false): { text: string; lang: 'ja' | 'id' } {
  if (original && item.sourceText) {
    const src = item.sourceLang === 'ja' || item.sourceLang === 'id' ? item.sourceLang : guessLang(item.sourceText);
    return { text: item.sourceText, lang: src };
  }
  const speaker = item.speaker ?? (item.mode === 'id-ja' ? 'them' : 'me');
  const lang: 'ja' | 'id' = speaker === 'them' ? 'ja' : 'id';
  return { text: (item.sourceLang === lang ? item.sourceText : item.targetText) ?? '', lang };
}

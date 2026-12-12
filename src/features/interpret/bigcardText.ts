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

/**
 * 大きな文の下に薄く添える文。訳を大きく出しているときは元の入力を、元の入力を大きく出しているときは訳を出す。
 * 大きな文と同じ（訳さずにそのまま出した など）か、まだなければ null。
 */
export function bigcardSubText(item: Interpretation, original = false): { text: string; lang: 'ja' | 'id' } | null {
  const big = bigcardText(item, original);
  const other = bigcardText(item, !original);
  if (!other.text || other.text === big.text) return null;
  return other;
}

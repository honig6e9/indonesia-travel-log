import type { Interpretation } from '../../db/types';
import { newId } from '../../lib/ids';
import { guessLang } from './interpretRepo';

/**
 * 手入力した文を、訳さずにそのまま全画面で見せるための項目。履歴には残すが、家の PC には送らない（status は done）。
 * インドネシア語は相手向け（自分の発言）、日本語は自分向け（相手の発言）として出すと、全画面に入力した文がそのまま出る。
 */
export function typedShowItem(text: string): Interpretation | null {
  const t = text.trim();
  if (!t) return null;
  const lang = guessLang(t);
  return {
    id: newId(),
    createdAt: new Date().toISOString(),
    mode: lang === 'id' ? 'ja-id' : 'id-ja',
    inputText: t,
    sourceText: t,
    sourceLang: lang,
    status: 'done',
    speaker: lang === 'id' ? 'me' : 'them',
    input: 'text',
    shown: true,
  };
}

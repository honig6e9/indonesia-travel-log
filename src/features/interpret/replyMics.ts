/**
 * 全画面（見せる／読む）の返事のマイク。メイン画面と同じく、国旗のボタンで話す言語を選ぶ。
 * 日本語は自分（me）、インドネシア語は相手（them）の発言として、反対の言語に訳す。
 */
export const REPLY_MICS = [
  { lang: 'ja', speaker: 'me' },
  { lang: 'id', speaker: 'them' },
] as const;

/** 録音中は、録っている言語のボタンだけを「止める」にし、もう片方は押せなくする */
export function replyMicState(micLang: 'ja' | 'id', recording: boolean, recLang: 'ja' | 'id' | null): 'idle' | 'active' | 'disabled' {
  if (!recording) return 'idle';
  return recLang === micLang ? 'active' : 'disabled';
}

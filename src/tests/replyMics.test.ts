// 全画面（見せる／読む）でも、国旗のマイクで日本語・インドネシア語のどちらでも話せる
import { describe, expect, it } from 'vitest';
import { REPLY_MICS, replyMicState } from '../features/interpret/replyMics';

describe('見せるモードの返事のマイク', () => {
  it('日本語は自分、インドネシア語は相手の発言として録る', () => {
    expect(REPLY_MICS.map((m) => [m.lang, m.speaker])).toEqual([
      ['ja', 'me'],
      ['id', 'them'],
    ]);
  });

  it('録音していなければ、どちらも押せる', () => {
    expect(replyMicState('ja', false, null)).toBe('idle');
    expect(replyMicState('id', false, 'ja')).toBe('idle');
  });

  it('録音中は、録っている言語だけを止められ、もう片方は押せない', () => {
    expect(replyMicState('id', true, 'id')).toBe('active');
    expect(replyMicState('ja', true, 'id')).toBe('disabled');
  });
});

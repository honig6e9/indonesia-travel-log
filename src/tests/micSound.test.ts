// マイクの開始・終了で効果音を鳴らす（どの画面から録っても、録音中かどうかの切り替わりで鳴らす）
import { describe, expect, it } from 'vitest';
import { micSoundFor, micSoundUrl } from '../features/interpret/micSound';

describe('マイクの効果音', () => {
  it('録音を始めたら開始の音、止めたら終了の音を鳴らす', () => {
    expect(micSoundFor(false, true)).toBe('start');
    expect(micSoundFor(true, false)).toBe('stop');
  });

  it('録音中かどうかが変わらなければ鳴らさない（開いた直後など）', () => {
    expect(micSoundFor(false, false)).toBeNull();
    expect(micSoundFor(true, true)).toBeNull();
  });

  it('サブパスに置いたときも、そのパスから音を読む', () => {
    expect(micSoundUrl('start', '/')).toBe('/sfx/mic-start.wav');
    expect(micSoundUrl('stop', '/itl/')).toBe('/itl/sfx/mic-stop.wav');
  });
});

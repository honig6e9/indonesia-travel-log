/**
 * マイクの開始・終了の効果音。どの画面（メイン・確かめる・見せる／読む）から録っても、
 * 録音中かどうかの切り替わりで鳴らす。音は SE Studio で作り、public/sfx に置く。
 */
export type MicSound = 'start' | 'stop';

export const MIC_SOUND_FILES: Record<MicSound, string> = {
  start: 'sfx/mic-start.wav',
  stop: 'sfx/mic-stop.wav',
};

/** 録音中かどうかが変わったときに鳴らす音（変わらなければ鳴らさない） */
export function micSoundFor(was: boolean, now: boolean): MicSound | null {
  if (was === now) return null;
  return now ? 'start' : 'stop';
}

export function micSoundUrl(kind: MicSound, base: string = import.meta.env.BASE_URL): string {
  return base + MIC_SOUND_FILES[kind];
}

/** 鳴らせない（音のファイルがない・自動再生が止められた など）ときは、何もせず録音を続ける */
export function playMicSound(kind: MicSound): void {
  try {
    void new Audio(micSoundUrl(kind)).play().catch(() => undefined);
  } catch {
    /* この端末では鳴らせない */
  }
}

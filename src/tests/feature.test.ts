import { describe, expect, it } from 'vitest';
import { canRetry, retryBody } from '../features/settings/feature';

const req = (id: string, created_at: string, status: string, title = '天気を出す') => ({ id, created_at, title, body: '今日の画面に天気', status, result: null });

describe('機能追加の再開（失敗した依頼を頼み直す）', () => {
  it('前回の失敗の理由を内容に添える。理由がなければ元の内容のまま', () => {
    expect(retryBody({ body: '今日の画面に天気', result: 'テストが通りませんでした' })).toBe('今日の画面に天気\n\n---\n前回は失敗しました。理由：\nテストが通りませんでした');
    expect(retryBody({ body: '今日の画面に天気', result: null })).toBe('今日の画面に天気');
    expect(retryBody({ body: '今日の画面に天気', result: '  ' })).toBe('今日の画面に天気');
  });

  it('長い理由は末尾を残して 8000 字に収める', () => {
    const b = retryBody({ body: 'あ'.repeat(7000), result: 'x'.repeat(5000) + '最後の行' });
    expect(b.length).toBe(8000);
    expect(b.endsWith('最後の行')).toBe(true);
    expect(retryBody({ body: 'あ'.repeat(8000), result: '理由' })).toBe('あ'.repeat(8000));
  });

  it('失敗した依頼だけ、まだ頼み直していなければ再開できる', () => {
    const failed = req('a', '2026-12-01T10:00:00+00:00', 'failed');
    expect(canRetry(failed, [failed])).toBe(true);
    expect(canRetry(req('b', '2026-12-01T10:00:00+00:00', 'done'), [])).toBe(false);
    expect(canRetry(req('c', '2026-12-01T10:00:00+00:00', 'working'), [])).toBe(false);
    const again = req('d', '2026-12-01T11:00:00+00:00', 'queued');
    expect(canRetry(failed, [again, failed])).toBe(false);
    const other = req('e', '2026-12-01T11:00:00+00:00', 'queued', '別の依頼');
    expect(canRetry(failed, [other, failed])).toBe(true);
  });
});

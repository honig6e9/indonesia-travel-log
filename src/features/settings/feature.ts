// 機能追加の依頼の再開。アプリからは依頼の追加しかできない（状態は家の PC だけが変える）ので、
// 失敗した依頼を同じ見出し・内容で新しく頼み直す。前回の失敗の理由も添えて、PC が同じ失敗を避けられるようにする。

export interface RetryableRequest {
  id: string;
  created_at: string;
  title: string;
  body: string;
  status: string;
  result: string | null;
}

const MAX_BODY = 8000;

/** 頼み直すときの内容。元の内容のあとに前回の失敗の理由を添え、上限（8000 字）に収める。 */
export function retryBody(r: Pick<RetryableRequest, 'body' | 'result'>): string {
  const reason = r.result?.trim();
  if (!reason) return r.body.slice(0, MAX_BODY);
  const head = `${r.body}\n\n---\n前回は失敗しました。理由：\n`;
  if (head.length >= MAX_BODY) return r.body.slice(0, MAX_BODY);
  return head + reason.slice(-(MAX_BODY - head.length));
}

/** 失敗した依頼で、まだ頼み直していない（同じ見出しのあとの依頼がない）ときだけ再開できる。 */
export function canRetry(r: RetryableRequest, all: RetryableRequest[]): boolean {
  if (r.status !== 'failed') return false;
  return !all.some((x) => x.id !== r.id && x.title === r.title && Date.parse(x.created_at) > Date.parse(r.created_at));
}

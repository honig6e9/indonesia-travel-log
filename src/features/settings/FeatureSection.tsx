import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../../app/context';
import { Empty, Field, useDraft } from '../../components/ui';
import { alive } from '../../db/repo';
import { newId } from '../../lib/ids';
import { supabase } from '../../lib/supabase';
import { canRetry, retryBody } from './feature';

interface FeatureRequest {
  id: string;
  created_at: string;
  title: string;
  body: string;
  note_id: string | null;
  status: 'queued' | 'working' | 'done' | 'failed' | 'cancelled';
  result: string | null;
  commit_sha: string | null;
}

const STATUS: Record<FeatureRequest['status'], string> = {
  queued: '順番待ち',
  working: 'PC で作業中',
  done: '配信済み',
  failed: '失敗',
  cancelled: '取り消し',
};

/**
 * 機能追加：分類「機能追加」のメモや、ここに書いた依頼を家の PC に送る。
 * PC の Claude Code が実装し、型検査・リント・テスト・ビルドが通ったときだけ自動で配信する。
 */
export function FeatureSection() {
  const { db, trip, session, ws, toast } = useApp();
  const canSend = !!supabase && !!session && ws.kind === 'cloud';
  const [reqs, setReqs] = useState<FeatureRequest[]>([]);
  // 書きかけの依頼は下書きに残す（ほかの画面に移っても消えない）
  const [title, setTitle, clearTitle] = useDraft('feature:title', '');
  const [body, setBody, clearBody] = useDraft('feature:body', '');
  const [busy, setBusy] = useState(false);
  const notes = useLiveQuery(async () => alive(await db.notes.where('tripId').equals(trip.id).toArray()).filter((n) => n.category === '機能追加'), [db, trip.id]) ?? [];

  const load = useCallback(async () => {
    if (!supabase || !canSend) return;
    const { data, error } = await supabase.from('feature_requests').select('*').order('created_at', { ascending: false }).limit(50);
    if (error) {
      if (!/does not exist|404|relation/.test(error.message)) toast(`依頼の一覧を読めませんでした：${error.message}`, { kind: 'error' });
      return;
    }
    setReqs((data ?? []) as FeatureRequest[]);
  }, [canSend, toast]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(t);
  }, [load]);

  const send = async (t: string, b: string, noteId: string | null) => {
    if (!supabase) return;
    if (!confirm(`「${t}」を家の PC に頼みます。テストが通れば、確認なしでアプリに反映（配信）されます。よろしいですか？`)) return;
    setBusy(true);
    try {
      const { error } = await supabase.from('feature_requests').insert({ id: newId(), owner_id: session!.user.id, title: t.slice(0, 200), body: b.slice(0, 8000), note_id: noteId });
      if (error) throw error;
      toast('家の PC に頼みました（順番待ち）');
      // 下の欄に書いた依頼を送ったときだけ、欄と下書きを空にする
      if (noteId === null && t === title.trim() && b === body.trim()) {
        setTitle('');
        setBody('');
        clearTitle();
        clearBody();
      }
      await load();
    } catch (e) {
      toast(`送れませんでした：${(e as Error).message}`, { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (!canSend) return <p>機能追加を頼むには、設定の「アカウント・端末」でログインしてください。</p>;
  const sentNotes = new Set(reqs.map((r) => r.note_id).filter(Boolean));

  return (
    <div>
      <p className="muted small">
        家の PC の Claude Code が実装し、型検査・リント・テスト・ビルドがすべて通ったときだけ、自動でアプリに反映します。通らなければ何も変えず「失敗」と理由が出ます。失敗した依頼は「もう一度頼む」で、理由を添えて頼み直せます。PC が起動していて、Claude Code にログインしている必要があります。
      </p>

      <section className="card">
        <h2>分類「機能追加」のメモ</h2>
        {notes.length === 0 ? (
          <p className="muted small">メモの分類を「機能追加」にすると、ここに並びます。</p>
        ) : (
          <ul className="list">
            {notes.map((n) => (
              <li key={n.id} className="feature-note">
                <span className="clamp">{n.body}</span>
                <button className="btn small" disabled={busy || sentNotes.has(n.id)} onClick={() => void send(n.body.split('\n')[0].slice(0, 80), n.body, n.id)}>
                  {sentNotes.has(n.id) ? '依頼済み' : 'PC に頼む'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>ここに書いて頼む</h2>
        <Field label="見出し">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例：今日の画面に天気を出す" />
        </Field>
        <Field label="内容">
          <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="何をしたいか、どの画面か、どう使いたいか" />
        </Field>
        <button className="btn primary" disabled={busy || !title.trim() || !body.trim()} onClick={() => void send(title.trim(), body.trim(), null)}>
          家の PC に頼む
        </button>
      </section>

      <section className="card">
        <h2>依頼の状況</h2>
        {reqs.length === 0 ? (
          <Empty>まだ依頼はありません。</Empty>
        ) : (
          <ul className="list">
            {reqs.map((r) => (
              <li key={r.id}>
                <span className="muted small">
                  {new Date(r.created_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  <span className={'badge' + (r.status === 'failed' ? ' danger' : r.status === 'done' ? ' strong' : '')}>{STATUS[r.status]}</span>
                  {r.commit_sha && `　${r.commit_sha.slice(0, 7)}`}
                </span>
                <strong>{r.title}</strong>
                {r.result && (
                  <details>
                    <summary className="small">結果を見る</summary>
                    <p className="pre small">{r.result}</p>
                  </details>
                )}
                {canRetry(r, reqs) && (
                  <button className="btn small" disabled={busy} onClick={() => void send(r.title, retryBody(r), r.note_id)}>
                    もう一度頼む
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

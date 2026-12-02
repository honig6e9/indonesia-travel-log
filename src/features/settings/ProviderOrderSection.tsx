import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { supabase } from '../../lib/supabase';
import { PROVIDER_LABEL } from '../interpret/InterpretScreen';
import { getLocalOrder, loadProviderOrder, moveProvider, saveProviderOrder, type RefineProvider } from '../interpret/providerOrder';

/** 通訳の AI の順番：速い訳（ローカル AI）を、どの AI の訳から順に差し替えるかを選ぶ。 */
export function ProviderOrderSection() {
  const { session, ws, toast } = useApp();
  const canSave = !!supabase && !!session && ws.kind === 'cloud' && session.user.id === ws.ownerId;
  const [order, setOrder] = useState<RefineProvider[]>(getLocalOrder);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canSave || !supabase) return;
    void loadProviderOrder(supabase, ws.ownerId!)
      .then(setOrder)
      .catch(() => undefined);
  }, [canSave, ws.ownerId]);

  const move = async (i: number, delta: number) => {
    if (!supabase) return;
    const next = moveProvider(order, i, delta);
    setBusy(true);
    try {
      await saveProviderOrder(supabase, ws.ownerId!, next);
      setOrder(next);
      toast('順番を保存しました（次の通訳から使います）');
    } catch (e) {
      toast(`保存できませんでした：${(e as Error).message}`, { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (!canSave) return <p>順番を変えるには、設定の「アカウント・端末」でログインしてください。</p>;
  return (
    <section className="card">
      <p className="muted small">
        通訳では、まずローカル AI で速い訳を出し、そのあと上から順に試して、より正確な訳に差し替えます。失敗したものは飛ばして次へ回します。家の PC で使えるようにしていない AI は飛ばします。
      </p>
      <ol className="list">
        {order.map((p, i) => (
          <li key={p} className="feature-note">
            <span>
              {i + 1}. {PROVIDER_LABEL[p]}
            </span>
            <span className="actions">
              <button className="btn small" aria-label={`${PROVIDER_LABEL[p]}を上へ`} disabled={busy || i === 0} onClick={() => void move(i, -1)}>
                ↑
              </button>
              <button className="btn small" aria-label={`${PROVIDER_LABEL[p]}を下へ`} disabled={busy || i === order.length - 1} onClick={() => void move(i, 1)}>
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

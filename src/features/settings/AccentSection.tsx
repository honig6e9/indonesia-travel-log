import { useState } from 'react';
import { ACCENTS, getAccent, setAccent } from './accent';

/** 表示の色：ボタンなどの色を選ぶ。この端末だけに保存する。 */
export function AccentSection() {
  const [current, setCurrent] = useState(getAccent);
  return (
    <section className="card">
      <p className="muted small">ボタンやタブなどの色を選べます。この端末だけに保存し、ほかの端末には同期しません。</p>
      <div className="chips">
        {ACCENTS.map((a) => (
          <button
            key={a.id}
            className={'chip' + (current === a.id ? ' on' : '')}
            aria-pressed={current === a.id}
            onClick={() => {
              setAccent(a.id);
              setCurrent(a.id);
            }}
          >
            {a.label}
          </button>
        ))}
      </div>
    </section>
  );
}

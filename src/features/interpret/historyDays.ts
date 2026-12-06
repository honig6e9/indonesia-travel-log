// 通訳の履歴を日（端末の時計での日付）ごとにまとめる。履歴の並び（新しい順）はそのまま保つ。

import { weekdayJa } from '../../lib/dates';

export interface HistoryDay<T> {
  /** YYYY-MM-DD */
  day: string;
  /** 例：12月6日（日曜日） */
  label: string;
  items: T[];
}

function localDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function groupByDay<T extends { createdAt: string }>(items: T[]): HistoryDay<T>[] {
  const out: HistoryDay<T>[] = [];
  for (const it of items) {
    const day = localDay(it.createdAt);
    const group = out.find((g) => g.day === day);
    if (group) group.items.push(it);
    else out.push({ day, label: `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日（${weekdayJa(day)}）`, items: [it] });
  }
  return out;
}

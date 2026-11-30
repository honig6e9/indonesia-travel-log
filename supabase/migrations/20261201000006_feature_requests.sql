-- 機能追加の依頼：アプリから送り、家の PC（Claude Code）が実装・テスト・配信する。
-- 依頼できるのは本人だけ。状態の更新は家の PC（service_role）だけが行う。既存のデータには触れない。

create table if not exists public.feature_requests (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 8000),
  note_id uuid,
  status text not null default 'queued' check (status in ('queued', 'working', 'done', 'failed', 'cancelled')),
  result text,
  commit_sha text
);

create index if not exists feature_requests_status_idx on public.feature_requests (status, created_at);

alter table public.feature_requests enable row level security;
revoke all on table public.feature_requests from public, anon, authenticated;
grant select, insert on table public.feature_requests to authenticated;
grant select, insert, update, delete on table public.feature_requests to service_role;

drop policy if exists "feature_requests: owner can read" on public.feature_requests;
create policy "feature_requests: owner can read" on public.feature_requests
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists "feature_requests: owner can add" on public.feature_requests;
create policy "feature_requests: owner can add" on public.feature_requests
  for insert to authenticated with check ((select auth.uid()) = owner_id and status = 'queued' and result is null and commit_sha is null);
